/**
 * @fileoverview Hourly fact snapshots into observations (+ daily Polymarket/Metaculus forecasts).
 * Every source is isolated: one failing source logs and does not block the others.
 */

import { getDb } from "./db";
import { fetchWithTimeout, isRecord } from "./http";
import { parseCbrKeyRateHtml, parseCbrMetallXml, parseCbrXml } from "./cbr-parse";
import { parseIssMarketData } from "./moex";
import { captureMarketImpliedForecast } from "./market-implied-snapshot";
import { captureRmliForecastSnapshot } from "./rmli-snapshot";
import { captureGliForecastSnapshot } from "./gli-snapshot";
import { refreshRmliIssSeries } from "./rmli-iss-sync";

const SNAPSHOT_INTERVAL_MS = 60 * 60 * 1000;
/** Суточный троттлинг фоновой синхронизации MOEX ISS (не чаще 1 раза в 20 ч). */
const RMLI_ISS_SYNC_MIN_INTERVAL_MS = 20 * 60 * 60 * 1000;
let lastRmliIssSyncMs = 0;
let gliBootWarmed = false;
const CBR_DAILY = "https://www.cbr.ru/scripts/XML_daily.asp";
const CBR_METALL = "https://www.cbr.ru/scripts/XML_metall.asp";
const CBR_KEY_RATE = "https://www.cbr.ru/hd_base/KeyRate/";
const MOEX_INDEX = "http://iss.moex.com/iss/engines/stock/markets/index/securities";
const MOEX_CURRENCY = "http://iss.moex.com/iss/engines/currency/markets/selt/boards/CETS/securities";
const MOEX_GOLD = "http://iss.moex.com/iss/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json";

const POLYMARKET_MIN_LIQ = 5000;
const POLYMARKET_MIN_VOL = 10_000;
/** Manual curation: read resolution criteria before adding a slug (spec §5a). */
const POLYMARKET_MARKETS: Array<{ marketSlug: string; metric?: string }> = [
  // Золото: упадёт до $3 500 к концу декабря (p≈0.45, liq 22k)
  { marketSlug: "will-gold-gc-hit-low-3500-by-end-of-december" },
  // Золото: дойдёт до $5 000 к концу декабря (p≈0.007, liq 43k)
  { marketSlug: "will-gold-gc-hit-high-5000-by-end-of-december-2026" },
  // Нефть: новый исторический максимум к 31.12 (p≈0.0175, liq 163k, vol 3.4M)
  { marketSlug: "will-crude-oil-reach-a-new-all-time-high-by-december-31" },
];
/** Manual curation: numeric Metaculus questions; API needs METACULUS_TOKEN. */
const METACULUS_QUESTIONS: Array<{ id: number; metric: string }> = [];

const todayMsk = (): string =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });

/** CBR metall XML reports dd.mm.yyyy; the schema stores ISO dates. */
function ddmmyyyyToIso(value: string): string {
  const [dd, mm, yyyy] = value.split(".");
  return dd && mm && yyyy ? `${yyyy}-${mm}-${dd}` : value;
}

/** CBR metall endpoints expect dd.mm.yyyy. */
function todayPartsMsk(): { dd: string; mm: string; yyyy: string } {
  const iso = todayMsk();
  const [yyyy, mm, dd] = iso.split("-");
  return { dd: dd ?? "", mm: mm ?? "", yyyy: yyyy ?? "" };
}

function upsertObservation(metric: string, asOfDate: string, value: number, source: string): void {
  getDb()
    .prepare(
      `INSERT INTO observations (metric, as_of_date, value, source) VALUES (?, ?, ?, ?)
       ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value`,
    )
    .run(metric, asOfDate, value, source);
}

