/**
 * @fileoverview Total Return для «Тестера стратегий»: обратная корректировка OHLC
 * под дивиденды + сплиты.
 *
 * Дивиденды (dohod.ru) уже нормализованы под текущий номинал после сплитов —
 * поэтому в MOEX_KNOWN_SPLITS `adjustDividends: false`, коррекция идёт только
 * по свечам ISS (они сырые: у GMKN/TRNFP ÷100, у VTBR ×5000, у PLZL ÷10).
 *
 * Чистые функции без DOM, O(n).
 */

import type { Candle } from "./indicators";

export interface DividendRecord {
  /** Дата закрытия реестра (YYYY-MM-DD). */
  registryCloseDate: string;
  value: number;
  currency: string;
}

export interface TotalReturnMeta {
  enabled: boolean;
  /** Сколько дивидендных выплат учтено. */
  appliedCount: number;
  /** Валютные дивиденды (USD/EUR), пропущенные на RUB-бумаге. */
  skippedForeignDivCount: number;
  /** Некорректные выплаты (netDiv <= 0 или ≥ 95 % цены). */
  skippedInvalidCount: number;
  /** В ряду есть разрыв > 4×, не объяснённый MOEX_KNOWN_SPLITS. */
  unadjustedSplitWarning: boolean;
  unadjustedSplitDates: string[];
  /** Сколько известных сплитов применено к свечам. */
  splitAdjustCount: number;
}

export interface TotalReturnOptions {
  enabled: boolean;
  /** НДФЛ с дивидендов, % (0..50). */
  divTaxPct: number;
  /** SECID без борда (GMKN, TRNFP, VTBR, PLZL) — для таблицы сплитов. */
  secid?: string | null;
}

export interface KnownSplit {
  exDate: string;
  /** > 1 — дробление (100), < 1 — консолидация (1/5000). */
  factor: number;
  adjustCandles: boolean;
  adjustDividends: boolean;
}

/** Подтверждено живым ISS 14.12.2026: сырые свечи дают разрыв на сплите. */
export const MOEX_KNOWN_SPLITS: Readonly<Record<string, readonly KnownSplit[]>> = {
  GMKN: [{ exDate: "2024-04-08", factor: 100, adjustCandles: true, adjustDividends: false }],
  TRNFP: [{ exDate: "2024-02-21", factor: 100, adjustCandles: true, adjustDividends: false }],
  VTBR: [{ exDate: "2024-07-15", factor: 1 / 5000, adjustCandles: true, adjustDividends: false }],
  PLZL: [{ exDate: "2025-03-27", factor: 10, adjustCandles: true, adjustDividends: false }],
};

/** На MOEX режим расчётов T+1 действует с 31.07.2023 (далее экс-дата = реестр). */
const T_PLUS_ONE_SINCE = "2023-07-31";
const MAX_TAX_PCT = 50;
const MAX_DIV_SHARE = 0.95;
const SPLIT_JUMP_RATIO = 4;
const RUB_CURRENCIES = new Set(["SUR", "RUB"]);

function emptyMeta(enabled: boolean): TotalReturnMeta {
  return {
    enabled, appliedCount: 0, skippedForeignDivCount: 0, skippedInvalidCount: 0,
    unadjustedSplitWarning: false, unadjustedSplitDates: [], splitAdjustCount: 0,
  };
}

/** Пересчёт свечей со сплитами: pre-split бары делим на factor (объём × factor). */
function applySplits(candles: Candle[], splits: readonly KnownSplit[]): number {
  let applied = 0;
  for (const split of splits) {
    if (!split.adjustCandles || !(split.factor > 0) || split.factor === 1) continue;
    let touched = false;
    for (const candle of candles) {
      if (candle.date >= split.exDate) break;
      candle.open /= split.factor;
      candle.high /= split.factor;
      candle.low /= split.factor;
      candle.close /= split.factor;
      if (typeof candle.volume === "number") candle.volume *= split.factor;
      touched = true;
    }
    if (touched) applied += 1;
  }
  return applied;
}

