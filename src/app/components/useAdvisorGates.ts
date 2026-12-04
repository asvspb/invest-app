/**
 * @fileoverview Gates + optimizer candidates for the advisor tab (Iteration 1 §7).
 * The heavy pipeline runs in a module Web Worker (TD-24) with a synchronous fallback;
 * recompute is debounced 250 ms, stale results are dropped by runId.
 */

import { onUnmounted, ref, watch, type Ref } from "vue";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AdvisorInputs, Allocation } from "@shared/advisor-types";
import { optimizerAllocation } from "@shared/portfolio-optimizer";
import { DEFAULT_MU_INPUTS } from "@shared/portfolio-mu";
import {
  runGates,
  type GatesRunRequest,
  type GatesRunResult,
  type GatesThresholds,
  type GatesWorkerRequest,
  type GatesWorkerResponse,
} from "@shared/portfolio-gates-run";
import { useAdvisorHistory } from "./useAdvisorHistory";
import type {
  CanonicalStressReport,
  OptimizerResult,
  RiskProfileInput,
  Weights,
} from "@shared/portfolio-types";

const DEBOUNCE_MS = 250;
const ADVISOR_TAX = 0.13;
const ADVISOR_FEE_DRAG = 0.003;
const WORKER_TIMEOUT_MS = 20_000;

const weightsOf = (allocation: Allocation): Weights => {
  const weights = {} as Weights;
  for (const id of ASSET_ORDER) weights[id] = (allocation[id] ?? 0) / 100;
  return weights;
};

function buildProfile(input: AdvisorInputs): RiskProfileInput {
  return {
    capitalRub: input.capitalRub,
    externalCushionRub: input.externalCushionRub,
    horizonYears: input.horizonYears,
    annualNetWithdrawalRub: input.annualNetWithdrawalRub,
    preserveMode: input.preserveMode,
    // Режим "target": терминальная цель = IRR-якорь требуемой доходности.
    // В real/nominal цель не передаём — там режим задаёт её сам (инфляция/номинал).
    ...(input.preserveMode === "target"
      ? { targetTerminalCapitalRub: Math.max(0, input.targetCapitalRub) }
      : {}),
    expectedInflation: DEFAULT_MU_INPUTS.piRub,
    effectiveTaxRate: ADVISOR_TAX,
    feeDrag: ADVISOR_FEE_DRAG,
    dTolerance: Math.abs(input.stopPercent) / 100,
    dBuffer: 0.02,
    asOfDate: new Date().toISOString().slice(0, 10),
    maxDurationYears: 4,
    maxFxShare: 0.3,
    maxSingleFactorCvarShare: 0.45,
    maxEquityCvarShare: 0.35,
  };
}

export interface AdvisorGateState {
  canonicalReport: Ref<CanonicalStressReport | null>;
  optimizerOptions: Ref<OptimizerResult[]>;
  gatesBusy: Ref<boolean>;
  bootstrapLabel: Ref<string>;
  riskThresholds: Ref<GatesThresholds | null>;
  historyLabel: Ref<string>;
  policyMessage: Ref<string>;
  approving: Ref<boolean>;
  applyOptimizerWeights: (method: "ERC" | "HRP" | "CVAR") => void;
  runFullGates: () => void;
  approveCurrentPolicy: (versionLabel: string) => Promise<void>;
}

