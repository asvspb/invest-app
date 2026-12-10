/**
 * @fileoverview Wealth Advisor v4.0 (методика docs/prompts/wealth-advisor-v4.md) — типы.
 * Портировано из finGuard (Senior Wealth Advisor v4.0) с исправлениями:
 * единый налоговый расчёт, чувствительность обрезки акций от байндящего сценария,
 * рыночные константы синхронизированы со срезом 14.10.2026.
 * Pure data contracts — no runtime, no DOM.
 */

/** Идентификаторы классов активов консультативного портфеля. */
export type AssetClassId =
  | "money_market"
  | "ofz_pd_ladder"
  | "corporate_bonds"
  | "replacement_bonds"
  | "gold"
  | "index_equities"
  | "bank_deposits";

/** Маркировка источника утверждения (§2 промпта v4). */
export type SourceTag = "факт" | "провайдер" | "модель" | "проверить";

/** Описание класса активов: дюрация, гос-экспозиция, инструменты. Доходности здесь НЕТ —
 *  она приходит из μ(H) (§6.1, portfolio-mu.ts), чтобы витрина не застывала на споте. */
export interface AssetClassDef {
  id: AssetClassId;
  nameRu: string;
  /** Категория роли в портфеле (§11). */
  roleRu: string;
  /** Дюрация, лет (для чувствительности к ставке). */
  durationYears: number;
  /** Доля экспозиции на государство, 0..1 (§13). */
  stateExposureRatio: number;
  /** Инструменты-иллюстрации [провайдер]. */
  instrumentsRu: string;
  sourceTag: SourceTag;
}

/** Аллокация: доли классов в %, Σ = 100. */
export type Allocation = Record<AssetClassId, number>;

/** Сводка портфеля + арифметический аудит (§17). */
export interface PortfolioSummary {
  totalPercent: number;
  totalRub: number;
  /** Средневзвешенная брутто-доходность по μ(H), % — без предварительного округления. */
  weightedYieldGross: number;
  /** Средневзвешенная нетто-доходность по μ(H), % — без предварительного округления. */
  weightedYieldNet: number;
  weightedDuration: number;
  stateExposurePercent: number;
  futureCapital3y: number;
  futureCapital5y: number;
}

export interface AuditResult {
  isSum100: boolean;
  isCapitalConsistent: boolean;
  isYieldWithinBounds: boolean;
  problemsRu: string[];
}

/** Один канонический стресс-сценарий (§9): impacto на цену класса, %. */
export interface StressScenario {
  id: string;
  titleRu: string;
  descRu: string;
  impacts: Record<AssetClassId, number>;
}

export interface StressScenarioResult {
  scenario: StressScenario;
  drawdownPercent: number;
  drawdownRub: number;
  postCrisisCapitalRub: number;
  violatesStop: boolean;
}

/** Стоп-связка (§7): худшая просадка ≤ |стоп| − буфер. */
export interface StopBinding {
  worstDrawdownPercent: number;
  worstScenarioTitleRu: string;
  effectiveThresholdPercent: number;
  passes: boolean;
  excessPercent: number;
  /** До скольки % резать акции (если не проходит). */
  recommendedEquityShare: number;
  /** Есть что резать: акций больше, чем допускает связка (иначе кнопка скрыта). */
  canCutEquities: boolean;
  verdictRu: string;
}

/** Единый налоговый расчёт портфеля (§10, версия правил 2026). */
export interface AdvisorTaxResult {
  taxRulesVersionRu: string;
  grossIncomeRub: number;
  depositExemptionRub: number;
  taxableBaseRub: number;
  taxAmountRub: number;
  effectiveRatePercent: number;
  netIncomeRub: number;
  netYieldPercent: number;
  /** Реальная постналоговая доходность по Фишеру (§12), %. */
  realNetYieldPercent: number;
  /** Использованная инфляция, % (π модели, напр. 4.4) — чтобы UI не хардкодил. */
  inflationAssumptionPercent: number;
  ldvEligibleClasses: number;
  iis3DeadlineRu: string;
  /** TD-30 (опционально): сумма на ИИС-3, ₽. Отсутствует в старых вызовах. */
  iisRub?: number;
  /** TD-30 (опционально): capitalRub − iisRub — часть на обычном счёте, ₽. */
  bsRub?: number;
  /** TD-30 (опционально): брутто-доход ИИС-части (НДФЛ 0), ₽. */
  iisGrossIncomeRub?: number;
  /** TD-30 (опционально): брутто-доход БС-части, ₽. */
  bsGrossIncomeRub?: number;
  /** TD-30 (опционально): НДФЛ гипотезы «весь капитал на обычном счёте», ₽. */
  taxIfAllOnRegularRub?: number;
  /** TD-30 (опционально): taxIfAllOnRegularRub − taxAmountRub — экономия ИИС, ₽. */
  taxSavedRub?: number;
  iisOpenYear?: number;
  iisMinYears?: number;
  iisUnlockYear?: number;
  iisExempt?: boolean;
  iisWarningRu?: string | null;
}

