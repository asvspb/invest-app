/**
 * @fileoverview Налоговый итог ИИС-3, допустимость инструментов, агрегаты и
 * ранжирование составов, пресет «Лестница ОФЗ». Pure functions, no DOM.
 */

import {
  IIS3_PROFIT_EXEMPTION_MAX_RUB,
  calcIis3TermStatus,
  iis3ContributionReturn,
} from "./advisor-tax";
import { applyProgressiveTax2027 } from "./tax";
import { addYearsIso, parseIsoDate } from "./bond-dates";
import { buildScenarioGrid, simulateLeg } from "./advisor-iis3-engine";
import {
  IIS3_GOLD_ETF_ALTERNATIVES,
  type Iis3ComparisonResult,
  type Iis3EligibilityIssue,
  type Iis3EligibilityResult,
  type Iis3InstrumentInput,
  type Iis3Leg,
  type Iis3Portfolio,
  type Iis3PortfolioEvaluation,
  type Iis3PortfolioOutcome,
  type Iis3PortfolioStats,
  type Iis3Ranking,
  type Iis3Scenario,
  type Iis3ScenarioConfig,
  type Iis3SuggestedReplacement,
  type Iis3TaxResult,
} from "./advisor-iis3-types";

const DAY_MS = 86_400_000;
const LADDER_MAX_LEGS = 5;
const LADDER_MIN_GAP_DAYS = 180;
const LADDER_FALLBACK_YEARS = 5;
const OFZ_SECID_PATTERN = /^SU26/i;
const OFZ_NAME_PATTERN = /офз/i;

