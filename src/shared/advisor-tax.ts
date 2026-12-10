/**
 * @fileoverview Налоговый слой советника (§10, §12 методики v4).
 * Портировано из finGuard с исправлением: ЕДИНЫЙ расчёт (у finGuard налог в
 * useTaxCalculations и useCashFlowCalculations считался по-разному — с льготой
 * по вкладам и без неё). Прогрессивная шкала переиспользуется из @shared/tax.
 * Pure functions — no DOM.
 */

import { applyProgressiveTax, applyProgressiveTax2027 } from "./tax";
import type {
  AdvisorTaxResult,
  Allocation,
  DepositComparison,
  Iis3TermInput,
  Iis3TermStatus,
} from "./advisor-types";
import { ASSET_ORDER } from "./advisor-portfolio";
import { DEFAULT_MU_INPUTS, type MuByClass } from "./portfolio-mu";

/** Горизонт советника начинается в 2027 — доходы считаем по шкале 363-ФЗ. */
export const TAX_RULES_VERSION_RU =
  "НК РФ; с 01.01.2027 — 363-ФЗ: основная база 13–22%, проценты по вкладам — пассивная база 13/15% (порог 2,4 млн)";

/** Ставки 2027+ (363-ФЗ от 30.11.2026): шкала сверена по двум независимым источникам 04.12.2026 (TD-25). */
export interface NdfL2027BracketRu {
  rangeRu: string;
  rateRu: string;
}

export const NDFL_2027_BRACKETS_RU: readonly NdfL2027BracketRu[] = [
  { rangeRu: "до 2,4 млн ₽", rateRu: "13%" },
  { rangeRu: "2,4–5 млн ₽", rateRu: "15%" },
  { rangeRu: "5–20 млн ₽", rateRu: "18%" },
  { rangeRu: "20–50 млн ₽", rateRu: "20%" },
  { rangeRu: "свыше 50 млн ₽", rateRu: "22%" },
];

export const NDFL_2027_CHANGES_RU: readonly string[] = [
  "Повышенная ставка — только к превышению порога; база считается после расходов и льгот.",
  "Прибыль по ценным бумагам по закону суммируется с зарплатой; советник учитывает только пассивный доход — при высоком доходе итоговая ставка может быть выше.",
  "Вклады: проценты — отдельная пассивная база 13/15% с порогом 2,4 млн; банк удерживает 13% при выплате, ФНС по итогам года пересчитывает — 13% не окончательная ставка.",
  "Необлагаемый минимум вкладов: 1 млн ₽ × максимальная ключевая ставка на 1-е число месяцев предыдущего года.",
  "Нерезиденты: дивиденды российских компаний и проценты в банках — 30% (СОИДН проверять отдельно).",
  "ЗПИФ для квалинвесторов: 15% с пассивных доходов фонда; освобождение при распределении ≥90% чистого дохода не реже раза в год; НДФЛ пайщика — отдельно.",
  "Доходы 2026 года — по прежним правилам; доплаты по уведомлениям ФНС — не ранее 2028 года.",
];

export const NDFL_2027_SOURCE_NOTE_RU =
  "Шкала сверена 04.12.2026 по двум независимым источникам (КонсультантПлюс/Главбух, ФНС-дайджест): 363-ФЗ пороги не индексирует.";

/** ЛДВ (ст. 219.1 НК РФ): право после более 3 лет владения (порог — до отметки 0 ₽), далее 3 млн ₽ за каждый полный год; бумаги МосБиржи. */
export const LDV_ANNUAL_EXEMPTION_RUB = 3_000_000;

/** ИИС-3 (§10): дедлайн открытия — 31.12.2026. */
export const IIS3_DEADLINE_RU = "31.12.2026";
export const IIS3_MIN_YEARS = 5;
export const IIS3_FIRST_YEAR = 2024;
export const IIS3_BASE_TRANSITION_YEAR = 2026;
export const IIS3_MAX_HOLDING_YEARS = 10;
export const IIS3_MAX_INPUT_YEAR = 2040;
export const IIS3_PROFIT_EXEMPTION_MAX_RUB = 30_000_000;

/** Переходная шкала срока ИИС-3: 2024–2026 → 5 лет, 2027 → 6, ..., 2031+ → 10 лет. */
export function calcIis3MinYears(openYear: number): number {
  const y = Number.isFinite(openYear) ? Math.floor(openYear) : IIS3_BASE_TRANSITION_YEAR;
  return Math.min(IIS3_MAX_HOLDING_YEARS, Math.max(IIS3_MIN_YEARS, 5 + (y - IIS3_BASE_TRANSITION_YEAR)));
}