/** Сравнение вкладов с облигациями (§12). */
export interface DepositComparison {
  depositCapitalRub: number;
  isDiaCompliant: boolean;
  unprotectedRub: number;
  netDepositYieldPercent: number;
  netBondYieldPercent: number;
  bondAdvantageBps: number;
  trapsRu: string[];
}

/** Потолок доходности и плечо (§6). */
export interface YieldCeilingResult {
  honestCeilingGrossPercent: number;
  requestedYieldPercent: number;
  isContradictingStop: boolean;
  leverageGrossPercent: number;
  leverageFundingPercent: number;
  leverageWorstStressPercent: number;
  /** Плечо пробивает порог стопа (|стоп| − буфер), а не просто «плечо есть». */
  leverageBreachesStop: boolean;
}

/** Рефрейминг «от ставки к сумме» (§6 п.4). */
export interface ReframingResult {
  targetCapitalRub: number;
  yieldOnlyCapitalRub: number;
  deficitRub: number;
  requiredAnnualContributionRub: number;
}

/** Входы таба «Советник» (профиль клиента §4). */
export interface AdvisorInputs {
  capitalRub: number;
  horizonYears: number;
  /** Годовое нетто-изъятие, номинальные ₽/год (без автоиндексации). */
  annualNetWithdrawalRub: number;
  /** "real" — сохранить реальную стоимость (дефолт), "nominal" — номинал,
   *  "target" — максимум прибыли: требуемая доходность = IRR к целевой сумме. */
  preserveMode: "real" | "nominal" | "target";
  /** Внешняя подушка, ₽: уменьшает Контур А, из капитала не вычитается. */
  externalCushionRub: number;
  /** Стоп-триггер, % (отрицательный, напр. −12.5). */
  stopPercent: number;
  /** Текущая ключевая ставка ЦБ, % [факт, cbr.ru]. */
  keyRatePercent: number;
  /** Максимальная ключевая ставка года, % — для льготы по вкладам [модель]. */
  maxKeyRateOfYearPercent: number;
  /** Запрошенная клиентом цель по доходности, %. */
  requestedYieldPercent: number;
  /** Целевая сумма к горизонту, ₽. */
  targetCapitalRub: number;
  /** TD-30: Сумма капитала на ИИС-3, ₽; аллокация считается одинаковой на обеих частях [модель]. */
  iisRub?: number;
  iisOpenYear?: number;
  reinvest?: AdvisorReinvestConfig;
}

export type AdvisorReinvestMode = "fdm_curve" | "target_roll" | "none";

export interface AdvisorReinvestConfig {
  mode: AdvisorReinvestMode;
  /** Сдвиг ставок реинвестирования и выхода облигаций, п.п. (например -2, 0, +2, +4). */
  yieldShiftPp: number;
}

export interface Iis3TermInput {
  openYear: number;
  horizonYears: number;
  baseYear?: number;
}

export interface Iis3TermStatus {
  openYear: number;
  minYears: number;
  unlockYear: number;
  closeYear: number;
  iisExempt: boolean;
  remainingYears: number;
}

export interface ProjectionPoint {
  years: number;
  closeYear: number;
  finalCapitalRub: number;
  totalTaxRub: number;
  effectiveCagrPercent: number;
  portfolioGrossPercent: number;
  iisExempt: boolean;
  iisUnlockYear: number;
  iisMinYears: number;
  iisEarlyClosureWarningRu: string | null;
  iisCapExceeded: boolean;
  deltaVsNoReinvestRub: number;
  deltaVsNoReinvestPp: number;
}

export interface AdvisorProjectionResult {
  mode: AdvisorReinvestMode;
  yieldShiftPp: number;
  point3y: ProjectionPoint;
  pointHorizon: ProjectionPoint;
  point5y: ProjectionPoint;
  maturityRolloverNoteRu: string;
}
