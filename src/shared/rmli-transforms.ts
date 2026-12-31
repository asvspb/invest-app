/**
 * @fileoverview RMLI Этап R1A: строгие Point-in-Time проекции винтажей,
 * стационарные трансформации I(0) и каузальная робастная MAD-нормализация.
 * Инвариант: 0 look-ahead bias, никакого forward-fill протухших данных.
 */

import {
  CENSORED_BREAK_END,
  CENSORED_BREAK_START,
  type VintageObservation,
} from "./rmli-types";

const DAY_MS = 86_400_000;
/** Вечерняя отсечка релизов, учитываемых в тот же торговый день (MSK). */
export const CLOSE_CUTOFF_TIME = "T18:50:00+03:00";

export type VintageCutoffMode = "close_same_day" | "strictly_prior_day";
export type VintageAgeBasis = "availableAt" | "obsDate";

export function diffCalendarDays(later: string, earlier: string): number {
  return Math.round((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / DAY_MS);
}

function isVisibleAt(obs: VintageObservation, cutoffIso: string, mode: VintageCutoffMode): boolean {
  const availDay = obs.availableAt.slice(0, 10);
  if (mode === "strictly_prior_day") return availDay < cutoffIso.slice(0, 10);
  // close_same_day: полные ISO-timestamp сравниваются строково с d+T18:50 MSK;
  // чисто дневные записи (без времени) — по дате <= d.
  const hasTime = obs.availableAt.includes("T");
  return hasTime ? obs.availableAt <= cutoffIso : availDay <= cutoffIso.slice(0, 10);
}

/**
 * Требование №1 ТЗ: для каждой торговой даты оси выбрать последнюю опубликованную
 * ревизию (максимальный obsDate, при равенстве — максимальный revisionSeq),
 * видимую на момент отсечки; протухший по возрасту факт → null (без заполнения).
 */
export function projectVintageAsOf(
  observations: readonly VintageObservation[],
  axisDates: readonly string[],
  maxValidAgeDays: number,
  cutoffMode: VintageCutoffMode,
  ageBasis: VintageAgeBasis = "availableAt",
): Array<number | null> {
  const sorted = [...observations].sort(
    (a, b) => a.obsDate.localeCompare(b.obsDate) || a.revisionSeq - b.revisionSeq,
  );
  return axisDates.map((tradeDate) => {
    const cutoffIso = tradeDate + (cutoffMode === "strictly_prior_day" ? "T00:00:00+03:00" : CLOSE_CUTOFF_TIME);
    let chosen: VintageObservation | null = null;
    for (const obs of sorted) {
      if (!isVisibleAt(obs, cutoffIso, cutoffMode)) continue;
      if (obs.value === null || !Number.isFinite(obs.value)) continue;
      chosen = obs; // sorted ascending: последний присвоенный — максимум obsDate/revSeq
    }
    if (chosen === null) return null;
    const basisDate = ageBasis === "availableAt" ? chosen.availableAt.slice(0, 10) : chosen.obsDate;
    if (diffCalendarDays(tradeDate, basisDate) > maxValidAgeDays) return null;
    return chosen.value;
  });
}

/**
 * Ежедневный as-of join ряда без ревизий (кэш-таблицы ЦБ/MOEX): на дату d
 * видно значение последнего obsDate строго раньше d (strictly_prior_day)
 * или не позже d (close_same_day).
 */
export function projectDailyAsOf(
  obsByDate: ReadonlyMap<string, number>,
  axisDates: readonly string[],
  cutoffMode: "strictly_prior_day" | "close_same_day",
  maxValidAgeDays?: number,
): Array<number | null> {
  const dates = [...obsByDate.keys()].sort();
  let cursor = 0;
  let lastValue: number | null = null;
  let lastObsDate: string | null = null;
  return axisDates.map((tradeDate) => {
    const bound = tradeDate;
    while (cursor < dates.length) {
      const obsDate = dates[cursor]!;
      const visible = cutoffMode === "strictly_prior_day" ? obsDate < bound : obsDate <= bound;
      if (!visible) break;
      lastValue = obsByDate.get(obsDate) ?? null;
      lastObsDate = obsDate;
      cursor += 1;
    }
    if (
      maxValidAgeDays !== undefined && maxValidAgeDays > 0
      && lastObsDate !== null
      && diffCalendarDays(tradeDate, lastObsDate) > maxValidAgeDays
    ) {
      return null;
    }
    return lastValue;
  });
}

const TRANSFORM_LAG: Readonly<Record<string, number>> = {
  diff_21d: 21,
  diff_63d: 63,
  log_ret_21d: 21,
  log_ret_63d: 63,
};

function isCensoredBreakDate(date: string): boolean {
  return date >= CENSORED_BREAK_START && date <= CENSORED_BREAK_END;
}

/** Каузальная трансформация I(0): level / diff / log-return по оси торговых дат. */
export function applyStationaryTransform(
  values: ReadonlyArray<number | null>,
  kind: "level" | "diff_21d" | "diff_63d" | "log_ret_21d" | "log_ret_63d",
  axisDates: readonly string[],
  censorBreak2022 = true,
): Array<number | null> {
  const lag = TRANSFORM_LAG[kind] ?? 0;
  return values.map((v, t) => {
    if (v === null || !Number.isFinite(v)) return null;
    if (censorBreak2022 && axisDates[t] !== undefined && isCensoredBreakDate(axisDates[t]!)) return null;
    if (lag === 0) return v;
    const past = values[t - lag];
    if (past === null || past === undefined || !Number.isFinite(past)) return null;
    if (kind.startsWith("log_ret")) {
      return past > 0 && v > 0 ? Math.log(v / past) : null;
    }
    return v - past;
  });
}

export const ROBUST_Z_WINDOW = 504;
export const ROBUST_Z_MIN_OBS = 126;
export const MAD_NORMAL_SCALE = 1.4826;
export const ROBUST_Z_CLIP = 3.5;
export const MAD_EPS = 1e-9;
const IQR_NORMAL_SCALE = 1.349;

function medianOf(sorted: readonly number[]): number {
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function percentileOf(sorted: readonly number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Возвращает σ-эквивалент масштаба: MAD-ветка нормируется 1.4826, IQR-ветка уже /(Q75−Q25 → 1.349). */
function robustScale(windowSorted: readonly number[], med: number): number | null {
  const absDev = windowSorted.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
  const mad = medianOf(absDev);
  if (mad > MAD_EPS) return mad * MAD_NORMAL_SCALE;
  const q25 = percentileOf(windowSorted, 0.25);
  const q75 = percentileOf(windowSorted, 0.75);
  const iqrScale = (q75 - q25) / IQR_NORMAL_SCALE;
  return iqrScale > MAD_EPS ? iqrScale : null;
}

/**
 * Каузальный робастный Z-score: окно только прошлого/текущего, MAD с fallback
 * на IQR, клип ±3.5; на плато (MAD = 0 и IQR = 0) — строго 0, без NaN/Infinity.
 */
export function computeCausalRobustZ(
  values: ReadonlyArray<number | null>,
  windowSize = ROBUST_Z_WINDOW,
  minObs = ROBUST_Z_MIN_OBS,
): Array<number | null> {
  return values.map((current, t) => {
    if (current === null || !Number.isFinite(current)) return null;
    const from = Math.max(0, t - windowSize + 1);
    const window: number[] = [];
    for (let s = from; s <= t; s += 1) {
      const v = values[s];
      if (v !== null && v !== undefined && Number.isFinite(v)) window.push(v);
    }
    if (window.length < minObs) return null;
    const sorted = [...window].sort((a, b) => a - b);
    const med = medianOf(sorted);
    const scale = robustScale(sorted, med);
    if (scale === null) return 0;
    const z = (current - med) / scale;
    return Math.max(-ROBUST_Z_CLIP, Math.min(ROBUST_Z_CLIP, z));
  });
}