/** Статус льготы ИИС-3 на заданном горизонте от базового года. */
export function calcIis3TermStatus(
  openYear: number,
  baseYear: number,
  horizonYears: number,
): Iis3TermStatus {
  const rawOpen = Number.isFinite(openYear) ? Math.floor(openYear) : IIS3_BASE_TRANSITION_YEAR;
  const safeOpen = Math.min(IIS3_MAX_INPUT_YEAR, Math.max(IIS3_FIRST_YEAR, rawOpen));
  const minYears = calcIis3MinYears(safeOpen);
  const unlockYear = safeOpen + minYears;
  const closeYear = Math.floor(baseYear) + Math.max(0, Math.round(horizonYears));
  const iisExempt = closeYear >= unlockYear;
  const remainingYears = Math.max(0, unlockYear - closeYear);
  return { openYear: safeOpen, minYears, unlockYear, closeYear, iisExempt, remainingYears };
}
export const IIS3_CONTRIBUTION_BASE_RUB = 400_000;
export const IIS3_MAX_RETURN_13_RUB = 52_000;
export const IIS3_MAX_RETURN_15_RUB = 60_000;

/** АСВ: 1.4 млн базово + 2.8 млн по безотзывным >3 лет (правило с 30.10.2025). */
export const DIA_BASE_LIMIT_RUB = 1_400_000;
export const DIA_LONG_TERM_LIMIT_RUB = 2_800_000;

/** Льгота по вкладам: не облагается 1 млн ₽ × МАКСИМАЛЬНАЯ ключевая ставка года [модель]. */
export const DEPOSIT_EXEMPTION_BASE_RUB = 1_000_000;
export const DEFAULT_MAX_KEY_RATE_OF_YEAR_PERCENT = 16.0;

/** Ориентир топ-APR вкладов и YTM лестницы ОФЗ больше не хардкодится: оба приходят из
 *  μ(H) (portfolio-mu.ts) вместе с остальными классами — иначе карточка «Вклады vs ОФЗ»
 *  спорит с таблицей классов (TD-28). */

const DEPOSIT_TRAPS_RU: string[] = [
  "Лестничные ставки: заявленный номинал действует первый период, эффективная APR ниже",
  "«Новые деньги»: пролонгация со скидкой 200–300 б.п.",
  "Кросс-продукты (ИСЖ/НСЖ, подписки) режут реальную доходность",
  "Реинвестирование: при смягчении ДКП новая ставка будет ниже",
];

/**
 * Реальная доходность по Фишеру: (1 + номинал) / (1 + инфляция) − 1, %.
 * Отрицательное значение НЕ клэмпится — реальный убыток это тоже ответ.
 */
export function calcRealYieldPercent(nominalPercent: number, inflationFraction: number): number {
  if (!Number.isFinite(nominalPercent) || !Number.isFinite(inflationFraction) || inflationFraction <= -1) {
    return 0;
  }
  const realFraction = (1 + nominalPercent / 100) / (1 + inflationFraction) - 1;
  return Number((realFraction * 100).toFixed(2));
}

function splitIisContours(
  capitalRub: number,
  iisRub: number,
  depositSharePct: number,
): { iisRubClamped: number; bsRub: number; iisShareOfSec: number } {
  const safeCapital = Math.max(capitalRub, 0);
  const depositCapital = safeCapital * (Math.max(depositSharePct, 0) / 100);
  const securitiesCapital = Math.max(0, safeCapital - depositCapital);
  // Ст. 10.2-1 ФЗ № 39-ФЗ: банковские вклады не могут размещаться на ИИС-3.
  const iisRubClamped = Math.min(Math.max(iisRub, 0), securitiesCapital);
  const bsRub = safeCapital - iisRubClamped;
  const iisShareOfSec = securitiesCapital > 0 ? iisRubClamped / securitiesCapital : 0;
  return { iisRubClamped, bsRub, iisShareOfSec };
}

