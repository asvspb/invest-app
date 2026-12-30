/**
 * @fileoverview RMLI Этап R1A: форвардные лог-избыточные доходности y(t,h) по
 * 6 рынкам (+ диагностическая пара ротации) и наивные бенчмарки.
 * Все входные ряды должны быть предварительно выровнены по оси торговых дат
 * (см. projectDailyAsOf / projectVintageAsOf); будущее не читается.
 */

import { RMLI_DIAGNOSTIC_TARGET_ID, RMLI_HORIZONS, type RmliHorizonDays, type RmliOfzTrSource } from "./rmli-types";

const DAYS_PER_YEAR_TRADING = 252;
const CNY_CARRY_FALLBACK_LOG_RET = 0;
const TRAILING_MOMENTUM_SHRINK = 0.5;

/** Линейный ряд, выровненный по мастер-оси (null — нет данных на дату). */
export type AlignedSeries = ReadonlyArray<number | null>;

export interface ForwardTargetInput {
  axisDates: readonly string[];
  /** RUSFARIND, на раннем участке — синтетический индекс капитализации RUONIA. */
  cashTr: AlignedSeries;
  mcftr: AlignedSeries;
  /** RGBITR либо прозрачный fallback RUGBITR3Y (диагностика в proxyUsed). */
  ofzTr: AlignedSeries;
  /** Фактический источник ofzTr — обязателен к передаче вызывающей стороной. */
  ofzTrSource: RmliOfzTrSource;
  cnyRub: AlignedSeries;
  /** Накопленный RUSFARCNY; null/пусто — carry не учитывается (carryIncluded=false). */
  cnyCarryIndex?: AlignedSeries;
  /** ЦБ-золото в рублях, предварительно сдвинутое на +1 торговый день публикации. */
  goldRub: AlignedSeries;
  corpTr: AlignedSeries;
  ofz3yTr: AlignedSeries;
  /** Спот-ставка денежного рынка на дату t, % годовых (RUSFAR / RUONIA). */
  spotMoneyRatePct: AlignedSeries;
  /** Диагностический лог-ряд SYN:EXPORT_DOMESTIC. */
  exportDomestic?: AlignedSeries;
}

export type ForwardTargetMap = Record<string, Array<number | null>>;

export interface ForwardTargetDiagnostics {
  /** Какой ряд использован для ОФЗ TR. */
  proxyUsed: "RGBITR" | "RUGBITR3Y";
  /** Учитывался ли юаневый carry RUSFARCNY в таргете cny_rub. */
  carryIncluded: boolean;
}

function logRet(series: AlignedSeries, t: number, h: number): number | null {
  const a = series[t];
  const b = series[t + h];
  if (a === null || b === null || a === undefined || b === undefined) return null;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a > 0 && b > 0 ? Math.log(b / a) : null;
}

function carryLogRet(carry: AlignedSeries, t: number, h: number): number {
  if (carry.length === 0) return CNY_CARRY_FALLBACK_LOG_RET;
  const a = carry[t];
  const b = carry[t + h];
  const ok = a !== null && b !== null && a !== undefined && b !== undefined
    && Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0;
  if (!ok) return CNY_CARRY_FALLBACK_LOG_RET;
  return Math.log(b! / a!);
}

function expectRateLogDrift(spotRate: AlignedSeries, t: number, h: number): number | null {
  const ratePct = spotRate[t];
  if (ratePct === null || ratePct === undefined || !Number.isFinite(ratePct)) return null;
  return (h / DAYS_PER_YEAR_TRADING) * Math.log(1 + ratePct / 100);
}

function pushOr(target: Array<number | null>, value: number | null): void {
  target.push(Number.isFinite(value as number) ? (value as number) : null);
}

