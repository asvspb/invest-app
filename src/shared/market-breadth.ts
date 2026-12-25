/**
 * @fileoverview Чистое ядро «внутренней ширины рынка РФ» (Этап M2): доля бумаг
 * над SMA 200/50, A/D-линия, 52W H/L, IMOEX в 60-дневном окне, детектор статуса
 * (0 торговых рекомендаций). No DOM, no SQLite; exact match на дату оси IMOEX.
 */

import { percentileMidRank } from "./indicators";
import type { DailyCandle } from "./candles-aggregate";

export const MIN_BREADTH_CONSTITUENTS = 10;
export const SMA_50_PERIOD = 50;
export const SMA_200_PERIOD = 200;
export const ROLLING_252_DAYS = 252;
export const IMOEX_POS_WINDOW = 60;
export const BREADTH_HISTORY_POINTS = 252;
export const DIVERGENCE_IMOEX_HIGH_PCT = 90;
export const DIVERGENCE_IMOEX_LOW_PCT = 10;
export const DIVERGENCE_SMA50_LOW_PCT = 40;
export const DIVERGENCE_SMA50_HIGH_PCT = 60;
export const ALIGNED_SMA50_STRONG_PCT = 60;
export const ALIGNED_SMA50_WEAK_PCT = 40;
export const ALIGNED_SMA200_SPLIT_PCT = 50;
export const AD_MIN_PARTICIPATION = 10;

export type BreadthStatus =
  | "insufficient"
  | "bearish_divergence"
  | "bullish_divergence"
  | "aligned_strong"
  | "aligned_weak"
  | "neutral";

export const BREADTH_STATUS_LABELS: Readonly<Record<BreadthStatus, string>> = {
  insufficient: "Недостаточно данных",
  bearish_divergence: "Узкое ралли · дивергенция",
  bullish_divergence: "Расширение под давлением · дивергенция",
  aligned_strong: "Широкое укрепление",
  aligned_weak: "Широкое ослабление",
  neutral: "Смешанная ширина",
};

export const BREADTH_GUIDE_TEXT =
  "Как читать ширину рынка: «> SMA 200» и «> SMA 50» — доля корзины из 25 бумаг выше своей средней за 200 и 50 торговых дней (порог чтения — 10 бумаг). " +
  "«A/D» — сколько бумаг выросло и упало за день; линия A/D накапливает разницу и проверяет подтверждение роста широким числом бумаг. " +
  "«52W H/L» — сколько бумаг на 252-дневном максимуме и минимуме. «IMOEX 60д» — позиция индекса в его 60-дневном диапазоне. " +
  "Статус — описание взаимного положения индекса и ширины (не рекомендация): узкое ралли — индекс у 60-дневного максимума при доле выше SMA 50 ниже 40 %; расширение под давлением — индекс у минимума при доле выше 60 %.";

export interface BreadthPoint {
  date: string;
  pctAboveSma200: number | null; pctAboveSma50: number | null;
  sma200Eligible: number; sma50Eligible: number;
  advances: number; declines: number; unchanged: number; adLine: number;
  newHighs52w: number; newLows52w: number; hlEligible: number; activeCount: number;
  imoexPos60dPct: number | null;
  status: BreadthStatus; statusLabel: string;
}

/** Последняя (или любая) точка ширины — alias контрактов API. */
export type BreadthLatest = BreadthPoint;

export interface MarketBreadthSnapshot {
  asOf: string;
  loadedTickers: number; totalTickers: number;
  warming: boolean;
  latest: BreadthPoint | null;
  history: BreadthPoint[];
}

/** Предрасчёт одной бумаги: карта дат, SMA-ряды, скользящие 252-дневные max/min. */
interface ConstituentState {
  byDate: Map<string, { idx: number; close: number }>;
  closes: number[];
  sma50: Array<number | null>; sma200: Array<number | null>;
  rollMax252: number[]; rollMin252: number[];
}

