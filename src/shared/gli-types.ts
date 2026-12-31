/**
 * @fileoverview GLI Этап G1: контракты факторного ядра золота (XAU/USD) —
 * 3 контура, горизонты [1,5,20,63], 6 субиндексов, 5 строго нейтральных зон,
 * реестр 20 неколлинеарных кандидатов и проверки спредов каналов.
 * docs/ai/spec-gli-stage1.md §2.2. Чистый модуль: без DOM, без HTTP.
 */

export const GLI_CONTOURS = ["market_short", "intermarket_mid", "macro_long"] as const;
export type GliContourId = (typeof GLI_CONTOURS)[number];

export const GLI_HORIZONS = [1, 5, 20, 63] as const;
export type GliHorizonDays = (typeof GLI_HORIZONS)[number];

export const GLI_SUBINDICES = [
  "dollar_pressure",
  "real_yield_pressure",
  "liquidity_pulse",
  "risk_vol_regime",
  "physical_sovereign",
  "positioning_cot",
] as const;
export type GliSubindexId = (typeof GLI_SUBINDICES)[number];

/**
 * Граница режима дедолларизации резервов и разрыва TIPS–Золото.
 * В отличие от MOEX мировой рынок золота весной 2022 г. не закрывался —
 * окно 2022-02-21..2022-05-31 НЕ цензурируется (GL-T2).
 */
export const GLI_POST_2022_START = "2022-03-01";

export type GliZoneId =
  | "strong_support"
  | "moderate_support"
  | "neutral_abstain"
  | "moderate_pressure"
  | "strong_pressure";

export interface GliZone {
  id: GliZoneId;
  /** Включительная нижняя граница оценки [-100, +100]. */
  lowerInclusive: number;
  /** Включительная верхняя граница оценки [-100, +100]. */
  upperInclusive: number;
  labelRu: string;
}

/**
 * 5 строго нейтральных зон вместо запрещённых торговых императивов
 * (regex-замок GL-T7): зона описывает вклад факторов, а не рекомендацию.
 * Границы непрерывны на [-100, +100] — дробные значения не проваливаются.
 */
export const GLI_ZONES: readonly GliZone[] = [
  { id: "strong_support", lowerInclusive: 60, upperInclusive: 100, labelRu: "Сильная поддержка факторов" },
  { id: "moderate_support", lowerInclusive: 20, upperInclusive: 60, labelRu: "Умеренная поддержка факторов" },
  { id: "neutral_abstain", lowerInclusive: -20, upperInclusive: 20, labelRu: "Нейтральная зона / нет статистического преимущества" },
  { id: "moderate_pressure", lowerInclusive: -60, upperInclusive: -20, labelRu: "Умеренное давление факторов" },
  { id: "strong_pressure", lowerInclusive: -100, upperInclusive: -60, labelRu: "Сильное давление факторов" },
];

const GLI_ZONE_BY_ID = new Map(GLI_ZONES.map((z) => [z.id, z]));

/** Непрерывный резолвер зоны: abstained/null/не-конечное → neutral_abstain. */
export function resolveGliZone(gliScore: number | null, abstained = false): GliZone {
  if (abstained || gliScore === null || !Number.isFinite(gliScore)) {
    return GLI_ZONE_BY_ID.get("neutral_abstain")!;
  }
  const id: GliZoneId = gliScore >= 60 ? "strong_support"
    : gliScore > 20 ? "moderate_support"
    : gliScore <= -60 ? "strong_pressure"
    : gliScore < -20 ? "moderate_pressure"
    : "neutral_abstain";
  return GLI_ZONE_BY_ID.get(id)!;
}

export const GLI_DISCLAIMER_RU =
  "Факторное ядро золота GLI — статистическая витрина связей рядов. Показатели " +
  "описывают исторические зависимости и не являются инвестиционной рекомендацией, " +
  "оценкой активов или прогнозом цены конкретного инструмента.";

/**
 * Regex-замок нейтрального тона (EN+RU): ни одна строка витрины GLI
 * не содержит торговых императивов (GL-T7 проверяет GLI_UI_STRINGS_FOR_AUDIT).
 */
