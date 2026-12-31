/**
 * @fileoverview Сборка матрицы 10 якорных факторов RMLI и таргетов из
 * локального SQLite: as-of правила гигиены (strictly_prior_day для рядов ЦБ,
 * projectVintageAsOf для месячных винтажей), диагностика полноты по режимам.
 * 0 сетевых вызовов, 0 записей в chart_candles_daily (инвариант TD-49).
 */

import type Database from "better-sqlite3";
import {
  RMLI_CORE10_SPECS,
  RMLI_POST_2022_START,
  RMLI_REGIME_PERIODS,
  type RmliCoreFactorId,
  type RmliFactorSpec,
  type RmliOfzTrSource,
} from "../src/shared/rmli-types";
import {
  computeExportDomesticMap,
  buildRateCapitalizationIndex,
  buildRuoniaCapitalizationIndex,
  readCandleMap,
  readCbrFxMap,
  readMarketHistoryMap,
  readRuoniaMap,
  unionDates,
  type SeriesMap,
} from "./rmli-series";
import { listVintageCoverage, readIssDailyMap, readVintageSeries } from "./rmli-schema";
import {
  applyStationaryTransform,
  projectDailyAsOf,
  projectVintageAsOf,
} from "../src/shared/rmli-transforms";
import { computeForwardExcessTargets, type ForwardTargetInput } from "../src/shared/rmli-targets";

const RUSFARIND_START = "2018-01-09";
const GOLD_TICKER = "cbr:gold";

export function buildMasterAxis(db: Database.Database): string[] {
  const axis = unionDates([readCandleMap(db, "MCFTR"), readCandleMap(db, "IMOEX")]);
  return axis.length > 0 ? axis : unionDates([readMarketHistoryMap(db, "MCFTR")]);
}

/** cashTr: RUSFARIND, до 2018-01-09 — синтетический индекс капитализации RUONIA. */
export function buildCashIndexTr(db: Database.Database, axis: readonly string[]): Array<number | null> {
  const rusfar = projectDailyAsOf(readMarketHistoryMap(db, "RUSFARIND"), axis, "close_same_day");
  const ruoniaIdx = projectDailyAsOf(buildRuoniaCapitalizationIndex(readRuoniaMap(db)), axis, "strictly_prior_day");
  return axis.map((d, t) => {
    const rusfarValue = rusfar[t] ?? null;
    if (rusfarValue !== null) return rusfarValue;
    return d < RUSFARIND_START ? ruoniaIdx[t] ?? null : null;
  });
}

/** ЦБ-золото с реализацией сдвига публикации +1 торговый день (строго прошлые фиксинги). */
export function buildGoldRubShifted(db: Database.Database, axis: readonly string[]): Array<number | null> {
  return projectDailyAsOf(readMarketHistoryMap(db, GOLD_TICKER), axis, "strictly_prior_day", 15);
}

/** Приоритет USDRUB.CBR при совпадении даты; иначе курс ЦБ. */
function mergeUsdRubMaps(cbrCandle: SeriesMap, cbrFx: SeriesMap): SeriesMap {
  const merged: SeriesMap = new Map(cbrFx);
  for (const [date, value] of cbrCandle) merged.set(date, value);
  return merged;
}

function factorRawSeries(db: Database.Database, axis: readonly string[], spec: RmliFactorSpec): Array<number | null> {
  const age = spec.maxValidAgeDays;
  const prior = (ticker: string) => projectDailyAsOf(readCandleMap(db, ticker), axis, "strictly_prior_day", age);
  const same = (ticker: string) => projectDailyAsOf(readCandleMap(db, ticker), axis, "close_same_day", age);
  const vintage = (seriesId: string, ageDays: number) =>
    projectVintageAsOf(readVintageSeries(db, seriesId), axis, ageDays, "strictly_prior_day");
  switch (spec.id) {
    case "ofz_10y": return prior("RU10Y");
    case "ofz_slope_10y2y": return combineDiff(prior("RU10Y"), prior("RU02Y"));
    case "rate_expect_1y": return combineDiff(prior("RU01Y"), prior("KEYRATE"));
    case "ruonia_spread": return combineDiff(
      projectDailyAsOf(readRuoniaMap(db), axis, "strictly_prior_day", age),
      prior("KEYRATE"),
    );
    case "infl_expect": return vintage("infl_exp_pop", 45);
    case "cny_rub_mom": return same("CNYRUB.CETS");
    case "fx_exporter_sales": return vintage("fx_exporter_sales", 45);
    case "urals_rub": {
      // Вариант (б): рублёвая бочка = urals_usd × USDRUB (ЦБ), строго прошлые дни.
      const uralsUsd = vintage("urals_usd", 45);
      const usdRub = projectDailyAsOf(
        mergeUsdRubMaps(readCandleMap(db, "USDRUB.CBR"), readCbrFxMap(db, "USD")),
        axis, "strictly_prior_day", 10,
      );
      return uralsUsd.map((v, t) => {
        const fx = usdRub[t] ?? null;
        return v !== null && fx !== null && v > 0 && fx > 0 ? v * fx : null;
      });
    }
    case "m2x_yoy": return vintage("m2x_yoy", 50);
    case "corp_gspread": {
      // TD-73 закрыт: каскад приоритетов винтаж → истинный спред YIELD ISS → прокси.
      const direct = readVintageSeries(db, "corp_gspread_pp");
      if (direct.length > 0) return projectVintageAsOf(direct, axis, 15, "strictly_prior_day");
      const issSpread = buildIssCorpGspread(db, axis, age);
      if (issSpread !== null) return issSpread;
      return buildCorpGspreadProxy(db, axis, age);
    }
  }
}