function buildSmaArray(closes: number[], period: number): Array<number | null> {
  const out: Array<number | null> = [];
  let sum = 0;
  for (let i = 0; i < closes.length; i += 1) {
    sum += closes[i] ?? 0;
    if (i >= period) sum -= closes[i - period] ?? 0;
    out.push(i >= period - 1 ? sum / period : null);
  }
  return out;
}

function buildConstituentState(points: DailyCandle[]): ConstituentState | null {
  // Чистая функция не должна зависеть от ORDER BY источника: сортируем по дате сами.
  const valid: DailyCandle[] = points
    .filter((p) => Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (valid.length === 0) return null;
  const closes = valid.map((p) => p.close);
  const byDate = new Map<string, { idx: number; close: number }>();
  valid.forEach((p, i) => byDate.set(p.date, { idx: i, close: p.close }));
  const rollMax252: number[] = [];
  const rollMin252: number[] = [];
  for (let i = 0; i < closes.length; i += 1) {
    const from = Math.max(0, i - ROLLING_252_DAYS + 1);
    const window = closes.slice(from, i + 1);
    rollMax252.push(Math.max(...window));
    rollMin252.push(Math.min(...window));
  }
  return {
    byDate,
    closes,
    sma50: buildSmaArray(closes, SMA_50_PERIOD),
    sma200: buildSmaArray(closes, SMA_200_PERIOD),
    rollMax252,
    rollMin252,
  };
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

function classifyStatus(
  pctAboveSma50: number | null, pctAboveSma200: number | null, imoexPos60dPct: number | null, activeCount: number,
): BreadthStatus {
  if (pctAboveSma50 === null || imoexPos60dPct === null || activeCount < MIN_BREADTH_CONSTITUENTS) return "insufficient";
  const sma200Ok = pctAboveSma200 === null || pctAboveSma200 >= ALIGNED_SMA200_SPLIT_PCT;
  const sma200Weak = pctAboveSma200 === null || pctAboveSma200 <= ALIGNED_SMA200_SPLIT_PCT;
  if (imoexPos60dPct >= DIVERGENCE_IMOEX_HIGH_PCT && pctAboveSma50 < DIVERGENCE_SMA50_LOW_PCT) return "bearish_divergence";
  if (imoexPos60dPct <= DIVERGENCE_IMOEX_LOW_PCT && pctAboveSma50 > DIVERGENCE_SMA50_HIGH_PCT) return "bullish_divergence";
  if (pctAboveSma50 >= ALIGNED_SMA50_STRONG_PCT && sma200Ok) return "aligned_strong";
  if (pctAboveSma50 <= ALIGNED_SMA50_WEAK_PCT && sma200Weak) return "aligned_weak";
  return "neutral";
}

interface DayMetrics {
  close: number; prevClose: number | null; sma50: number | null; sma200: number | null; rollMax: number; rollMin: number;
}

function dayMetricsFor(state: ConstituentState, date: string): DayMetrics | null {
  const at = state.byDate.get(date);
  if (!at) return null;
  const { idx, close } = at;
  const prev = idx > 0 ? state.closes[idx - 1] : undefined;
  return {
    close,
    prevClose: prev === undefined ? null : prev,
    sma50: state.sma50[idx] ?? null,
    sma200: state.sma200[idx] ?? null,
    rollMax: state.rollMax252[idx] ?? close,
    rollMin: state.rollMin252[idx] ?? close,
  };
}

function buildDayPoint(
  date: string,
  states: ConstituentState[],
  imoexPos60dPct: number | null,
  adLine: number,
): { point: BreadthPoint; nextAdLine: number } {
  let sma200Eligible = 0, sma50Eligible = 0, above200 = 0, above50 = 0;
  let advances = 0, declines = 0, unchanged = 0, activeCount = 0;
  let highs = 0, lows = 0, hlEligible = 0;
  for (const state of states) {
    const m = dayMetricsFor(state, date);
    if (!m) continue;
    activeCount += 1;
    if (m.sma200 !== null) {
      sma200Eligible += 1;
      if (m.close > m.sma200) above200 += 1;
    }
    if (m.sma50 !== null) {
      sma50Eligible += 1;
      if (m.close > m.sma50) above50 += 1;
    }
    if (m.prevClose !== null) {
      if (m.close > m.prevClose) advances += 1;
      else if (m.close < m.prevClose) declines += 1;
      else unchanged += 1;
    }
    const idxAtDate = state.byDate.get(date)?.idx ?? -1;
    if (idxAtDate + 1 >= ROLLING_252_DAYS) {
      hlEligible += 1;
      if (m.rollMax !== m.rollMin) {
        if (m.close === m.rollMax) highs += 1;
        if (m.close === m.rollMin) lows += 1;
      }
    }
  }
  const pctAboveSma200 = sma200Eligible >= MIN_BREADTH_CONSTITUENTS ? round1((above200 / sma200Eligible) * 100) : null;
  const pctAboveSma50 = sma50Eligible >= MIN_BREADTH_CONSTITUENTS ? round1((above50 / sma50Eligible) * 100) : null;
  const participation = advances + declines + unchanged;
  const nextAdLine = participation >= AD_MIN_PARTICIPATION ? adLine + advances - declines : adLine;
  const status = classifyStatus(pctAboveSma50, pctAboveSma200, imoexPos60dPct, activeCount);
  return {
    point: {
      date,
      pctAboveSma200,
      pctAboveSma50,
      sma200Eligible,
      sma50Eligible,
      advances,
      declines,
      unchanged,
      adLine: nextAdLine,
      newHighs52w: highs,
      newLows52w: lows,
      hlEligible,
      activeCount,
      imoexPos60dPct,
      status,
      statusLabel: BREADTH_STATUS_LABELS[status],
    },
    nextAdLine,
  };
}

/**
 * Считает ширину рынка по оси дат IMOEX (строгий exact match бумаг на дату).
 * `totalUniverse` — полный размер корзины (25); `loadedTickers` — бумаги с данными.
 */
export function computeMarketBreadth(
  imoex: readonly DailyCandle[],
  constituents: Record<string, DailyCandle[] | undefined>,
  totalUniverse: number,
  historyLimit: number | null = BREADTH_HISTORY_POINTS,
): MarketBreadthSnapshot {
  // Одна отсортированная пара дата/close IMOEX: ось и окна согласованы даже для несортированного входа.
  const rows = imoex.filter((p) => Number.isFinite(p.close))
    .map((p) => ({ date: p.date, close: p.close }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const axis = rows.map((r) => r.date), imoexCloses = rows.map((r) => r.close);
  const states: ConstituentState[] = [];
  for (const series of Object.values(constituents)) {
    if (!series || series.length === 0) continue;
    const state = buildConstituentState(series);
    if (state) states.push(state);
  }
  const points: BreadthPoint[] = [];
  let adLine = 0;
  for (let i = 0; i < axis.length; i += 1) {
    const date = axis[i] ?? "";
    const pos60 =
      i >= IMOEX_POS_WINDOW - 1
        ? round1(percentileMidRank(imoexCloses.slice(i - IMOEX_POS_WINDOW + 1, i + 1), imoexCloses[i] ?? 0))
        : null;
    const { point, nextAdLine } = buildDayPoint(date, states, pos60, adLine);
    adLine = nextAdLine;
    points.push(point);
  }
  // historyLimit = null — ПОЛНАЯ история ширины (макро-бэктест M4: breadthCollapse
  // на всех датах оси, без неоднородности IS/OOS); иначе — последние historyLimit точек.
  const history = historyLimit === null ? points : points.slice(-historyLimit);
  const latest = history.at(-1) ?? null;
  return {
    asOf: latest?.date ?? new Date().toISOString(),
    loadedTickers: states.length, totalTickers: totalUniverse, warming: false,
    latest, history,
  };
}