function safeNumber(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function goldReplacement(): Iis3SuggestedReplacement {
  const alt = IIS3_GOLD_ETF_ALTERNATIVES[0];
  return {
    secid: alt?.secid ?? "GOLD",
    nameRu: alt?.nameRu ?? "ВИМ Золото",
    kind: "gold_etf",
    currency: "RUB",
    terPercent: alt?.terPercent ?? 0.66,
  };
}

/**
 * НДФЛ сценария ИИС-3 (363-ФЗ): при соблюдении срока налог только с прибыли
 * сверх 30 млн ₽; при досрочном закрытии — полный налог и возврат вычета на взнос.
 */
export function calcIis3ScenarioTax(
  capitalRub: number,
  terminalRub: number,
  config: Iis3ScenarioConfig,
): Iis3TaxResult {
  const capital = Math.max(0, safeNumber(capitalRub));
  const terminal = Math.max(0, safeNumber(terminalRub));
  const profit = Math.max(0, terminal - capital);
  const term = calcIis3TermStatus(config.iisOpenYear, config.iisOpenYear, config.horizonYears);
  const regularTax = applyProgressiveTax2027(profit);
  const years = Math.max(0, Math.round(safeNumber(config.horizonYears)));
  const contributionReturn =
    iis3ContributionReturn(config.annualContributionRub, config.contributionRatePct) * years;
  if (term.iisExempt) {
    const taxable = Math.max(0, profit - IIS3_PROFIT_EXEMPTION_MAX_RUB);
    const tax = applyProgressiveTax2027(taxable);
    return {
      term,
      profitRub: profit,
      taxRub: tax,
      regularTaxRub: regularTax,
      savedByExitExemptionRub: Math.max(0, regularTax - tax),
      savedByContributionDeductionRub: contributionReturn,
      capExceeded: profit > IIS3_PROFIT_EXEMPTION_MAX_RUB,
      iisExempt: true,
      warningRu: null,
    };
  }
  return {
    term,
    profitRub: profit,
    taxRub: regularTax,
    regularTaxRub: regularTax,
    savedByExitExemptionRub: 0,
    savedByContributionDeductionRub: 0,
    capExceeded: false,
    iisExempt: false,
    warningRu:
      `Досрочное закрытие ИИС-3 (открыт в ${term.openYear}, мин. срок ${term.minYears} лет — `
      + `льгота с ${term.unlockYear}): НДФЛ по 363-ФЗ, вычет на взнос подлежит возврату.`,
  };
}

/** Допустимость состава на ИИС-3: ошибки по споту, предупреждения по офертам/амортизации. */
export function checkIis3Eligibility(legs: Iis3Leg[]): Iis3EligibilityResult {
  const errors: Iis3EligibilityIssue[] = [];
  const warnings: Iis3EligibilityIssue[] = [];
  for (const leg of legs) {
    if (leg.kind === "gold_spot") {
      errors.push({
        legId: leg.id, severity: "error", code: "gold_spot",
        messageRu: `${leg.name}: золото спот нельзя на ИИС-3 — замените на БПИФ золота (GOLD/TGLD/SBGD/AKGD).`,
        suggestedReplacement: goldReplacement(),
      });
    } else if (leg.kind === "fx_spot") {
      errors.push({
        legId: leg.id, severity: "error", code: "fx_spot",
        messageRu: `${leg.name}: валютный спот нельзя на ИИС-3 — замените на валютные/CNY-облигации РФ.`,
      });
    }
    if (leg.offerDate && leg.matDate && leg.offerDate < leg.matDate) {
      warnings.push({
        legId: leg.id, severity: "warning", code: "offer_before_maturity",
        messageRu: `${leg.name}: оферта ${leg.offerDate} раньше погашения ${leg.matDate} — итог зависит от решения эмитента.`,
      });
    }
    if (leg.hasAmortization) {
      warnings.push({
        legId: leg.id, severity: "warning", code: "amortization",
        messageRu: `${leg.name}: амортизация номинала — упрощённый расчёт.`,
      });
    }
  }
  return { errors, warnings, isEligible: errors.length === 0 };
}

function cagrPercent(netRub: number, capitalRub: number, horizonYears: number): number {
  if (!(netRub > 0) || !(capitalRub > 0) || !(horizonYears > 0)) return 0;
  return (Math.pow(netRub / capitalRub, 1 / horizonYears) - 1) * 100;
}

function calcStats(
  outcomes: Iis3PortfolioOutcome[],
  config: Iis3ScenarioConfig,
): Iis3PortfolioStats {
  const pool = outcomes.filter((o) => config.includeStressInStats || !o.isStress);
  const used = pool.length > 0 ? pool : outcomes;
  if (used.length === 0) {
    return {
      worstNetRub: 0, averageNetRub: 0, bestNetRub: 0, spreadRub: 0,
      worstCagrPct: 0, averageCagrPct: 0, bestCagrPct: 0, spreadCagrPp: 0,
      worstScenarioId: "", bestScenarioId: "",
    };
  }
  let worstNet = Infinity, bestNet = -Infinity, sumNet = 0, sumCagr = 0;
  let worstCagr = Infinity, bestCagr = -Infinity;
  let worstScenarioId = "", bestScenarioId = "";
  for (const outcome of used) {
    if (outcome.netTerminalRub < worstNet) { worstNet = outcome.netTerminalRub; worstScenarioId = outcome.scenarioId; }
    if (outcome.netTerminalRub > bestNet) { bestNet = outcome.netTerminalRub; bestScenarioId = outcome.scenarioId; }
    if (outcome.cagrPct < worstCagr) worstCagr = outcome.cagrPct;
    if (outcome.cagrPct > bestCagr) bestCagr = outcome.cagrPct;
    sumNet += outcome.netTerminalRub;
    sumCagr += outcome.cagrPct;
  }
  return {
    worstNetRub: worstNet,
    averageNetRub: sumNet / used.length,
    bestNetRub: bestNet,
    spreadRub: bestNet - worstNet,
    worstCagrPct: worstCagr,
    averageCagrPct: sumCagr / used.length,
    bestCagrPct: bestCagr,
    spreadCagrPp: bestCagr - worstCagr,
    worstScenarioId,
    bestScenarioId,
  };
}

function evaluatePortfolio(
  portfolio: Iis3Portfolio,
  config: Iis3ScenarioConfig,
  buyDate: string,
  endDate: string,
  scenarios: Iis3Scenario[],
): Iis3PortfolioEvaluation {
  const capital = portfolio.legs.reduce((sum, leg) => sum + Math.max(0, safeNumber(leg.amountRub)), 0);
  const outcomes: Iis3PortfolioOutcome[] = scenarios.map((scenario) => {
    const gross = portfolio.legs.reduce(
      (sum, leg) => sum + simulateLeg(leg, buyDate, endDate, scenario, config), 0,
    );
    const tax = calcIis3ScenarioTax(capital, gross, config);
    const net = gross - tax.taxRub;
    return {
      scenarioId: scenario.id,
      labelRu: scenario.labelRu,
      isStress: scenario.isStress,
      cbrRatePct: scenario.cbrRatePct,
      exitYtmPct: scenario.exitYtmPct,
      grossTerminalRub: gross,
      tax,
      netTerminalRub: net,
      cagrPct: cagrPercent(net, capital, config.horizonYears),
    };
  });
  return {
    portfolioId: portfolio.id,
    name: portfolio.name,
    capitalRub: capital,
    outcomes,
    stats: calcStats(outcomes, config),
    eligibility: checkIis3Eligibility(portfolio.legs),
  };
}

function rankEvaluations(evaluations: Iis3PortfolioEvaluation[]): Iis3Ranking {
  const first = evaluations[0];
  if (!first) return { maximinId: "", maxAverageId: "", minSpreadId: "" };
  let maximin = first, maxAverage = first, minSpread = first;
  for (const ev of evaluations) {
    if (ev.stats.worstNetRub > maximin.stats.worstNetRub) maximin = ev;
    if (ev.stats.averageNetRub > maxAverage.stats.averageNetRub) maxAverage = ev;
    if (ev.stats.spreadRub < minSpread.stats.spreadRub) minSpread = ev;
  }
  return {
    maximinId: maximin.portfolioId,
    maxAverageId: maxAverage.portfolioId,
    minSpreadId: minSpread.portfolioId,
  };
}

/** Полное сравнение составов: матрица сценариев, статистика, ранжирование. */
export function evaluateIis3Comparison(
  portfolios: Iis3Portfolio[],
  config: Iis3ScenarioConfig,
  buyDate: string,
): Iis3ComparisonResult {
  const scenarios = buildScenarioGrid(config);
  const horizon = Math.max(1, Math.round(safeNumber(config.horizonYears)));
  const endDate = addYearsIso(buyDate, horizon);
  const evaluations = portfolios.map((portfolio) =>
    evaluatePortfolio(portfolio, config, buyDate, endDate, scenarios));
  return { buyDate, endDate, scenarios, evaluations, ranking: rankEvaluations(evaluations) };
}

function isCleanLadderCandidate(candidate: Iis3InstrumentInput, buyDate: string): boolean {
  if (candidate.kind !== "rub_bond") return false;
  if (!(candidate.pricePercent > 0)) return false;
  if (candidate.hasAmortization) return false;
  if (candidate.offerDate && candidate.matDate && candidate.offerDate < candidate.matDate) return false;
  return candidate.matDate !== null && candidate.matDate > buyDate;
}

function isOfz(candidate: Iis3InstrumentInput): boolean {
  return OFZ_SECID_PATTERN.test(candidate.id) || OFZ_NAME_PATTERN.test(candidate.name);
}

function distributeEqual(instruments: Iis3InstrumentInput[], capitalRub: number): Iis3Leg[] {
  if (instruments.length === 0 || capitalRub <= 0) return [];
  const share = capitalRub / instruments.length;
  return instruments.map((inst, idx) => ({
    ...inst,
    amountRub:
      idx === instruments.length - 1
        ? Math.max(0, capitalRub - share * (instruments.length - 1))
        : share,
  }));
}

/** Пресет «Лестница ОФЗ»: до 5 ОФЗ-ПД разных сроков без оферт/амортизации, равные доли. */
export function buildEqualLadderPreset(
  candidates: Iis3InstrumentInput[],
  capitalRub: number,
  horizonYears: number,
  buyDate: string,
): Iis3Portfolio {
  const capital = Math.max(0, safeNumber(capitalRub));
  const eligible = candidates.filter((candidate) => isCleanLadderCandidate(candidate, buyDate));
  const ofz = eligible.filter(isOfz);
  const pool = (ofz.length >= 2 ? ofz : eligible)
    .filter((candidate, idx, arr) => arr.findIndex((c) => c.id === candidate.id) === idx)
    .sort((a, b) => (a.matDate ?? "").localeCompare(b.matDate ?? ""));
  const horizon = Math.max(1, Math.round(safeNumber(horizonYears))) || LADDER_FALLBACK_YEARS;
  const horizonEnd = addYearsIso(buyDate, horizon);
  const within = pool.filter((candidate) => candidate.matDate !== null && candidate.matDate <= horizonEnd);
  const source = within.length >= 2 ? within : pool;
  const picked: Iis3InstrumentInput[] = [];
  let lastMs = -Infinity;
  for (const candidate of source) {
    const ms = candidate.matDate ? parseIsoDate(candidate.matDate) : null;
    if (ms === null) continue;
    if (lastMs !== -Infinity && (ms - lastMs) / DAY_MS < LADDER_MIN_GAP_DAYS) continue;
    picked.push(candidate);
    lastMs = ms;
    if (picked.length >= LADDER_MAX_LEGS) break;
  }
  return {
    id: "preset_ofz_ladder",
    name: `Лестница ОФЗ (${picked.length})`,
    legs: distributeEqual(picked, capital),
  };
}
