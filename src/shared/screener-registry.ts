/**
 * @fileoverview Versioned quarterly passport registry for ETFs (TER/AUM/infra) and issuer credit tiers.
 * shortcut: TD-44 — MOEX ISS не отдаёт TER/СЧА БПИФов и кредитные рейтинги эмитентов;
 * храним квартальный паспортный реестр в репозитории → docs/tech-debt.md
 */

import { parseIsoDate } from "./bond-dates";
import type {
  IssuerTier,
  RawBondCandidate,
  ScoreBreakdownItem,
  ScreenerCounts,
  ScreenerEvalContext,
  ScreenerGrade,
  ScreenerGroup,
  ScreenerItem,
  ScreenerResponse,
} from "./screener-types";

export const REGISTRY_AS_OF = "2026-12-10";

export type FundCategory = "money_market" | "gold" | "bonds" | "equities";

export interface FundPassport {
  secid: string;
  category: FundCategory;
  categoryRu: string;
  terPercent: number;
  aumBillionRub: number;
  ruInfrastructure: boolean;
  benchmarkRu: string;
  ldvEligible: boolean;
}

export const FUND_MAX_TER_PERCENT: Record<FundCategory, number> = {
  money_market: 0.50,
  gold: 1.00,
  bonds: 1.00,
  equities: 1.00,
};

export const FUND_PASSPORTS: Record<string, FundPassport> = {
  LQDT: { secid: "LQDT", category: "money_market", categoryRu: "БПИФ денежного рынка", terPercent: 0.29, aumBillionRub: 310, ruInfrastructure: true, benchmarkRu: "RUSFAR", ldvEligible: true },
  SBMM: { secid: "SBMM", category: "money_market", categoryRu: "БПИФ денежного рынка", terPercent: 0.30, aumBillionRub: 240, ruInfrastructure: true, benchmarkRu: "RUSFAR", ldvEligible: true },
  AKMM: { secid: "AKMM", category: "money_market", categoryRu: "БПИФ денежного рынка", terPercent: 0.45, aumBillionRub: 65, ruInfrastructure: true, benchmarkRu: "RUSFAR", ldvEligible: true },
  TMON: { secid: "TMON", category: "money_market", categoryRu: "БПИФ денежного рынка", terPercent: 0.49, aumBillionRub: 55, ruInfrastructure: true, benchmarkRu: "RUSFAR", ldvEligible: true },
  BCSD: { secid: "BCSD", category: "money_market", categoryRu: "БПИФ денежного рынка", terPercent: 0.75, aumBillionRub: 8, ruInfrastructure: true, benchmarkRu: "RUSFAR", ldvEligible: true },

  GOLD: { secid: "GOLD", category: "gold", categoryRu: "БПИФ на золото", terPercent: 0.66, aumBillionRub: 24, ruInfrastructure: true, benchmarkRu: "GLDRUB_TOM", ldvEligible: true },
  SBGD: { secid: "SBGD", category: "gold", categoryRu: "БПИФ на золото", terPercent: 0.90, aumBillionRub: 18, ruInfrastructure: true, benchmarkRu: "GLDRUB_TOM", ldvEligible: true },
  TGLD: { secid: "TGLD", category: "gold", categoryRu: "БПИФ на золото", terPercent: 0.95, aumBillionRub: 16, ruInfrastructure: true, benchmarkRu: "GLDRUB_TOM", ldvEligible: true },
  AKGD: { secid: "AKGD", category: "gold", categoryRu: "БПИФ на золото", terPercent: 0.98, aumBillionRub: 10, ruInfrastructure: true, benchmarkRu: "GLDRUB_TOM", ldvEligible: true },

  SBGB: { secid: "SBGB", category: "bonds", categoryRu: "БПИФ облигаций (ОФЗ)", terPercent: 0.60, aumBillionRub: 15, ruInfrastructure: true, benchmarkRu: "RGBITR", ldvEligible: true },
  OBLG: { secid: "OBLG", category: "bonds", categoryRu: "БПИФ облигаций", terPercent: 0.69, aumBillionRub: 9, ruInfrastructure: true, benchmarkRu: "RUCBITR", ldvEligible: true },
  TBRU: { secid: "TBRU", category: "bonds", categoryRu: "БПИФ облигаций", terPercent: 0.99, aumBillionRub: 12, ruInfrastructure: true, benchmarkRu: "Облигации РФ", ldvEligible: true },
  AKMB: { secid: "AKMB", category: "bonds", categoryRu: "БПИФ управляемых облигаций", terPercent: 1.50, aumBillionRub: 14, ruInfrastructure: true, benchmarkRu: "Активный", ldvEligible: true },

  SBMX: { secid: "SBMX", category: "equities", categoryRu: "БПИФ акций РФ", terPercent: 0.95, aumBillionRub: 28, ruInfrastructure: true, benchmarkRu: "MCFTR", ldvEligible: true },
  TMOS: { secid: "TMOS", category: "equities", categoryRu: "БПИФ акций РФ", terPercent: 0.79, aumBillionRub: 32, ruInfrastructure: true, benchmarkRu: "IMOEX", ldvEligible: true },
  EQMX: { secid: "EQMX", category: "equities", categoryRu: "БПИФ акций РФ", terPercent: 0.69, aumBillionRub: 12, ruInfrastructure: true, benchmarkRu: "MCFTR", ldvEligible: true },
  DIVD: { secid: "DIVD", category: "equities", categoryRu: "БПИФ дивидендных акций", terPercent: 1.35, aumBillionRub: 6, ruInfrastructure: true, benchmarkRu: "Дивиденды РФ", ldvEligible: true },
};

