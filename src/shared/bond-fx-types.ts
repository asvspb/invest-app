/**
 * @fileoverview Типы, константы и UI-подписи расчёта валютных/замещающих облигаций.
 * Чистые данные, no DOM/fetch.
 */

import type { BondYearTax } from "./bonds-v2";

export const PERCENT_DIVISOR = 100;
export const DAY_MS = 86_400_000;
export const DAYS_PER_YEAR = 365;
export const NDFL_2027_START_YEAR = 2027;
export const LDV_MIN_YEARS = 3;
export const FX_SCENARIO_MULTIPLIERS = [0.85, 1.0, 1.15, 1.35, 1.60] as const;
export const FX_SCENARIO_LABELS = ["−15 %", "0 % (текущий)", "+15 %", "+35 %", "+60 %"] as const;

export const BOND_FX_UI_TEXT = {
  BADGE_TITLE: "Валютная / замещающая облигация",
  NOMINAL_PREFIX: "номинал в",
  SETTLEMENT_PREFIX: "расчёты в",
  BUY_RATE: "Курс покупки",
  SELL_RATE: "Курс продажи",
  CBR_BUTTON: "Курс ЦБ",
  CBR_DATE_PREFIX: "ЦБ на",
  CBR_ERROR: "Не удалось загрузить курс ЦБ — введите курс вручную",
  NKD_CONVERTED_PREFIX: "НКД ISS:",
  NKD_NEED_RATE: "Курс ЦБ не загружен — проверьте НКД вручную",
  TAX_MODE_LABEL: "Налоговый режим",
  TAX_REGULAR: "Брокерский",
  TAX_LDV: "ЛДВ > 3 лет",
  TAX_IIS3: "ИИС-3",
  TAX_NONE: "Без налога",
  SECTION_FX: "В валюте",
  SECTION_RUB: "В рублях",
  INVESTED: "Вложено",
  COUPONS: "Купоны",
  NET_PROFIT: "Чистая прибыль",
  TOTAL: "ИТОГО на руках",
  ANNUAL_GROSS_FX: "Годовых в валюте до НДФЛ",
  ANNUAL_NET_FX: "Годовых в валюте после НДФЛ РФ",
  TAX_DRAG: "налог",
  ANNUAL_RUB: "Простая годовая в ₽",
  DECOMP_TITLE: "Разложение прибыли в ₽ до НДФЛ",
  DECOMP_BODY: "Рост/снижение тела в валюте",
  DECOMP_COUPONS: "Купоны в ₽ по курсу ЦБ",
  DECOMP_REVAL: "Валютная переоценка тела и НКД",
  DECOMP_NKD_COMM: "Сальдо НКД и комиссии",
  TAX_TITLE: "НДФЛ",
  TAX_TOTAL: "Итого НДФЛ",
  TAX_REVAL: "в т.ч. НДФЛ с валютной переоценки",
  SAVED_PREFIX: "Экономия vs Брокерский:",
  LDV_USED_PREFIX: "Использован вычет ЛДВ:",
  SCENARIOS_TITLE: "Сценарии курса",
  SCENARIO_COL: "Сценарий",
  RATE_COL: "Курс",
  TOTAL_COL: "Итого, ₽",
  ANNUAL_RUB_COL: "Годовых ₽",
  ANNUAL_FX_COL: "Годовых",
  TAX_REVAL_COL: "НДФЛ (переоц.)",
  WARN_LDV_SHORT: "ЛДВ не применяется: срок владения меньше 3 полных календарных лет — расчёт по обычному НДФЛ.",
  WARN_IIS3_SHORT: "Срок бумаги меньше 5 лет — льгота ИИС-3 сохранится, если сам счёт ИИС-3 не закрывать раньше 5 лет.",
  ERR_RATE_BUY: "Укажите курс покупки (₽ за единицу валюты)",
  ERR_RATE_SELL: "Укажите прогноз курса продажи",
  ERR_EMPTY: "Расчёт ещё не выполнен",
  ERR_EMPTY_HINT: "Заполните параметры слева, чтобы увидеть расчёт.",
  DETAILS_TITLE: "Детали вычислений",
  COL_INDEX: "№",
  COL_EVENT: "Событие",
  COL_DATE: "Дата",
  COL_RATE: "Курс",
  COL_FX: "Валюта",
  COL_AMOUNT_RUB: "Сумма, ₽",
  COL_CUMULATIVE: "Накоплено, ₽",
  DETAILS_OPEN: "Детали расчёта",
  LADDER_DISABLED_TITLE: "Лестница поддерживает только рублёвые облигации",
} as const;

export type FxBondTaxMode = "regular" | "ldv" | "iis3" | "none";
export interface FxBondCoupon { date: string; valueFx: number }

export interface FxBondParams {
  quantity: number;
  faceValueFx: number;
  faceUnit: string;
  buyPricePercent: number;
  sellPricePercent: number;
  buyDate: string;
  sellDate: string;
  buyFxRate: number;
  sellFxRate: number;
  coupons: FxBondCoupon[];
  buyNkdFx: number;
  sellNkdFx: number;
  brokerCommissionPercent: number;
  taxMode: FxBondTaxMode;
  showDetails: boolean;
}

export interface FxBondDecomposition {
  bodyFxPartRub: number;
  nkdFxPartRub: number;
  fxRevaluationRub: number;
  couponsRub: number;
  commissionsRub: number;
}

export interface FxBondEvent {
  index: number;
  type: "coupon" | "sell" | "tax";
  label: string;
  date: string;
  fxRate: number;
  amountFx: number;
  amountRub: number;
  cumulativeRub: number;
}

export interface FxBondResult {
  faceUnit: string;
  holdingDays: number;
  fullYears: number;
  couponCount: number;
  taxMode: FxBondTaxMode;
  taxModeEffective: FxBondTaxMode;
  totalInvestedFx: number;
  totalCouponsFx: number;
  priceDiffFx: number;
  nkdDiffFx: number;
  totalCommissionFx: number;
  profitBeforeTaxFx: number;
  taxAmountFx: number;
  netProfitFx: number;
  finalAmountFx: number;
  annualYieldBeforeTaxFxPct: number;
  periodYieldFxPct: number;
  annualYieldFxPct: number;
  fxYieldDragPp: number;
  totalInvestedRub: number;
  totalCouponsRub: number;
  priceResultRub: number;
  nkdResultRub: number;
  totalCommissionRub: number;
  profitBeforeTaxRub: number;
  taxAmountRub: number;
  revalTaxRub: number;
  regularTaxRub: number;
  taxSavedVsRegularRub: number;
  ldvExemptionUsedRub: number;
  netProfitRub: number;
  finalAmountRub: number;
  periodYieldRubPct: number;
  annualYieldRubPct: number;
  decomposition: FxBondDecomposition;
  yearTaxes: BondYearTax[];
  taxWarnings: string[];
  events: FxBondEvent[];
}

export interface FxScenarioRow {
  label: string;
  multiplier: number;
  sellFxRate: number;
  finalAmountRub: number;
  annualYieldRubPct: number;
  annualYieldFxPct: number;
  taxAmountRub: number;
  revalTaxRub: number;
  taxSavedVsRegularRub: number;
}
