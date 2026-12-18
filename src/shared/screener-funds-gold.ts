/**
 * @fileoverview Pure two-stage Knock-Out & scoring rules for ETFs (TQTF) and Gold channels.
 */

import { parseIsoDate } from "./bond-dates";
import { METALS_CHANNEL_DEFAULTS } from "./metals-channels";
import {
  FUND_MAX_TER_PERCENT,
  FUND_PASSPORTS,
  buildScreenerResponse,
  clamp01,
  computeSpreadBps,
  daysToMaturity,
  gradeForScore,
  normalizeBreakdown,
  resolveIssuerTier,
} from "./screener-registry";
import type {
  RawBondCandidate,
  RawFundCandidate,
  RawGoldSpot,
  ScoreBreakdownItem,
  ScreenerEvalContext,
  ScreenerItem,
  ScreenerResponse,
} from "./screener-types";

const FUND_MIN_VOLUME_RUB = 20_000_000;
const FUND_MAX_SPREAD_BPS = 25;
const FUND_MIN_AUM_BLN = 5;
const GOLD_MAX_SPREAD_PCT = 2.0;
const GOLD_MIN_VOLUME_RUB = 10_000_000;
const MS_PER_YEAR = 365.25 * 86_400_000;

function evaluateSingleFund(row: RawFundCandidate): ScreenerItem {
  const reasons: string[] = [];
  const passport = FUND_PASSPORTS[row.secid];
  if (row.priceRub <= 0) reasons.push("Нет рыночной котировки");
  if (!passport) reasons.push("Нет подтверждённого паспорта TER и инфраструктуры (TD-44)");
  if (passport && !passport.ruInfrastructure) reasons.push("Инфраструктурный риск (иностранный контур)");
  const maxTer = passport ? FUND_MAX_TER_PERCENT[passport.category] : 1.0;
  if (passport && passport.terPercent > maxTer) {
    reasons.push(`Высокая комиссия УК TER (${passport.terPercent.toFixed(2)} % > лимита ${maxTer.toFixed(2)} %)`);
  }
  if (passport && passport.aumBillionRub < FUND_MIN_AUM_BLN) {
    reasons.push(`Малый размер СЧА (< ${FUND_MIN_AUM_BLN} млрд ₽)`);
  }
  if (!row.marketClosed && row.dailyVolumeRub < FUND_MIN_VOLUME_RUB) {
    reasons.push("Низкий дневной оборот (< 20 млн ₽)");
  }
  const spreadBps = computeSpreadBps(row.bid, row.ask);
  if (spreadBps !== null && spreadBps > FUND_MAX_SPREAD_BPS) {
    reasons.push("Широкий биржевой спред (> 25 б.п.)");
  }

  const lotCostRub = row.priceRub > 0 ? Number((row.priceRub * row.lotSize).toFixed(2)) : null;
  const subCategoryRu = passport?.categoryRu ?? "БПИФ (вне реестра)";
  const passed = reasons.length === 0 && passport !== undefined;
  if (!passed || !passport) {
    return {
      secid: row.secid, isin: row.isin, shortName: row.shortName, group: "funds",
      subCategoryRu, grade: "REJECT", score: 0, passedGates: false, rejectReasonsRu: reasons,
      yieldOrTerPercent: passport?.terPercent ?? null, durationYears: null, maturityDate: null,
      lotCostRub, dailyVolumeRub: row.dailyVolumeRub, spreadBps, currency: "RUB",
      iis3Eligible: true, ldvEligible: passport?.ldvEligible ?? false, breakdown: [],
      priceRub: row.priceRub, secName: row.secName ?? null,
    };
  }

  const bestTer = passport.category === "money_market" ? 0.20 : 0.40;
  const terSpan = Math.max(0.10, maxTer - bestTer);
  const terPts = clamp01((maxTer - passport.terPercent) / terSpan) * 45;
  const volPts = row.marketClosed
    ? 11
    : clamp01(Math.log10(row.dailyVolumeRub / FUND_MIN_VOLUME_RUB) / Math.log10(50)) * 22;
  const spPts = spreadBps === null ? 8 : clamp01((FUND_MAX_SPREAD_BPS - spreadBps) / 22) * 13;
  const aumPts = clamp01(Math.log10(passport.aumBillionRub / FUND_MIN_AUM_BLN) / Math.log10(20)) * 12;
  const lotPts = lotCostRub === null ? 4 : lotCostRub <= 2_000 ? 8 : clamp01((10_000 - lotCostRub) / 8_000) * 6 + 2;

  const rawBreakdown: ScoreBreakdownItem[] = [
    { key: "ter", labelRu: "Экономичность TER", points: terPts, maxPoints: 45, actualRu: `TER ${passport.terPercent.toFixed(2)} % (лимит ${maxTer.toFixed(2)} %)`, provenance: "passport" },
    { key: "liq", labelRu: "Ликвидность и спред маркетмейкера", points: volPts + spPts, maxPoints: 35, actualRu: `${Math.round(row.dailyVolumeRub / 1e6)} млн ₽/д · спред ${spreadBps !== null ? `${spreadBps} б.п.` : "стакан закрыт"}`, provenance: "fact_iss" },
    { key: "aum_lot", labelRu: "Масштаб СЧА и гранулярность лота", points: aumPts + lotPts, maxPoints: 20, actualRu: `СЧА ${passport.aumBillionRub} млрд ₽ · лот ${lotCostRub ?? "—"} ₽`, provenance: "passport" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: row.secid, isin: row.isin, shortName: row.shortName, group: "funds",
    subCategoryRu, grade: gradeForScore(true, score), score, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: passport.terPercent, durationYears: null,
    maturityDate: null, lotCostRub, dailyVolumeRub: row.dailyVolumeRub, spreadBps,
    currency: "RUB", iis3Eligible: true, ldvEligible: passport.ldvEligible, breakdown,
    priceRub: row.priceRub, secName: row.secName ?? null,
  };
}

interface GoldCandidateInput {
  secid: string;
  isin: string | null;
  shortName: string;
  subCategoryRu: string;
  terPercent: number;
  spreadPct: number;
  spreadBps: number | null;
  dailyVolumeRub: number | null;
  lotCostRub: number | null;
  iis3Eligible: boolean;
  ldvEligible: boolean;
  maturityDate: string | null;
  extraReasons: string[];
}

function scoreGoldCandidate(item: GoldCandidateInput, ctx: ScreenerEvalContext): ScreenerItem {
  const reasons = [...item.extraReasons];
  if (item.spreadPct > GOLD_MAX_SPREAD_PCT) {
    reasons.push(`Высокий round-trip спред канала (${item.spreadPct.toFixed(2)} % > 2,0 %)`);
  }
  if (item.terPercent > 1.0) reasons.push(`Высокая комиссия УК TER (${item.terPercent.toFixed(2)} % > 1,00 %)`);
  if (item.dailyVolumeRub !== null && item.dailyVolumeRub < GOLD_MIN_VOLUME_RUB) {
    reasons.push("Низкий дневной оборот (< 10 млн ₽)");
  }
  const h = Math.max(1, ctx.horizonYears);
  const tcoPct = item.spreadPct + item.terPercent * h;
  const annualTcoPct = Number((item.terPercent + item.spreadPct / h).toFixed(2));
  if (reasons.length > 0) {
    return {
      secid: item.secid, isin: item.isin, shortName: item.shortName, group: "gold",
      subCategoryRu: item.subCategoryRu, grade: "REJECT", score: 0, passedGates: false,
      rejectReasonsRu: reasons, yieldOrTerPercent: annualTcoPct, durationYears: null,
      maturityDate: item.maturityDate, lotCostRub: item.lotCostRub,
      dailyVolumeRub: item.dailyVolumeRub, spreadBps: item.spreadBps,
      currency: "RUB", iis3Eligible: item.iis3Eligible, ldvEligible: item.ldvEligible, breakdown: [],
    };
  }

  const tcoPts = clamp01(1 - tcoPct / 4.5) * 45;
  const taxPts = (item.iis3Eligible ? 20 : 0) + (item.ldvEligible ? 10 : 0);
  const volPts = item.dailyVolumeRub === null
    ? 8 : clamp01(Math.log10(item.dailyVolumeRub / GOLD_MIN_VOLUME_RUB) / Math.log10(50)) * 15;
  let rolloverPts = 10;
  if (item.maturityDate) {
    const matMs = parseIsoDate(item.maturityDate);
    const asOfMs = parseIsoDate(ctx.asOfDate);
    const remYears = matMs !== null && asOfMs !== null ? (matMs - asOfMs) / MS_PER_YEAR : 0;
    if (remYears < h) rolloverPts = 3;
  }

  const rawBreakdown: ScoreBreakdownItem[] = [
    { key: "tco", labelRu: `Полная стоимость владения за ${h} г.`, points: tcoPts, maxPoints: 45, actualRu: `TCO ${tcoPct.toFixed(2)} % (спред ${item.spreadPct.toFixed(2)} % + TER ${item.terPercent.toFixed(2)} %×${h})`, provenance: "model" },
    { key: "tax", labelRu: "Совместимость с ИИС-3 и ЛДВ", points: taxPts, maxPoints: 30, actualRu: `${item.iis3Eligible ? "ИИС-3 ✓" : "без ИИС-3"} · ${item.ldvEligible ? "ЛДВ ✓" : "без ЛДВ"}`, provenance: "passport" },
    { key: "liq", labelRu: "Ликвидность и риск ролловера", points: volPts + rolloverPts, maxPoints: 25, actualRu: `${item.dailyVolumeRub ? `${Math.round(item.dailyVolumeRub / 1e6)} млн ₽/д` : "—"}${item.maturityDate ? ` · погашение ${item.maturityDate}` : ""}`, provenance: "fact_iss" },
  ];
  const { score, breakdown } = normalizeBreakdown(rawBreakdown);
  return {
    secid: item.secid, isin: item.isin, shortName: item.shortName, group: "gold",
    subCategoryRu: item.subCategoryRu, grade: gradeForScore(true, score), score, passedGates: true,
    rejectReasonsRu: [], yieldOrTerPercent: annualTcoPct, durationYears: null,
    maturityDate: item.maturityDate, lotCostRub: item.lotCostRub,
    dailyVolumeRub: item.dailyVolumeRub, spreadBps: item.spreadBps,
    currency: "RUB", iis3Eligible: item.iis3Eligible, ldvEligible: item.ldvEligible, breakdown,
  };
}

export function evaluateFundCandidates(rows: RawFundCandidate[], ctx: ScreenerEvalContext): ScreenerResponse {
  return buildScreenerResponse("funds", rows.map(evaluateSingleFund), ctx);
}

export function evaluateGoldCandidates(
  input: { spot: RawGoldSpot | null; funds: RawFundCandidate[]; goldBonds: RawBondCandidate[]; cbrGoldRubPerGram?: number | null },
  ctx: ScreenerEvalContext,
): ScreenerResponse {
  const candidates: GoldCandidateInput[] = [];
  if (input.spot) {
    const spBps = computeSpreadBps(input.spot.bid, input.spot.ask);
    const spotClosed = input.spot.dailyVolumeRub === 0 && input.spot.bid === null && input.spot.ask === null;
    candidates.push({
      secid: input.spot.secid, isin: null, shortName: input.spot.shortName,
      subCategoryRu: "Спот MOEX (CETS)", terPercent: 0,
      spreadPct: spBps !== null ? spBps / 100 : METALS_CHANNEL_DEFAULTS.exchangeFeePercent * 2,
      spreadBps: spBps, dailyVolumeRub: spotClosed ? null : input.spot.dailyVolumeRub,
      lotCostRub: input.spot.priceRubPerGram > 0 ? Math.round(input.spot.priceRubPerGram * input.spot.lotSize) : null,
      iis3Eligible: true, ldvEligible: false, maturityDate: null,
      extraReasons: input.spot.priceRubPerGram <= 0 ? ["Нет рыночной котировки"] : [],
    });
  }
  for (const f of input.funds) {
    const p = FUND_PASSPORTS[f.secid];
    if (!p || p.category !== "gold") continue;
    const spBps = computeSpreadBps(f.bid, f.ask);
    candidates.push({
      secid: f.secid, isin: f.isin, shortName: f.shortName, subCategoryRu: "Золотой БПИФ",
      terPercent: p.terPercent, spreadPct: spBps !== null ? spBps / 100 : 0.15,
      spreadBps: spBps, dailyVolumeRub: f.marketClosed ? null : f.dailyVolumeRub,
      lotCostRub: f.priceRub > 0 ? Number((f.priceRub * f.lotSize).toFixed(2)) : null,
      iis3Eligible: true, ldvEligible: p.ldvEligible, maturityDate: null,
      extraReasons: f.priceRub <= 0 ? ["Нет рыночной котировки"] : [],
    });
  }
  const refGram = input.cbrGoldRubPerGram ?? input.spot?.priceRubPerGram ?? null;
  for (const b of input.goldBonds) {
    const spBps = computeSpreadBps(b.bid, b.ask);
    const tier = resolveIssuerTier(b.shortName, b.secid);
    const dtm = daysToMaturity(b.matDate, ctx.asOfDate);
    const extraReasons: string[] = [];
    if (!tier) extraReasons.push("Эмитент ниже тира AA");
    if (b.offerDate !== null && b.offerDate > ctx.asOfDate) extraReasons.push("Наличие оферты");
    if (dtm === null || dtm < 90) extraReasons.push("До погашения менее 90 дней");
    const faceRub = b.faceUnit === "GLD" ? (refGram ?? 0) * b.faceValue : b.faceValue;
    candidates.push({
      secid: b.secid, isin: b.isin, shortName: b.shortName, subCategoryRu: "Золотая облигация",
      terPercent: 0, spreadPct: spBps !== null ? spBps / 100 : 0.30, spreadBps: spBps,
      dailyVolumeRub: b.marketClosed ? null : b.dailyVolumeRub,
      lotCostRub: b.pricePercent > 0 && faceRub > 0 ? Math.round((b.pricePercent / 100) * faceRub * b.lotSize) : null,
      iis3Eligible: true, ldvEligible: true, maturityDate: b.matDate,
      extraReasons,
    });
  }
  candidates.push(
    { secid: "BANK_OMS", isin: null, shortName: "Банковский ОМС (справочно)", subCategoryRu: "Небиржевой ОМС", terPercent: 0, spreadPct: 5.0, spreadBps: 500, dailyVolumeRub: null, lotCostRub: refGram ? Math.round(refGram) : null, iis3Eligible: false, ldvEligible: false, maturityDate: null, extraReasons: ["Недоступно на ИИС-3"] },
    { secid: "BANK_BARS", isin: null, shortName: "Слитки / монеты (справочно)", subCategoryRu: "Физический металл", terPercent: 0, spreadPct: METALS_CHANNEL_DEFAULTS.barsSpreadPercent, spreadBps: 600, dailyVolumeRub: null, lotCostRub: refGram ? Math.round(refGram) : null, iis3Eligible: false, ldvEligible: false, maturityDate: null, extraReasons: ["Недоступно на ИИС-3"] },
  );
  return buildScreenerResponse("gold", candidates.map((c) => scoreGoldCandidate(c, ctx)), ctx);
}
