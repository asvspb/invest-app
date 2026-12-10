/**
 * @fileoverview Pure two-stage Knock-Out & scoring rules for OFZ (TQOB) and replacement/FX bonds (TQCB/TQOY).
 */

import { parseIsoDate } from "./bond-dates";
import {
  buildScreenerResponse,
  clamp01,
  computeSpreadBps,
  gradeForScore,
  isSubordinatedPattern,
  normalizeBreakdown,
  resolveIssuerTier,
} from "./screener-registry";
import type {
  RawBondCandidate,
  ScoreBreakdownItem,
  ScreenerCurrency,
  ScreenerEvalContext,
  ScreenerItem,
  ScreenerResponse,
} from "./screener-types";

const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";
const MIN_DAYS_TO_MATURITY = 90;
const MS_PER_DAY = 86_400_000;

const OFZ_MIN_VOLUME_RUB = 20_000_000;
const OFZ_MAX_SPREAD_BPS = 25;
const OFZ_MAX_YIELD = 35;

const REP_MIN_VOLUME_RUB = 5_000_000;
const REP_MAX_SPREAD_BPS = 80;
const REP_MIN_YIELD = 1.0;
const REP_MAX_YIELD = 15.0;
const REP_ALLOWED_FX = new Set(["USD", "EUR", "CNY"]);

function daysToMaturity(matDate: string | null, asOfDate: string): number | null {
  if (!matDate) return null;
  const matMs = parseIsoDate(matDate);
  const asOfMs = parseIsoDate(asOfDate);
  if (matMs === null || asOfMs === null) return null;
  return Math.round((matMs - asOfMs) / MS_PER_DAY);
}

function evaluateSingleOfz(row: RawBondCandidate, ctx: ScreenerEvalContext): ScreenerItem {
  const reasons: string[] = [];
  if (row.pricePercent <= 0 || row.faceValue <= 0) reasons.push("Нет рыночной котировки");
  if (row.bondType !== FIXED_COUPON) {
    reasons.push("Плавающий/индексируемый купон или амортизация (не ОФЗ-ПД)");
  }
  if (row.offerDate !== null && row.offerDate > ctx.asOfDate) reasons.push("Наличие оферты");
  const dtm = daysToMaturity(row.matDate, ctx.asOfDate);
  if (dtm === null || dtm < MIN_DAYS_TO_MATURITY) reasons.push("До погашения менее 90 дней");
  if (row.yieldPercent <= 0 || row.yieldPercent > OFZ_MAX_YIELD) {
    reasons.push("Некорректная или нерыночная доходность YTM");
  }
  if (row.dailyVolumeRub < OFZ_MIN_VOLUME_RUB) reasons.push("Низкий дневной оборот (< 20 млн ₽)");
  const spreadBps = computeSpreadBps(row.bid, row.ask);
  if (spreadBps !== null && spreadBps > OFZ_MAX_SPREAD_BPS) {
    reasons.push("Широкий спред стакана (> 25 б.п.)");
  }

  const lotCostRub = row.pricePercent > 0 && row.faceValue > 0
    ? Math.round((row.pricePercent / 100) * row.faceValue * row.lotSize)
    : null;
  const passed = reasons.length === 0;
  if (!passed) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "ofz",
      subCategoryRu: "ОФЗ-ПД", grade: "REJECT", score: 0, passedGates: false,
      rejectReasonsRu: reasons, yieldOrTerPercent: row.yieldPercent > 0 ? row.yieldPercent : null,
      durationYears: row.durationYears, maturityDate: row.matDate, lotCostRub,
      dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency: "RUB",
      iis3Eligible: true, ldvEligible: true, breakdown: [],
    };
  }

  const dur = row.durationYears ?? Math.max(0.25, (dtm ?? 365) / 365);
  const targetDur = Math.min(Math.max(1, ctx.horizonYears), 4.5);
  const ytmPts = clamp01((row.yieldPercent - (ctx.keyRatePercent - 3)) / 5) * 40;
  const volPts = clamp01(Math.log10(row.dailyVolumeRub / OFZ_MIN_VOLUME_RUB) / Math.log10(25)) * 20;
  const spPts = spreadBps === null ? 6 : clamp01((OFZ_MAX_SPREAD_BPS - spreadBps) / 22) * 10;
  const durPts = clamp01(1 - Math.abs(dur - targetDur) / 4) * 20;
  const discPts = clamp01((100 - row.pricePercent) / 25) * 10;

  const rawBreakdown: ScoreBreakdownItem[] = [
    { key: "ytm", labelRu: "Премия YTM к КС ЦБ", points: ytmPts, maxPoints: 40, actualRu: `YTM ${row.yieldPercent.toFixed(2)} % (КС ${ctx.keyRatePercent.toFixed(1)} %)`, provenance: "fact_iss" },
    { key: "liq", labelRu: "Ликвидность и узость спреда", points: volPts + spPts, maxPoints: 30, actualRu: `${Math.round(row.dailyVolumeRub / 1e6)} млн ₽/д · спред ${spreadBps !== null ? `${spreadBps} б.п.` : "стакан закрыт"}`, provenance: "fact_iss" },
    { key: "dur_disc", labelRu: "Дюрация к горизонту H и дисконт", points: durPts + discPts, maxPoints: 30, actualRu: `D = ${dur.toFixed(2)} г. (цель ${targetDur.toFixed(1)}) · цена ${row.pricePercent.toFixed(1)} %`, provenance: "model" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: row.secid, isin: row.isin, shortName: row.shortName, group: "ofz",
    subCategoryRu: "ОФЗ-ПД", grade: gradeForScore(true, score), score, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: row.yieldPercent, durationYears: dur,
    maturityDate: row.matDate, lotCostRub, dailyVolumeRub: row.dailyVolumeRub,
    spreadBps, currency: "RUB", iis3Eligible: true, ldvEligible: true, breakdown,
  };
}

