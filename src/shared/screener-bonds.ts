/**
 * @fileoverview Pure two-stage Knock-Out & scoring rules for OFZ (TQOB) and replacement/FX bonds (TQCB/TQOY).
 */

import {
  buildScreenerResponse,
  clamp01,
  computeSpreadBps,
  daysToMaturity,
  gradeForScore,
  isSubordinatedPattern,
  normalizeBreakdown,
  resolveIssuerTier,
} from "./screener-registry";
import { isFloaterBondType } from "./floater-model";
import { htmCreditBreakdown, htmEffectiveMaturity, htmGateReasons, htmOfzBreakdown, isHtm } from "./screener-htm";
import { couponFields } from "./screener-registry";
import type {
  RawBondCandidate,
  ScoreBreakdownItem,
  ScreenerCurrency,
  ScreenerEvalContext,
  ScreenerItem,
  ScreenerResponse,
} from "./screener-types";

export const FIXED_COUPON = "Облигация с фиксированным (известным) купоном";
const NOT_FIXED_COUPON_REASON = "Плавающий/индексируемый купон или амортизация (не ОФЗ-ПД)";
/** ОФЗ-ПК остаются REJECT: YTM/дюрация ISS для них ложны — моделировать в конструкторах. */
const FLOATER_REJECT_REASON = "Флоатер (ОФЗ-ПК): YTM/дюрация ISS ненадёжны — моделируйте "
  + "в «Модельном конструкторе»/«Сценариях ИИС-3»";
/** Подкатегория ОФЗ по типу бумаги: ПД / ПК / ИН / прочее (не ПД). */
function ofzSubCategoryRu(row: RawBondCandidate): string {
  const btRaw = row.bondType ?? "";
  if (btRaw === FIXED_COUPON) return "ОФЗ-ПД";
  if (isFloaterBondType(btRaw)) return "ОФЗ-ПК (флоатер)";
  const bt = btRaw.toLowerCase();
  if (bt.includes("индексируемым")) return "ОФЗ-ИН (линкер)";
  if (bt.includes("амортизир")) return "ОФЗ-АД (амортизация)";
  return bt === "" ? "ОФЗ" : "ОФЗ (прочий тип)";
}
const MIN_DAYS_TO_MATURITY = 90;

const OFZ_MIN_VOLUME_RUB = 20_000_000;
const OFZ_MAX_SPREAD_BPS = 25;
const OFZ_MAX_YIELD = 35;

const REP_MIN_VOLUME_RUB = 5_000_000;
const REP_MAX_SPREAD_BPS = 80;
const REP_MIN_YIELD = 1.0;
const REP_MAX_YIELD = 15.0;
const REP_ALLOWED_FX = new Set(["USD", "EUR", "CNY"]);