function calcContourIncomes(
  allocation: Allocation,
  capitalRub: number,
  mu: MuByClass,
  iisShareOfSec: number,
) {
  let grossIncome = 0;
  let iisGrossIncome = 0;
  let ldvEligibleClasses = 0;
  for (const id of ASSET_ORDER) {
    const share = allocation[id] ?? 0;
    if (share === 0) continue;
    const assetIncome = ((capitalRub * share) / 100) * mu[id].muGross;
    grossIncome += assetIncome;
    if (id !== "bank_deposits") iisGrossIncome += assetIncome * iisShareOfSec;
    if (id === "ofz_pd_ladder" || id === "corporate_bonds" || id === "index_equities") {
      ldvEligibleClasses += 1;
    }
  }
  return { grossIncome, iisGrossIncome, bsGrossIncome: grossIncome - iisGrossIncome, ldvEligibleClasses };
}

function buildIisTermFields(iisTerm: Iis3TermInput | undefined, iisRubClamped: number) {
  if (!iisTerm) return { isEarlyClosure: false, fields: {} };
  const baseYear = iisTerm.baseYear ?? Number(DEFAULT_MU_INPUTS.asOfDate.slice(0, 4));
  const term = calcIis3TermStatus(iisTerm.openYear, baseYear, iisTerm.horizonYears);
  const isEarlyClosure = iisRubClamped > 0 && !term.iisExempt;
  return {
    isEarlyClosure,
    fields: {
      iisOpenYear: term.openYear,
      iisMinYears: term.minYears,
      iisUnlockYear: term.unlockYear,
      iisExempt: !isEarlyClosure,
      iisWarningRu: isEarlyClosure
        ? `Досрочное закрытие ИИС-3 (открыт в ${term.openYear}, мин. срок ${term.minYears} лет — льгота с ${term.unlockYear}): `
          + `на горизонте ${iisTerm.horizonYears} г. (до ${term.closeYear}) освобождение 0 % НДФЛ не действует; `
          + "ранее полученные вычеты на взнос подлежат возврату."
        : null,
    },
  };
}

/** Единый налоговый расчёт портфеля: льгота вкладов агрегатная + прогрессивный НДФЛ.
 *  TD-30: опциональный iisRub — часть капитала на ИИС-3 (НДФЛ 0 при соблюдении срока);
 *  параллельно считается гипотеза «весь капитал на БС». piRub — инфляция модели. */
export function calcAdvisorTax(
  allocation: Allocation,
  capitalRub: number,
  maxKeyRateOfYearPercent: number,
  mu: MuByClass,
  iisRub = 0,
  piRub = DEFAULT_MU_INPUTS.piRub,
  iisTerm?: Iis3TermInput,
): AdvisorTaxResult {
  const depositShare = allocation.bank_deposits ?? 0;
  const { iisRubClamped, bsRub, iisShareOfSec } = splitIisContours(capitalRub, iisRub, depositShare);
  const { isEarlyClosure, fields } = buildIisTermFields(iisTerm, iisRubClamped);
  const { grossIncome, iisGrossIncome, bsGrossIncome, ldvEligibleClasses } =
    calcContourIncomes(allocation, capitalRub, mu, iisShareOfSec);

  const depositIncome = ((capitalRub * depositShare) / 100) * mu.bank_deposits.muGross;
  const depositExemption = DEPOSIT_EXEMPTION_BASE_RUB * (maxKeyRateOfYearPercent / 100);
  const taxOn = (gross: number, depositPart: number): number =>
    applyProgressiveTax2027(gross - depositPart)
    + applyProgressiveTax(Math.max(0, depositPart - depositExemption));

  const taxIfAllOnRegular = taxOn(grossIncome, depositIncome);
  const baseForTax = isEarlyClosure ? grossIncome : bsGrossIncome;
  const taxableBase = baseForTax - depositIncome + Math.max(0, depositIncome - depositExemption);
  const taxAmount = isEarlyClosure ? taxIfAllOnRegular : taxOn(bsGrossIncome, depositIncome);
  const netIncome = grossIncome - taxAmount;

  return {
    taxRulesVersionRu: TAX_RULES_VERSION_RU,
    grossIncomeRub: Math.round(grossIncome),
    depositExemptionRub: Math.round(depositExemption),
    taxableBaseRub: Math.round(taxableBase),
    taxAmountRub: Math.round(taxAmount),
    effectiveRatePercent: taxableBase > 0 ? Number(((taxAmount / taxableBase) * 100).toFixed(2)) : 0,
    netIncomeRub: Math.round(netIncome),
    netYieldPercent: capitalRub > 0 ? Number(((netIncome / capitalRub) * 100).toFixed(2)) : 0,
    realNetYieldPercent: calcRealYieldPercent(capitalRub > 0 ? (netIncome / capitalRub) * 100 : 0, piRub),
    inflationAssumptionPercent: Number((piRub * 100).toFixed(2)),
    ldvEligibleClasses,
    iis3DeadlineRu: IIS3_DEADLINE_RU,
    iisRub: Math.round(iisRubClamped),
    bsRub: Math.round(bsRub),
    iisGrossIncomeRub: Math.round(iisGrossIncome),
    bsGrossIncomeRub: Math.round(bsGrossIncome),
    taxIfAllOnRegularRub: Math.round(taxIfAllOnRegular),
    taxSavedRub: isEarlyClosure ? 0 : Math.round(taxIfAllOnRegular - taxAmount),
    ...fields,
  };
}

