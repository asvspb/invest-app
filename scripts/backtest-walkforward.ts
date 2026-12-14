/**
 * @fileoverview CLI C4: Walk-Forward (Fixed-default vs 6-profile WFO) + DSR «Тестера стратегий»
 * в режиме TR Net 13% + RUONIA по контрольным тикерам (SBER, LKOH, GAZP, ROSN, NVTK, TATN, IMOEX)
 * и опционально --all по всей корзине C3 (25 TQBR).
 *
 * Запуск: npx tsx scripts/backtest-walkforward.ts --db data/invest.db [--all] [--out <md>]
 * БД открывается ТОЛЬКО НА ЧТЕНИЕ (докачка данных — в C3 CLI с --fetch).
 */

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { readDailyCandles } from "../server/chart-store";
import { readStoredDividends } from "../server/chart-dividends";
import { readStoredRuonia } from "../server/ruonia";
import { MOEX_CROSS_SECTION_UNIVERSE } from "../src/shared/chart-cross-section";
import { runChartWalkForward, type ChartWalkForwardResult } from "../src/shared/chart-walkforward";
import { buildWalkForwardReport, type WalkRow } from "./walkforward-report";
import type { Candle } from "../src/shared/indicators";

const DEFAULT_DB = "data/invest.db";
const DEFAULT_OUT = "docs/reports/pro-5axis-walkforward-2026-12-14.md";
const CONTROL = ["SBER", "LKOH", "GAZP", "ROSN", "NVTK", "TATN", "IMOEX"];

interface Args { db: string; out: string; all: boolean; }

function parseArgs(argv: string[]): Args {
  let db = DEFAULT_DB, out = DEFAULT_OUT, all = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--db") db = argv[++i] ?? db;
    else if (arg === "--out") out = argv[++i] ?? out;
    else if (arg === "--all") all = true;
  }
  return { db, out, all };
}

function tickerList(all: boolean): Array<{ ticker: string; secid: string; sector?: string }> {
  const sectorBySecid = new Map(MOEX_CROSS_SECTION_UNIVERSE.map((e) => [e.secid, e.sector]));
  const list: Array<{ ticker: string; secid: string; sector?: string }> = CONTROL.map((secid) => ({
    ticker: secid === "IMOEX" ? "IMOEX" : `${secid}.TQBR`,
    secid,
    sector: sectorBySecid.get(secid),
  }));
  if (all) {
    for (const entry of MOEX_CROSS_SECTION_UNIVERSE) {
      if (CONTROL.includes(entry.secid)) continue;
      list.push({ ticker: `${entry.secid}.TQBR`, secid: entry.secid, sector: entry.sector });
    }
  }
  return list;
}

const fmt = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(digits);

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const dbPath = path.resolve(args.db);
  if (!fs.existsSync(dbPath)) throw new Error(`БД не найдена: ${dbPath}`);
  const db = new Database(dbPath, { readonly: true });
  try {
    const ruonia = readStoredRuonia(db);
    if (ruonia.length === 0) throw new Error("RUONIA в БД пуста — сначала выполните C3 CLI с --fetch");
    const rows: WalkRow[] = [];
    for (const item of tickerList(args.all)) {
      const candles = readDailyCandles(db, item.ticker) as Candle[];
      const dividends = item.secid === "IMOEX" ? [] : readStoredDividends(db, item.secid);
      const t0 = Date.now();
      const result: ChartWalkForwardResult = runChartWalkForward(candles, dividends, ruonia, { secid: item.secid });
      rows.push({ ...item, bars: candles.length, result });
      console.log(`${item.ticker.padEnd(11)} bars=${String(candles.length).padStart(5)} windows=${String(result.windows.length).padStart(2)} ` +
        `fixed=${fmt(result.fixed.netPct)}% wfo=${fmt(result.adaptive.netPct)}% dsr=${fmt(result.adaptive.dsr, 3)} (${Date.now() - t0} мс)`);
    }
    const report = buildWalkForwardReport(rows, { ruoniaPoints: ruonia.length, dbPath: args.db });
    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, report, "utf8");
    console.log(`\nОтчёт: ${outPath}`);
  } finally {
    db.close();
  }
}

void main().catch((error: unknown) => {
  console.error("Walk-forward failed:", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
