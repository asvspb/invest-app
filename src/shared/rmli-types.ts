/**
 * @fileoverview RMLI (Russian Market Leading Indicators) — контракты Этапа R1:
 * горизонты, рынки, 10 якорных факторов, Point-in-Time винтажи, структурные
 * режимы РФ и отчёт скрининга. docs/plan-rmli.md, docs/ai/spec-rmli-stage1.md.
 */

/** Фактический источник ряда ОФЗ TR в таргетах (прозрачный fallback — часть контракта). */
export type RmliOfzTrSource = "RGBITR" | "RUGBITR3Y";

export const RMLI_HORIZONS = [21, 63, 126] as const;
export type RmliHorizonDays = (typeof RMLI_HORIZONS)[number];

export const RMLI_MARKETS = [
  "imoex_tr",
  "ofz_tr",
  "cny_rub",
  "xau_rub",
  "corp_credit",
  "money_market",
] as const;
export type RmliMarketId = (typeof RMLI_MARKETS)[number];

/** Диагностический суб-прогноз ротации «Экспортёры / Внутренний спрос» (решение В3=3а). */
export const RMLI_DIAGNOSTIC_TARGET_ID = "export_vs_domestic" as const;
export type RmliDiagnosticTargetId = typeof RMLI_DIAGNOSTIC_TARGET_ID;

export const RMLI_CORE10_IDS = [
  "ofz_10y",
  "ofz_slope_10y2y",
  "rate_expect_1y",
  "ruonia_spread",
  "infl_expect",
  "cny_rub_mom",
  "fx_exporter_sales",
  "urals_rub",
  "m2x_yoy",
  "corp_gspread",
] as const;
export type RmliCoreFactorId = (typeof RMLI_CORE10_IDS)[number];

/** Цензурируемое окно технического простоя биржи (решение В5=5а). */
export const CENSORED_BREAK_START = "2022-02-21";
export const CENSORED_BREAK_END = "2022-05-31";

/** Режим валидации прод-допуска: только торговые дни >= этой даты. */
export const RMLI_POST_2022_START = "2023-01-01";

export interface RmliRegimePeriod {
  id: RmliRegimePeriodId;
  labelRu: string;
  startInclusive: string;
  endInclusive: string;
}

export type RmliRegimePeriodId =
  | "pre_covid_2016_2019"
  | "covid_liquidity_2020_2021"
  | "sanctions_break_2022"
  | "adaptation_2023_2024"
  | "high_rates_2025_2026";

/** Структурные режимы РФ (docs/plan-rmli.md §М1) — «post_2022» задаётся константой выше. */
export const RMLI_REGIME_PERIODS: readonly RmliRegimePeriod[] = [
  { id: "pre_covid_2016_2019", labelRu: "Доковидный режим 2016–2019", startInclusive: "2016-01-01", endInclusive: "2019-12-31" },
  { id: "covid_liquidity_2020_2021", labelRu: "Ковидная ликвидность 2020–2021", startInclusive: "2020-01-01", endInclusive: "2021-12-31" },
  { id: "sanctions_break_2022", labelRu: "Санкционный разрыв 2022", startInclusive: "2022-01-01", endInclusive: "2022-12-31" },
  { id: "adaptation_2023_2024", labelRu: "Адаптация 2023–2024", startInclusive: "2023-01-01", endInclusive: "2024-12-31" },
  { id: "high_rates_2025_2026", labelRu: "Высокие ставки 2025–2026", startInclusive: "2025-01-01", endInclusive: "2026-12-31" },
];

/**
 * Строго нейтральная статистическая формулировка: без инвестиционных
 * рекомендаций и торговых глаголов (regex-замок RM-T7).
 */
export const RMLI_DISCLAIMER_RU =
  "Статистическая витрина макрофинансовых индикаторов. Показатели описывают " +
  "исторические связи рядов и не являются инвестиционной рекомендацией, " +
  "оценкой активов или прогнозом цены конкретного инструмента.";

/**
 * Point-in-Time наблюдение макроряда: obsDate — отчётный период, pubDate — дата
 * официальной публикации, availableAt — момент фактической доступности значения.
 */
