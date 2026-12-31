/**
 * @fileoverview Макро-паспорт политики (Этап M5.1): локальный захват 4 блоков
 * строго из SQLite (readDailyCandles — 0 HTTP-запросов, TD-49: ничего не пишем),
 * затем привязка к строке policy_versions.macro_passport_json.
 *
 * Хвосты: перцентильные оси радара (P1-3) считаются по ПОЛНОМУ локальному ряду
 * (computeSyntheticStats сам режет 5Y-окно 1826 дн.); хвост TAIL_SHORT — только
 * для Δ20д/last/median (как в market-stress.ts).
 */

import type Database from "better-sqlite3";
import type { DailyCandle } from "../src/shared/candles-aggregate";
import { computeSyntheticDailySeries, computeSyntheticStats, getSyntheticSpec } from "../src/shared/synthetic-series";
import {
  assembleSystemicStress,
  delta20dClose,
  evaluateExportFiscalAxis,
  evaluateFlightToSafetyAxis,
  evaluateKsPolicyAxis,
  evaluateMoneyLiquidityAxis,
  evaluateZcycCurveAxis,
  medianLast,
} from "../src/shared/systemic-stress";
import { evaluateRotationSignals } from "../src/shared/regime-signals";
import type { EquitySeriesPoint } from "../src/shared/screener-types";
import { computeErpSnapshot } from "../src/shared/equity-risk-premium";
import { computeMarketBreadth } from "../src/shared/market-breadth";
import { breadthTickers, BREADTH_TOTAL_TICKERS } from "./market-breadth";
import { readDailyCandles } from "./chart-store";
import { buildRmliPassportBlock } from "./rmli-forecast";
import { StoreError } from "./portfolio-errors";
import type { PolicyRow } from "./portfolio-store";
import {
  MACRO_PASSPORT_VERSION,
  type MacroPassport,
  type MacroPassportBreadth,
  type MacroPassportRotation,
  type MacroPassportStress,
  type MacroPassportValuation,
} from "../src/shared/macro-passport";

const TAIL_SHORT = 60;
const TAIL_TREND = 450;
/** 5Y-окно ERP: 1260 торг. дн. + 252 шаг divYield + запас (синхронно с TAIL_PERCENTILE). */
const TAIL_VALUATION = 1900;
/** 5Y-окно computeSyntheticStats (1826 кал. дн.) с запасом на календарь. */
const TAIL_PERCENTILE = 1900;
/** SMA200 (252 торг. дн.) + позиция IMOEX 60д + запас: точность последней точки ширины. */
const TAIL_BREADTH = 320;
const TICKER_RU02Y = "RU02Y";
const TICKER_RU10Y = "RU10Y";
const TICKER_RU03Y = "RU03Y";
const TICKER_RU05Y = "RU05Y";
const TICKER_RU01Y = "RU01Y";
const TICKER_KEYRATE = "KEYRATE";
const TICKER_RUSFAR = "RUSFAR";
const TICKER_IMOEX = "IMOEX";
const TICKER_MCFTR = "MCFTR";
const TICKER_SLOPE = "SYN:ZCYC_10Y2Y";
const TICKER_KS_EXPECT = "SYN:KS_EXPECT_1Y";
const TICKER_LIQ_SPREAD = "SYN:LIQ_SPREAD";
const TICKER_BRENT_RUB = "SYN:BRENT_RUB";
const TICKER_XAU_BRENT = "SYN:XAU_BRENT";
const TICKER_IMOEX_GOLD = "SYN:IMOEX_GOLD";