function combineDiff(a: ReadonlyArray<number | null>, b: ReadonlyArray<number | null>): Array<number | null> {
  return a.map((v, t) => (v === null || b[t] === undefined || b[t] === null ? null : v - b[t]!));
}

/**
 * Истинный кредитный спред в п.п. из rmli_iss_daily (TD-73):
 * YIELD(RUCBTRAA3YNS) − YIELD(RUGBITR3Y), close_same_day as-of.
 * null, если хотя бы один ряд ISS пуст (до первой синхронизации).
 */
function buildIssCorpGspread(
  db: Database.Database,
  axis: readonly string[],
  maxValidAgeDays: number,
): Array<number | null> | null {
  const corp = readIssDailyMap(db, "YIELD:RUCBTRAA3YNS");
  const ofz = readIssDailyMap(db, "YIELD:RUGBITR3Y");
  if (corp.size === 0 || ofz.size === 0) return null;
  const corpYield = projectDailyAsOf(corp, axis, "close_same_day", maxValidAgeDays);
  const ofzYield = projectDailyAsOf(ofz, axis, "close_same_day", maxValidAgeDays);
  return combineDiff(corpYield, ofzYield);
}

/**
 * Fallback-прокси кредитного спреда ln(RUCBTRAA3YNS/RUGBITR3Y) из локальной
 * истории — используется только до первой синхронизации ISS (см. buildIssCorpGspread).
 */
export function buildCorpGspreadProxy(db: Database.Database, axis: readonly string[], maxValidAgeDays = 10): Array<number | null> {
  const corp = projectDailyAsOf(readMarketHistoryMap(db, "RUCBTRAA3YNS"), axis, "close_same_day", maxValidAgeDays);
  const ofz = projectDailyAsOf(readMarketHistoryMap(db, "RUGBITR3Y"), axis, "close_same_day", maxValidAgeDays);
  return corp.map((v, t) =>
    v !== null && v > 0 && ofz[t] !== null && ofz[t]! > 0 ? Math.log(v / ofz[t]!) : null,
  );
}

export function buildTargetInputs(db: Database.Database, axis: readonly string[]): ForwardTargetInput {
  const sameHist = (id: string) => projectDailyAsOf(readMarketHistoryMap(db, id), axis, "close_same_day");
  const sameCandle = (id: string) => projectDailyAsOf(readCandleMap(db, id), axis, "close_same_day");
  const rgbitr = readCandleMap(db, "RGBITR");
  const ofzTrSource: RmliOfzTrSource = rgbitr.size > 0 ? "RGBITR" : "RUGBITR3Y";
  const ofzTr = rgbitr.size > 0 ? sameCandle("RGBITR") : sameHist("RUGBITR3Y");
  const sectors = new Map(["MOEXOG", "MOEXMM", "MOEXFN", "MOEXEU", "MOEXCN"].map((s) => [s, readCandleMap(db, s)]));
  const exportDomestic = projectDailyAsOf(computeExportDomesticMap(sectors), axis, "close_same_day");
  const spotRate = sameCandle("RUSFAR").every((v) => v === null)
    ? projectDailyAsOf(readRuoniaMap(db), axis, "strictly_prior_day")
    : sameCandle("RUSFAR");
  const rusfarCny = readIssDailyMap(db, "RUSFARCNY");
  const cnyCarryIndex: Array<number | null> | undefined = rusfarCny.size > 0
    ? projectDailyAsOf(buildRateCapitalizationIndex(rusfarCny), axis, "close_same_day")
    : undefined;
  return {
    axisDates: axis,
    cashTr: buildCashIndexTr(db, axis),
    mcftr: sameCandle("MCFTR"),
    ofzTr,
    ofzTrSource,
    cnyRub: sameCandle("CNYRUB.CETS"),
    cnyCarryIndex,
    goldRub: buildGoldRubShifted(db, axis),
    corpTr: sameHist("RUCBTRAA3YNS"),
    ofz3yTr: sameHist("RUGBITR3Y"),
    spotMoneyRatePct: spotRate,
    exportDomestic,
  };
}