function evaluateSingleOfz(row: RawBondCandidate, ctx: ScreenerEvalContext): ScreenerItem {
  const reasons: string[] = [];
  const htm = isHtm(ctx);
  if (row.pricePercent <= 0 || row.faceValue <= 0) reasons.push("Нет рыночной котировки");
  if (row.bondType !== FIXED_COUPON) {
    reasons.push(isFloaterBondType(row.bondType) ? FLOATER_REJECT_REASON : NOT_FIXED_COUPON_REASON);
  }
  if (htm) {
    reasons.push(...htmGateReasons(row, ctx));
  } else {
    if (row.offerDate !== null && row.offerDate > ctx.asOfDate) reasons.push("Наличие оферты");
    const dtmA = daysToMaturity(row.matDate, ctx.asOfDate);
    if (dtmA === null || dtmA < MIN_DAYS_TO_MATURITY) reasons.push("До погашения менее 90 дней");
    if (!row.marketClosed && row.dailyVolumeRub < OFZ_MIN_VOLUME_RUB) {
      reasons.push("Низкий дневной оборот (< 20 млн ₽)");
    }
  }
  if (row.yieldPercent <= 0 || row.yieldPercent > OFZ_MAX_YIELD) {
    reasons.push("Некорректная или нерыночная доходность YTM");
  }
  const spreadBps = computeSpreadBps(row.bid, row.ask);
  if (spreadBps !== null && spreadBps > OFZ_MAX_SPREAD_BPS) {
    reasons.push("Широкий спред стакана (> 25 б.п.)");
  }

  const lotCostRub = row.pricePercent > 0 && row.faceValue > 0
    ? Math.round((row.pricePercent / 100) * row.faceValue * row.lotSize)
    : null;
  const effMat = htm ? htmEffectiveMaturity(row) : row.matDate;
  const passed = reasons.length === 0;
  if (!passed) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "ofz",
      subCategoryRu: ofzSubCategoryRu(row), grade: "REJECT", score: 0, passedGates: false,
      rejectReasonsRu: reasons, yieldOrTerPercent: row.yieldPercent > 0 ? row.yieldPercent : null,
      durationYears: row.durationYears, maturityDate: effMat, lotCostRub,
      dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency: "RUB",
      ...couponFields(row), iis3Eligible: true, ldvEligible: true, breakdown: [],
    };
  }

  const dtm = daysToMaturity(effMat, ctx.asOfDate);
  const dur = row.durationYears ?? Math.max(0.25, (dtm ?? 365) / 365);
  const targetDur = Math.min(Math.max(1, ctx.horizonYears), 4.5);
  const ytmPts = clamp01((row.yieldPercent - (ctx.keyRatePercent - 3)) / 5) * 40;
  const volPts = row.marketClosed
    ? 10
    : clamp01(Math.log10(row.dailyVolumeRub / OFZ_MIN_VOLUME_RUB) / Math.log10(25)) * 20;
  const spPts = spreadBps === null ? 6 : clamp01((OFZ_MAX_SPREAD_BPS - spreadBps) / 22) * 10;
  const durPts = clamp01(1 - Math.abs(dur - targetDur) / 4) * 20;
  const discPts = clamp01((100 - row.pricePercent) / 25) * 10;

  const rawBreakdown: ScoreBreakdownItem[] = htm
    ? htmOfzBreakdown(row, ctx, spreadBps)
    : [
    { key: "ytm", labelRu: "Премия YTM к КС ЦБ", points: ytmPts, maxPoints: 40, actualRu: `YTM ${row.yieldPercent.toFixed(2)} % (КС ${ctx.keyRatePercent.toFixed(1)} %)`, provenance: "fact_iss" },
    { key: "liq", labelRu: "Ликвидность и узость спреда", points: volPts + spPts, maxPoints: 30, actualRu: `${Math.round(row.dailyVolumeRub / 1e6)} млн ₽/д · спред ${spreadBps !== null ? `${spreadBps} б.п.` : "стакан закрыт"}`, provenance: "fact_iss" },
    { key: "dur_disc", labelRu: "Дюрация к горизонту H и дисконт", points: durPts + discPts, maxPoints: 30, actualRu: `D = ${dur.toFixed(2)} г. (цель ${targetDur.toFixed(1)}) · цена ${row.pricePercent.toFixed(1)} %`, provenance: "model" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: row.secid, isin: row.isin, shortName: row.shortName, group: "ofz",
    subCategoryRu: ofzSubCategoryRu(row), grade: gradeForScore(true, score), score, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: row.yieldPercent, durationYears: dur,
    maturityDate: effMat, lotCostRub, dailyVolumeRub: row.dailyVolumeRub,
    spreadBps, currency: "RUB", ...couponFields(row), iis3Eligible: true, ldvEligible: true, breakdown,
  };
}

