/**
 * @fileoverview localStorage-слой конструктора ИИС-3 (invest.advisor.iis3.v1):
 * allowlist-валидация сохранённых составов/конфига и откат к дефолтам.
 */

import { parseIsoDate } from "@shared/bond-dates";
import { parseForecastBranch } from "@shared/advisor-iis3-forecast";
import {
  FLOATER_SPREAD_MAX_PP, FLOATER_SPREAD_MIN_PP, type FloaterBenchmark,
} from "@shared/floater-benchmark";
import {
  DEFAULT_IIS3_PORTFOLIOS, DEFAULT_IIS3_SCENARIO_CONFIG,
  type Iis3AssetKind, type Iis3Currency, type Iis3InstrumentInput, type Iis3Leg,
  type Iis3Portfolio, type Iis3ScenarioConfig,
} from "@shared/advisor-iis3-types";

export const IIS3_STORAGE_KEY = "invest.advisor.iis3.v1";
const MAX_PORTFOLIOS = 6;
const MAX_LEGS = 12;
const MAX_COUPONS = 400;
const MAX_RUB = 1e12;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS: ReadonlySet<string> = new Set(["rub_bond", "fx_bond", "gold_etf", "gold_spot", "fx_spot"]);
const CURRENCIES: ReadonlySet<string> = new Set(["RUB", "USD", "CNY", "EUR"]);

export interface Iis3StoredState {
  config: Iis3ScenarioConfig;
  portfolios: Iis3Portfolio[];
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const numOr = (v: unknown, fallback: number, min: number, max: number): number =>
  isNum(v) ? Math.min(max, Math.max(min, v)) : fallback;
const strOr = (v: unknown, fallback: string, maxLen = 80): string =>
  typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, maxLen) : fallback;
const dateOrNull = (v: unknown): string | null => (typeof v === "string" && ISO_DATE.test(v) ? v : null);
const MAX_COUPON_DATES = 400;
/** Даты купонов ISS: валидные ISO-даты, уникальные и отсортированные; пусто/не массив → undefined. */
function parseCouponDates(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const dates = v
    .filter((item): item is string => typeof item === "string" && parseIsoDate(item) !== null)
    .slice(0, MAX_COUPON_DATES);
  if (dates.length === 0) return undefined;
  return [...new Set(dates)].sort();
}

export function cloneIis3Defaults(): Iis3StoredState {
  return {
    config: JSON.parse(JSON.stringify(DEFAULT_IIS3_SCENARIO_CONFIG)) as Iis3ScenarioConfig,
    portfolios: JSON.parse(JSON.stringify(DEFAULT_IIS3_PORTFOLIOS)) as Iis3Portfolio[],
  };
}

function parseCoupons(raw: unknown): Array<{ date: string; valueRub: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ date: string; valueRub: number }> = [];
  for (const item of raw.slice(0, MAX_COUPONS)) {
    if (!isRecord(item)) continue;
    const date = dateOrNull(item.date);
    if (date !== null && isNum(item.valueRub)) out.push({ date, valueRub: item.valueRub });
  }
  return out;
}

function parseLeg(raw: unknown): Iis3Leg | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.kind !== "string" || !KINDS.has(raw.kind)) return null;
  if (typeof raw.currency !== "string" || !CURRENCIES.has(raw.currency)) return null;
  if (typeof raw.id !== "string" || raw.id.trim() === "") return null;
  const inst: Iis3InstrumentInput = {
    id: raw.id.trim().slice(0, 30),
    name: strOr(raw.name, raw.id, 120),
    kind: raw.kind as Iis3AssetKind,
    currency: raw.currency as Iis3Currency,
    faceValue: numOr(raw.faceValue, 0, 0, 1e9),
    pricePercent: numOr(raw.pricePercent, 0, 0, 1000),
    accruedIntRub: numOr(raw.accruedIntRub, 0, 0, 1e8),
    couponPercent: isNum(raw.couponPercent) ? raw.couponPercent : null,
    couponPeriodDays: isNum(raw.couponPeriodDays) ? raw.couponPeriodDays : null,
    matDate: dateOrNull(raw.matDate),
    offerDate: dateOrNull(raw.offerDate),
    currentYtmPercent: isNum(raw.currentYtmPercent) ? raw.currentYtmPercent : null,
    coupons: parseCoupons(raw.coupons),
    hasAmortization: raw.hasAmortization === true,
    hasUnknownCoupons: raw.hasUnknownCoupons === true,
    terPercent: isNum(raw.terPercent) ? raw.terPercent : null,
    couponModel: raw.couponModel === "floating"
      ? "floating"
      : raw.couponModel === "floating_unsupported" ? "floating_unsupported" : "fixed",
    nextCouponDate: dateOrNull(raw.nextCouponDate),
    couponDates: parseCouponDates(raw.couponDates),
    floaterBenchmark: raw.floaterBenchmark === "KEY_RATE" || raw.floaterBenchmark === "RUONIA"
      ? raw.floaterBenchmark as FloaterBenchmark
      : null,
    floaterSpreadPp: isNum(raw.floaterSpreadPp)
      ? Math.min(FLOATER_SPREAD_MAX_PP, Math.max(FLOATER_SPREAD_MIN_PP, raw.floaterSpreadPp))
      : null,
  };
  return { ...inst, amountRub: numOr(raw.amountRub, 0, 0, MAX_RUB) };
}