export interface RmliSeriesStatus {
  id: string;
  available: boolean;
  firstDate: string | null;
  lastDate: string | null;
  obsCount: number;
  missingPctPost2022: number;
  sourceNote: string;
}

function statusOf(id: string, values: ReadonlyArray<number | null>, axis: readonly string[], note: string): RmliSeriesStatus {
  let count = 0;
  let postNulls = 0;
  let postTotal = 0;
  let first: string | null = null;
  let last: string | null = null;
  for (let t = 0; t < axis.length; t += 1) {
    const v = values[t];
    const finite = v !== null && Number.isFinite(v);
    if (finite) {
      count += 1;
      first ??= axis[t]!;
      last = axis[t]!;
    }
    if (axis[t]! >= RMLI_POST_2022_START) {
      postTotal += 1;
      if (!finite) postNulls += 1;
    }
  }
  return {
    id,
    available: count > 0,
    firstDate: first,
    lastDate: last,
    obsCount: count,
    missingPctPost2022: postTotal === 0 ? 0 : Math.round((1000 * postNulls) / postTotal) / 10,
    sourceNote: note,
  };
}

export interface RmliDatasetStatus {
  asOf: string;
  masterAxisDays: number;
  regimes: Array<{ id: string; labelRu: string; tradingDays: number }>;
  factors: RmliSeriesStatus[];
  markets: RmliSeriesStatus[];
}

export function buildRmliDatasetStatus(db: Database.Database): RmliDatasetStatus {
  const axis = buildMasterAxis(db);
  const factors = RMLI_CORE10_SPECS.map((spec) =>
    statusOf(spec.id, factorRawSeries(db, axis, spec), axis, `spec:${spec.frequency} maxAge=${spec.maxValidAgeDays}`),
  );
  const targets = buildForwardTargetMap(db, axis);
  const marketNotes: Readonly<Record<string, string>> = {
    imoex_tr: "MCFTR − RUSFARIND",
    ofz_tr: "RGBITR/RUGBITR3Y − cash",
    cny_rub: "CNYRUB.CETS (+carry при наличии RUSFARCNY)",
    xau_rub: "cbr:gold (лаг +1 торг. день) − cash",
    corp_credit: "RUCBTRAA3YNS − RUGBITR3Y",
    money_market: "сюрприз траектории ставки",
    export_vs_domestic: "SYN:EXPORT_DOMESTIC (диагностика)",
  };
  const markets = Object.keys(targets).map((m) =>
    statusOf(m, targets[m]!, axis, marketNotes[m] ?? "excess return"),
  );
  return {
    asOf: axis.at(-1) ?? new Date().toISOString().slice(0, 10),
    masterAxisDays: axis.length,
    regimes: RMLI_REGIME_PERIODS.map((p) => ({
      id: p.id,
      labelRu: p.labelRu,
      tradingDays: axis.filter((d) => d >= p.startInclusive && d <= p.endInclusive).length,
    })),
    factors,
    markets,
  };
}

export function buildForwardTargetMap(db: Database.Database, axis: readonly string[]): Record<string, Array<number | null>> {
  const input = buildTargetInputs(db, axis);
  return computeForwardExcessTargets(input, 126).targets;
}

function specById(factorId: RmliCoreFactorId): RmliFactorSpec {
  const spec = RMLI_CORE10_SPECS.find((s) => s.id === factorId);
  if (spec === undefined) throw new Error(`unknown rmli factor: ${factorId}`);
  return spec;
}

export function buildTransformedFactor(
  db: Database.Database,
  axis: readonly string[],
  factorId: RmliCoreFactorId,
  transform: Parameters<typeof applyStationaryTransform>[1],
): Array<number | null> {
  return applyStationaryTransform(factorRawSeries(db, axis, specById(factorId)), transform, axis, true);
}

/** Сырые (до трансформаций) ряды 10 якорных факторов по мастер-оси. */
export function buildRawFactorMap(db: Database.Database, axis: readonly string[]): Record<RmliCoreFactorId, Array<number | null>> {
  const raw = {} as Record<RmliCoreFactorId, Array<number | null>>;
  for (const spec of RMLI_CORE10_SPECS) raw[spec.id] = factorRawSeries(db, axis, spec);
  return raw;
}

export function vintageCoverage(db: Database.Database): ReturnType<typeof listVintageCoverage> {
  return listVintageCoverage(db);
}