export function useAdvisorGates(
  inputs: Ref<AdvisorInputs | null>,
  allocation: Ref<Allocation>,
): AdvisorGateState {
  const canonicalReport = ref<CanonicalStressReport | null>(null);
  const optimizerOptions = ref<OptimizerResult[]>([]);
  const gatesBusy = ref(false);
  const bootstrapLabel = ref("");
  const riskThresholds = ref<GatesThresholds | null>(null);
  const policyMessage = ref("");
  const approving = ref(false);
  const { history, historyLabel } = useAdvisorHistory(() => schedule());
  let timer: ReturnType<typeof setTimeout> | null = null;
  let workerTimer: ReturnType<typeof setTimeout> | null = null;
  let worker: Worker | null = null;
  let workerBroken = false;
  let runId = 0;
  let pending: GatesRunRequest | null = null;

  function clearWorkerTimer(): void {
    if (workerTimer) {
      clearTimeout(workerTimer);
      workerTimer = null;
    }
  }

  function applyResult(result: GatesRunResult): void {
    canonicalReport.value = result.report;
    optimizerOptions.value = result.options;
    riskThresholds.value = result.thresholds;
    bootstrapLabel.value = result.bootstrapLabel;
  }

  function runSync(request: GatesRunRequest): void {
    try {
      applyResult(runGates(request));
    } catch (error) {
      console.error("portfolio gates: synchronous fallback failed", error);
    } finally {
      gatesBusy.value = false;
    }
  }

  function fallbackFromWorker(reason: string): void {
    console.error("portfolio gates: worker fallback", reason);
    clearWorkerTimer();
    workerBroken = true;
    worker?.terminate();
    worker = null;
    if (pending) runSync(pending);
  }

  function ensureWorker(): Worker | null {
    if (workerBroken || typeof Worker === "undefined") return null;
    if (!worker) {
      try {
        worker = new Worker(
          new URL("../workers/portfolio-gates.worker.ts", import.meta.url),
          { type: "module" },
        );
      } catch (error) {
        console.error("portfolio gates: worker unavailable", error);
        workerBroken = true;
        return null;
      }
      worker.onmessage = (event: MessageEvent<GatesWorkerResponse>) => {
        const message = event.data;
        if (message.runId !== runId) return;
        if (message.result) {
          clearWorkerTimer();
          applyResult(message.result);
          gatesBusy.value = false;
          return;
        }
        fallbackFromWorker(message.error ?? "unknown worker error");
      };
      worker.onerror = (event) => fallbackFromWorker(event.message);
    }
    return worker;
  }

  function compute(mode: "express" | "full"): void {
    const input = inputs.value;
    if (!input) {
      runId += 1;
      pending = null;
      clearWorkerTimer();
      canonicalReport.value = null;
      optimizerOptions.value = [];
      riskThresholds.value = null;
      gatesBusy.value = false;
      return;
    }
    const request: GatesRunRequest = {
      mode,
      weights: weightsOf(allocation.value),
      profile: buildProfile(input),
      keyRatePercent: input.keyRatePercent,
      history: history.value,
    };
    pending = request;
    gatesBusy.value = true;
    const active = ensureWorker();
    if (!active) {
      runSync(request);
      return;
    }
    runId += 1;
    try {
      active.postMessage({ runId, ...request } satisfies GatesWorkerRequest);
    } catch (error) {
      fallbackFromWorker(`postMessage failed: ${(error as Error).message}`);
      return;
    }
    if (workerTimer) clearTimeout(workerTimer);
    workerTimer = setTimeout(() => {
      if (gatesBusy.value) fallbackFromWorker("timeout");
    }, WORKER_TIMEOUT_MS);
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => compute("express"), DEBOUNCE_MS);
  }

  watch([inputs, allocation], schedule, { deep: true, immediate: true });
  onUnmounted(() => {
    if (timer) clearTimeout(timer);
    if (workerTimer) clearTimeout(workerTimer);
    worker?.terminate();
  });

  function applyOptimizerWeights(method: "ERC" | "HRP" | "CVAR"): void {
    const option = optimizerOptions.value.find((item) => item.method === method);
    const next = optimizerAllocation(option);
    if (next) allocation.value = next;
  }

  function runFullGates(): void {
    if (timer) clearTimeout(timer);
    compute("full");
  }

  async function approveCurrentPolicy(versionLabel: string): Promise<void> {
    const input = inputs.value;
    const report = canonicalReport.value;
    const thresholds = riskThresholds.value;
    if (!input || !report || !thresholds) {
      policyMessage.value = "Расчёт ещё не готов — дождитесь результата гейтов";
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    approving.value = true;
    try {
      const profile = buildProfile(input);
      const response = await fetch("/api/portfolio/policies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          versionLabel: versionLabel.trim() || "policy",
          asOfDate: profile.asOfDate,
          anchorKeyRate: input.keyRatePercent,
          dStop: Math.min(thresholds.dCapacity, thresholds.dTolerance),
          dBuffer: profile.dBuffer,
          profile,
          weights: weightsOf(allocation.value),
          gates: report,
        }),
      });
      const payload = await response.json().catch(() => null) as
        { error?: string; policy?: { version_label?: string } } | null;
      policyMessage.value = response.ok
        ? `Политика ${payload?.policy?.version_label ?? versionLabel} утверждена`
        : payload?.error ?? `HTTP ${response.status}`;
    } catch (error) {
      policyMessage.value = (error as Error).name === "AbortError"
        ? "Таймаут утверждения политики"
        : (error as Error).message;
    } finally {
      clearTimeout(timeout);
      approving.value = false;
    }
  }

  return {
    canonicalReport,
    optimizerOptions,
    gatesBusy,
    bootstrapLabel,
    riskThresholds,
    historyLabel,
    policyMessage,
    approving,
    applyOptimizerWeights,
    runFullGates,
    approveCurrentPolicy,
  };
}