function computeOne(
  input: ForwardTargetInput,
  horizon: RmliHorizonDays,
  market: string,
): Array<number | null> {
  const { cashTr, mcftr, ofzTr, cnyRub, cnyCarryIndex, goldRub, corpTr, ofz3yTr, spotMoneyRatePct, exportDomestic } = input;
  const n = input.axisDates.length;
  const out: Array<number | null> = [];
  for (let t = 0; t < n; t += 1) {
    if (t + horizon >= n) {
      out.push(null); // будущее ещё не наступило
      continue;
    }
    const cash = logRet(cashTr, t, horizon);
    switch (market) {
      case "imoex_tr": {
        const eq = logRet(mcftr, t, horizon);
        pushOr(out, eq === null || cash === null ? null : eq - cash);
        break;
      }
      case "ofz_tr": {
        const bonds = logRet(ofzTr, t, horizon);
        pushOr(out, bonds === null || cash === null ? null : bonds - cash);
        break;
      }
      case "cny_rub": {
        const spot = logRet(cnyRub, t, horizon);
        pushOr(
          out,
          spot === null || cash === null
            ? null
            : spot + carryLogRet(cnyCarryIndex ?? [], t, horizon) - cash,
        );
        break;
      }
      case "xau_rub": {
        const gold = logRet(goldRub, t, horizon);
        pushOr(out, gold === null || cash === null ? null : gold - cash);
        break;
      }
      case "corp_credit": {
        const corp = logRet(corpTr, t, horizon);
        const ofz3y = logRet(ofz3yTr, t, horizon);
        pushOr(out, corp === null || ofz3y === null ? null : corp - ofz3y);
        break;
      }
      case "money_market": {
        const drift = expectRateLogDrift(spotMoneyRatePct, t, horizon);
        pushOr(out, cash === null || drift === null ? null : cash - drift);
        break;
      }
      case RMLI_DIAGNOSTIC_TARGET_ID: {
        pushOr(out, logRet(exportDomestic ?? [], t, horizon));
        break;
      }
      default:
        out.push(null);
    }
  }
  return out;
}

/** Таргеты всех рынков на заданном горизонте: keys — идентификаторы рынков (+ диагностическая пара). */
export function computeForwardExcessTargets(
  input: ForwardTargetInput,
  horizon: RmliHorizonDays,
  markets: readonly string[] = [...RMLI_TARGET_MARKET_IDS, RMLI_DIAGNOSTIC_TARGET_ID],
): { targets: ForwardTargetMap; diagnostics: ForwardTargetDiagnostics } {
  const targets: ForwardTargetMap = {};
  for (const market of markets) targets[market] = computeOne(input, horizon, market);
  return {
    targets,
    diagnostics: {
      proxyUsed: input.ofzTrSource,
      carryIncluded: (input.cnyCarryIndex?.some((v) => v !== null && Number.isFinite(v)) ?? false),
    },
  };
}

/** Рынки Уровня 2 (диагностическая пара подключается отдельно). */
export const RMLI_TARGET_MARKET_IDS: readonly string[] = [
  "imoex_tr",
  "ofz_tr",
  "cny_rub",
  "xau_rub",
  "corp_credit",
  "money_market",
];

export const RMLI_ALL_HORIZONS: readonly RmliHorizonDays[] = RMLI_HORIZONS;

/**
 * Наивные каузальные бенчмарки. zeroExcess — константа 0 (эквивалент 100% ФДМ);
 * historicalMean — среднее y по завершённым к t окнам (s <= t − h);
 * trailingMomentum — прошлый реализованный y[t − h] со сжатием 0.5.
 */
export function computeBaselinePredictions(
  y: AlignedSeries,
  horizonDays: number,
): { zeroExcess: Array<number | null>; historicalMean: Array<number | null>; trailingMomentum: Array<number | null> } {
  const zeroExcess: Array<number | null> = [];
  const historicalMean: Array<number | null> = [];
  const trailingMomentum: Array<number | null> = [];
  let cumSum = 0;
  let cumCount = 0;
  const cumSums: number[] = [];
  const cumCounts: number[] = [];
  for (let t = 0; t < y.length; t += 1) {
    const v = y[t];
    if (v !== null && v !== undefined && Number.isFinite(v)) {
      cumSum += v;
      cumCount += 1;
    }
    cumSums.push(cumSum);
    cumCounts.push(cumCount);
  }
  for (let t = 0; t < y.length; t += 1) {
    const known = y[t];
    const past = t - horizonDays >= 0 ? y[t - horizonDays] : null;
    const knownFinite = known !== null && known !== undefined && Number.isFinite(known);
    zeroExcess.push(knownFinite ? 0 : null);
    // Каузально: среднее строго по окнам, завершившимся к t (s <= t − h).
    const bound = t - horizonDays;
    if (bound >= 0) {
      const sum = cumSums[bound]!;
      const count = cumCounts[bound]!;
      historicalMean.push(count > 0 ? sum / count : null);
    } else {
      historicalMean.push(null);
    }
    const pastOk = past !== null && past !== undefined && Number.isFinite(past);
    trailingMomentum.push(pastOk ? past! * TRAILING_MOMENTUM_SHRINK : null);
  }
  return { zeroExcess, historicalMean, trailingMomentum };
}
