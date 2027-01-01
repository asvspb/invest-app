/**
 * @fileoverview Математика стадии «Цикла КС»: санитизация рядов, уровень к MA200,
 * каузальный OLS-наклон, робастный порог MAD60 и стейт-машина подтверждения наклона
 * (гистерезис Шмитта + подтверждение M баров). Чистые функции, без DOM.
 */

import {
  type KsCycleConfig, type KsCycleDailyBar, type KsCycleDir, type KsCycleStageSpec, type KsCycleStageState,
} from "./ks-cycle-types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;
const SLOPE_ZERO_EPS = 1e-12;
/** Коэффициент робастной оценки σ по MAD (нормальное распределение). */
const MAD_SIGMA = 1.4826;
/** Порог доли пика импульса, ниже которого импульс считается затухающим. */
const DECEL_PEAK_RATIO = 0.70;
/** Порог замедления как доля thetaEnter. */
const DECEL_ACCEL_RATIO = 0.35;
/** Доля stageScore для фазы holding. */
const HOLDING_SCORE = 0.35;
/** Нормировка magnitude наклона: |s| / (RAW_MAG_NORM · thetaEnter). */
export const RAW_MAG_NORM = 2;
/** rawMag: floor клампа |s|/(2·thetaEnter) (0.5) и ceiling (1.0). */
export const RAW_MAG_FLOOR = 0.5;
export const RAW_MAG_CEIL = 1.0;
/** Бонус magnitude за выход уровня на сторону тренда (confirmed_trend). */
export const CONFIRMED_TREND_BONUS = 0.15;
/** Множитель затухающего импульса (decelerating). */
export const FADING_MULT = 0.80;

/** Санитизация: валидная ISO-дата + конечный close (для rgbi — строго > 0), сортировка, дедуп (последний). */
export function sanitizeCycleBars(bars: readonly KsCycleDailyBar[], positiveOnly: boolean): KsCycleDailyBar[] {
  const valid = bars.filter((b) => ISO_DATE.test(b.date) && Number.isFinite(b.close) && (!positiveOnly || b.close > 0));
  const sorted = [...valid].sort((a, b) => a.date.localeCompare(b.date));
  const out: KsCycleDailyBar[] = [];
  for (const bar of sorted) {
    const last = out.at(-1);
    if (last && last.date === bar.date) out[out.length - 1] = bar; // дедуп: остаётся последняя запись
    else out.push(bar);
  }
  return out;
}