function evaluateSingleReplacement(row: RawBondCandidate, ctx: ScreenerEvalContext): ScreenerItem {
  const reasons: string[] = [];
  const htm = isHtm(ctx);
  if (row.pricePercent <= 0 || row.faceValue <= 0) reasons.push("Нет рыночной котировки");
  if (row.listLevel > 2) reasons.push("Уровень листинга ниже 2-го (3-й эшелон)");
  if (isSubordinatedPattern(row.shortName, row.secid) || !row.matDate) {
    reasons.push("Субординированный или бессрочный выпуск");
  }
  if (htm) {
    reasons.push(...htmGateReasons(row, ctx));
  } else {
    if (row.offerDate !== null && row.offerDate > ctx.asOfDate) reasons.push("Наличие оферты");
    const dtmA = daysToMaturity(row.matDate, ctx.asOfDate);
    if (dtmA === null || dtmA < MIN_DAYS_TO_MATURITY) reasons.push("До погашения менее 90 дней");
    if (!row.marketClosed && row.dailyVolumeRub < REP_MIN_VOLUME_RUB) {
      reasons.push("Низкий дневной оборот (< 5 млн ₽)");
    }
  }
  const issuer = resolveIssuerTier(row.shortName, row.secid);
  if (!issuer) reasons.push("Эмитент вне подтверждённого тира AAA/AA экспортёров");
  if (row.yieldPercent < REP_MIN_YIELD || row.yieldPercent > REP_MAX_YIELD) {
    reasons.push("Аномальная валютная YTM (вне коридора 1–15 %)");
  }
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
  const effMat = htm ? htmEffectiveMaturity(row) : row.matDate;
  const passed = reasons.length === 0;
  if (!passed) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "replacement",
      subCategoryRu, grade: "REJECT", score: 0, passedGates: false, rejectReasonsRu: reasons,
      yieldOrTerPercent: row.yieldPercent > 0 ? row.yieldPercent : null,
      durationYears: row.durationYears, maturityDate: effMat, lotCostRub,
      dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency,
      ...couponFields(row), iis3Eligible: true, ldvEligible: true, breakdown: [],
    };
  }

  const creditPts = issuer?.tier === "AAA" ? 35 : 24;
  const ytmPts = clamp01((row.yieldPercent - 3) / 7) * 30;
  const lotPts = lotCostRub === null ? 4 : lotCostRub <= 20_000 ? 20 : lotCostRub <= 110_000 ? 12 : 4;
  const volPts = row.marketClosed
    ? 5
    : clamp01(Math.log10(row.dailyVolumeRub / REP_MIN_VOLUME_RUB) / Math.log10(20)) * 10;
  const spPts = spreadBps === null ? 3 : clamp01((REP_MAX_SPREAD_BPS - spreadBps) / 70) * 5;

  const rawBreakdown: ScoreBreakdownItem[] = htm
    ? htmCreditBreakdown(row, ctx, spreadBps, issuer?.tier ?? "AA", 3, 7, REP_MAX_SPREAD_BPS)
    : [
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
    durationYears: row.durationYears, maturityDate: effMat, lotCostRub,
    dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency,
    ...couponFields(row), iis3Eligible: true, ldvEligible: true, breakdown,
  };
}

const CORP_MIN_VOLUME_RUB = 10_000_000;
const CORP_MAX_SPREAD_BPS = 50;
const CORP_MAX_SPREAD_OVER_KR_PP = 6.0;
const CORP_MAX_DAYS = 4.5 * 365.25;

