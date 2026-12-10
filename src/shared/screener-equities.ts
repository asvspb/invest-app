/**
 * @fileoverview Pure two-stage Knock-Out & scoring rules for Russian equities (TQBR).
 */

import { EQUITY_PASSPORTS } from "./screener-equity-registry";
import {
  buildScreenerResponse,
  clamp01,
  computeSpreadBps,
  gradeForScore,
  normalizeBreakdown,
} from "./screener-registry";
import type {
  EquityDividendItem,
  EquitySeriesPoint,
  RawEquityCandidate,
  ScoreBreakdownItem,
  ScreenerEvalContext,
  ScreenerItem,
  ScreenerResponse,
} from "./screener-types";

const MIN_ADV_RUB = 100_000_000;
const MIN_COMMON_DAYS = 180;
const MAX_DRAWDOWN_PCT = 35;
const MIN_RS_6M_PCT = -15;
const LOOKBACK_6M_DAYS = 126;
const TRADING_DAYS_YEAR = 252;
const MS_PER_YEAR = 365.25 * 86_400_000;

export interface SeriesStats {
  commonDays: number;
  maxDrawdownPct: number;
  annualVolPct: number;
  rs6mPct: number;
}

export function alignCommonCloses(
  asset: EquitySeriesPoint[],
  benchmark: EquitySeriesPoint[],
): Array<{ date: string; asset: number; bench: number }> {
  const benchMap = new Map(benchmark.map((p) => [p.date, p.close]));
  const seen = new Set<string>();
  const aligned: Array<{ date: string; asset: number; bench: number }> = [];
  for (const pt of asset) {
    if (pt.close <= 0 || seen.has(pt.date)) continue;
    const b = benchMap.get(pt.date);
    if (b !== undefined && b > 0) {
      seen.add(pt.date);
      aligned.push({ date: pt.date, asset: pt.close, bench: b });
    }
  }
  return aligned;
}

