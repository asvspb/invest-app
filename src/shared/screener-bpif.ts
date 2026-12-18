/**
 * @fileoverview Pure BPIF (exchange-traded fund) monitoring core:
 * category/benchmark classification, iNAV matching, premium/discount,
 * EOD returns, tracking difference and anomaly badges (spec-bpif-monitoring).
 */

import { FUND_PASSPORTS } from "./screener-registry";
import { BPIF_UI_TEXT } from "./screener-bpif-text";
import type {
  BpifAnomaly,
  BpifAnomalyInput,
  BpifBenchmarkId,
  BpifCategory,
  BpifInavMatch,
  InavQuote,
} from "./screener-bpif-types";

export * from "./screener-bpif-types";
export { BPIF_UI_TEXT } from "./screener-bpif-text";

export const INAV_SUFFIXES = ["B", "A", "M", "E", "O", "I", "R", ""] as const;
export const INAV_MAX_ABS_PREMIUM_PCT = 50;
export const SPLIT_RATIO_MIN = 0.2;
export const SPLIT_RATIO_MAX = 5.0;
export const DAYS_1M = 30;
export const DAYS_3M = 91;
export const DAYS_1Y = 365;

export const FDM_PREMIUM_WARN_PCT = 0.35;
export const FDM_PREMIUM_DANGER_PCT = 1.0;
export const FDM_DISCOUNT_INFO_PCT = -0.5;
export const FDM_SPREAD_WARN_PCT = 0.15;
export const FDM_LAG_WARN_PP = -1.0;

export const OTHER_PREMIUM_WARN_PCT = 1.0;
export const OTHER_PREMIUM_DANGER_PCT = 2.5;
export const OTHER_DISCOUNT_INFO_PCT = -1.5;
export const OTHER_SPREAD_WARN_PCT = 0.6;
export const OTHER_LAG_WARN_PP = -2.5;

const MONEY_MARKET_TICKERS = new Set([
  "SECR", "SAFE", "SCLI", "AMNR", "CASH", "OLIQ", "LQDT", "SBMM",
  "AKMM", "AKMP", "BCSD", "FMMM", "TMON", "PSMM",
]);
const FX_TICKERS = new Set(["CNYM", "TCNY", "SBCB", "AKMC", "AKGP", "TUSD", "TEUR"]);
const GOLD_TICKERS = new Set(["GOLD", "TGLD", "SBGD", "AKGD"]);
const BONDS_OFZ_TICKERS = new Set(["SBLB", "SBGB", "RGBI"]);
const BONDS_CORP_TICKERS = new Set([
  "SBFR", "AKFB", "SBRB", "OBLG", "AKMB", "TPAY", "FLOW", "AMFL", "WFLO",
]);
const EQUITIES_TICKERS = new Set(["TMOS", "SBMX", "EQMX", "AKME", "SBSC", "TDIV"]);
const MIXED_TICKERS = new Set(["STME", "TRUR"]);

const NAME_RULES: ReadonlyArray<{
  re: RegExp;
  category: BpifCategory;
  benchmarkId: BpifBenchmarkId | null;
}> = [
  { re: /золот|gold/i, category: "gold", benchmarkId: "GLDRUB_TOM" },
  { re: /юан|валют|доллар|евро|\bcny\b|\busd\b|\beur\b|замещ/i, category: "fx", benchmarkId: null },
  { re: /денежн|ликвидн|сберегат|накопит|ежедневн.*проц/i, category: "money_market", benchmarkId: "RUSFARIND" },
  { re: /гособлиг|офз/i, category: "bonds", benchmarkId: "RGBITR" },
  { re: /облиг|флоатер|перем.*купон|доходн.*обл|пассивн.*доход/i, category: "bonds", benchmarkId: "RUCBITR1Y" },
  { re: /акци|индекс.*мосбирж|дивиденд|голуб.*фиш/i, category: "equities", benchmarkId: "MCFTR" },
];

const round2 = (v: number): number => Number(v.toFixed(2));
const round4 = (v: number): number => Number(v.toFixed(4));

