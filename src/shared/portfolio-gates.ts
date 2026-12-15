/**
 * @fileoverview G1–G8 gate collector for the canonical portfolio methodology (§9).
 * Pure functions; aggregated status: any FAIL → FAIL, else any UNVERIFIED → UNVERIFIED.
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";
import type {
  CanonicalStressReport,
  GateEvaluation,
  GateId,
  GateStatus,
  ReverseStressResult,
  RiskContributionReport,
  Weights,
} from "./portfolio-types";

const MAHALANOBIS_MIN = 2.5;
const MDD_ALPHA = 0.05;

export const GATE_DISCLAIMER_RU =
  "Статус PASS по гейтам G1–G8 означает отсутствие опровержения в рамках заданной модели "
  + "и допущений, но не является доказательством будущей доходности или устойчивости.";

export interface GateInputs {
  weights: Weights;
  bounds: Record<AssetClassId, { low: number; high: number }>;
  portfolioDuration: number;
  maxDurationYears: number;
  fxShare: number;
  maxFxShare: number;
  maxFactorCvarShare: number;
  maxSingleFactorCvarShare: number;
  equityCvarShare: number;
  maxEquityCvarShare: number;
  expectedNetReturn: number;
  rReqNetNom: number;
  dStop: number;
  dTest: number;
  historicalWorstMdd: number;
  bootstrapProbExceedStop: number;
  bootstrapCvar95Mdd: number;
  /** Human-readable bootstrap window; defaults to the 2022 preset note. */
  bootstrapWindowRu?: string;
  syntheticWorstLoss: number;
  reverseStress: ReverseStressResult;
  perturbedWorstLoss: number;
  riskBudget: RiskContributionReport;
  validationWindowMode?: "split_holdout" | "in_sample";
  optimizationWindowLabelRu?: string;
  validationWindowLabelRu?: string;
  dataAxisStatus?: GateStatus;
}

function gate(
  id: GateId,
  titleRu: string,
  ok: boolean,
  actualRu: string,
  thresholdRu: string,
  detailRu: string,
): GateEvaluation {
  return { id, titleRu, status: ok ? "PASS" : "FAIL", actualRu, thresholdRu, detailRu };
}

const pct = (value: number): string => `${(value * 100).toFixed(2)} %`;

function arithmeticGate(inputs: GateInputs): GateEvaluation {
  const sum = ASSET_ORDER.reduce((acc, id) => acc + (inputs.weights[id] ?? 0), 0);
  const outOfBounds = ASSET_ORDER.filter((id) => (
    (inputs.weights[id] ?? 0) < inputs.bounds[id].low - 1e-9
    || (inputs.weights[id] ?? 0) > inputs.bounds[id].high + 1e-9
  ));
  const ok = Math.abs(sum - 1) < 1e-4
    && outOfBounds.length === 0
    && inputs.portfolioDuration <= inputs.maxDurationYears + 1e-9
    && inputs.fxShare <= inputs.maxFxShare + 1e-9
    && inputs.maxFactorCvarShare <= inputs.maxSingleFactorCvarShare + 1e-9
    && inputs.equityCvarShare <= inputs.maxEquityCvarShare + 1e-9;
  const reasons: string[] = [];
  if (Math.abs(sum - 1) >= 1e-4) reasons.push(`Σw = ${sum.toFixed(4)} ≠ 1`);
  if (outOfBounds.length > 0) reasons.push(`вне границ: ${outOfBounds.join(", ")}`);
  if (inputs.portfolioDuration > inputs.maxDurationYears + 1e-9) {
    reasons.push(`D = ${inputs.portfolioDuration.toFixed(2)} > D_max = ${inputs.maxDurationYears.toFixed(2)}`);
  }
  if (inputs.fxShare > inputs.maxFxShare + 1e-9) {
    reasons.push(`FX = ${pct(inputs.fxShare)} > FX_max = ${pct(inputs.maxFxShare)}`);
  }
  if (inputs.maxFactorCvarShare > inputs.maxSingleFactorCvarShare + 1e-9) {
    reasons.push(`factor CVaR = ${pct(inputs.maxFactorCvarShare)} > ${pct(inputs.maxSingleFactorCvarShare)}`);
  }
  if (inputs.equityCvarShare > inputs.maxEquityCvarShare + 1e-9) {
    reasons.push(`equity CVaR = ${pct(inputs.equityCvarShare)} > ${pct(inputs.maxEquityCvarShare)}`);
  }
  const detail = reasons.length > 0 ? reasons.join("; ") : "все лимиты соблюдены";
  return gate("G1", "Арифметика и ограничения", ok,
    `Σw = ${sum.toFixed(4)}; D = ${inputs.portfolioDuration.toFixed(2)}; FX = ${pct(inputs.fxShare)}`,
    "Σw = 1; l ≤ w ≤ u; D ≤ D_max; FX ≤ FX_max; factor/equity CVaR в потолках", detail);
}