export interface VintageObservation {
  seriesId: string;
  obsDate: string;
  pubDate: string;
  availableAt: string;
  revisionSeq: number;
  value: number;
  source: string;
}

export type RmliTransformKind = "level" | "diff_21d" | "diff_63d" | "log_ret_21d" | "log_ret_63d";

export interface RmliFactorSpec {
  id: RmliCoreFactorId;
  /** Блок макросостояния A–F (docs/plan-rmli.md §М2). */
  block: "A" | "B" | "C" | "D" | "E" | "F";
  labelRu: string;
  /** Экономическая полярность: +1 — «смягчение / профицит ликвидности / риск-он». */
  polarity: 1 | -1;
  /** Максимальный допустимый возраст наблюдения, календарных дней (0 = без лимита). */
  maxValidAgeDays: number;
  transforms: readonly RmliTransformKind[];
  frequency: "daily" | "weekly" | "monthly";
}

/** Декларативный реестр 10 якорных факторов (docs/plan-rmli.md §4.2). */
export const RMLI_CORE10_SPECS: readonly RmliFactorSpec[] = [
  { id: "ofz_10y", block: "A", labelRu: "Доходность ОФЗ 10Y", polarity: -1, maxValidAgeDays: 15, transforms: ["diff_21d", "diff_63d"], frequency: "daily" },
  { id: "ofz_slope_10y2y", block: "A", labelRu: "Наклон кривой ОФЗ 10Y−2Y", polarity: 1, maxValidAgeDays: 15, transforms: ["level", "diff_21d"], frequency: "daily" },
  { id: "rate_expect_1y", block: "B", labelRu: "Рыночные ожидания ставки на год (RU01Y − КС)", polarity: -1, maxValidAgeDays: 15, transforms: ["level", "diff_21d"], frequency: "daily" },
  { id: "ruonia_spread", block: "B", labelRu: "RUONIA относительно ключевой ставки", polarity: 1, maxValidAgeDays: 15, transforms: ["level", "diff_21d"], frequency: "daily" },
  { id: "infl_expect", block: "C", labelRu: "Инфляционные ожидания населения (винтаж)", polarity: -1, maxValidAgeDays: 45, transforms: ["level", "diff_63d"], frequency: "monthly" },
  { id: "cny_rub_mom", block: "D", labelRu: "Импульс CNY/RUB", polarity: -1, maxValidAgeDays: 15, transforms: ["log_ret_21d", "log_ret_63d"], frequency: "daily" },
  { id: "fx_exporter_sales", block: "E", labelRu: "Продажи валюты экспортёрами (винтаж)", polarity: 1, maxValidAgeDays: 45, transforms: ["level", "diff_63d"], frequency: "monthly" },
  { id: "urals_rub", block: "E", labelRu: "Цена Urals в рублях (винтаж × USD/RUB ЦБ)", polarity: 1, maxValidAgeDays: 45, transforms: ["log_ret_21d", "log_ret_63d"], frequency: "monthly" },
  { id: "m2x_yoy", block: "F", labelRu: "Денежная масса M2X, годовой темп (винтаж)", polarity: 1, maxValidAgeDays: 50, transforms: ["level", "diff_63d"], frequency: "monthly" },
  { id: "corp_gspread", block: "F", labelRu: "Кредитный спред корпоративных облигаций к ОФЗ", polarity: -1, maxValidAgeDays: 15, transforms: ["level", "diff_21d"], frequency: "daily" },
];

export interface PurgedFold {
  foldIndex: number;
  trainIndices: number[];
  testIndices: number[];
  purgedCount: number;
  embargoedCount: number;
}

export interface FactorScreenRow {
  factorId: string;
  transform: RmliTransformKind;
  market: RmliMarketId | RmliDiagnosticTargetId;
  horizonDays: RmliHorizonDays;
  regime: "full" | "post_2022";
  sampleN: number;
  effectiveN: number;
  pearsonR: number | null;
  spearmanIc: number | null;
  hacTStat: number | null;
  hacPValue: number | null;
  blockPermPValue: number | null;
  bhFdrQ: number | null;
  byFdrQ: number | null;
  passesFdr10: boolean;
}