function evaluateSingleCorpRub(row: RawBondCandidate, ctx: ScreenerEvalContext): ScreenerItem {
  const reasons: string[] = [];
  const htm = isHtm(ctx);
  if (row.pricePercent <= 0 || row.faceValue <= 0) reasons.push("Нет рыночной котировки");
  if (row.bondType !== FIXED_COUPON) reasons.push("Не фиксированный купон (амортизация / флоатер)");
  if (row.listLevel > 2) reasons.push("Уровень листинга ниже 2-го (3-й эшелон)");
  if (isSubordinatedPattern(row.shortName, row.secid) || !row.matDate) {
    reasons.push("Субординированный или бессрочный выпуск");
  }
  if (htm) {
    reasons.push(...htmGateReasons(row, ctx));
  } else {
    if (row.offerDate !== null && row.offerDate > ctx.asOfDate) reasons.push("Наличие оферты");
    const dtmA = daysToMaturity(row.matDate, ctx.asOfDate);
    if (dtmA === null || dtmA < MIN_DAYS_TO_MATURITY || dtmA > CORP_MAX_DAYS) {
      reasons.push("Срок до погашения вне окна 90 дн. – 4,5 г.");
    }
    if (!row.marketClosed && row.dailyVolumeRub < CORP_MIN_VOLUME_RUB) {
      reasons.push("Низкий дневной оборот (< 10 млн ₽)");
    }
  }
  const issuer = resolveIssuerTier(row.shortName, row.secid);
  if (!issuer) reasons.push("Эмитент вне подтверждённого тира AAA/AA");
  if (row.yieldPercent <= 0 || row.yieldPercent - ctx.keyRatePercent > CORP_MAX_SPREAD_OVER_KR_PP) {
    reasons.push("Аномальный кредитный спред к КС (> 600 б.п.)");
  }
  const spreadBps = computeSpreadBps(row.bid, row.ask);
  if (spreadBps !== null && spreadBps > CORP_MAX_SPREAD_BPS) {
    reasons.push("Широкий спред стакана (> 50 б.п.)");
  }

  const lotCostRub = row.pricePercent > 0 && row.faceValue > 0
    ? Math.round((row.pricePercent / 100) * row.faceValue * row.lotSize)
    : null;
  const subCategoryRu = issuer ? `Корпорат ${issuer.tier}` : "Корпорат RUB";
  const effMat = htm ? htmEffectiveMaturity(row) : row.matDate;
  if (reasons.length > 0 || !issuer) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "corp_bonds",
      subCategoryRu, grade: "REJECT", score: 0, passedGates: false, rejectReasonsRu: reasons,
      yieldOrTerPercent: row.yieldPercent > 0 ? row.yieldPercent : null,
      durationYears: row.durationYears, maturityDate: effMat, lotCostRub,
      dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency: "RUB",
      ...couponFields(row), iis3Eligible: true, ldvEligible: true, breakdown: [],
    };
  }

  const dur = row.durationYears ?? Math.max(0.25, (daysToMaturity(effMat, ctx.asOfDate) ?? 365) / 365);
  const creditPts = issuer.tier === "AAA" ? 35 : 24;
  const prem = row.yieldPercent - ctx.keyRatePercent;
  const ytmPts = clamp01((prem - 0.5) / 4) * 30;
  const durPts = clamp01(1 - Math.abs(dur - 2.0) / 2.2) * 20;
  const volPts = row.marketClosed ? 5 : clamp01(Math.log10(row.dailyVolumeRub / CORP_MIN_VOLUME_RUB) / Math.log10(20)) * 10;
  const spPts = spreadBps === null ? 3 : clamp01((CORP_MAX_SPREAD_BPS - spreadBps) / 45) * 5;
  const rawBreakdown: ScoreBreakdownItem[] = htm
    ? htmCreditBreakdown(row, ctx, spreadBps, issuer.tier, ctx.keyRatePercent + 0.5, 4, CORP_MAX_SPREAD_BPS)
    : [
    { key: "credit", labelRu: "Кредитный тир эмитента", points: creditPts, maxPoints: 35, actualRu: `${issuer.issuerRu} (${issuer.tier})`, provenance: "passport" },
    { key: "ytm", labelRu: "Премия YTM к КС (до 600 б.п.)", points: ytmPts, maxPoints: 30, actualRu: `YTM ${row.yieldPercent.toFixed(2)} % (+${prem.toFixed(2)} п.п. к КС)`, provenance: "fact_iss" },
    { key: "dur", labelRu: "Дюрация 1–3 года", points: durPts, maxPoints: 20, actualRu: `D = ${dur.toFixed(2)} г.`, provenance: "model" },
    { key: "liq", labelRu: "Оборот и узость спреда", points: volPts + spPts, maxPoints: 15, actualRu: `${Math.round(row.dailyVolumeRub / 1e6)} млн ₽/д`, provenance: "fact_iss" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: row.secid, isin: row.isin, shortName: row.shortName, group: "corp_bonds",
    subCategoryRu, grade: gradeForScore(true, score), score, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: row.yieldPercent, durationYears: dur,
    maturityDate: effMat, lotCostRub, dailyVolumeRub: row.dailyVolumeRub,
    spreadBps, currency: "RUB", ...couponFields(row), iis3Eligible: true, ldvEligible: true, breakdown,
  };
}

export function evaluateOfzCandidates(rows: RawBondCandidate[], ctx: ScreenerEvalContext): ScreenerResponse {
  return buildScreenerResponse("ofz", rows.map((row) => evaluateSingleOfz(row, ctx)), ctx);
}

export function evaluateReplacementCandidates(rows: RawBondCandidate[], ctx: ScreenerEvalContext): ScreenerResponse {
  const fxOnly = rows.filter((row) => REP_ALLOWED_FX.has(row.faceUnit));
  return buildScreenerResponse("replacement", fxOnly.map((row) => evaluateSingleReplacement(row, ctx)), ctx);
}

export function evaluateCorpRubCandidates(rows: RawBondCandidate[], ctx: ScreenerEvalContext): ScreenerResponse {
  const rubOnly = rows.filter((row) => row.faceUnit === "SUR" || row.faceUnit === "RUB");
  return buildScreenerResponse("corp_bonds", rubOnly.map((row) => evaluateSingleCorpRub(row, ctx)), ctx);
}
