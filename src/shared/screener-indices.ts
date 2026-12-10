/**
 * @fileoverview Pure regime radar & scoring for MOEX macro and sector indices vs RUSFAR & SMA-200.
 */

import { RS_6M_RED } from "./sector-rules";
import { alignCommonCloses, computeEquitySeriesStats } from "./screener-equities";
import {
  buildScreenerResponse,
  clamp01,
  gradeForScore,
  normalizeBreakdown,
} from "./screener-registry";
import type {
  EquitySeriesPoint,
  RawIndexInput,
  ScoreBreakdownItem,
  ScreenerEvalContext,
  ScreenerItem,
  ScreenerResponse,
} from "./screener-types";

const SMA_WINDOW = 200;
const DAYS_6M = 126;

function computeSmaRatio(series: EquitySeriesPoint[]): number | null {
  const valid = series.filter((p) => p.close > 0);
  if (valid.length === 0) return null;
  const slice = valid.slice(-SMA_WINDOW);
  const sma = slice.reduce((s, p) => s + p.close, 0) / slice.length;
  const last = valid[valid.length - 1]!.close;
  return sma > 0 ? Number((last / sma).toFixed(3)) : null;
}

function computeAnnualized6mReturnPct(series: EquitySeriesPoint[]): number {
  const valid = series.filter((p) => p.close > 0);
  if (valid.length < 2) return 0;
  const lastIdx = valid.length - 1;
  const baseIdx = Math.max(0, lastIdx - DAYS_6M);
  const span = Math.max(1, lastIdx - baseIdx);
  const ratio = valid[lastIdx]!.close / valid[baseIdx]!.close;
  return Number(((Math.pow(ratio, 252 / span) - 1) * 100).toFixed(2));
}

function buildBenchmarkIndexItem(idx: RawIndexInput, rusfarAnnualPct: number): ScreenerItem {
  const breakdown: ScoreBreakdownItem[] = [
    { key: "base", labelRu: "Безрисковый денежный ориентир", points: 80, maxPoints: 100, actualRu: `RUSFAR ≈ ${rusfarAnnualPct.toFixed(2)} % годовых`, provenance: "fact_iss" },
  ];
  return {
    secid: idx.secid, isin: null, shortName: idx.nameRu, group: "indices",
    subCategoryRu: "Безрисковый ориентир", grade: "A", score: 80, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: rusfarAnnualPct, durationYears: null,
    maturityDate: null, lotCostRub: null, dailyVolumeRub: null, spreadBps: null,
    currency: "RUB", iis3Eligible: false, ldvEligible: false, breakdown,
    rs6mPercent: 0, maxDrawdown1yPercent: 0, sma200Ratio: 1,
    regimeVerdictRu: "Эталон кэша (RUSFAR)",
  };
}