interface IssuerRule {
  pattern: RegExp;
  issuerRu: string;
  tier: IssuerTier;
}

const ISSUER_RULES: readonly IssuerRule[] = [
  { pattern: /(?:^|[\s_-])(?:ГАЗП|ГАЗКЗ|GAZ)/i, issuerRu: "Газпром Капитал", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:ЛУКОЙЛ|LUK)/i, issuerRu: "ЛУКОЙЛ", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:НОВАТЭК|NVTK)/i, issuerRu: "НОВАТЭК", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:ФОСАГР|PHOR)/i, issuerRu: "ФосАгро", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:ГМК|НОРНИК|GMK)/i, issuerRu: "ГМК Норникель", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:СБЕР|SBER)/i, issuerRu: "Сбербанк", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:РОСНФ|ROSN)/i, issuerRu: "Роснефть", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:РЖД|RZD)/i, issuerRu: "РЖД", tier: "AAA" },
  { pattern: /(?:^|[\s_-])(?:СОВКОМФ|СКФ|FLOT)/i, issuerRu: "Совкомфлот", tier: "AA" },
  { pattern: /(?:^|[\s_-])(?:МЕТАЛЛ|METALL)/i, issuerRu: "Металлоинвест", tier: "AA" },
  { pattern: /(?:^|[\s_-])(?:ПОЛЮС|PLZL)/i, issuerRu: "Полюс", tier: "AA" },
  { pattern: /(?:^|[\s_-])(?:АЛРОСА|ALRS)/i, issuerRu: "АЛРОСА", tier: "AA" },
  { pattern: /(?:^|[\s_-])(?:МТС|MTSS)/i, issuerRu: "МТС", tier: "AA" },
  { pattern: /(?:^|[\s_-])(?:СЕЛИГД|GOLD01|GOLD02)/i, issuerRu: "Селигдар", tier: "AA" },
];

const SUBORDINATED_RE = /(?:^|[\s_-])(?:СУБ|SUB|PERP|ВЕЧН|БЗО)(?:$|[\s_-])|-Б-/i;
const MS_PER_DAY = 86_400_000;

export function daysToMaturity(matDate: string | null, asOfDate: string): number | null {
  if (!matDate) return null;
  const matMs = parseIsoDate(matDate);
  const asOfMs = parseIsoDate(asOfDate);
  if (matMs === null || asOfMs === null) return null;
  return Math.round((matMs - asOfMs) / MS_PER_DAY);
}

export function isSubordinatedPattern(shortName: string, secid: string): boolean {
  return SUBORDINATED_RE.test(shortName) || SUBORDINATED_RE.test(secid);
}

export function resolveIssuerTier(
  shortName: string,
  secid: string,
): { issuerRu: string; tier: IssuerTier } | null {
  const hay = `${shortName} ${secid}`;
  for (const rule of ISSUER_RULES) {
    if (rule.pattern.test(hay)) return { issuerRu: rule.issuerRu, tier: rule.tier };
  }
  return null;
}

export const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

/** Купонные поля для ScreenerItem (таблица рейтинга бондов). */
export function couponFields(
  row: RawBondCandidate,
): Pick<ScreenerItem, "couponValueRub" | "couponPerYear" | "couponRatePercent" | "pricePercent" | "faceValue" | "nextCouponDate" | "nkdRub"> {
  const perYear = row.couponPeriodDays != null && row.couponPeriodDays > 0
    ? Number((365 / row.couponPeriodDays).toFixed(1)) : null;
  return {
    couponValueRub: row.couponValueRub ?? null,
    couponPerYear: perYear,
    couponRatePercent: row.couponRatePercent ?? null,
    pricePercent: row.pricePercent ?? null,
    faceValue: row.faceValue ?? null,
    nextCouponDate: row.nextCouponDate ?? null,
    nkdRub: row.nkdRub ?? null,
  };
}

export function computeSpreadBps(bid: number | null, ask: number | null): number | null {
  if (bid === null || ask === null || bid <= 0 || ask <= 0 || ask < bid) return null;
  const mid = (bid + ask) / 2;
  return mid > 0 ? Number((((ask - bid) / mid) * 10_000).toFixed(1)) : null;
}

export function gradeForScore(passed: boolean, score: number): ScreenerGrade {
  if (!passed) return "REJECT";
  if (score >= 75) return "A";
  if (score >= 55) return "B";
  return "C";
}

export function normalizeBreakdown(items: ScoreBreakdownItem[]): { score: number; breakdown: ScoreBreakdownItem[] } {
  const rounded = items.map((item) => ({ ...item, points: Math.round(item.points) }));
  const score = Math.min(100, Math.max(0, rounded.reduce((s, x) => s + x.points, 0)));
  return { score, breakdown: rounded };
}

export function buildScreenerResponse(
  group: ScreenerGroup,
  items: ScreenerItem[],
  ctx: ScreenerEvalContext,
): ScreenerResponse {
  const sorted = [...items].sort((a, b) => {
    if (a.passedGates !== b.passedGates) return a.passedGates ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return (b.dailyVolumeRub ?? 0) - (a.dailyVolumeRub ?? 0);
  });
  const counts: ScreenerCounts = {
    total: sorted.length,
    gradeA: sorted.filter((x) => x.grade === "A").length,
    gradeB: sorted.filter((x) => x.grade === "B").length,
    gradeC: sorted.filter((x) => x.grade === "C").length,
    rejected: sorted.filter((x) => x.grade === "REJECT").length,
  };
  return {
    group,
    asOf: ctx.asOfDate,
    stale: false,
    keyRatePercent: ctx.keyRatePercent,
    horizonYears: ctx.horizonYears,
    counts,
    items: sorted,
  };
}
