/**
 * @fileoverview RVOL-апгрейд: адаптивные периоды базы по ТФ и display-only
 * live-оверлей объёма (без правок quote-merge и сервера). Чистые функции.
 */

import { bucketKey, type ChartTimeframe } from "./candles-aggregate";
import { RVOL_HIGH, RVOL_LOW, type VolumeProPoint } from "./indicators-pro";

/** Периоды Lag-1 базы RVOL по таймфреймам (D — обратная совместимость EOD-тестов). */
export const RVOL_PERIOD_BY_TF: Record<ChartTimeframe, number> = { D: 20, W: 13, M: 12, Y: 5 };

export function getRvolPeriodForTf(tf: ChartTimeframe): number {
  return RVOL_PERIOD_BY_TF[tf] ?? RVOL_PERIOD_BY_TF.D;
}

/** Live-котировка для display-only обновления последнего бара (не пишется в историю). */
export interface LiveVolumeOverride {
  /** Дата дневного живого бара "YYYY-MM-DD". */
  date: string;
  /** Дневной накопленный объём живого бара (если провайдер его отдал). */
  volume?: number;
  /** Направление бара для цвета столбца. */
  isUp: boolean;
}

function tierOf(rvol: number | null): VolumeProPoint["tier"] {
  if (rvol === null) return "normal";
  if (rvol >= RVOL_HIGH) return "high";
  if (rvol <= RVOL_LOW) return "low";
  return "normal";
}

function replaceLast(points: VolumeProPoint[], next: VolumeProPoint): VolumeProPoint[] {
  return [...points.slice(0, -1), next];
}

function lastKnownBase(points: readonly VolumeProPoint[]): number | null {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const base = points[i]!.base;
    if (base !== null && base > 0) return base;
  }
  return null;
}

export interface VolumeMissingStats { missing: number; total: number; ratio: number; }
export const VOLUME_MISSING_WARN_RATIO = 0.05;

/** Доля баров без данных об объёме (hasVolume === false) в ряду. */
export function volumeMissingStats(points: readonly VolumeProPoint[]): VolumeMissingStats {
  const total = points.length;
  let missing = 0;
  for (const p of points) if (p.hasVolume === false) missing += 1;
  return { missing, total, ratio: total > 0 ? missing / total : 0 };
}

/**
 * Display-only оверлей живого бара на точки volumePro.
 * D: liveVolume пересчитывает rvol/tier на той же Lag-1 base; без liveVolume —
 * только цвет isUp; пустой новый бар (volume=0) не добавляется.
 * W/M/Y: дневной liveVolume не подменяет агрегат периода — только isUp.
 */
export function applyLiveVolumeOverride(
  points: VolumeProPoint[],
  override: LiveVolumeOverride | null,
  tf: ChartTimeframe,
): VolumeProPoint[] {
  if (!override || points.length === 0) return points;
  const last = points[points.length - 1]!;
  if (tf === "D") {
    if (override.date < last.date) return points;
    const lv = override.volume;
    if (override.date > last.date) {
      if (lv === undefined || !Number.isFinite(lv) || lv <= 0) return points;
      const base = last.base !== null && last.base > 0 ? last.base : lastKnownBase(points);
      const rvol = base !== null && base > 0 ? lv / base : null;
      return [...points, {
        date: override.date, volume: lv, base, rvol, tier: tierOf(rvol),
        isUp: override.isUp, isCapped: false, hasVolume: true,
      }];
    }
    if (lv === undefined || !Number.isFinite(lv) || lv <= 0) {
      if (last.hasVolume === false) {
        if (last.isUp === override.isUp) return points;
        return replaceLast(points, { ...last, isUp: override.isUp });
      }
      if (last.volume <= 0) return points.slice(0, -1);
      if (last.isUp === override.isUp) return points;
      return replaceLast(points, { ...last, isUp: override.isUp });
    }
    const base = last.base !== null && last.base > 0 ? last.base : lastKnownBase(points);
    const rvol = base !== null && base > 0 ? lv / base : null;
    if (last.volume === lv && last.rvol === rvol && last.isUp === override.isUp && last.hasVolume !== false) return points;
    return replaceLast(points, { ...last, volume: lv, base, rvol, tier: tierOf(rvol), isUp: override.isUp, hasVolume: true });
  }
  const key = bucketKey(override.date, tf);
  if (key !== last.date || last.isUp === override.isUp) return points;
  return replaceLast(points, { ...last, isUp: override.isUp });
}

// ─── Этап B: pace-нормализация неполного бара ───────────────────────────────

const MSK_OFFSET_MIN = 180;
const SESSION_START_MIN = 600; // 10:00 MSK
const SESSION_END_MIN = 1140; // 19:00 MSK (торги до 18:59)
const SESSION_DURATION_MIN = 540;
const D_PACE_GUARD_MIN = 30; // 10:00–10:29 MSK — темп не проектируем
const MAX_PACE_MULT = 6.0;
const MIN_PACE_FRACTION = 1 / MAX_PACE_MULT;
const WEEK_TRADING_DAYS = 5;
const WEEK_GUARD_DAYS = 0.5;
const MONTH_GUARD_WEEKDAYS = 1;
const YEAR_GUARD_WEEKDAYS = 5;

export interface BarPace {
  isIncomplete: boolean;
  paceGuard: boolean;
  /** Доля истёкшего торгового времени (0..1); null у закрытого бара/guard. */
  elapsedFraction: number | null;
}

interface MskMoment { date: string; year: number; month: number; day: number; dow: number; minutes: number; }

function pad2(n: number): string { return String(n).padStart(2, "0"); }

