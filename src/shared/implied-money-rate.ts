/**
 * @fileoverview Implied money-market rate из кривой ОФЗ (КБД ЦБ):
 * implied(N) = YTM(RU0N) − termPremium(N). Доходность N-летней ОФЗ — средняя
 * ожидаемая ставка денежного рынка плюс премия за срок; вычитая константную
 * премию, получаем зеркало кривой (не прогноз). Недельная динамика — против
 * опорной точки «неделю назад» (7 кал. дней, кап давности 21 день).
 */

/** Горизонты КБД (лет) — совпадают с тикерами RU01Y…RU10Y. */
export const IMPLIED_TENORS: readonly number[] = [1, 2, 3, 5, 10];
export const WEEK_LOOKBACK_DAYS = 7;
export const MAX_WEEK_LAG_DAYS = 21;

/** Оценка премии за срок по горизонту, п.п. (только для отображения/расчёта). */
export const TERM_PREMIUM_PP: Readonly<Record<number, number>> = { 1: 0.2, 2: 0.4, 3: 0.75, 5: 0.75, 10: 1.0 };

export interface ImpliedMoneyRateRow {
  tenorYears: number;
  /** Доходность ОФЗ (КБД), % годовых; null — нет данных. */
  ytmPercent: number | null;
  /** Оценка премии за срок, п.п. */
  premiumPp: number;
  /** Implied-ставка денежного рынка, % годовых; null — нет данных. */
  impliedPercent: number | null;
}

export interface DailyYieldPoint {
  /** ISO-дата YYYY-MM-DD. */
  readonly date: string;
  /** Доходность ОФЗ, % годовых. */
  readonly ytm: number;
}

export interface ImpliedMoneyRateRowWithDelta extends ImpliedMoneyRateRow {
  prevDate: string | null;
  prevImpliedPercent: number | null;
  /** round2(implied − prevImplied), п.п. */
  deltaWeekPp: number | null;
  /** round2((implied / prevImplied − 1) × 100), %; null при prevImplied ≤ 0. */
  deltaWeekPct: number | null;
}

/** Ответ GET /api/money-market/implied. */
export interface MoneyMarketPayload {
  asOf: string | null;
  prevAsOf: string | null;
  items: ImpliedMoneyRateRowWithDelta[];
}

export type DailyYieldPointMap = Readonly<Record<number, DailyYieldPoint | null | undefined>>;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;
function parseIsoDateUtc(date: string): number | null {
  if (!ISO_DATE_RE.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  return y === undefined || m === undefined || d === undefined ? null : Date.UTC(y, m - 1, d);
}
function isoFromUtcMs(ms: number): string {
  const d = new Date(ms);
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}-${m}-${day}`;
}
function shiftIsoDateUtc(date: string, deltaDays: number): string | null {
  const ms = parseIsoDateUtc(date);
  return ms === null ? null : isoFromUtcMs(ms + deltaDays * MS_PER_DAY);
}
export function diffIsoDaysUtc(later: string, earlier: string): number | null {
  const a = parseIsoDateUtc(later);
  const b = parseIsoDateUtc(earlier);
  return a === null || b === null ? null : Math.round((a - b) / MS_PER_DAY);
}
const round2 = (value: number): number => Number(value.toFixed(2));
const normalizeZero = (value: number): number => (value === 0 ? 0 : value);

/** Последняя точка не позже (currentDate − 7 кал. дней), давностью не более 21 дня. */
export function pickWeekBasePoint(points: readonly DailyYieldPoint[], currentDate: string): DailyYieldPoint | null {
  const target = shiftIsoDateUtc(currentDate, -WEEK_LOOKBACK_DAYS);
  if (target === null) return null;
  const valid = points
    .filter((p) => parseIsoDateUtc(p.date) !== null && Number.isFinite(p.ytm))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  for (let i = valid.length - 1; i >= 0; i -= 1) {
    const point = valid[i]!;
    if (point.date > target || point.date >= currentDate) continue;
    const lag = diffIsoDaysUtc(currentDate, point.date);
    return lag === null || lag > MAX_WEEK_LAG_DAYS ? null : point;
  }
  return null;
}

/** Собирает строки implied-ставки по горизонтам; округление до 0,01 п.п. */
export function computeImpliedMoneyRates(
  ytmByTenor: Readonly<Record<number, number | null | undefined>>,
): ImpliedMoneyRateRow[] {
  return IMPLIED_TENORS.map((tenorYears) => {
    const ytmRaw = ytmByTenor[tenorYears];
    const premiumPp = TERM_PREMIUM_PP[tenorYears] ?? 0;
    const ytmPercent = typeof ytmRaw === "number" && Number.isFinite(ytmRaw) ? ytmRaw : null;
    const impliedPercent = ytmPercent === null ? null : Number((ytmPercent - premiumPp).toFixed(2));
    return { tenorYears, ytmPercent, premiumPp, impliedPercent };
  });
}
function validPointOf(map: DailyYieldPointMap, tenorYears: number): DailyYieldPoint | null {
  const point = map[tenorYears];
  if (!point || !Number.isFinite(point.ytm) || parseIsoDateUtc(point.date) === null) return null;
  return point;
}

/** Строки implied-ставки + недельная дельта от опорных точек (та же премия за срок). */
export function computeImpliedMoneyRatesWithDelta(
  currentByTenor: DailyYieldPointMap,
  prevByTenor: DailyYieldPointMap,
): ImpliedMoneyRateRowWithDelta[] {
  const currentYtm: Record<number, number | null> = {};
  const prevYtm: Record<number, number | null> = {};
  for (const tenor of IMPLIED_TENORS) {
    currentYtm[tenor] = validPointOf(currentByTenor, tenor)?.ytm ?? null;
    prevYtm[tenor] = validPointOf(prevByTenor, tenor)?.ytm ?? null;
  }
  const prevImpliedByTenor = new Map(
    computeImpliedMoneyRates(prevYtm).map((row) => [row.tenorYears, row.impliedPercent]),
  );
  return computeImpliedMoneyRates(currentYtm).map((row) => {
    const prevPoint = validPointOf(prevByTenor, row.tenorYears);
    const prevImplied = prevImpliedByTenor.get(row.tenorYears) ?? null;
    const hasBoth = row.impliedPercent !== null && prevImplied !== null;
    const deltaWeekPp = hasBoth ? normalizeZero(round2(row.impliedPercent! - prevImplied)) : null;
    const deltaWeekPct = hasBoth && prevImplied > 0
      ? normalizeZero(round2((row.impliedPercent! / prevImplied - 1) * 100))
      : null;
    return {
      ...row,
      prevDate: prevPoint?.date ?? null,
      prevImpliedPercent: prevImplied,
      deltaWeekPp,
      deltaWeekPct,
    };
  });
}

export type ImpliedDeltaUnit = "pp" | "pct";
/** Формат дельты: «+0.35 п.п.» / «−1.18 %» / «0.00 %» / «—» (без двойного минуса). */
export function formatImpliedWeekDelta(value: number | null | undefined, unit: ImpliedDeltaUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const rounded = normalizeZero(round2(value));
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
  const suffix = unit === "pp" ? " п.п." : " %";
  return `${sign}${Math.abs(rounded).toFixed(2)}${suffix}`;
}
export function impliedDeltaClass(value: number | null | undefined): "num-pos" | "num-neg" | "" {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  const rounded = normalizeZero(round2(value));
  if (rounded > 0) return "num-pos";
  if (rounded < 0) return "num-neg";
  return "";
}