function explicitCategory(secid: string): { category: BpifCategory; benchmarkId: BpifBenchmarkId | null } | null {
  if (MONEY_MARKET_TICKERS.has(secid)) return { category: "money_market", benchmarkId: "RUSFARIND" };
  if (FX_TICKERS.has(secid)) return { category: "fx", benchmarkId: null };
  if (GOLD_TICKERS.has(secid)) return { category: "gold", benchmarkId: "GLDRUB_TOM" };
  if (BONDS_OFZ_TICKERS.has(secid)) return { category: "bonds", benchmarkId: "RGBITR" };
  if (BONDS_CORP_TICKERS.has(secid)) return { category: "bonds", benchmarkId: "RUCBITR1Y" };
  if (EQUITIES_TICKERS.has(secid)) return { category: "equities", benchmarkId: "MCFTR" };
  if (MIXED_TICKERS.has(secid)) return { category: "mixed", benchmarkId: null };
  return null;
}

function passportCategory(secid: string): { category: BpifCategory; benchmarkId: BpifBenchmarkId | null } | null {
  const passport = FUND_PASSPORTS[secid];
  if (!passport) return null;
  if (passport.category === "money_market") return { category: "money_market", benchmarkId: "RUSFARIND" };
  if (passport.category === "gold") return { category: "gold", benchmarkId: "GLDRUB_TOM" };
  if (passport.category === "equities") return { category: "equities", benchmarkId: "MCFTR" };
  return { category: "bonds", benchmarkId: secid === "SBGB" ? "RGBITR" : "RUCBITR1Y" };
}

/** Категория и бенчмарк БПИФ: явные тикеры → паспорт → regex по названию. */
export function classifyBpifCategory(
  secid: string,
  name: string,
): { category: BpifCategory; benchmarkId: BpifBenchmarkId | null } {
  const code = secid.toUpperCase();
  const explicit = explicitCategory(code);
  if (explicit) return explicit;
  const passport = passportCategory(code);
  if (passport) return passport;
  for (const rule of NAME_RULES) {
    if (rule.re.test(name)) return { category: rule.category, benchmarkId: rule.benchmarkId };
  }
  return { category: "mixed", benchmarkId: null };
}

/** Подбор iNAV-строки: сначала рублёвый кандидат, иначе валютный × курс ЦБ. */
export function matchBpifInav(
  secid: string,
  inavById: ReadonlyMap<string, InavQuote>,
  cbrRates: Record<string, number>,
): BpifInavMatch | null {
  const code = secid.toUpperCase();
  const candidates = INAV_SUFFIXES.map((suffix) => ({ id: `${code}${suffix}`, quote: inavById.get(`${code}${suffix}`) }))
    .filter((c): c is { id: string; quote: InavQuote } => c.quote !== undefined && c.quote.value > 0);
  const isRub = (q: InavQuote): boolean => {
    const cur = q.currencyId.toUpperCase();
    return cur === "RUB" || cur === "SUR";
  };
  const rub = candidates.find((c) => isRub(c.quote));
  if (rub) {
    return {
      inavId: rub.id,
      inavRub: round4(rub.quote.value),
      inavCurrency: rub.quote.currencyId.toUpperCase(),
      fxConverted: false,
    };
  }
  const fx = candidates[0];
  if (!fx) return null;
  const currency = fx.quote.currencyId.toUpperCase();
  const rate = cbrRates[currency];
  if (typeof rate !== "number" || !(rate > 0)) return null;
  return {
    inavId: fx.id,
    inavRub: round4(fx.quote.value * rate),
    inavCurrency: currency,
    fxConverted: true,
  };
}

/** Премия/дисконт LAST к iNAV, %; аномально большой результат (битый iNAV) → null. */
export function computePremiumPct(priceRub: number | null, inavRub: number | null): number | null {
  if (priceRub === null || inavRub === null) return null;
  if (!(priceRub > 0) || !(inavRub > 0)) return null;
  const pct = round2((priceRub / inavRub - 1) * 100);
  return Math.abs(pct) <= INAV_MAX_ABS_PREMIUM_PCT ? pct : null;
}