function mskMoment(now: Date): MskMoment {
  const d = new Date(now.getTime() + MSK_OFFSET_MIN * 60_000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return {
    date: `${year}-${pad2(month)}-${pad2(day)}`, year, month, day, dow: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}

function isWeekday(year: number, month: number, day: number): boolean {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

function weekdaysInMonth(year: number, month: number): number {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let count = 0;
  for (let d = 1; d <= days; d += 1) if (isWeekday(year, month, d)) count += 1;
  return count;
}

function weekdaysBeforeInMonth(year: number, month: number, day: number): number {
  let count = 0;
  for (let d = 1; d < day; d += 1) if (isWeekday(year, month, d)) count += 1;
  return count;
}

function weekdaysInYear(year: number): number {
  let count = 0;
  for (let m = 1; m <= 12; m += 1) count += weekdaysInMonth(year, m);
  return count;
}

function weekdaysBeforeInYear(m: MskMoment): number {
  let count = 0;
  for (let month = 1; month < m.month; month += 1) count += weekdaysInMonth(m.year, month);
  return count + weekdaysBeforeInMonth(m.year, m.month, m.day);
}

const CLOSED_PACE: BarPace = { isIncomplete: false, paceGuard: false, elapsedFraction: null };

function incomplete(guard: boolean, fraction: number | null): BarPace {
  return { isIncomplete: true, paceGuard: guard, elapsedFraction: guard ? null : fraction };
}

// shortcut: праздники РФ не вычитаются из будних дней M/Y (погрешность ≤ 5%), часы MOEX 10:00–18:59 MSK применяются и к не-MOEX инструментам на D → docs/tech-debt.md
/** Доля истёкшего торгового времени последнего бара (MSK = UTC+3, без Intl). */
export function computeBarPace(tf: ChartTimeframe, lastDate: string, now: Date): BarPace {
  const m = mskMoment(now);
  const dayFrac = Math.min(1, Math.max(0, (m.minutes - SESSION_START_MIN) / SESSION_DURATION_MIN));
  if (tf === "D") {
    if (lastDate !== m.date || m.minutes >= SESSION_END_MIN) return CLOSED_PACE;
    const elapsedMin = m.minutes - SESSION_START_MIN;
    if (m.minutes < SESSION_START_MIN || elapsedMin < D_PACE_GUARD_MIN) return incomplete(true, null);
    return incomplete(false, elapsedMin / SESSION_DURATION_MIN);
  }
  if (tf === "W") {
    if (m.dow === 0 || m.dow === 6 || lastDate !== bucketKey(m.date, "W")
      || (m.dow === 5 && m.minutes >= SESSION_END_MIN)) return CLOSED_PACE;
    const elapsedDays = (m.dow - 1) + dayFrac;
    if (elapsedDays < WEEK_GUARD_DAYS) return incomplete(true, null);
    return incomplete(false, elapsedDays / WEEK_TRADING_DAYS);
  }
  if (tf === "M") {
    if (lastDate !== bucketKey(m.date, "M")) return CLOSED_PACE;
    const total = weekdaysInMonth(m.year, m.month);
    const elapsed = weekdaysBeforeInMonth(m.year, m.month, m.day) + (isWeekday(m.year, m.month, m.day) ? dayFrac : 0);
    if (elapsed >= total || total <= 0) return CLOSED_PACE;
    if (elapsed < MONTH_GUARD_WEEKDAYS) return incomplete(true, null);
    return incomplete(false, elapsed / total);
  }
  if (lastDate !== bucketKey(m.date, "Y")) return CLOSED_PACE;
  const total = weekdaysInYear(m.year);
  const elapsed = weekdaysBeforeInYear(m) + (isWeekday(m.year, m.month, m.day) ? dayFrac : 0);
  if (elapsed >= total || total <= 0) return CLOSED_PACE;
  if (elapsed < YEAR_GUARD_WEEKDAYS) return incomplete(true, null);
  return incomplete(false, elapsed / total);
}

/** Применяет pace к последнему бару: поля isIncomplete/paceRvol/paceGuard и tier без штрафа low. */
export function applyRvolPace(points: VolumeProPoint[], tf: ChartTimeframe, now: Date): VolumeProPoint[] {
  if (points.length === 0) return points;
  const pace = computeBarPace(tf, points[points.length - 1]!.date, now);
  return points.map((p, i, arr) => {
    if (i < arr.length - 1) return { ...p, isIncomplete: false, paceRvol: null, paceGuard: false };
    if (p.hasVolume === false) return { ...p, isIncomplete: false, paceRvol: null, paceGuard: false, tier: "normal" };
    if (!pace.isIncomplete) return { ...p, isIncomplete: false, paceRvol: null, paceGuard: false };
    if (pace.paceGuard) {
      const tier = p.rvol !== null && p.rvol >= RVOL_HIGH ? "high" : "normal";
      return { ...p, isIncomplete: true, paceGuard: true, paceRvol: null, tier };
    }
    const fraction = Math.max(pace.elapsedFraction ?? 0, MIN_PACE_FRACTION);
    const paceRvol = p.rvol !== null ? p.rvol / fraction : null;
    const effective = Math.max(p.rvol ?? 0, paceRvol ?? 0);
    const tier = effective >= RVOL_HIGH ? "high" : "normal";
    return { ...p, isIncomplete: true, paceGuard: false, paceRvol, tier };
  });
}

/** Эффективный RVOL для сигналов: raw → paceRvol → в guard только high, иначе null. */
export function effectiveRvol(point: VolumeProPoint | null | undefined): number | null {
  if (!point || point.hasVolume === false) return null;
  if (!point.isIncomplete) return point.rvol ?? null;
  if (point.paceRvol !== null && point.paceRvol !== undefined) return point.paceRvol;
  if (point.paceGuard) return (point.rvol ?? 0) >= RVOL_HIGH ? (point.rvol ?? null) : null;
  return point.rvol ?? null;
}
