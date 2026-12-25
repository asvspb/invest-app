/**
 * @fileoverview CLI C3: кросс-секционная валидация «Тестера стратегий» Pro 5-Axis
 * на 25 бумагах MOEX TQBR в 2 режимах (TR Net 13% + RUONIA / TR Gross 0% + Fixed 0%).
 *
 * Запуск: npx tsx scripts/backtest-cross-section.ts --db data/invest.db [--fetch] [--out <md>]
 * По умолчанию БД открывается ТОЛЬКО НА ЧТЕНИЕ; докачка бумаг/дивидендов/RUONIA — по --fetch
 * с вежливой паузой 300 мс между запросами к апстримам.
 *
 * A/B режим (Этап M4): --macro-ab — Baseline vs Macro Regime Filter в TR Net 13% + RUONIA;
 * явная пометка survivorship bias; БД только на чтение.
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { applyChartSchema } from "../server/chart-schema";
import { loadChartSeries } from "../server/chart-feed";
import { loadDividends, readStoredDividends } from "../server/chart-dividends";
import { loadRuonia, readStoredRuonia } from "../server/ruonia";
import { loadMacroRegimeSeries } from "../server/market-macro-regime";
import { readDailyCandles } from "../server/chart-store";
import {
  CROSS_SECTION_MODES, MOEX_CROSS_SECTION_UNIVERSE, runCrossSection, summarizeCrossSection,
} from "../src/shared/chart-cross-section";
import type { Candle } from "../src/shared/indicators";
import type { DividendRecord } from "../src/shared/chart-total-return";
import type { MacroRegimePoint } from "../src/shared/macro-regime-series";
import type { RuoniaPoint } from "../src/shared/ruonia-curve";
import { buildReport } from "./cross-section-report";

const PAUSE_MS = 300;
const DEFAULT_DB = "data/invest.db";
const DEFAULT_OUT = "docs/reports/pro-5axis-cross-section-2026-12-14.md";

interface Args { db: string; fetch: boolean; out: string; macroAb: boolean; }

function parseArgs(argv: string[]): Args {
  let db = DEFAULT_DB, out = DEFAULT_OUT, doFetch = false, macroAb = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") db = argv[++i] ?? db;
    else if (arg === "--out") out = argv[++i] ?? out;
    else if (arg === "--fetch") doFetch = true;
    else if (arg === "--macro-ab") macroAb = true;
  }
  return { db, fetch: doFetch, out, macroAb };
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

/** Медиана по массиву с null (включаются только конечные значения). */
function medianOf(values: ReadonlyArray<number | null>): number | null {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  const mid = Math.floor(nums.length / 2);
  return nums.length === 0 ? null : nums.length % 2 === 1 ? nums[mid]! : (nums[mid - 1]! + nums[mid]!) / 2;
}

interface AbSide {
  label: string;
  rows: ReturnType<typeof runCrossSection>["included"];
}

type Divs = ReadonlyMap<string, DividendRecord[]>;

function abSide(label: string, candles: ReadonlyMap<string, Candle[]>, dividends: Divs,
  ruonia: readonly RuoniaPoint[], macroRegime: readonly MacroRegimePoint[] | undefined,
  useFilter: boolean): AbSide {
  const base = { ...CROSS_SECTION_MODES[0]!.options };
  const result = runCrossSection(candles, dividends, ruonia,
    useFilter ? { ...base, useMacroRegimeFilter: true } : base, macroRegime);
  return { label, rows: result.included };
}

/** A/B-прогон: Baseline vs Macro Regime Filter по 25 бумагам TQBR (только чтение БД). */
function runMacroAb(
  candles: ReadonlyMap<string, Candle[]>,
  dividends: ReadonlyMap<string, DividendRecord[]>,
  ruonia: readonly RuoniaPoint[],
  macroRegime: readonly MacroRegimePoint[],
): void {
  const sides = [
    abSide("A Baseline (без макро-фильтра)", candles, dividends, ruonia, undefined, false),
    abSide("B Macro Regime Filter", candles, dividends, ruonia, macroRegime, true),
  ];
  console.log("\n=== A/B: Macro Regime Filter (ТЗ Этап M4) ===\nКросс-секция содержит SURVIVORSHIP BIAS: фиксированная корзина из 25 выживших бумаг TQBR (срез 2026-12-14).");
  for (const side of sides) {
    const stats = summarizeCrossSection(side.rows).stats;
    const blocked = side.rows.reduce((acc, row) => acc + row.skippedByMacroCount, 0);
    const oosMedian = medianOf(side.rows.map((row) => row.oosNetPct));
    console.log(`\n[${side.label}] included=${side.rows.length} · MaxDD(мед)=${fmt(stats.maxDrawdownPct.median)}% · Calmar=${fmt(stats.calmarRatio.median)} · Sortino=${fmt(stats.sortino.median)} · OOS Net(мед)=${fmt(oosMedian)}% · Blocked=${blocked}`);
  }
}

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
    if (args.macroAb) {
      const regime = loadMacroRegimeSeries(db);
      runMacroAb(candles, dividends, ruonia, regime.points);
      return;
    }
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