export function computeEquitySeriesStats(
  history: EquitySeriesPoint[],
  imoex: EquitySeriesPoint[],
): SeriesStats {
  const aligned = alignCommonCloses(history, imoex);
  if (aligned.length < 2) {
    return { commonDays: aligned.length, maxDrawdownPct: 0, annualVolPct: 0, rs6mPct: 0 };
  }
  let peak = aligned[0]!.asset;
  let maxDd = 0;
  const logRets: number[] = [];
  for (let i = 0; i < aligned.length; i += 1) {
    const cur = aligned[i]!.asset;
    if (cur > peak) peak = cur;
    const dd = peak > 0 ? ((peak - cur) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    if (i > 0) {
      const prev = aligned[i - 1]!.asset;
      if (prev > 0 && cur > 0) logRets.push(Math.log(cur / prev));
    }
  }
  const mean = logRets.length > 0 ? logRets.reduce((s, r) => s + r, 0) / logRets.length : 0;
  const variance = logRets.length > 1
    ? logRets.reduce((s, r) => s + (r - mean) ** 2, 0) / (logRets.length - 1)
    : 0;
  const annualVolPct = Math.sqrt(variance) * Math.sqrt(TRADING_DAYS_YEAR) * 100;

  const lastIdx = aligned.length - 1;
  const baseIdx = Math.max(0, lastIdx - LOOKBACK_6M_DAYS);
  const aRet = aligned[lastIdx]!.asset / aligned[baseIdx]!.asset - 1;
  const bRet = aligned[lastIdx]!.bench / aligned[baseIdx]!.bench - 1;
  const rs6mPct = (aRet - bRet) * 100;

  return {
    commonDays: aligned.length,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    annualVolPct: Number(annualVolPct.toFixed(2)),
    rs6mPct: Number(rs6mPct.toFixed(2)),
  };
}

function countDividendYears(dividends: EquityDividendItem[], asOfDate: string): { yearsHit: number; recent12m: boolean } {
  const asOfMs = Date.parse(asOfDate);
  const asOfYear = Number(asOfDate.slice(0, 4));
  const years = new Set<number>();
  let recent12m = false;
  for (const d of dividends) {
    if (d.value <= 0 || !d.registryCloseDate || d.registryCloseDate > asOfDate) continue;
    const yr = Number(d.registryCloseDate.slice(0, 4));
    if (yr >= asOfYear - 4 && yr <= asOfYear) years.add(yr);
    const dMs = Date.parse(d.registryCloseDate);
    if (Number.isFinite(asOfMs) && Number.isFinite(dMs) && asOfMs - dMs <= MS_PER_YEAR) {
      recent12m = true;
    }
  }
  return { yearsHit: Math.min(5, years.size), recent12m };
}

function resolveAdv60d(row: RawEquityCandidate): number {
  if (row.adv60dRub !== undefined && row.adv60dRub !== null && row.adv60dRub > 0) return row.adv60dRub;
  const tail = row.history.slice(-60).map((p) => p.valueRub ?? 0).filter((v) => v > 0);
  if (tail.length > 0) return tail.reduce((s, v) => s + v, 0) / tail.length;
  return row.dailyVolumeRub;
}

function evaluateSingleEquity(
  row: RawEquityCandidate,
  imoex: EquitySeriesPoint[],
  ctx: ScreenerEvalContext,
): ScreenerItem {
  const passport = EQUITY_PASSPORTS[row.secid];
  const stats = computeEquitySeriesStats(row.history, imoex);
  const advRub = resolveAdv60d(row);
  const div = countDividendYears(row.dividends, ctx.asOfDate);
  const spreadBps = computeSpreadBps(row.bid, row.ask);
  const lotCostRub = row.priceRub > 0 ? Math.round(row.priceRub * row.lotSize) : null;

  const reasons: string[] = [];
  if (row.priceRub <= 0) reasons.push("Нет рыночной котировки");
  if (row.listLevel !== 1) reasons.push("Вне 1-го котировального списка MOEX");
  if (!passport || passport.debtTier === "AVOID" || passport.debtTier === "WATCH") {
    reasons.push("Высокая долговая нагрузка / корпоративный стоп-флаг (реестр качества)");
  }
  if (advRub < MIN_ADV_RUB) reasons.push("Низкая ликвидность ADV_60d (< 100 млн ₽/день)");
  if (stats.commonDays < MIN_COMMON_DAYS) reasons.push("Недостаточная история торгов (< 180 дней)");
  if (stats.maxDrawdownPct > MAX_DRAWDOWN_PCT) reasons.push("Глубокая просадка за 12 мес. (> 35 %)");
  if (stats.rs6mPct < MIN_RS_6M_PCT) reasons.push("Слабый тренд: отставание от IMOEX > 15 п.п. за 6 мес.");

  const subCategoryRu = passport?.sectorRu ?? "Акции РФ";
  if (reasons.length > 0 || !passport) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "equities",
      subCategoryRu, grade: "REJECT", score: 0, passedGates: false, rejectReasonsRu: reasons,
      yieldOrTerPercent: null, durationYears: null, maturityDate: null, lotCostRub,
      dailyVolumeRub: advRub, spreadBps, currency: "RUB", iis3Eligible: true, ldvEligible: true,
      breakdown: [], rs6mPercent: stats.rs6mPct, maxDrawdown1yPercent: stats.maxDrawdownPct,
      dividendYearsHit: div.yearsHit,
    };
  }

  const tierPts = passport.debtTier === "LOW" ? 15 : 8;
  const ddPts = clamp01((MAX_DRAWDOWN_PCT - stats.maxDrawdownPct) / 25) * 12;
  const volPts = clamp01((45 - stats.annualVolPct) / 25) * 8;
  const divPts = (div.yearsHit / 5) * 25 + (div.recent12m ? 10 : 0);
  const rsPts = clamp01((stats.rs6mPct + 10) / 30) * 20;
  const liqPts = clamp01(Math.log10(advRub / MIN_ADV_RUB) / Math.log10(20)) * 10;

  const rawBreakdown: ScoreBreakdownItem[] = [
    { key: "quality", labelRu: "Качество баланса и Low-Vol", points: tierPts + ddPts + volPts, maxPoints: 35, actualRu: `Долг ${passport.debtTier} · MaxDD ${stats.maxDrawdownPct}% · Vol ${stats.annualVolPct}%`, provenance: "passport" },
    { key: "dividends", labelRu: "Дивидендная регулярность (5 лет)", points: divPts, maxPoints: 35, actualRu: `Выплаты ${div.yearsHit}/5 лет${div.recent12m ? " · за 12 мес. ✓" : ""}`, provenance: "fact_iss" },
    { key: "momentum", labelRu: "Относительная сила RS_6M и ADV", points: rsPts + liqPts, maxPoints: 30, actualRu: `RS_6M ${stats.rs6mPct >= 0 ? "+" : ""}${stats.rs6mPct}% к IMOEX · ADV ${Math.round(advRub / 1e6)} млн ₽`, provenance: "fact_iss" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: row.secid, isin: row.isin, shortName: row.shortName, group: "equities",
    subCategoryRu, grade: gradeForScore(true, score), score, passedGates: true, rejectReasonsRu: [],
    yieldOrTerPercent: null, durationYears: null, maturityDate: null, lotCostRub,
    dailyVolumeRub: advRub, spreadBps, currency: "RUB", iis3Eligible: true, ldvEligible: true,
    breakdown, rs6mPercent: stats.rs6mPct, maxDrawdown1yPercent: stats.maxDrawdownPct,
    dividendYearsHit: div.yearsHit,
  };
}

export function evaluateEquityCandidates(
  rows: RawEquityCandidate[],
  imoexSeries: EquitySeriesPoint[],
  ctx: ScreenerEvalContext,
): ScreenerResponse {
  return buildScreenerResponse("equities", rows.map((r) => evaluateSingleEquity(r, imoexSeries, ctx)), ctx);
}