/** Доходность EOD-к-EOD, %; ненормализованные сплиты отсекаются. */
export function computeBpifReturn(endPrice: number | null, startPrice: number | null): number | null {
  if (endPrice === null || startPrice === null) return null;
  if (!(endPrice > 0) || !(startPrice > 0)) return null;
  const ratio = endPrice / startPrice;
  if (ratio < SPLIT_RATIO_MIN || ratio > SPLIT_RATIO_MAX) return null;
  return round2((ratio - 1) * 100);
}

/** Годовая доходность по периоду (сложный процент), %. */
export function computeAnnualizedReturn(periodReturnPct: number | null, days: number): number | null {
  if (periodReturnPct === null || !Number.isFinite(periodReturnPct) || !(days > 0)) return null;
  const growth = 1 + periodReturnPct / 100;
  if (!(growth > 0)) return null;
  return round2((growth ** (365 / days) - 1) * 100);
}

/** Отставание/опережение фонда к бенчмарку за 1Г, п.п. */
export function computeTrackingDiffPp(fund1y: number | null, bench1y: number | null): number | null {
  if (fund1y === null || bench1y === null) return null;
  if (!Number.isFinite(fund1y) || !Number.isFinite(bench1y)) return null;
  return round2(fund1y - bench1y);
}

/** Спред стакана в % от цены: (ask − bid) / price × 100. */
export function computeSpreadPct(bid: number | null, ask: number | null, price: number | null): number | null {
  if (bid === null || ask === null || price === null) return null;
  if (!(bid > 0) || !(ask > 0) || !(price > 0) || ask < bid) return null;
  return round4(((ask - bid) / price) * 100);
}

/** Бейджи аномалий по порогам категории (ФДМ терпимее к пятничному T+1 carry). */
export function detectBpifAnomalies(input: BpifAnomalyInput): BpifAnomaly[] {
  const fdm = input.category === "money_market";
  const warn = fdm ? FDM_PREMIUM_WARN_PCT : OTHER_PREMIUM_WARN_PCT;
  const danger = fdm ? FDM_PREMIUM_DANGER_PCT : OTHER_PREMIUM_DANGER_PCT;
  const discount = fdm ? FDM_DISCOUNT_INFO_PCT : OTHER_DISCOUNT_INFO_PCT;
  const spreadWarn = fdm ? FDM_SPREAD_WARN_PCT : OTHER_SPREAD_WARN_PCT;
  const lagWarn = fdm ? FDM_LAG_WARN_PP : OTHER_LAG_WARN_PP;
  const out: BpifAnomaly[] = [];
  const p = input.premiumPct;
  if (p !== null) {
    if (p >= danger) {
      out.push({
        kind: "premium_high", severity: "danger",
        label: BPIF_UI_TEXT.ANOMALY_LABEL.premium_high,
        detail: `${BPIF_UI_TEXT.ANOMALY_DETAIL.premium} +${p.toFixed(2)} %`,
      });
    } else if (p >= warn) {
      out.push({
        kind: "premium_high", severity: "warn",
        label: BPIF_UI_TEXT.ANOMALY_LABEL.premium_high,
        detail: `${BPIF_UI_TEXT.ANOMALY_DETAIL.premium} +${p.toFixed(2)} %`,
      });
    } else if (p <= discount) {
      out.push({
        kind: "discount_deep", severity: "info",
        label: BPIF_UI_TEXT.ANOMALY_LABEL.discount_deep,
        detail: `${BPIF_UI_TEXT.ANOMALY_DETAIL.discount} ${Math.abs(p).toFixed(2)} %`,
      });
    }
  }
  const s = input.spreadPct;
  if (s !== null && s >= spreadWarn) {
    out.push({
      kind: "spread_wide", severity: "warn",
      label: BPIF_UI_TEXT.ANOMALY_LABEL.spread_wide,
      detail: `${BPIF_UI_TEXT.ANOMALY_DETAIL.spread} ${s.toFixed(2)} %`,
    });
  }
  const td = input.trackingDiff1yPp;
  if (td !== null && td <= lagWarn) {
    out.push({
      kind: "lag_high", severity: "warn",
      label: BPIF_UI_TEXT.ANOMALY_LABEL.lag_high,
      detail: `${BPIF_UI_TEXT.ANOMALY_DETAIL.lag} ${td.toFixed(2)} ${BPIF_UI_TEXT.PP}`,
    });
  }
  return out;
}