function evaluateSingleIndex(
  idx: RawIndexInput,
  imoexSeries: EquitySeriesPoint[],
  rusfarAnnualPct: number,
): ScreenerItem {
  if (idx.kind === "benchmark") return buildBenchmarkIndexItem(idx, rusfarAnnualPct);

  const valid = idx.series.filter((p) => p.close > 0);
  const stats = computeEquitySeriesStats(valid, imoexSeries);
  const smaRatio = computeSmaRatio(valid);
  const ann6mPct = computeAnnualized6mReturnPct(valid);
  const spreadVsRusfar = Number((ann6mPct - rusfarAnnualPct).toFixed(2));

  const reasons: string[] = [];
  if (valid.length < 60) reasons.push("Недостаточная история индекса (< 60 дней)");
  if (idx.kind === "sector") {
    const aligned = alignCommonCloses(valid, imoexSeries);
    if (aligned.length >= 60 && stats.rs6mPct < RS_6M_RED) {
      reasons.push(`Нисходящий сектор: RS_6M ${stats.rs6mPct}% < ${RS_6M_RED}% к IMOEX`);
    }
  }
  if (smaRatio !== null && smaRatio < 1 && stats.maxDrawdownPct > 20) {
    reasons.push(`Медвежий режим: цена ниже SMA-200 и просадка ${stats.maxDrawdownPct}%`);
  }
  if (idx.kind === "macro" && spreadVsRusfar < -15 && (smaRatio === null || smaRatio < 1)) {
    reasons.push("Защитный режим кэша: премия к RUSFAR отрицательна, тренд ниже SMA-200");
  }

  const subCategoryRu = idx.kind === "sector" ? "Секторный индекс" : "Макро-индекс";
  if (reasons.length > 0) {
    return {
      secid: idx.secid, isin: null, shortName: idx.nameRu, group: "indices",
      subCategoryRu, grade: "REJECT", score: 0, passedGates: false, rejectReasonsRu: reasons,
      yieldOrTerPercent: ann6mPct, durationYears: null, maturityDate: null,
      lotCostRub: null, dailyVolumeRub: null, spreadBps: null, currency: "RUB",
      iis3Eligible: false, ldvEligible: false, breakdown: [],
      rs6mPercent: stats.rs6mPct, maxDrawdown1yPercent: stats.maxDrawdownPct,
      sma200Ratio: smaRatio, regimeVerdictRu: "Слабый / Избегать",
    };
  }

  const momPts = clamp01((spreadVsRusfar + 10) / 25) * 40;
  const trendPts = (smaRatio !== null && smaRatio >= 1 ? 15 + clamp01((smaRatio - 1) / 0.1) * 5 : 4)
    + clamp01((25 - stats.maxDrawdownPct) / 25) * 15;
  const effPts = clamp01((ann6mPct / Math.max(5, stats.annualVolPct) + 0.5) / 2) * 25;

  const rawBreakdown: ScoreBreakdownItem[] = [
    { key: "rusfar", labelRu: "Импульс 6M сверх RUSFAR", points: momPts, maxPoints: 40, actualRu: `6M аннуал. ${ann6mPct}% (${spreadVsRusfar >= 0 ? "+" : ""}${spreadVsRusfar} п.п. к RUSFAR)`, provenance: "fact_iss" },
    { key: "trend", labelRu: "Тренд SMA-200 и просадка", points: trendPts, maxPoints: 35, actualRu: `SMA-200 ×${smaRatio ?? "—"} · MaxDD ${stats.maxDrawdownPct}%`, provenance: "model" },
    { key: "eff", labelRu: "Эффективность Return / Vol", points: effPts, maxPoints: 25, actualRu: `Vol ${stats.annualVolPct}% · RS_6M ${stats.rs6mPct}%`, provenance: "fact_iss" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  const grade = gradeForScore(true, score);
  const regimeVerdictRu = grade === "A" ? "Сильный тренд" : grade === "B" ? "Умеренно сильный" : "Нейтрально";

  return {
    secid: idx.secid, isin: null, shortName: idx.nameRu, group: "indices",
    subCategoryRu, grade, score, passedGates: true, rejectReasonsRu: [],
    yieldOrTerPercent: ann6mPct, durationYears: null, maturityDate: null,
    lotCostRub: null, dailyVolumeRub: null, spreadBps: null, currency: "RUB",
    iis3Eligible: false, ldvEligible: false, breakdown,
    rs6mPercent: stats.rs6mPct, maxDrawdown1yPercent: stats.maxDrawdownPct,
    sma200Ratio: smaRatio, regimeVerdictRu,
  };
}

export function evaluateIndexCandidates(
  indices: RawIndexInput[],
  ref: { imoexSeries: EquitySeriesPoint[]; rusfarAnnualPct: number },
  ctx: ScreenerEvalContext,
): ScreenerResponse {
  const items = indices.map((idx) => evaluateSingleIndex(idx, ref.imoexSeries, ref.rusfarAnnualPct));
  return buildScreenerResponse("indices", items, ctx);
}