function evaluateSingleReplacement(row: RawBondCandidate, ctx: ScreenerEvalContext): ScreenerItem {
  const reasons: string[] = [];
  if (row.pricePercent <= 0 || row.faceValue <= 0) reasons.push("Нет рыночной котировки");
  if (row.listLevel > 2) reasons.push("Уровень листинга ниже 2-го (3-й эшелон)");
  if (isSubordinatedPattern(row.shortName, row.secid) || !row.matDate) {
    reasons.push("Субординированный или бессрочный выпуск");
  }
  if (row.offerDate !== null && row.offerDate > ctx.asOfDate) reasons.push("Наличие оферты");
  const issuer = resolveIssuerTier(row.shortName, row.secid);
  if (!issuer) reasons.push("Эмитент вне подтверждённого тира AAA/AA экспортёров");
  const dtm = daysToMaturity(row.matDate, ctx.asOfDate);
  if (dtm === null || dtm < MIN_DAYS_TO_MATURITY) reasons.push("До погашения менее 90 дней");
  if (row.yieldPercent < REP_MIN_YIELD || row.yieldPercent > REP_MAX_YIELD) {
    reasons.push("Аномальная валютная YTM (вне коридора 1–15 %)");
  }
  if (row.dailyVolumeRub < REP_MIN_VOLUME_RUB) reasons.push("Низкий дневной оборот (< 5 млн ₽)");
  const spreadBps = computeSpreadBps(row.bid, row.ask);
  if (spreadBps !== null && spreadBps > REP_MAX_SPREAD_BPS) {
    reasons.push("Широкий спред стакана (> 80 б.п.)");
  }

  const currency: ScreenerCurrency = REP_ALLOWED_FX.has(row.faceUnit)
    ? (row.faceUnit as ScreenerCurrency) : "USD";
  const fxRate = ctx.fxRates?.[currency] ?? (currency === "CNY" ? 13.8 : 100);
  const lotCostRub = row.pricePercent > 0 && row.faceValue > 0
    ? Math.round((row.pricePercent / 100) * row.faceValue * fxRate * row.lotSize)
    : null;
  const subCategoryRu = `Замещающая ${currency}`;
  const passed = reasons.length === 0;
  if (!passed) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "replacement",
      subCategoryRu, grade: "REJECT", score: 0, passedGates: false, rejectReasonsRu: reasons,
      yieldOrTerPercent: row.yieldPercent > 0 ? row.yieldPercent : null,
      durationYears: row.durationYears, maturityDate: row.matDate, lotCostRub,
      dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency,
      iis3Eligible: true, ldvEligible: true, breakdown: [],
    };
  }

  const creditPts = issuer?.tier === "AAA" ? 35 : 24;
  const ytmPts = clamp01((row.yieldPercent - 3) / 7) * 30;
  const lotPts = lotCostRub === null ? 4 : lotCostRub <= 20_000 ? 20 : lotCostRub <= 110_000 ? 12 : 4;
  const volPts = clamp01(Math.log10(row.dailyVolumeRub / REP_MIN_VOLUME_RUB) / Math.log10(20)) * 10;
  const spPts = spreadBps === null ? 3 : clamp01((REP_MAX_SPREAD_BPS - spreadBps) / 70) * 5;

  const rawBreakdown: ScoreBreakdownItem[] = [
    { key: "credit", labelRu: "Кредитный тир эмитента", points: creditPts, maxPoints: 35, actualRu: `${issuer?.issuerRu} (${issuer?.tier})`, provenance: "passport" },
    { key: "ytm", labelRu: "Валютная YTM в здоровом коридоре", points: ytmPts, maxPoints: 30, actualRu: `${row.yieldPercent.toFixed(2)} % в ${currency}`, provenance: "fact_iss" },
    { key: "lot", labelRu: "Гранулярность лота под гейт G8", points: lotPts, maxPoints: 20, actualRu: `Лот ≈ ${lotCostRub?.toLocaleString("ru-RU") ?? "—"} ₽`, provenance: "fact_cbr" },
    { key: "liq", labelRu: "Оборот и узость спреда", points: volPts + spPts, maxPoints: 15, actualRu: `${Math.round(row.dailyVolumeRub / 1e6)} млн ₽/д · спред ${spreadBps !== null ? `${spreadBps} б.п.` : "стакан закрыт"}`, provenance: "fact_iss" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: row.secid, isin: row.isin, shortName: row.shortName, group: "replacement",
    subCategoryRu, grade: gradeForScore(true, score), score, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: row.yieldPercent,
    durationYears: row.durationYears, maturityDate: row.matDate, lotCostRub,
    dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency,
    iis3Eligible: true, ldvEligible: true, breakdown,
  };
}

export function evaluateOfzCandidates(rows: RawBondCandidate[], ctx: ScreenerEvalContext): ScreenerResponse {
  return buildScreenerResponse("ofz", rows.map((row) => evaluateSingleOfz(row, ctx)), ctx);
}

export function evaluateReplacementCandidates(rows: RawBondCandidate[], ctx: ScreenerEvalContext): ScreenerResponse {
  const fxOnly = rows.filter((row) => REP_ALLOWED_FX.has(row.faceUnit));
  return buildScreenerResponse("replacement", fxOnly.map((row) => evaluateSingleReplacement(row, ctx)), ctx);
}