export const GLI_TONE_BANNED_RE =
  /(\bstrong\s+buy\b|\bstrong\s+sell\b|\bbuy\b|\bsell\b|\blong\b|\bshort\b|покупай|покупать|покупк|продавай|продавать|продаж|шорт|лонг|рекоменд|торгуй)/i;

export const GLI_CONTOUR_LABELS_RU: Record<GliContourId, string> = {
  market_short: "Краткосрочный рыночный контур",
  intermarket_mid: "Среднесрочный межрыночный контур",
  macro_long: "Долгосрочный макроконтур",
};

export const GLI_SUBINDEX_LABELS_RU: Record<GliSubindexId, string> = {
  dollar_pressure: "Долларовое давление",
  real_yield_pressure: "Давление реальных доходностей",
  liquidity_pulse: "Пульс ликвидности ФРС",
  risk_vol_regime: "Режим риска и волатильности",
  physical_sovereign: "Физический и суверенный спрос",
  positioning_cot: "Позиционирование COT",
};

export type GliCandidateId =
  | "dxy_mom_20d"
  | "cnh_ortho_20d"
  | "jpy_ortho_20d"
  | "tips10_easing_20d"
  | "tips10_tightening_20d"
  | "breakeven10_diff_20d"
  | "ust_slope_10y2y"
  | "fed_net_liq_20d"
  | "sofr_real_gap"
  | "vix_level"
  | "ust10_vol20_move_proxy"
  | "gold_har_vol_ratio"
  | "btc_gold_div_20d"
  | "sovereign_prem_z"
  | "cu_au_mom_20d"
  | "ag_au_mom_20d"
  | "oil_au_mom_20d"
  | "cot_mm_index"
  | "cot_crowded_long"
  | "cot_washed_short";

export interface GliCandidateSpec {
  id: GliCandidateId;
  labelRu: string;
  subindex: GliSubindexId;
  contour: GliContourId;
  /** Полярность связи с золотом: +1 — рост фактора поддерживает золото. */
  polarity: 1 | -1;
  /** Паспорт выравнивания винтажа: тип ряда и допустимое устаревание. */
  vintage: {
    /** Идентификатор винтажного ряда в macro_vintage_obs, либо null для свечных. */
    seriesId: string | null;
    cutoffMode: "close_same_day" | "strictly_prior_day";
    maxValidAgeDays: number;
  };
}

/**
 * Декларативный реестр 20 неколлинеарных кандидатов (п.2.2 ТЗ): покрывает все
 * 6 субиндексов, 0 мёртвого GOFO, 0 дубля Nom−Real рядом с Breakeven.
 * Ручные/квартальные винтажи золота поддерживаются в схеме БД для Этапа G2+.
 */