/** Склейка дивидендов: только рубли, дубли одной даты суммируются. */
function netDividends(
  dividends: readonly DividendRecord[],
  meta: TotalReturnMeta,
): Array<{ date: string; value: number }> {
  const byDate = new Map<string, number>();
  for (const div of dividends) {
    if (!RUB_CURRENCIES.has(div.currency.toUpperCase())) {
      meta.skippedForeignDivCount += 1;
      continue;
    }
    if (!(div.value > 0) || !div.registryCloseDate) continue;
    byDate.set(div.registryCloseDate, (byDate.get(div.registryCloseDate) ?? 0) + div.value);
  }
  return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, value]) => ({ date, value }));
}

/** Индекс первого бара с date >= target (двоичный поиск); -1, если такого нет. */
function firstBarAtOrAfter(candles: readonly Candle[], target: string): number {
  let lo = 0;
  let hi = candles.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid]!.date >= target) {
      found = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return found;
}

/** Автодетектор несклеенных сплитов: |ln(open/prevClose)| > ln(4) вне таблицы. */
function detectUnadjustedSplits(candles: readonly Candle[], known: readonly KnownSplit[]): string[] {
  const knownDates = new Set(known.map((s) => s.exDate));
  const dates: string[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const prevClose = candles[i - 1]!.close;
    const open = candles[i]!.open;
    if (!(prevClose > 0 && open > 0)) continue;
    if (Math.abs(Math.log(open / prevClose)) > Math.log(SPLIT_JUMP_RATIO) && !knownDates.has(candles[i]!.date)) {
      dates.push(candles[i]!.date);
    }
  }
  return dates;
}

export interface TotalReturnResult {
  candles: Candle[];
  meta: TotalReturnMeta;
}

const cloneCandle = (c: Candle): Candle => ({ ...c });

/**
 * Обратная корректировка свечей под дивиденды и сплиты.
 * Последний бар не меняется; pre-ex бары умножаются на накопленный мультипликатор.
 */
export function applyTotalReturn(
  rawCandles: readonly Candle[],
  dividends: readonly DividendRecord[],
  opts: TotalReturnOptions,
): TotalReturnResult {
  const meta = emptyMeta(opts.enabled === true);
  if (rawCandles.length < 2) {
    return { candles: rawCandles.map(cloneCandle), meta };
  }
  const candles = rawCandles.map(cloneCandle);
  // Сплит — пересчёт номинала (не дивиденд): склеиваем всегда, даже при TR off.
  const secid = (opts.secid ?? "").toUpperCase();
  const known = MOEX_KNOWN_SPLITS[secid] ?? [];
  meta.splitAdjustCount = applySplits(candles, known);

  const unadjusted = detectUnadjustedSplits(candles, known);
  meta.unadjustedSplitDates = unadjusted;
  meta.unadjustedSplitWarning = unadjusted.length > 0;
  // Дивидендная корректировка — только в TR-режиме.
  if (!opts.enabled) return { candles, meta };

  const barFactor = new Array<number>(candles.length).fill(1);
  const tax = Math.min(MAX_TAX_PCT, Math.max(0, Number(opts.divTaxPct) || 0));
  for (const div of netDividends(dividends, meta)) {
    const firstGe = firstBarAtOrAfter(candles, div.date);
    if (firstGe < 0) continue; // выплата после последнего бара
    const exIdx = div.date >= T_PLUS_ONE_SINCE ? firstGe : firstGe - 1;
    if (exIdx <= 0) continue; // выплата до первого бара или на нём
    const cumClose = candles[exIdx - 1]!.close;
    const net = div.value * (1 - tax / 100);
    if (!(cumClose > 0) || !(net > 0) || net >= cumClose * MAX_DIV_SHARE) {
      meta.skippedInvalidCount += 1;
      continue;
    }
    barFactor[exIdx - 1] = barFactor[exIdx - 1]! * ((cumClose - net) / cumClose);
    meta.appliedCount += 1;
  }

  // Обратный проход: бар i получает произведение факторов всех выплат, чей ex > i.
  let mult = 1;
  for (let i = candles.length - 1; i >= 0; i -= 1) {
    mult *= barFactor[i]!;
    if (mult === 1) continue;
    const bar = candles[i]!;
    bar.open *= mult;
    bar.high *= mult;
    bar.low *= mult;
    bar.close *= mult;
  }
  return { candles, meta };
}

/** Горизонтальные сравнения: TR дал активную корректировку? */
export function isTotalReturnAdjusted(meta: TotalReturnMeta | undefined): boolean {
  return meta !== undefined && (meta.appliedCount > 0 || meta.splitAdjustCount > 0);
}
