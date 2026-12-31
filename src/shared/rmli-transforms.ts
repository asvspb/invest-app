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

function isNonDecreasingDates(axisDates: readonly string[]): boolean {
  for (let i = 1; i < axisDates.length; i += 1) {
    if (axisDates[i - 1]! > axisDates[i]!) return false;
  }
  return true;
}

/**
 * Приоритет best-наблюдения: максимум (obsDate, revisionSeq); при полном
 * равенстве — последняя по порядку вставки запись (как в эталонном скане).
 */
const bestVintageWins = (
  candidate: VintageObservation, candidateIdx: number,
  best: VintageObservation | null, bestIdx: number,
): boolean =>
  best === null || candidate.obsDate > best.obsDate
  || (candidate.obsDate === best.obsDate && candidate.revisionSeq > best.revisionSeq)
  || (candidate.obsDate === best.obsDate && candidate.revisionSeq === best.revisionSeq && candidateIdx > bestIdx);

/** Эталонный полный скан (fallback для немонотонной оси): O(|axis|·|obs|). */
export function projectVintageScan(
  observations: readonly VintageObservation[],
  axisDates: readonly string[],
  maxValidAgeDays: number,
  cutoffMode: VintageCutoffMode,
  ageBasis: VintageAgeBasis,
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

/** Дата, начиная с которой наблюдение видно (предикат видимости монотонен по tradeDate). */
function vintageVisibilityKey(obs: VintageObservation, cutoffMode: VintageCutoffMode): string {
  if (cutoffMode === "strictly_prior_day") return obs.availableAt.slice(0, 10);
  if (obs.availableAt.includes("T")) {
    const datePart = obs.availableAt.slice(0, 10);
    return obs.availableAt.slice(10) <= CLOSE_CUTOFF_TIME ? datePart : addDaysIsoLocal(datePart);
  }
  return obs.availableAt.slice(0, 10);
}

function addDaysIsoLocal(dateIso: string): string {
  return new Date(Date.parse(`${dateIso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/**
 * Требование №1 ТЗ: для каждой торговой даты оси выбрать последнюю опубликованную
 * ревизию (максимальный obsDate, при равенстве — максимальный revisionSeq),
 * видимую на момент отсечки; протухший по возрасту факт → null (без заполнения).
 * Монотонная ось идёт по двухкурсорному пути O(N + M) (P2-G1-1), немонотонная —
 * по эталонному полному скану; выходы совпадают поэлементно (GL-T12).
 */
export function projectVintageAsOf(
  observations: readonly VintageObservation[],
  axisDates: readonly string[],
  maxValidAgeDays: number,
  cutoffMode: VintageCutoffMode,
  ageBasis: VintageAgeBasis = "availableAt",
): Array<number | null> {
  if (!isNonDecreasingDates(axisDates)) {
    return projectVintageScan(observations, axisDates, maxValidAgeDays, cutoffMode, ageBasis);
  }
  const valid = observations
    .map((obs, idx) => ({ obs, idx }))
    .filter(({ obs }) => obs.value !== null && Number.isFinite(obs.value));
  // Ключи видимости предвычисляются один раз (O(M)) — компаратор не пересчитывает
  // строки M·log M раз; cutoffIso строки склеиваются один раз на дату оси.
  const keyed = valid.map(({ obs, idx }) => ({ obs, idx, key: vintageVisibilityKey(obs, cutoffMode) }));
  const sortedByVis = keyed.sort((a, b) => a.key.localeCompare(b.key));
  const cutoffSuffix = cutoffMode === "strictly_prior_day" ? "T00:00:00+03:00" : CLOSE_CUTOFF_TIME;
  let cursor = 0;
  let best: VintageObservation | null = null;
  let bestIdx = -1;
  return axisDates.map((tradeDate) => {
    const cutoffIso = tradeDate + cutoffSuffix;
    while (cursor < sortedByVis.length) {
      const { obs, idx } = sortedByVis[cursor]!;
      if (!isVisibleAt(obs, cutoffIso, cutoffMode)) break;
      if (bestVintageWins(obs, idx, best, bestIdx)) {
        best = obs;
        bestIdx = idx;
      }
      cursor += 1;
    }
    if (best === null) return null;
    const basisDate = ageBasis === "availableAt" ? best.availableAt.slice(0, 10) : best.obsDate;
    if (diffCalendarDays(tradeDate, basisDate) > maxValidAgeDays) return null;
    return best.value;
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

/** Вставка в отсортированный массив O(W) — SSOT для annotateGliCausal. */
export function insertSortedArr(arr: number[], v: number): void {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  arr.splice(lo, 0, v);
}

function removeOneSorted(arr: number[], v: number): void {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  if (arr[lo] === v) arr.splice(lo, 1);
}

/**
 * Каузальный робастный Z-score: окно только прошлого/текущего, MAD с fallback
 * на IQR, клип ±3.5; на плато (MAD = 0 и IQR = 0) — строго 0, без NaN/Infinity.
 * Отсортированное окно поддерживается инкрементально (вставка/удаление O(W)),
 * семантика идентична наивному пересбору+сортировке на каждой точке (GL-тесты).
 */
export function computeCausalRobustZ(
  values: ReadonlyArray<number | null>,
  windowSize = ROBUST_Z_WINDOW,
  minObs = ROBUST_Z_MIN_OBS,
): Array<number | null> {
  const out: Array<number | null> = new Array<number | null>(values.length).fill(null);
  const sortedWindow: number[] = [];
  for (let t = 0; t < values.length; t += 1) {
    const current = values[t];
    if (current !== null && current !== undefined && Number.isFinite(current)) {
      insertSortedArr(sortedWindow, current);
    }
    const outgoing = t - windowSize;
    if (outgoing >= 0) {
      const u = values[outgoing];
      if (u !== null && u !== undefined && Number.isFinite(u)) removeOneSorted(sortedWindow, u);
    }
    if (current === null || current === undefined || !Number.isFinite(current)) continue;
    if (sortedWindow.length < minObs) continue;
    const med = medianOf(sortedWindow);
    const scale = robustScale(sortedWindow, med);
    if (scale === null) {
      out[t] = 0;
      continue;
    }
    const z = (current - med) / scale;
    out[t] = Math.max(-ROBUST_Z_CLIP, Math.min(ROBUST_Z_CLIP, z));
  }
  return out;
}
