/**
 * @fileoverview Панель «Ожидание КС (к MA200)»: гистограмма значения синтетического
 * ряда SYN:KS_EXPECT_1Y («Ожидание рынка по КС», RU01Y − KEYRATE) минус его
 * 200-дневная SMA — вокруг нулевой линии, аналог гистограммы MACD. Чистые функции:
 * расчёт дневной гистограммы и выравнивание на бары любого тикера/ТФ, без DOM.
 */

import { sma, type Candle } from "./indicators";
import { bucketKey, type ChartTimeframe } from "./candles-aggregate";

/** Синтетический ряд «Ожидание рынка по КС» (RU01Y − KEYRATE), п.п. */
export const KS_EXPECT_TICKER = "SYN:KS_EXPECT_1Y";
/** Период SMA исходного ряда (дневные бары). */
export const KS_EXPECT_MA_PERIOD = 200;
/** Максимум календарных дней отставания as-of подтяжки (выходные/праздники РФ). */
export const KS_EXPECT_ASOF_MAX_DAYS = 14;
/** Порог нулевой гистограммы: ступенчатая KEYRATE даёт остаток ±1e-15 от IEEE 754. */
export const HIST_ZERO_EPS = 1e-9;
const MS_PER_DAY = 86_400_000;

export interface KsExpectHistPoint {
  date: string;
  /** Исходное значение SYN:KS_EXPECT_1Y (RU01Y − KEYRATE), п.п.; null вне покрытия. */
  value: number | null;
  /** 200-дневная SMA исходного ряда, п.п.; null на прогреве (< 200 дн.) или вне покрытия. */
  ma200: number | null;
  /** Гистограмма: value − ma200 (п.п.); null на прогреве или вне покрытия. */
  hist: number | null;
  /** true если импульс усиливается (|hist[i]| >= |hist[i-1]| при совпадении знака, либо первый бар). */
  strengthening: boolean;
}

function nullPoint(date: string): KsExpectHistPoint {
  return { date, value: null, ma200: null, hist: null, strengthening: false };
}

function copyPoint(src: KsExpectHistPoint, date: string): KsExpectHistPoint {
  // as-of копия — тот же дневной режим импульса: флаг наследуется от источника
  // (D-бары совпадают с дневными датами; W/M/Y перекрашивается своим markStrength).
  return { date, value: src.value, ma200: src.ma200, hist: src.hist, strengthening: src.strengthening };
}

/**
 * Отметить «импульс усиливается» по отображаемым барам: первый бар после null/смены
 * знака — true; при совпадении знака — |hist| не меньше предыдущего. Пропуск (null)
 * предыдущий hist не затирает.
 */
function markStrength(points: KsExpectHistPoint[]): void {
  let prevHist: number | null = null;
  for (const p of points) {
    if (p.hist === null) { p.strengthening = false; continue; }
    const sameSide = prevHist !== null && Math.sign(p.hist) === Math.sign(prevHist);
    p.strengthening = prevHist === null || !sameSide || Math.abs(p.hist) >= Math.abs(prevHist);
    prevHist = p.hist;
  }
}

/**
 * Дневная гистограмма «Ожидание КС»: value − SMA(200). SMA берётся из ./indicators
 * (одна формула, без дубля). Точки на прогреве и вне покрытия дают hist = null —
 * на рендере они пропускаются, нулей-фейков нет. −0 нормализуется в 0.
 */
export function computeKsExpectHistogramDaily(ksDaily: Candle[], period = KS_EXPECT_MA_PERIOD): KsExpectHistPoint[] {
  if (ksDaily.length === 0 || period <= 0) return [];
  const smaPoints = sma(ksDaily, period);
  const points: KsExpectHistPoint[] = [];
  for (let i = 0; i < ksDaily.length; i += 1) {
    const candle = ksDaily[i]!;
    const val = candle.close;
    const ma = smaPoints[i]?.value ?? null;
    if (!Number.isFinite(val) || ma === null || !Number.isFinite(ma)) {
      points.push({ date: candle.date, value: Number.isFinite(val) ? val : null, ma200: null, hist: null, strengthening: false });
      continue;
    }
    const rawHist = val - ma;
    const hist = Math.abs(rawHist) < HIST_ZERO_EPS ? 0 : rawHist;
    points.push({ date: candle.date, value: val, ma200: ma, hist: hist === 0 ? 0 : hist, strengthening: false });
  }
  markStrength(points);
  return points;
}

/** As-of ветка D: последний дневной бар не старше KS_EXPECT_ASOF_MAX_DAYS календарных дней. */
function alignDaily(assetCandles: Candle[], ksDailyHist: KsExpectHistPoint[]): KsExpectHistPoint[] {
  const out: KsExpectHistPoint[] = [];
  let j = -1;
  for (const candle of assetCandles) {
    while (j + 1 < ksDailyHist.length && ksDailyHist[j + 1]!.date <= candle.date) j += 1;
    const src = j >= 0 ? ksDailyHist[j] : undefined;
    if (!src) { out.push(nullPoint(candle.date)); continue; }
    const diffDays = (Date.parse(`${candle.date}T00:00:00Z`) - Date.parse(`${src.date}T00:00:00Z`)) / MS_PER_DAY;
    out.push(diffDays <= KS_EXPECT_ASOF_MAX_DAYS && src.hist !== null ? copyPoint(src, candle.date) : nullPoint(candle.date));
  }
  return out;
}

/** Ветка W/M/Y: последний дневной бар бакета (hist !== null) переносится на бар ТФ. */
function alignBucketed(assetCandles: Candle[], ksDailyHist: KsExpectHistPoint[], tf: ChartTimeframe): KsExpectHistPoint[] {
  const byBucket = new Map<string, KsExpectHistPoint>();
  for (const point of ksDailyHist) {
    if (point.hist === null) continue;
    const key = bucketKey(point.date, tf);
    if (key !== null) byBucket.set(key, point); // перезапись оставляет последний дневной бар бакета
  }
  const out: KsExpectHistPoint[] = [];
  for (const candle of assetCandles) {
    const src = byBucket.get(bucketKey(candle.date, tf) ?? candle.date);
    out.push(src ? copyPoint(src, candle.date) : nullPoint(candle.date));
  }
  markStrength(out); // strengthening отражает динамику именно на отображаемых барах ТФ
  return out;
}

/**
 * Выравнивание дневной гистограммы на бары инструмента: длины и даты совпадают
 * с assetCandles 1:1 (инвариант), даты старше KS — null, нулей-фейков нет.
 */
export function alignKsExpectHistogram(assetCandles: Candle[], ksDailyHist: KsExpectHistPoint[], tf: ChartTimeframe): KsExpectHistPoint[] {
  if (assetCandles.length === 0) return [];
  if (ksDailyHist.length === 0) return assetCandles.map((c) => nullPoint(c.date));
  return tf === "D" ? alignDaily(assetCandles, ksDailyHist) : alignBucketed(assetCandles, ksDailyHist, tf);
}

// ——— Декларативные алиасы для универсального конвейера макро-гистограмм ———
/** Точка макро-гистограммы — тот же контракт, что у «Ожидания КС» (обратная совместимость). */
export type MacroHistPoint = KsExpectHistPoint;
/** Универсальный расчёт дневной гистограммы «значение − SMA200». */
export const computeMacroHistogramDaily = computeKsExpectHistogramDaily;
/** Универсальное выравнивание дневной гистограммы на бары тикера/ТФ. */
export const alignMacroHistogram = alignKsExpectHistogram;