export const GLI_CANDIDATE_SPECS: readonly GliCandidateSpec[] = [
  { id: "dxy_mom_20d", labelRu: "Импульс DXY 20 дней", subindex: "dollar_pressure", contour: "intermarket_mid", polarity: -1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "cnh_ortho_20d", labelRu: "Ортогональный импульс CNY к DXY", subindex: "dollar_pressure", contour: "intermarket_mid", polarity: 1, vintage: { seriesId: "fred_dexchus", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "jpy_ortho_20d", labelRu: "Ортогональный импульс JPY к DXY", subindex: "dollar_pressure", contour: "intermarket_mid", polarity: -1, vintage: { seriesId: "fred_dexjpus", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "tips10_easing_20d", labelRu: "Шарнир снижения TIPS 10Y", subindex: "real_yield_pressure", contour: "macro_long", polarity: 1, vintage: { seriesId: "fred_dfii10", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "tips10_tightening_20d", labelRu: "Шарнир роста TIPS 10Y", subindex: "real_yield_pressure", contour: "macro_long", polarity: -1, vintage: { seriesId: "fred_dfii10", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "breakeven10_diff_20d", labelRu: "Изменение breakeven 10Y за 20 дней", subindex: "real_yield_pressure", contour: "macro_long", polarity: 1, vintage: { seriesId: "fred_t10yie", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "ust_slope_10y2y", labelRu: "Крутизна кривой 10Y−2Y", subindex: "real_yield_pressure", contour: "macro_long", polarity: 1, vintage: { seriesId: null, cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "fed_net_liq_20d", labelRu: "Чистая ликвидность ФРС, импульс 20 дней", subindex: "liquidity_pulse", contour: "macro_long", polarity: 1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 21 } },
  { id: "sofr_real_gap", labelRu: "Гэп SOFR к breakeven, импульс 20 дней", subindex: "liquidity_pulse", contour: "market_short", polarity: -1, vintage: { seriesId: null, cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "vix_level", labelRu: "Уровень VIX", subindex: "risk_vol_regime", contour: "market_short", polarity: 1, vintage: { seriesId: "fred_vixcls", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "ust10_vol20_move_proxy", labelRu: "20-д волатильность изменений 10Y (прокси MOVE)", subindex: "risk_vol_regime", contour: "intermarket_mid", polarity: 1, vintage: { seriesId: "fred_dgs10", cutoffMode: "strictly_prior_day", maxValidAgeDays: 15 } },
  { id: "gold_har_vol_ratio", labelRu: "Отношение волатильности золота 5д/20д (HAR-RV)", subindex: "risk_vol_regime", contour: "market_short", polarity: 1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "btc_gold_div_20d", labelRu: "Расхождение импульсов BTC и золота 20 дней", subindex: "risk_vol_regime", contour: "market_short", polarity: -1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "sovereign_prem_z", labelRu: "Суверенная премия золота (EWMA-остаток)", subindex: "physical_sovereign", contour: "macro_long", polarity: 1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "cu_au_mom_20d", labelRu: "Отношение импульсов меди и золота 20 дней", subindex: "physical_sovereign", contour: "intermarket_mid", polarity: -1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "ag_au_mom_20d", labelRu: "Отношение импульсов серебра и золота 20 дней", subindex: "physical_sovereign", contour: "intermarket_mid", polarity: 1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "oil_au_mom_20d", labelRu: "Отношение импульсов нефти и золота 20 дней", subindex: "physical_sovereign", contour: "intermarket_mid", polarity: -1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 15 } },
  { id: "cot_mm_index", labelRu: "Перцентиль нетто-позиций COT за 3 года", subindex: "positioning_cot", contour: "intermarket_mid", polarity: -1, vintage: { seriesId: "cftc_gold_mm_net", cutoffMode: "close_same_day", maxValidAgeDays: 21 } },
  { id: "cot_crowded_long", labelRu: "Перегрев длинных позиций COT (шарнир выше 85)", subindex: "positioning_cot", contour: "intermarket_mid", polarity: -1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 21 } },
  { id: "cot_washed_short", labelRu: "Выход из крайней пессимистичной позиции COT (шарнир ниже 15)", subindex: "positioning_cot", contour: "intermarket_mid", polarity: 1, vintage: { seriesId: null, cutoffMode: "close_same_day", maxValidAgeDays: 21 } },
];

/** Строка рейтинга кандидата против Gold-AR (контракт п.2.2.5 ТЗ). */
export interface GliCandidateEvalRow {
  candidateId: string;
  labelRu: string;
  subindex: GliSubindexId;
  contour: GliContourId;
  horizonDays: number;
  regime: "full" | "post_2022";
  sampleN: number;
  effectiveN: number;
  spearmanIc: number;
  hacTStat: number;
  oosRmseAr: number;
  oosRmseExt: number;
  oosRmseRatio: number;
  deltaMse: number;
  dmTStat: number;
  dmPValueOneSided: number;
  byFdrQ: number | null;
  falseSignalRatePct: number;
  beatsGoldAr: boolean;
}

/** Плоский массив всех строк витрины GLI для regex-аудита тона (GL-T7). */
export const GLI_UI_STRINGS_FOR_AUDIT: readonly string[] = [
  ...GLI_ZONES.map((z) => z.labelRu),
  ...GLI_CONTOURS.map((c) => GLI_CONTOUR_LABELS_RU[c]),
  ...GLI_SUBINDICES.map((s) => GLI_SUBINDEX_LABELS_RU[s]),
  ...GLI_CANDIDATE_SPECS.map((c) => c.labelRu),
];