/** Вычет ИИС-3 типа «взнос»: min(взнос, 400 тыс.) × ставку НДФЛ. */
export function iis3ContributionReturn(
  annualContributionRub: number,
  marginalRatePercent: 13 | 15,
): number {
  const base = Math.min(Math.max(annualContributionRub, 0), IIS3_CONTRIBUTION_BASE_RUB);
  return Math.round((base * marginalRatePercent) / 100);
}

/** Терминальный вклад льготы ИИС-3: годовая экономия налога, реинвестируемая
 *  по нетто-доходности портфеля до конца горизонта (аннуитет postnumerando).
 *  Допущение [модель]: экономия возникает в конце каждого года и капитализируется. */
export function calcIisTerminalBenefit(
  taxSavedPerYearRub: number,
  netYieldFraction: number,
  horizonYears: number,
): number {
  const saved = Math.max(0, Number.isFinite(taxSavedPerYearRub) ? taxSavedPerYearRub : 0);
  const years = Math.max(0, Math.floor(Number.isFinite(horizonYears) ? horizonYears : 0));
  const rate = Number.isFinite(netYieldFraction) ? netYieldFraction : 0;
  if (years === 0 || saved === 0) return 0;
  const factor = rate === 0
    ? years
    : (Math.pow(1 + rate, years) - 1) / rate;
  return Math.round(saved * factor);
}

/** Сравнение вкладов с ОФЗ после налогов + лимиты АСВ + ловушки (§12). */
export function compareDepositsVsBonds(
  allocation: Allocation,
  capitalRub: number,
  maxKeyRateOfYearPercent: number,
  mu: MuByClass,
): DepositComparison {
  const depositCapitalRub =
    (capitalRub * (allocation.bank_deposits ?? 0)) / 100;
  const isDiaCompliant = depositCapitalRub <= DIA_BASE_LIMIT_RUB;
  const unprotectedRub = Math.max(0, depositCapitalRub - DIA_BASE_LIMIT_RUB);

  // Чистые доходности: вклад — с льготой не облагается часть процентов;
  // ОФЗ — 13% без ЛДВ (право на ЛДВ возникает только после 3 лет владения с даты покупки).
  // 13% — ставка удержания агентом с 2027; годовой пересчёт ФНС по прогрессии не моделируется.
  const depositAprPercent = mu.bank_deposits.muGross * 100;
  const ofzYtmPercent = mu.ofz_pd_ladder.muGross * 100;
  const exemption = DEPOSIT_EXEMPTION_BASE_RUB * (maxKeyRateOfYearPercent / 100);
  const depositTaxableFactor = Math.max(0, 1 - exemption / Math.max(depositCapitalRub * depositAprPercent / 100, 1));
  const netDeposit = depositAprPercent * (1 - 0.13 * depositTaxableFactor);
  const netBond = ofzYtmPercent * (1 - 0.13);

  const traps = [...DEPOSIT_TRAPS_RU];
  if (unprotectedRub > 0) {
    traps.unshift(
      `Вне страховки АСВ: ${Math.round(unprotectedRub).toLocaleString("ru-RU")} ₽ `
      + `(лимит 1.4 млн; по безотзывным >3 лет +2.8 млн)`,
    );
  }

  return {
    depositCapitalRub: Math.round(depositCapitalRub),
    isDiaCompliant,
    unprotectedRub: Math.round(unprotectedRub),
    netDepositYieldPercent: Number(netDeposit.toFixed(2)),
    netBondYieldPercent: Number(netBond.toFixed(2)),
    bondAdvantageBps: Math.round((netBond - netDeposit) * 100),
    trapsRu: traps,
  };
}
