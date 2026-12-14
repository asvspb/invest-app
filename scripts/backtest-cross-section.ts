/**
 * @fileoverview CLI C3: кросс-секционная валидация «Тестера стратегий» Pro 5-Axis
 * на 25 бумагах MOEX TQBR в 2 режимах (TR Net 13% + RUONIA / TR Gross 0% + Fixed 0%).
 *
 * Запуск: npx tsx scripts/backtest-cross-section.ts --db data/invest.db [--fetch] [--out <md>]
 * По умолчанию БД открывается ТОЛЬКО НА ЧТЕНИЕ; докачка бумаг/дивидендов/RUONIA — по --fetch
 * с вежливой паузой 300 мс между запросами к апстримам.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { applyChartSchema } from "../server/chart-schema";
import { loadChartSeries } from "../server/chart-feed";
import { loadDividends, readStoredDividends } from "../server/chart-dividends";
import { loadRuonia, readStoredRuonia } from "../server/ruonia";
import { readDailyCandles } from "../server/chart-store";
import {
  CROSS_SECTION_MODES, MOEX_CROSS_SECTION_UNIVERSE, runCrossSection, summarizeCrossSection,
} from "../src/shared/chart-cross-section";
import type { Candle } from "../src/shared/indicators";
import { buildReport } from "./cross-section-report";

const PAUSE_MS = 300;
const DEFAULT_DB = "data/invest.db";
const DEFAULT_OUT = "docs/reports/pro-5axis-cross-section-2026-12-14.md";

interface Args { db: string; fetch: boolean; out: string; }

function parseArgs(argv: string[]): Args {
  let db = DEFAULT_DB, out = DEFAULT_OUT, doFetch = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") db = argv[++i] ?? db;
    else if (arg === "--out") out = argv[++i] ?? out;
    else if (arg === "--fetch") doFetch = true;
  }
  return { db, fetch: doFetch, out };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Докачка недостающих данных в БД (--fetch): последовательно, с паузой 300 мс. */
async function fetchMissing(db: Database.Database): Promise<void> {
  const targets = [...MOEX_CROSS_SECTION_UNIVERSE.map((e) => `${e.secid}.TQBR`), "MCFTR"];
  for (const ticker of targets) {
    try {
      const res = await loadChartSeries(db, ticker);
      console.log(`${ticker}: бары=${res.points.length}${res.stale ? " (stale)" : ""}`);
    } catch (error) {
      console.warn(`${ticker}: свечи не загружены — ${(error as Error).message}`);
    }
    await sleep(PAUSE_MS);
  }
  for (const entry of MOEX_CROSS_SECTION_UNIVERSE) {
    const ticker = `${entry.secid}.TQBR`;
    try {
      const res = await loadDividends(db, ticker);
      console.log(`${ticker}: дивидендов=${res.dividends.length}${res.stale ? " (stale)" : ""}`);
    } catch (error) {
      console.warn(`${ticker}: дивиденды не загружены — ${(error as Error).message}`);
    }
    await sleep(PAUSE_MS);
  }
  try {
    const ruonia = await loadRuonia(db);
    console.log(`RUONIA: точек=${ruonia.points.length}${ruonia.stale ? " (stale)" : ""}`);
  } catch (error) {
    console.warn(`RUONIA не загружена — ${(error as Error).message}`);
  }
}

const fmt = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(digits);
const fmtHit = (v: number | null): string => (v === null ? "—" : `${v.toFixed(1)} %`);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dbPath = path.resolve(args.db);
  if (!fs.existsSync(dbPath)) throw new Error(`БД не найдена: ${dbPath}`);
  const db = args.fetch ? new Database(dbPath) : new Database(dbPath, { readonly: true });
  try {
    if (args.fetch) {
      applyChartSchema(db);
      await fetchMissing(db);
    }
    const candles = new Map<string, Candle[]>();
    for (const entry of MOEX_CROSS_SECTION_UNIVERSE) {
      const ticker = `${entry.secid}.TQBR`;
      candles.set(ticker, readDailyCandles(db, ticker) as Candle[]);
    }
    candles.set("MCFTR", readDailyCandles(db, "MCFTR") as Candle[]);
    const dividends = new Map(MOEX_CROSS_SECTION_UNIVERSE.map((e) => [e.secid, readStoredDividends(db, e.secid)]));
    const ruonia = readStoredRuonia(db);
    if (ruonia.length === 0) throw new Error("RUONIA в БД пуста — запустите с --fetch");
    const blocks = CROSS_SECTION_MODES.map((mode) => {
      const result = runCrossSection(candles, dividends, ruonia, mode.options);
      return { label: mode.label, result, summary: summarizeCrossSection(result.included) };
    });
    const report = buildReport(candles, ruonia, blocks);
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, report, "utf8");
    for (const b of blocks) {
      console.log(`\n[${b.label}] included=${b.result.included.length} excluded=${b.result.excluded.length} ` +
        `medNet=${fmt(b.summary.stats.netPct.median)}% medSharpe=${fmt(b.summary.stats.sharpe.median)} ` +
        `hitExp=${fmtHit(b.summary.hitRates.beatExposureMatchedPct)} verdict=${b.summary.verdict}`);
    }
    console.log(`\nОтчёт: ${outPath}`);
  } finally {
    db.close();
  }
}

void main().catch((error: unknown) => {
  console.error("Cross-section failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