/** Календарный лаг (дней) между датами. */
export function calendarLagDays(fromDate: string, toDate: string): number {
  return (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / MS_PER_DAY;
}

/** Медиана (среднее двух средних при чётной длине) — детерминированная. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

interface StageInternal {
  u: number[]; ma200: Array<number | null>; levelDev: Array<number | null>;
  levelEasing: Array<number | null>; levelDir: KsCycleDir[];
  slope: Array<number | null>; thetaEnter: Array<number | null>;
}

/** Рабочий ряд в оси смягчения, уровень к MA200 (O(n) скользящая сумма по close). */
function computeLevel(spec: KsCycleStageSpec, bars: readonly KsCycleDailyBar[], cfg: KsCycleConfig): StageInternal {
  const u: number[] = [];
  const ma200: Array<number | null> = [];
  const levelDev: Array<number | null> = [];
  const levelEasing: Array<number | null> = [];
  const levelDir: KsCycleDir[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const close = bars[i]!.close;
    sum += close;
    if (i >= cfg.maPeriod) sum -= bars[i - cfg.maPeriod]!.close;
    u.push(spec.logScale ? spec.easingSign * 100 * Math.log(close) : spec.easingSign * close);
    if (i >= cfg.maPeriod - 1) {
      const ma = sum / cfg.maPeriod;
      const dev = spec.logScale ? (close / ma - 1) * 100 : close - ma;
      const easing = spec.easingSign * dev;
      const dir: KsCycleDir = easing > spec.levelDeadband ? 1 : easing < -spec.levelDeadband ? -1 : 0;
      ma200.push(ma); levelDev.push(dev); levelEasing.push(easing); levelDir.push(dir);
    } else {
      ma200.push(null); levelDev.push(null); levelEasing.push(null); levelDir.push(0);
    }
  }
  return { u, ma200, levelDev, levelEasing, levelDir, slope: [], thetaEnter: [] };
}

/** Каузальный OLS-наклон за окно (×(N−1)) и адаптивный порог MAD60. */
function computeSlopeThreshold(st: StageInternal, spec: KsCycleStageSpec, cfg: KsCycleConfig): void {
  const { slopeWindow, noiseWindow, noiseMult } = cfg;
  const slopeEnterFloor = spec.slopeEnterFloor;
  const meanX = (slopeWindow - 1) / 2;
  const sxx = slopeWindow * (slopeWindow * slopeWindow - 1) / 12; // Σ(j − meanX)²
  for (let i = 0; i < st.u.length; i += 1) {
    if (i >= slopeWindow - 1) {
      let sum = 0;
      for (let j = 0; j < slopeWindow; j += 1) sum += (j - meanX) * st.u[i - slopeWindow + 1 + j]!;
      const daily = sum / sxx;
      st.slope.push(Math.abs(daily) < SLOPE_ZERO_EPS ? 0 : daily * (slopeWindow - 1));
    } else st.slope.push(null);
    // Робастный порог: MAD дневных приращений за окно noiseWindow (>= slopeWindow точек).
    if (i >= slopeWindow) {
      const from = Math.max(1, i - noiseWindow + 1);
      const winDu: number[] = [];
      for (let j = from; j <= i; j += 1) winDu.push(st.u[j]! - st.u[j - 1]!);
      const med = median(winDu);
      const sigmaDay = winDu.length >= slopeWindow ? MAD_SIGMA * median(winDu.map((d) => Math.abs(d - med))) : 0;
      const pushed = Math.max(slopeEnterFloor, noiseMult * sigmaDay * Math.sqrt(slopeWindow));
      st.thetaEnter.push(pushed);
    } else st.thetaEnter.push(null);
  }
}

/** Кандидат направления по гистерезису Шмитта: подтверждённый вход через thetaIn, выход через thetaOut. */
function candidateDir(confirmed: KsCycleDir, s: number, thIn: number, thOut: number): KsCycleDir {
  if (confirmed === 1) return s <= -thIn ? -1 : s >= thOut ? 1 : 0;
  if (confirmed === -1) return s >= thIn ? 1 : s <= -thOut ? -1 : 0;
  return s >= thIn ? 1 : s <= -thIn ? -1 : 0;
}

interface StageMachine {
  confirmedDir: KsCycleDir; lastNonZeroDir: KsCycleDir; pendingCandidate: KsCycleDir;
  pendingCount: number; peakAbs: number; turnBarIdx: number; turnDir: KsCycleDir;
}

/** Один шаг стейт-машины подтверждения на баре i (ТЗ §2.3 п.5). */
function stepMachine(m: StageMachine, st: StageInternal, i: number, cfg: KsCycleConfig, s: number, thIn: number, thOut: number): void {
  const cand = candidateDir(m.confirmedDir, s, thIn, thOut);
  if (cand === m.confirmedDir) {
    m.pendingCandidate = cand; m.pendingCount = 0;
    // Пик импульса растёт только от наклона в сторону тренда (TD-78 #6): встречный
    // откат во время подтверждённого направления не раздувает peakAbs.
    if (m.confirmedDir !== 0 && Math.sign(s) === m.confirmedDir) m.peakAbs = Math.max(m.peakAbs, Math.abs(s));
    return;
  }
  m.pendingCount = cand === m.pendingCandidate ? m.pendingCount + 1 : 1;
  m.pendingCandidate = cand;
  if (m.pendingCount < cfg.confirmBars) return;
  m.confirmedDir = cand;
  m.pendingCount = 0;
  if (cand !== 0) {
    const from = Math.max(0, i - cfg.extremumWindow + 1);
    let minU = Infinity, maxU = -Infinity;
    for (let j = from; j <= i; j += 1) { minU = Math.min(minU, st.u[j]!); maxU = Math.max(maxU, st.u[j]!); }
    const flippedSign = m.lastNonZeroDir === -cand;
    const reboundOk = cand === 1 ? st.u[i]! - minU >= thIn : maxU - st.u[i]! >= thIn;
    const oppositeMa = st.ma200[i] !== null && st.levelDir[i] === -cand;
    if (flippedSign || (oppositeMa && reboundOk) || (m.lastNonZeroDir === 0 && reboundOk)) {
      m.turnBarIdx = i; m.turnDir = cand;
    }
    m.lastNonZeroDir = cand;      // сохраняется через паузы confirmedDir === 0
    m.peakAbs = Math.abs(s);      // сброс пика строго на старте нового импульса
  } else {
    m.peakAbs = 0;
  }
}

/** Пустое состояние стадии (stale / нет наблюдения). */
export function emptyStageState(key: KsCycleStageSpec["key"], order: 1 | 2 | 3): KsCycleStageState {
  return {
    key, order, obsDate: null, lagDays: null, rawValue: null, ma200: null, levelDev: null,
    levelEasing: null, levelDir: 0, slope20: null, thresholdEnter: null, confirmedDir: 0,
    vote: 0, stageScore: 0, phase: "stale", isTurn: false, isEarlyBeforeMa200: false, decelerating: false,
  };
}

/** Голос, фаза и stageScore бара (ТЗ §2.3 п.6–7). rawClose = bars[i].close (TD-78 #1). */
function finalizeBar(
  st: StageInternal, spec: KsCycleStageSpec, cfg: KsCycleConfig, i: number, m: StageMachine, rawClose: number,
): KsCycleStageState {
  const s = st.slope[i]!;
  const thIn = st.thetaEnter[i]!;
  const thOut = cfg.hysteresisExitRatio * thIn;
  const levelDir = st.levelDir[i]!;
  const oppositeMaNow = st.ma200[i] !== null && levelDir === -m.confirmedDir;
  const barsSinceTurn = m.turnBarIdx >= 0 ? i - m.turnBarIdx : Infinity;
  const isTurn = m.confirmedDir !== 0 && m.turnDir === m.confirmedDir
    && (barsSinceTurn <= cfg.turnFreshBars || (oppositeMaNow && barsSinceTurn <= Math.floor(cfg.maPeriod / 2)));
  const accel = i >= cfg.accelLag && st.slope[i - cfg.accelLag] !== null ? s - st.slope[i - cfg.accelLag]! : null;
  const dirSlope = m.confirmedDir * s;
  const dirAccel = accel === null ? null : m.confirmedDir * accel;
  const decelerating = m.confirmedDir !== 0 && dirAccel !== null
    && dirAccel < -DECEL_ACCEL_RATIO * thIn
    && dirSlope > 0 && dirSlope < DECEL_PEAK_RATIO * m.peakAbs;
  let vote: KsCycleDir = 0;
  let phase: KsCycleStageState["phase"] = "neutral";
  let stageScore = 0;
  if (m.confirmedDir !== 0) {
    vote = m.confirmedDir;
    phase = levelDir === m.confirmedDir ? "confirmed_trend" : "early_turn";
    const rawMag = Math.min(RAW_MAG_CEIL, Math.max(RAW_MAG_FLOOR, Math.abs(s) / (RAW_MAG_NORM * thIn)))
      + (levelDir === m.confirmedDir ? CONFIRMED_TREND_BONUS : 0);
    const damped = rawMag * (decelerating ? FADING_MULT : 1.0);
    stageScore = m.confirmedDir * Math.min(1, Math.max(0, damped));
  } else if (levelDir !== 0 && m.lastNonZeroDir === levelDir && s * levelDir >= -thOut) {
    vote = levelDir;
    phase = "holding";
    stageScore = levelDir * HOLDING_SCORE;
  }
  return {
    key: spec.key, order: spec.order, obsDate: null, lagDays: null,
    rawValue: rawClose, ma200: st.ma200[i] ?? null, levelDev: st.levelDev[i] ?? null, levelEasing: st.levelEasing[i] ?? null,
    levelDir, slope20: st.slope[i] ?? null, thresholdEnter: st.thetaEnter[i] ?? null,
    confirmedDir: m.confirmedDir, vote, stageScore, phase, isTurn,
    isEarlyBeforeMa200: isTurn && oppositeMaNow, decelerating,
  };
}

/**
 * Полный расчёт стадии на её собственной санитизированной сетке: массив состояний
 * той же длины, что bars (obsDate заполняется проекцией в ks-cycle-indicator).
 */
export function computeStageSeries(spec: KsCycleStageSpec, bars: readonly KsCycleDailyBar[], cfg: KsCycleConfig): KsCycleStageState[] {
  const st = computeLevel(spec, bars, cfg);
  computeSlopeThreshold(st, spec, cfg);
  const machine: StageMachine = {
    confirmedDir: 0, lastNonZeroDir: 0, pendingCandidate: 0, pendingCount: 0, peakAbs: 0, turnBarIdx: -1, turnDir: 0,
  };
  const out: KsCycleStageState[] = [];
  for (let i = 0; i < bars.length; i += 1) {
    if (i < cfg.minBarsSlope - 1) {
      out.push({
        key: spec.key, order: spec.order, obsDate: null, lagDays: null, rawValue: bars[i]!.close,
        ma200: st.ma200[i] ?? null, levelDev: st.levelDev[i] ?? null, levelEasing: st.levelEasing[i] ?? null, levelDir: st.levelDir[i]!,
        slope20: null, thresholdEnter: null, confirmedDir: 0, vote: 0, stageScore: 0, phase: "warmup",
        isTurn: false, isEarlyBeforeMa200: false, decelerating: false,
      });
      continue;
    }
    stepMachine(machine, st, i, cfg, st.slope[i]!, st.thetaEnter[i]!, cfg.hysteresisExitRatio * st.thetaEnter[i]!);
    out.push(finalizeBar(st, spec, cfg, i, machine, bars[i]!.close));
  }
  return out;
}

/**
 * Каузальный as-of бар KEYRATE на дату d: последний с obsDate <= d (при
 * causalOffsetDays = 0) / строго < d (при 1) и календарным лагом ≤ maxLagDays.
 */
export function keyRateBarAsOf(
  bars: readonly KsCycleDailyBar[], date: string, causalOffsetDays: 0 | 1, maxLagDays: number,
): KsCycleDailyBar | null {
  let found: KsCycleDailyBar | null = null;
  for (const bar of bars) {
    if (causalOffsetDays === 0 ? bar.date > date : bar.date >= date) break;
    found = bar;
  }
  if (found === null || calendarLagDays(found.date, date) > maxLagDays) return null;
  return found;
}

/**
 * Каузальная проекция состояний стадии на мастер-ось дат (as-of: obsDate <= d при
 * causalOffsetDays = 0, строго < d при 1; лаг > maxAlignLagDays → stale).
 */
export function projectStageToDates(
  spec: KsCycleStageSpec, states: readonly KsCycleStageState[], bars: readonly KsCycleDailyBar[],
  masterDates: readonly string[], cfg: KsCycleConfig,
): KsCycleStageState[] {
  const out: KsCycleStageState[] = [];
  let j = -1;
  for (const date of masterDates) {
    while (j + 1 < bars.length && (cfg.causalOffsetDays === 0 ? bars[j + 1]!.date <= date : bars[j + 1]!.date < date)) j += 1;
    if (j < 0) { out.push(emptyStageState(spec.key, spec.order)); continue; }
    const lag = calendarLagDays(bars[j]!.date, date);
    const src = states[j]!;
    if (lag > cfg.maxAlignLagDays) {
      const staleState = emptyStageState(spec.key, spec.order);
      staleState.obsDate = bars[j]!.date;
      staleState.lagDays = lag;
      out.push(staleState);
      continue;
    }
    out.push({ ...src, obsDate: bars[j]!.date, lagDays: lag });
  }
  return out;
}