function round2(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const v = Math.round(value * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
}

function lastClose(points: readonly DailyCandle[]): number | null {
  const last = points.at(-1);
  return last && Number.isFinite(last.close) ? last.close : null;
}

function latestDateOf(series: ReadonlyArray<DailyCandle[]>): string {
  let latest = "";
  for (const points of series) {
    const date = points.at(-1)?.date ?? "";
    if (date > latest) latest = date;
  }
  return latest;
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function toEquityPoints(points: readonly DailyCandle[]): EquitySeriesPoint[] {
  return points
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .map((p) => ({ date: p.date, close: p.close }));
}

/** Последний уровень синтетики по локальным ногам (0 HTTP, 0 записей в БД — TD-49). */
function lastSynthetic(specTicker: string, legs: Record<string, DailyCandle[]>): number | null {
  const spec = getSyntheticSpec(specTicker);
  if (!spec) return null;
  return round2(lastClose(computeSyntheticDailySeries(spec, legs)));
}

/** 5Y-перцентиль последней точки синтетики (вход для осей 4/5 радара). */
function syntheticPercentile(specTicker: string, legs: Record<string, DailyCandle[]>): number | null {
  const spec = getSyntheticSpec(specTicker);
  if (!spec) return null;
  return computeSyntheticStats(spec, computeSyntheticDailySeries(spec, legs)).percentile;
}

function medianSynthetic(specTicker: string, legs: Record<string, DailyCandle[]>): number | null {
  const spec = getSyntheticSpec(specTicker);
  if (!spec) return null;
  return medianLast(computeSyntheticDailySeries(spec, legs).map((p) => p.close));
}

function buildStressBlock(db: Database.Database): MacroPassportStress | null {
  // Полный 5Y-хвост локальных рядов: перцентили осей 4/5 без обрезки (P1-3).
  const legs: Record<string, DailyCandle[]> = {
    [TICKER_RU02Y]: readDailyCandles(db, TICKER_RU02Y).slice(-TAIL_PERCENTILE),
    [TICKER_RU10Y]: readDailyCandles(db, TICKER_RU10Y).slice(-TAIL_PERCENTILE),
    [TICKER_RU01Y]: readDailyCandles(db, TICKER_RU01Y).slice(-TAIL_PERCENTILE),
    [TICKER_KEYRATE]: readDailyCandles(db, TICKER_KEYRATE).slice(-TAIL_PERCENTILE),
    [TICKER_RUSFAR]: readDailyCandles(db, TICKER_RUSFAR).slice(-TAIL_PERCENTILE),
    "cb.f": readDailyCandles(db, "cb.f").slice(-TAIL_PERCENTILE),
    "USDRUB.CBR": readDailyCandles(db, "USDRUB.CBR").slice(-TAIL_PERCENTILE),
    xauusd: readDailyCandles(db, "xauusd").slice(-TAIL_PERCENTILE),
    [TICKER_IMOEX]: readDailyCandles(db, TICKER_IMOEX).slice(-TAIL_PERCENTILE),
  };
  const tail = (ticker: string): DailyCandle[] => legs[ticker]!.slice(-TAIL_SHORT);
  const ru02 = tail(TICKER_RU02Y);
  const ru10 = tail(TICKER_RU10Y);
  const keyRate = tail(TICKER_KEYRATE);
  const slope = lastSynthetic(TICKER_SLOPE, legs);
  const ksExpect = lastSynthetic(TICKER_KS_EXPECT, legs);
  const liqMedian = medianSynthetic(TICKER_LIQ_SPREAD, legs);
  const axes = [
    evaluateZcycCurveAxis({
      ru02yPct: lastClose(ru02),
      ru10yPct: lastClose(ru10),
      slope10y2yPp: slope,
      delta20dMaxPp: maxNullable(delta20dClose(ru02), delta20dClose(ru10)),
    }),
    evaluateKsPolicyAxis({
      ksExpect1yPp: ksExpect,
      keyRatePct: lastClose(keyRate),
      deltaKeyRate20dPp: delta20dClose(keyRate),
      deltaRu10y20dPp: delta20dClose(tail(TICKER_RU10Y)),
    }),
    evaluateMoneyLiquidityAxis(liqMedian),
    evaluateExportFiscalAxis(syntheticPercentile(TICKER_BRENT_RUB, legs)),
    evaluateFlightToSafetyAxis(
      syntheticPercentile(TICKER_XAU_BRENT, legs),
      syntheticPercentile(TICKER_IMOEX_GOLD, legs),
    ),
  ];
  if (axes.every((axis) => axis.status === "na")) return null;
  const snapshot = assembleSystemicStress(latestDateOf([keyRate, ru02, ru10]), axes);
  return {
    level: snapshot.overallLevel,
    score: axes.filter((axis) => axis.status !== "calm" && axis.status !== "na").length,
    headline: snapshot.overallLabelRu,
    zcycSlope10y2yPp: slope,
    ksExpect1yPp: ksExpect,
    liqSpreadPp: liqMedian,
  };
}

/** Средняя доходность ОФЗ 3Y/5Y по доступным ногам + число использованных ног. */
function ofz3to5yYtm(db: Database.Database): { ytm: number | null; legsUsed: number } {
  const values = [
    lastClose(readDailyCandles(db, TICKER_RU03Y).slice(-TAIL_SHORT)),
    lastClose(readDailyCandles(db, TICKER_RU05Y).slice(-TAIL_SHORT)),
  ].filter((v): v is number => v !== null);
  if (values.length === 0) return { ytm: null, legsUsed: 0 };
  return { ytm: round2(values.reduce((a, v) => a + v, 0) / values.length), legsUsed: values.length };
}

function buildRotationBlock(db: Database.Database): MacroPassportRotation | null {
  const keyRatePct = lastClose(readDailyCandles(db, TICKER_KEYRATE).slice(-TAIL_SHORT));
  const rusfarPct = lastClose(readDailyCandles(db, TICKER_RUSFAR).slice(-TAIL_SHORT));
  if (keyRatePct === null || rusfarPct === null) return null;
  const ofz = ofz3to5yYtm(db);
  const result = evaluateRotationSignals({
    keyRatePercent: keyRatePct,
    rusfarAnnualPct: rusfarPct,
    ytmOfz3to5y: ofz.ytm,
    imoexSeries: toEquityPoints(readDailyCandles(db, TICKER_IMOEX).slice(-TAIL_TREND)),
    mcftrSeries: toEquityPoints(readDailyCandles(db, TICKER_MCFTR).slice(-TAIL_TREND)),
  });
  return {
    verdict: result.verdict,
    labelRu: result.verdictLabelRu,
    // ytmOfz3to5y передаётся готовым (RU03Y/RU05Y из БД), поэтому ofzSampleCount радара = 0;
    // осмысленный счётчик — число использованных ног КБД (P2-4).
    scoreCount: ofz.legsUsed,
    ofz3to5yYtmPct: ofz.ytm,
  };
}

function buildValuationBlock(db: Database.Database): MacroPassportValuation | null {
  const mcftr = readDailyCandles(db, TICKER_MCFTR).slice(-TAIL_VALUATION);
  const imoex = readDailyCandles(db, TICKER_IMOEX).slice(-TAIL_VALUATION);
  const ru05y = readDailyCandles(db, TICKER_RU05Y).slice(-TAIL_VALUATION);
  const rusfar = readDailyCandles(db, TICKER_RUSFAR).slice(-TAIL_VALUATION);
  if ([mcftr, imoex, ru05y, rusfar].every((series) => series.length === 0)) return null;
  const snapshot = computeErpSnapshot(mcftr, imoex, ru05y, rusfar);
  return {
    erpSpread5yPp: round2(snapshot.erpOfz5yPct),
    erpRegime: snapshot.regime,
    dividendYield12mPct: round2(snapshot.divYield12mPct),
  };
}

function buildBreadthBlock(db: Database.Database): MacroPassportBreadth | null {
  const constituents: Record<string, DailyCandle[]> = {};
  let loadedTickers = 0;
  // Тикеры ширины хранятся с суффиксом .TQBR (P1-2) — переиспользуем breadthTickers().
  for (const ticker of breadthTickers()) {
    const series = readDailyCandles(db, ticker).slice(-TAIL_BREADTH);
    if (series.length === 0) continue;
    constituents[ticker] = series;
    loadedTickers += 1;
  }
  const imoex = readDailyCandles(db, TICKER_IMOEX).slice(-TAIL_BREADTH);
  if (loadedTickers === 0 || imoex.length === 0) return null;
  const snapshot = computeMarketBreadth(imoex, constituents, BREADTH_TOTAL_TICKERS);
  const latest = snapshot.latest;
  if (!latest) return null;
  return {
    status: latest.status,
    pctAboveSma50: round2(latest.pctAboveSma50),
    pctAboveSma200: round2(latest.pctAboveSma200),
    loadedTickers,
  };
}

/** Каждый блок независим: отказ → null + warn, паспорт никогда не бросает исключений. */
function safeBlock<T>(label: string, build: () => T): T | null {
  try {
    return build();
  } catch (err) {
    console.warn(`Macro passport block ${label} failed:`, (err as Error).message);
    return null;
  }
}

/**
 * Локальный захват паспорта: только чтения SQLite (0 HTTP, TD-49), пустая БД
 * → валидный паспорт с null-блоками.
 */
export function captureMacroPassport(db: Database.Database, nowIso?: string): MacroPassport {
  const asOf = safeBlock("asOf", () => latestDateOf([
    readDailyCandles(db, TICKER_IMOEX).slice(-1),
    readDailyCandles(db, TICKER_KEYRATE).slice(-1),
    readDailyCandles(db, TICKER_RU10Y).slice(-1),
  ]));
  return {
    version: MACRO_PASSPORT_VERSION,
    capturedAt: nowIso ?? new Date().toISOString(),
    asOf: asOf ?? "",
    stress: safeBlock("stress", () => buildStressBlock(db)),
    rotation: safeBlock("rotation", () => buildRotationBlock(db)),
    valuation: safeBlock("valuation", () => buildValuationBlock(db)),
    breadth: safeBlock("breadth", () => buildBreadthBlock(db)),
    rmli: safeBlock("rmli", () => buildRmliPassportBlock(db)),
  };
}

/** Привязка паспорта к политике; возвращает свежую строку policy_versions. */
export function attachPolicyMacroPassport(
  db: Database.Database,
  policyId: number,
  passport: MacroPassport,
): PolicyRow {
  const info = db
    .prepare("UPDATE policy_versions SET macro_passport_json = ? WHERE id = ?")
    .run(JSON.stringify(passport), policyId);
  if (info.changes === 0) throw new StoreError(404, "policy not found");
  return db.prepare("SELECT * FROM policy_versions WHERE id = ?").get(policyId) as PolicyRow;
}
