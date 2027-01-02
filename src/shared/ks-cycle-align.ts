/**
 * @fileoverview Выравнивание «Цикла КС» на бары графика, точечный lookup, фильтрация
 * insufficient_data (P2-A), выбор точки на кроссхейре без .filter() (P2-B) и время
 * live-бара по бакету ТФ (TD-78 #5). Живой бар (evaluateKsCycleLiveBar) — в
 * ks-cycle-indicator.ts (рядом с computeKsCycleSeries, без цикла импорта).
 * Чистые функции, без DOM.
 */

import { bucketKey, type ChartTimeframe } from "./candles-aggregate";
import { KS_CYCLE_DEFAULTS, type KsCyclePoint, type KsCycleStageKey } from "./ks-cycle-types";

const MS_PER_DAY = 86_400_000;

/** Палитра баров гистограммы (токены темы резолвятся на стороне приложения). */
export interface KsCycleBarPalette {
  muted: string;
  warning: string;
  easing: [string, string, string];
  tightening: [string, string, string];
  divergence: string;
}

/** Каузальный as-of по дневным точкам с проверкой лага. */
function alignDaily(assetCandles: ReadonlyArray<{ date: string }>, points: readonly KsCyclePoint[], maxLagDays: number): Array<KsCyclePoint | null> {
  const out: Array<KsCyclePoint | null> = [];
  let j = -1;
  for (const candle of assetCandles) {
    while (j + 1 < points.length && points[j + 1]!.date <= candle.date) j += 1;
    const src = j >= 0 ? points[j] : undefined;
    if (!src) { out.push(null); continue; }
    const lag = (Date.parse(`${candle.date}T00:00:00Z`) - Date.parse(`${src.date}T00:00:00Z`)) / MS_PER_DAY;
    // Дата бара = дата свечи (дни без публикации КБД подтягиваются as-of, как у «Ожидания КС»).
    out.push(lag <= maxLagDays ? { ...src, date: candle.date } : null);
  }
  return out;
}

/** Ветка W/M/Y: группировка по bucketKey, в бакете остаётся последний торговый день. */
function alignBucketed(assetCandles: ReadonlyArray<{ date: string }>, points: readonly KsCyclePoint[], tf: ChartTimeframe): Array<KsCyclePoint | null> {
  const byBucket = new Map<string, KsCyclePoint>();
  for (const point of points) {
    const key = bucketKey(point.date, tf);
    if (key !== null) byBucket.set(key, point);
  }
  return assetCandles.map((candle) => {
    const src = byBucket.get(bucketKey(candle.date, tf) ?? candle.date);
    return src ? { ...src, date: candle.date } : null;
  });
}

/** Выравнивание 1:1 с барами графика любого тикера/ТФ (null = нет данных/устарело). */
export function alignKsCycleToCandles(
  assetCandles: ReadonlyArray<{ date: string }>,
  cyclePoints: readonly KsCyclePoint[],
  tf: ChartTimeframe,
  maxLagDays = KS_CYCLE_DEFAULTS.maxAlignLagDays,
): Array<KsCyclePoint | null> {
  if (assetCandles.length === 0) return [];
  if (cyclePoints.length === 0) return assetCandles.map(() => null);
  return tf === "D" ? alignDaily(assetCandles, cyclePoints, maxLagDays) : alignBucketed(assetCandles, cyclePoints, tf);
}