function parsePortfolios(raw: unknown): Iis3Portfolio[] {
  if (!Array.isArray(raw)) return [];
  const out: Iis3Portfolio[] = [];
  for (const item of raw.slice(0, MAX_PORTFOLIOS)) {
    if (!isRecord(item)) continue;
    const legs = Array.isArray(item.legs)
      ? item.legs.map(parseLeg).filter((leg): leg is Iis3Leg => leg !== null).slice(0, MAX_LEGS)
      : [];
    out.push({ id: strOr(item.id, `p_${out.length + 1}`, 40), name: strOr(item.name, "Состав", 80), legs });
  }
  return out;
}

function parseConfig(raw: unknown): Iis3ScenarioConfig {
  const d = DEFAULT_IIS3_SCENARIO_CONFIG;
  if (!isRecord(raw)) return cloneIis3Defaults().config;
  const stress = isRecord(raw.stressBranch) ? raw.stressBranch : {};
  const macro = isRecord(raw.macro) ? raw.macro : {};
  return {
    capitalRub: numOr(raw.capitalRub, d.capitalRub, 0, MAX_RUB),
    horizonYears: Math.round(numOr(raw.horizonYears, d.horizonYears, 1, 20)),
    iisOpenYear: Math.round(numOr(raw.iisOpenYear, d.iisOpenYear, 2024, 2040)),
    annualContributionRub: numOr(raw.annualContributionRub, d.annualContributionRub, 0, 400_000),
    contributionRatePct: raw.contributionRatePct === 15 ? 15 : 13,
    cbrLowPct: numOr(raw.cbrLowPct, d.cbrLowPct, 0, 50),
    cbrHighPct: numOr(raw.cbrHighPct, d.cbrHighPct, 0, 50),
    terminalSpreadsPp: Array.isArray(raw.terminalSpreadsPp)
      ? raw.terminalSpreadsPp.filter(isNum).slice(0, 8)
      : [...d.terminalSpreadsPp],
    stressBranch: {
      id: "curve_decouple",
      labelRu: strOr(stress.labelRu, d.stressBranch.labelRu, 60),
      cbrRatePct: numOr(stress.cbrRatePct, d.stressBranch.cbrRatePct, 0, 50),
      exitYtmPct: numOr(stress.exitYtmPct, d.stressBranch.exitYtmPct, 0, 50),
      enabled: stress.enabled !== false,
    },
    includeStressInStats: raw.includeStressInStats !== false,
    macro: {
      usdCagrPct: numOr(macro.usdCagrPct, d.macro.usdCagrPct, -50, 100),
      cnyCagrPct: numOr(macro.cnyCagrPct, d.macro.cnyCagrPct, -50, 100),
      eurCagrPct: numOr(macro.eurCagrPct, d.macro.eurCagrPct, -50, 100),
      goldUsdCagrPct: numOr(macro.goldUsdCagrPct, d.macro.goldUsdCagrPct, -50, 100),
      fxSpotUsdRub: numOr(macro.fxSpotUsdRub, d.macro.fxSpotUsdRub, 1, 1000),
      fxSpotCnyRub: numOr(macro.fxSpotCnyRub, d.macro.fxSpotCnyRub, 0.1, 1000),
      fxSpotEurRub: numOr(macro.fxSpotEurRub, d.macro.fxSpotEurRub, 1, 1000),
    },
    forecastBranch: parseForecastBranch(raw.forecastBranch),
  };
}

export function loadIis3State(): Iis3StoredState {
  const defaults = cloneIis3Defaults();
  try {
    const raw = localStorage.getItem(IIS3_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return defaults;
    const portfolios = parsePortfolios(parsed.portfolios);
    return {
      config: parseConfig(parsed.config),
      portfolios: portfolios.length > 0 ? portfolios : defaults.portfolios,
    };
  } catch (err) {
    // Битый JSON или недоступный localStorage — откат к дефолтам.
    console.warn("IIS-3 state load failed:", (err as Error).message);
    return defaults;
  }
}

export function saveIis3State(config: Iis3ScenarioConfig, portfolios: Iis3Portfolio[]): void {
  try {
    localStorage.setItem(IIS3_STORAGE_KEY, JSON.stringify({ version: 1, config, portfolios }));
  } catch (err) {
    console.warn("IIS-3 state save failed:", (err as Error).message);
  }
}

export function clearIis3State(): void {
  try {
    localStorage.removeItem(IIS3_STORAGE_KEY);
  } catch (err) {
    console.warn("IIS-3 state reset failed:", (err as Error).message);
  }
}