function evaluateAllGates(inputs: GateInputs): GateEvaluation[] {
  return [
    arithmeticGate(inputs),
    gate("G2", "Достижимость цели", inputs.expectedNetReturn >= inputs.rReqNetNom - 1e-12,
      `μ_net = ${pct(inputs.expectedNetReturn)}`, `≥ r_req = ${pct(inputs.rReqNetNom)}`,
      "чистая доходность после налогов и издержек"),
    gate("G3", "Исторический дневной стресс", inputs.historicalWorstMdd <= inputs.dTest + 1e-12,
      `MDD_hist = ${pct(inputs.historicalWorstMdd)}`, `≤ D_test = ${pct(inputs.dTest)}`,
      "худшее по 2008/2014/2022 и прокси-дисконтам"),
    gate("G4", "Блок-бутстрэп", inputs.bootstrapProbExceedStop <= MDD_ALPHA
      && inputs.bootstrapCvar95Mdd <= inputs.dTest + 1e-12,
      `P(MDD > D_stop) = ${pct(inputs.bootstrapProbExceedStop)}; CVaR95 = ${pct(inputs.bootstrapCvar95Mdd)}`,
      "P ≤ 5 % и CVaR95(MDD) ≤ D_test",
      `Politis–Romano (${inputs.bootstrapWindowRu ?? "окно 2022, TD-22"}), детерминированный seed`),
    gate("G5", "Синтетические стрессы", inputs.syntheticWorstLoss <= inputs.dTest + 1e-12,
      `worst L = ${pct(inputs.syntheticWorstLoss)}`, `≤ D_test = ${pct(inputs.dTest)}`,
      "7 калиброванных сценариев §5.3"),
    gate("G6", "Reverse Stress", inputs.reverseStress.mahalanobisDistance >= MAHALANOBIS_MIN,
      `d_M(r*) = ${inputs.reverseStress.mahalanobisDistance.toFixed(2)} σ`, "≥ 2.5 σ",
      "минимальный по правдоподобию пробивающий шок"),
    gate("G7", "Робастность", inputs.perturbedWorstLoss <= inputs.dStop + 1e-12,
      `L_perturbed = ${pct(inputs.perturbedWorstLoss)}`, `≤ D_stop = ${pct(inputs.dStop)}`,
      "пертурбация μ − 1 SE и ρ + 0.20"),
    {
      id: "G8",
      titleRu: "Исполнимость и свежесть",
      status: "UNVERIFIED",
      actualRu: "модельные веса без лотов",
      thresholdRu: "позиция ≤ 10 % ADV; выпуски существуют на MOEX ISS; age ≤ 5 дней",
      detailRu: "G8 считается в «Портфеле» по фактическим лотам (ADV/ISS); здесь — целевые веса, поэтому UNVERIFIED",
    },
  ];
}

/** Aggregates G1–G8 into the canonical report (any FAIL wins, else UNVERIFIED, else PASS). */
export function evaluateGates(inputs: GateInputs): CanonicalStressReport {
  const gates = evaluateAllGates(inputs);
  let overallStatus: GateStatus = "PASS";
  if (gates.some((g) => g.status === "FAIL")) overallStatus = "FAIL";
  else if (gates.some((g) => g.status === "UNVERIFIED")) overallStatus = "UNVERIFIED";
  const modelGates = gates.filter((g) => g.id !== "G8");
  const model: GateStatus = modelGates.some((g) => g.status === "FAIL")
    ? "FAIL"
    : modelGates.some((g) => g.status === "UNVERIFIED") ? "UNVERIFIED" : "PASS";
  const execution = gates.find((g) => g.id === "G8")?.status ?? "UNVERIFIED";
  return {
    gates,
    overallStatus,
    disclaimerRu: GATE_DISCLAIMER_RU,
    historicalWorstMdd: inputs.historicalWorstMdd,
    bootstrapProbExceedStop: inputs.bootstrapProbExceedStop,
    bootstrapCvar95Mdd: inputs.bootstrapCvar95Mdd,
    syntheticWorstLoss: inputs.syntheticWorstLoss,
    reverseStress: inputs.reverseStress,
    riskBudget: inputs.riskBudget,
    validationWindowMode: inputs.validationWindowMode ?? "in_sample",
    optimizationWindowLabelRu: inputs.optimizationWindowLabelRu ?? "",
    validationWindowLabelRu: inputs.validationWindowLabelRu ?? "",
    statusAxes: { model, data: inputs.dataAxisStatus ?? "UNVERIFIED", execution },
  };
}