/** Понедельник ISO-недели даты. */
function mondayOf(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  const offset = (parsed.getUTCDay() + 6) % 7;
  return new Date(parsed.getTime() - offset * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Точечный каузальный поиск точки на дату бара (D: лаг ≤ maxLagDays; W: окно Пн±; M/Y: бакет). */
export function lookupKsCycleAtDate(
  points: readonly KsCyclePoint[],
  barDate: string,
  tf: ChartTimeframe,
  maxLagDays = KS_CYCLE_DEFAULTS.maxAlignLagDays,
): KsCyclePoint | null {
  if (tf === "D") {
    let found: KsCyclePoint | null = null;
    for (const point of points) {
      if (point.date > barDate) break;
      const lag = (Date.parse(`${barDate}T00:00:00Z`) - Date.parse(`${point.date}T00:00:00Z`)) / MS_PER_DAY;
      if (lag <= maxLagDays) found = point;
    }
    return found;
  }
  if (tf === "W") {
    const monday = mondayOf(barDate);
    const windowStart = new Date(Date.parse(`${monday}T00:00:00Z`) - 3 * MS_PER_DAY).toISOString().slice(0, 10);
    const windowEnd = new Date(Date.parse(`${monday}T00:00:00Z`) + 4 * MS_PER_DAY).toISOString().slice(0, 10);
    let found: KsCyclePoint | null = null;
    for (const point of points) {
      if (point.date < windowStart) continue;
      if (point.date > windowEnd) break;
      found = point; // последний в окне [Пн−3 .. Пн+4], weekend-бары Пн+5/+6 отсечены
    }
    return found;
  }
  const key = bucketKey(barDate, tf);
  let found: KsCyclePoint | null = null;
  for (const point of points) {
    if (bucketKey(point.date, tf) === key) found = point;
  }
  return found;
}

/** Рендерабельная точка: существует и не insufficient_data (P2-A: 0 нулевых баров/пустых панелей). */
export function isRenderableKsCyclePoint(p: KsCyclePoint | null | undefined): p is KsCyclePoint {
  return Boolean(p && p.phase !== "insufficient_data");
}

/** Последняя рендерабельная точка ряда (обратный цикл, 0 .filter() — P2-B). */
export function latestRenderableKsCyclePoint(rows: ReadonlyArray<KsCyclePoint | null> | null): KsCyclePoint | null {
  if (!rows) return null;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (isRenderableKsCyclePoint(rows[i])) return rows[i]!;
  }
  return null;
}

/**
 * Бары гистограммы скора: пропуск любых неревдерабельных точек (0 нулевых баров за
 * период insufficient_data / до начала истории — P2-A); янтарный divergence.
 * Вертикальная инверсия (решение владельца): смягчение — вниз (красное падает), ужесточение — вверх (зелёное растёт).
 */
export function toKsCycleHistBars(
  rows: ReadonlyArray<KsCyclePoint | null>,
  palette: KsCycleBarPalette,
): Array<{ time: string; value: number; color: string }> {
  const out: Array<{ time: string; value: number; color: string }> = [];
  for (const point of rows) {
    if (!isRenderableKsCyclePoint(point)) continue;
    // Инверсия владельца: easing (смягчение) рисуется вниз, tightening (ужесточение) — вверх.
    const sign = point.direction === "easing" ? -1 : point.direction === "tightening" ? 1 : 0;
    const value = Math.abs(Math.round(point.score * 100)) * sign;
    out.push({ time: point.date, value, color: ksCycleBarColorOf(point, palette) });
  }
  return out;
}

/** Цвет бара скора по палитре: neutral — muted, divergence — warning, фазы — по ступени каскада. */
export function ksCycleBarColorOf(point: KsCyclePoint, palette: KsCycleBarPalette): string {
  if (point.phase === "neutral") return palette.muted;
  if (point.phase === "divergence") return palette.divergence;
  const colors = point.direction === "easing" ? palette.easing : palette.tightening;
  return point.inOrder ? colors[point.confirmCount - 1] ?? colors[0]! : colors[0]!;
}

/**
 * Точка на кроссхейре (P2-B/P2-C, TD-78 #8): index вне ряда/курсор ушёл — livePoint,
 * иначе последняя рендерабельная; index === последний бар с livePoint — livePoint;
 * точка под свечой — только она сама (null, если insufficient: никогда не подставлять
 * точку 2026 г. под свечу 2001 г.). 0 .filter() на ховер.
 */
export function pickKsCyclePointAt(
  rows: ReadonlyArray<KsCyclePoint | null> | null,
  index: number | null,
  latestRenderable: KsCyclePoint | null,
  livePoint: KsCyclePoint | null,
): KsCyclePoint | null {
  if (!rows) return null;
  if (index === null) return isRenderableKsCyclePoint(livePoint) ? livePoint : latestRenderable;
  if (index === rows.length - 1 && isRenderableKsCyclePoint(livePoint)) return livePoint;
  return isRenderableKsCyclePoint(rows[index]) ? rows[index]! : null;
}

/**
 * Время live-бара панели по SSOT-бакету ТФ (TD-78 #5): внутри текущего бакета —
 * дата последней свечи (замена бара); первый тик новой недели/месяца при необновлённых
 * свечах — ключ нового бакета (новый бар синхронно с ценой); старый бакет → null
 * (защита LWC v5 «Cannot update oldest data»).
 */
export function resolveKsCycleLiveBarTime(
  candles: ReadonlyArray<{ date: string }>,
  tf: ChartTimeframe,
  liveDate: string,
): string | null {
  const lastDate = candles.at(-1)?.date ?? "";
  if (lastDate === "" || liveDate === "") return null;
  const liveBucket = bucketKey(liveDate, tf);
  return liveBucket !== null && liveBucket >= lastDate ? liveBucket : null;
}

export type { KsCycleStageKey };