async function textOf(url: string): Promise<string> {
  const resp = await fetchWithTimeout(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return resp.text();
}

async function snapshotCbr(): Promise<void> {
  const url = `${CBR_DAILY}?date_req=${new Date().toLocaleDateString("ru-RU")}`;
  try {
    const xml = await textOf(url);
    const { date, rates } = parseCbrXml(xml, todayMsk());
    const usd = rates["USD"];
    const eur = rates["EUR"];
    if (usd !== undefined) upsertObservation("usd_rub", date, usd, "cbr");
    if (eur !== undefined) upsertObservation("eur_rub", date, eur, "cbr");
  } catch (err) {
    console.warn("Snapshot cbr rates failed:", (err as Error).message);
  }

  try {
    const html = await textOf(CBR_KEY_RATE);
    const rate = parseCbrKeyRateHtml(html);
    if (rate !== null) upsertObservation("key_rate", todayMsk(), rate, "cbr");
  } catch (err) {
    console.warn("Snapshot cbr key rate failed:", (err as Error).message);
  }

  try {
    const { dd, mm, yyyy } = todayPartsMsk();
    const xml = await textOf(`${CBR_METALL}?date_req1=${dd}.${mm}.${yyyy}&date_req2=${dd}.${mm}.${yyyy}`);
    const { date, metals } = parseCbrMetallXml(xml);
    const au = metals["Au"];
    if (au !== undefined && date !== null) {
      upsertObservation("gold", ddmmyyyyToIso(date), au, "cbr");
    }
  } catch (err) {
    console.warn("Snapshot cbr metals failed:", (err as Error).message);
  }
}

/** ISS index table: CURRENTVALUE / LASTVALUE depending on the instrument. */
function readIssValue(raw: unknown): number | null {
  if (!isRecord(raw) || !isRecord(raw.marketdata)) return null;
  const { columns, data } = raw.marketdata;
  if (!Array.isArray(columns) || !Array.isArray(data)) return null;
  const row = data[0];
  if (!Array.isArray(row)) return null;
  for (const name of ["CURRENTVALUE", "LASTVALUE", "MARKETPRICE", "LAST"]) {
    const idx = columns.indexOf(name);
    const value = idx >= 0 ? row[idx] : null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

async function snapshotIndex(secid: string, metric: string): Promise<void> {
  try {
    const resp = await fetchWithTimeout(
      `${MOEX_INDEX}/${secid}.json?iss.meta=off&iss.only=marketdata,securities`,
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const value = readIssValue(await resp.json());
    if (value !== null) upsertObservation(metric, todayMsk(), value, "moex");
  } catch (err) {
    console.warn(`Snapshot MOEX ${secid} failed:`, (err as Error).message);
  }
}

async function snapshotMoex(): Promise<void> {
  await Promise.all([
    snapshotIndex("IMOEX", "imoex"),
    snapshotIndex("RTSI", "rtsi"),
    snapshotIndex("RGBI", "rgbi"),
  ]);
  try {
    const resp = await fetchWithTimeout(
      `${MOEX_CURRENCY}/USD000UTSTOM.json?iss.meta=off&iss.only=marketdata,securities`,
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const parsed = parseIssMarketData(await resp.json());
    if (parsed) upsertObservation("usd_moex", parsed.date || todayMsk(), parsed.price, "moex");
  } catch (err) {
    console.warn("Snapshot MOEX usd failed:", (err as Error).message);
  }
  try {
    const resp = await fetchWithTimeout(
      `${MOEX_GOLD}?iss.meta=off&iss.only=marketdata,securities`,
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const parsed = parseIssMarketData(await resp.json(), true);
    if (parsed) upsertObservation("gold_rub", parsed.date || todayMsk(), parsed.price, "moex");
  } catch (err) {
    console.warn("Snapshot MOEX gold failed:", (err as Error).message);
  }
}

interface PolymarketMarket {
  question?: string;
  endDate?: string;
  outcomePrices?: string;
  liquidityNum?: number;
  volumeNum?: number;
  closed?: boolean;
}

async function snapshotPolymarket(): Promise<void> {
  if (POLYMARKET_MARKETS.length === 0) {
    console.info("Polymarket snapshot: 0 markets configured (manual curation)");
    return;
  }
  for (const configured of POLYMARKET_MARKETS) {
    try {
      const resp = await fetchWithTimeout(
        `https://gamma-api.polymarket.com/markets?slug=${encodeURIComponent(configured.marketSlug)}`,
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const markets = (await resp.json()) as PolymarketMarket[];
      const market = markets[0];
      if (!market) {
        console.warn(`Polymarket ${configured.marketSlug}: market not found`);
        continue;
      }
      if (market.closed === true) {
        console.warn(`Polymarket ${configured.marketSlug}: closed, skipped`);
        continue;
      }
      if (
        (market.liquidityNum ?? 0) < POLYMARKET_MIN_LIQ
        || (market.volumeNum ?? 0) < POLYMARKET_MIN_VOL
      ) {
        console.warn(`Polymarket ${configured.marketSlug}: thin market skipped (liquidity/volume below threshold)`);
        continue;
      }
      const price = Number(JSON.parse(market.outcomePrices ?? "[]")[0]);
      if (!Number.isFinite(price)) {
        console.warn(`Polymarket ${configured.marketSlug}: no Yes price, skipped`);
        continue;
      }
      const targetDate = market.endDate?.slice(0, 10) ?? todayMsk();
      const metric = configured.metric ?? "event";
      const author = `polymarket:${configured.marketSlug}`;
      const exists = getDb()
        .prepare(
          `SELECT 1 FROM forecasts
           WHERE source='polymarket' AND metric=? AND target_date=? AND author=?`,
        )
        .get(metric, targetDate, author);
      if (exists) continue;
      getDb()
        .prepare(
          `INSERT INTO forecasts (metric, source, author, target_date, predicted_value, direction,
           probability, made_at, horizon_days, notes)
           VALUES (?, 'polymarket', ?, ?, ?, NULL, ?, ?, ?, ?)`,
        )
        .run(
          metric, author, targetDate, price, price,
          new Date().toISOString(),
          Math.round((Date.parse(targetDate) - Date.now()) / 86_400_000),
          market.question ?? configured.marketSlug,
        );
    } catch (err) {
      console.warn(`Polymarket ${configured.marketSlug} failed:`, (err as Error).message);
    }
  }
}

async function snapshotMetaculus(): Promise<void> {
  const token = process.env.METACULUS_TOKEN;
  if (!token) {
    console.info("Metaculus snapshot: METACULUS_TOKEN not set, skipped");
    return;
  }
  if (METACULUS_QUESTIONS.length === 0) {
    console.info("Metaculus snapshot: 0 questions configured (manual curation)");
  }
}

export function startSnapshots(): void {
  const run = (): void => {
    void snapshotCbr();
    void snapshotMoex();
    void snapshotPolymarket();
    void snapshotMetaculus();
    try {
      // Локальный рыночный ориентир КС (КБД 1Y из SQLite, 0 HTTP); недельная идемпотентность.
      captureMarketImpliedForecast(getDb());
    } catch (err) {
      console.warn("Market implied snapshot failed:", (err as Error).message);
    }
    try {
      // RMLI v1 (rmli-snapshot.ts, 0 HTTP, TD-49 = 0): ошибка не роняет основной цикл.
      captureRmliForecastSnapshot(getDb(), 63);
    } catch (err) {
      console.warn("[rmli-snapshot]", (err as Error).message);
    }
    if (!gliBootWarmed) {
      // G3: первый синхронный проход пропускает холодный расчёт GLI (~2.8 с),
      // прогрев кэша выполняется асинхронно через 1.5 с после старта (TD-77).
      gliBootWarmed = true;
      const warmup = setTimeout(() => {
        try {
          captureGliForecastSnapshot(getDb(), 20);
        } catch (err) {
          console.warn("[gli-snapshot]", (err as Error).message);
        }
      }, 1500);
      warmup.unref();
    } else {
      try {
        captureGliForecastSnapshot(getDb(), 20);
      } catch (err) {
        console.warn("[gli-snapshot]", (err as Error).message);
      }
    }
    if (Date.now() - lastRmliIssSyncMs >= RMLI_ISS_SYNC_MIN_INTERVAL_MS) {
      lastRmliIssSyncMs = Date.now();
      // MOEX ISS R4 (rmli_iss_daily): фоновая суточная догрузка, изолирована.
      void refreshRmliIssSeries(getDb()).catch((err: unknown) => {
        console.warn("[rmli-iss-sync]", (err as Error).message);
      });
    }
  };
  run();
  const timer = setInterval(run, SNAPSHOT_INTERVAL_MS);
  // Не держим event loop: иначе tsx-watch и SIGTERM не завершают процесс.
  timer.unref();
}
