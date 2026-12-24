/**
 * @fileoverview 5Y-квантили (p10/p50/p90, Type-7) и дескрипторы референсных
 * линий SYN:* — вынесено из synthetic-series.ts ради лимита 300 строк.
 * Чистые функции: вход не мутируется, DOM не трогается.
 */

export const DEFAULT_MIN_QUANTILE_POINTS = 60;
const P10 = 0.1;
const P50 = 0.5;
const P90 = 0.9;

export interface SyntheticQuantiles {
  p10: number | null;
  p50: number | null;
  p90: number | null;
}

export interface SyntheticRefLine {
  id: "zero" | "p10" | "p50" | "p90";
  price: number;
  title: string;
  role: "zero" | "median" | "band";
  axisLabel: boolean;
}

/** Линейная интерполяция Type-7: `idx = q * (n − 1)`; `sorted` должен быть отсортирован. */
export function quantileLinear(sorted: readonly number[], q: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  const idx = q * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const loValue = sorted[lo];
  const hiValue = sorted[hi];
  if (loValue === undefined || hiValue === undefined || lo === hi) return loValue ?? Number.NaN;
  return loValue + (hiValue - loValue) * (idx - lo);
}

/**
 * p10/p50/p90 по окну значений: копия сортируется (вход не мутируется),
 * нечисловые отфильтровываются; при `filtered.length < minPoints` — все null.
 */
export function computeSyntheticQuantiles(
  values: readonly number[],
  minPoints: number = DEFAULT_MIN_QUANTILE_POINTS,
): SyntheticQuantiles {
  const filtered = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (filtered.length < minPoints) return { p10: null, p50: null, p90: null };
  return { p10: quantileLinear(filtered, P10), p50: quantileLinear(filtered, P50), p90: quantileLinear(filtered, P90) };
}

/**
 * Дескрипторы референсных линий: `0` (только для спредов), затем детерминированный
 * порядок p10 → p50 → p90; пусто, если нет ни нуля, ни валидных квантилей.
 */
export function buildSyntheticRefLines(
  quantiles: SyntheticQuantiles,
  allowsNegative: boolean,
): SyntheticRefLine[] {
  const lines: SyntheticRefLine[] = [];
  if (allowsNegative) {
    lines.push({ id: "zero", price: 0, title: "0", role: "zero", axisLabel: true });
  }
  const q: Array<[SyntheticRefLine["id"], number | null]> = [["p10", quantiles.p10], ["p50", quantiles.p50], ["p90", quantiles.p90]];
  for (const [id, price] of q) {
    if (!Number.isFinite(price)) continue;
    lines.push({
      id,
      price: price as number,
      title: id.toUpperCase(),
      role: id === "p50" ? "median" : "band",
      axisLabel: false,
    });
  }
  return lines;
}
