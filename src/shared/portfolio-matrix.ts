/**
 * @fileoverview Small dense linear-algebra helpers for portfolio risk (N ≤ 7).
 * Pure functions, no DOM, no external dependencies.
 */

export type Matrix = number[][];

export const TRADING_DAYS_PER_YEAR = 252;

export function zeros(size: number): Matrix {
  return Array.from({ length: size }, () => new Array<number>(size).fill(0));
}

export function identity(size: number): Matrix {
  const out = zeros(size);
  for (let i = 0; i < size; i += 1) out[i]![i] = 1;
  return out;
}

export function symmetrize(matrix: Matrix): Matrix {
  const n = matrix.length;
  const out = zeros(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      out[i]![j] = ((matrix[i]?.[j] ?? 0) + (matrix[j]?.[i] ?? 0)) / 2;
    }
  }
  return out;
}

export function dot(a: number[], b: number[]): number {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

export function matVec(matrix: Matrix, vector: number[]): number[] {
  return matrix.map((row) => dot(row, vector));
}

export function quantile(sortedValues: number[], q: number): number {
  if (sortedValues.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, q));
  const position = (sortedValues.length - 1) * clamped;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const low = sortedValues[lower] ?? 0;
  const high = sortedValues[upper] ?? low;
  return low + (high - low) * (position - lower);
}

export interface SampleCovariance {
  covariance: Matrix;
  means: number[];
}

/**
 * Sample covariance of a T×N return matrix. `annualize` is 1 for daily values,
 * 252 for annualized output.
 */
export function sampleCovariance(rows: number[][], annualize = 1): SampleCovariance {
  const t = rows.length;
  const n = rows[0]?.length ?? 0;
  if (t === 0 || n === 0) return { covariance: zeros(n), means: [] };

  const means = new Array<number>(n).fill(0);
  for (const row of rows) {
    for (let j = 0; j < n; j += 1) means[j] = (means[j] ?? 0) + (row[j] ?? 0);
  }
  for (let j = 0; j < n; j += 1) means[j] = (means[j] ?? 0) / t;

  const covariance = zeros(n);
  for (const row of rows) {
    for (let i = 0; i < n; i += 1) {
      const di = (row[i] ?? 0) - (means[i] ?? 0);
      for (let j = i; j < n; j += 1) {
        covariance[i]![j] = (covariance[i]?.[j] ?? 0)
          + di * ((row[j] ?? 0) - (means[j] ?? 0));
      }
    }
  }
  for (let i = 0; i < n; i += 1) {
    for (let j = i; j < n; j += 1) {
      const value = covariance[i]![j]! / t * annualize;
      covariance[i]![j] = value;
      covariance[j]![i] = value;
    }
  }
  return { covariance, means };
}

export function correlationFromCovariance(covariance: Matrix): Matrix {
  const n = covariance.length;
  const out = zeros(n);
  const vols = covariance.map((row, i) => Math.sqrt(Math.max(0, row[i] ?? 0)));
  for (let i = 0; i < n; i += 1) {
    out[i]![i] = 1;
    for (let j = i + 1; j < n; j += 1) {
      const denominator = (vols[i] ?? 0) * (vols[j] ?? 0);
      const value = denominator > 0
        ? Math.max(-1, Math.min(1, (covariance[i]?.[j] ?? 0) / denominator))
        : 0;
      out[i]![j] = value;
      out[j]![i] = value;
    }
  }
  return out;
}

export function covarianceFromCorrelation(
  correlation: Matrix,
  vols: number[],
): Matrix {
  const n = correlation.length;
  const out = zeros(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      const rho = i === j ? 1 : (correlation[i]?.[j] ?? 0);
      out[i]![j] = (vols[i] ?? 0) * (vols[j] ?? 0) * rho;
    }
  }
  return out;
}

export function isPositiveDefinite(matrix: Matrix): boolean {
  const n = matrix.length;
  const lower = zeros(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = matrix[i]?.[j] ?? 0;
      for (let k = 0; k < j; k += 1) {
        sum -= (lower[i]?.[k] ?? 0) * (lower[j]?.[k] ?? 0);
      }
      if (i === j) {
        if (sum <= 0) return false;
        lower[i]![j] = Math.sqrt(sum);
      } else {
        const pivot = lower[j]?.[j] ?? 0;
        if (pivot === 0) return false;
        lower[i]![j] = sum / pivot;
      }
    }
  }
  return true;
}

/** Add geometric diagonal loading until the matrix is positive definite (8 tries). */
export function regularize(matrix: Matrix): Matrix {
  const out = symmetrize(matrix);
  const n = out.length;
  const scale = out.reduce((sum, row, i) => sum + Math.abs(row[i] ?? 0), 0) / n;
  const jitter = Math.max(scale, 1) * 1e-8;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (isPositiveDefinite(out)) return out;
    const factor = Math.pow(10, Math.min(attempt, 5));
    for (let i = 0; i < n; i += 1) {
      out[i]![i] = (out[i]?.[i] ?? 0) + jitter * factor;
    }
  }
  return out;
}

/** Solve Σx = rhs through Cholesky L Lᵀ (no unstable direct inversion). */
export function choleskySolve(matrix: Matrix, rhs: number[]): number[] {
  const n = matrix.length;
  const lower = zeros(n);
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = matrix[i]?.[j] ?? 0;
      for (let k = 0; k < j; k += 1) sum -= (lower[i]?.[k] ?? 0) * (lower[j]?.[k] ?? 0);
      lower[i]![j] = i === j ? Math.sqrt(Math.max(1e-18, sum)) : sum / (lower[j]?.[j] || 1);
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    let sum = rhs[i] ?? 0;
    for (let k = 0; k < i; k += 1) sum -= (lower[i]?.[k] ?? 0) * (y[k] ?? 0);
    y[i] = sum / (lower[i]?.[i] || 1);
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = y[i] ?? 0;
    for (let k = i + 1; k < n; k += 1) sum -= (lower[k]?.[i] ?? 0) * (x[k] ?? 0);
    x[i] = sum / (lower[i]?.[i] || 1);
  }
  return x;
}
