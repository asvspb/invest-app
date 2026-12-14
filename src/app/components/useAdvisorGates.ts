/**
 * @fileoverview Gates + optimizer candidates for the advisor tab (Iteration 1 §7).
 * The heavy pipeline runs in a module Web Worker (TD-24) with a synchronous fallback;
 * recompute is debounced 250 ms, stale results are dropped by runId.
 */

import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import type {
  AdvisorInputs,
  AdvisorReinvestConfig,
  Allocation,
} from "@shared/advisor-types";
import { optimizerAllocation } from "@shared/portfolio-optimizer";
import { boundsVectors } from "@shared/portfolio-presets";
import {
  runGates,
  type GatesRunRequest,
  type GatesRunResult,
  type GatesThresholds,
  type GatesWorkerRequest,
  type GatesWorkerResponse,
} from "@shared/portfolio-gates-run";
import { apiRequestJson } from "../api-client";
import { useAdvisorHistory } from "./useAdvisorHistory";
import { buildCvarConstraints, buildProfile, weightsOf } from "./advisor-gate-profile";
import type {
  CanonicalStressReport,
  OptimizerResult,
} from "@shared/portfolio-types";

const DEBOUNCE_MS = 250;
const WORKER_TIMEOUT_MS = 20_000;

export interface AdvisorGateState {
  canonicalReport: Ref<CanonicalStressReport | null>;
  optimizerOptions: Ref<OptimizerResult[]>;
  gatesBusy: Ref<boolean>;
  bootstrapLabel: Ref<string>;
  riskThresholds: Ref<GatesThresholds | null>;
  historyLabel: Ref<string>;
  policyMessage: Ref<string>;
  approving: Ref<boolean>;
  canApprove: Ref<boolean>;
  applyOptimizerWeights: (method: "ERC" | "HRP" | "CVAR") => void;
  runFullGates: () => void;
  approveCurrentPolicy: (versionLabel: string) => Promise<void>;
}

export function useAdvisorGates(
  inputs: Ref<AdvisorInputs | null>,
  allocation: Ref<Allocation>,
  reinvest?: Ref<AdvisorReinvestConfig>,
): AdvisorGateState {
  const canonicalReport = ref<CanonicalStressReport | null>(null);
  const optimizerOptions = ref<OptimizerResult[]>([]);
  const gatesBusy = ref(false);
  const bootstrapLabel = ref("");
  const riskThresholds = ref<GatesThresholds | null>(null);
  const policyMessage = ref("");
  const approving = ref(false);
  const canApprove = computed(() => (
    !gatesBusy.value
    && !approving.value
    && canonicalReport.value !== null
    && canonicalReport.value.overallStatus !== "FAIL"
    && riskThresholds.value?.feasibility !== "INFEASIBLE"
  ));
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
    // Debounce timer active: compute() will fall back synchronously on the fresh request.
    if (timer !== null) return;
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
        if (message.runId !== runId || timer !== null) return;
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
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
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
      ...(reinvest ? { reinvest: reinvest.value } : {}),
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
      if (gatesBusy.value && timer === null) fallbackFromWorker("timeout");
    }, WORKER_TIMEOUT_MS);
  }

  function schedule(): void {
    if (timer) clearTimeout(timer);
    // Сменились веса/профиль: блокируем утверждение сразу, не дожидаясь debounce.
    gatesBusy.value = true;
    timer = setTimeout(() => compute("express"), DEBOUNCE_MS);
  }

  watch(
    reinvest ? [inputs, allocation, reinvest] : [inputs, allocation],
    schedule,
    { deep: true, immediate: true },
  );
  onUnmounted(() => {
    if (timer) clearTimeout(timer);
    if (workerTimer) clearTimeout(workerTimer);
    worker?.terminate();
  });

  function applyOptimizerWeights(method: "ERC" | "HRP" | "CVAR"): void {
    const option = optimizerOptions.value.find((item) => item.method === method);
    if (!option) {
      policyMessage.value = `Оптимизатор ${method}: нет данных расчёта`;
      return;
    }
    const input = inputs.value;
    const constraints = method === "CVAR" && input
      ? buildCvarConstraints(buildProfile(input), input.keyRatePercent, reinvest?.value)
      : { bounds: boundsVectors() };
    const next = optimizerAllocation(option, constraints);
    if (!next) {
      policyMessage.value = `Оптимизатор ${method}: округление до целых процентов не проходит ограничения`;
      return;
    }
    allocation.value = next;
    policyMessage.value = "";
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
    if (gatesBusy.value) {
      policyMessage.value = "Расчёт гейтов ещё идёт — дождитесь результата";
      return;
    }
    if (report.overallStatus === "FAIL") {
      policyMessage.value = "Гейты G1–G8: FAIL — утверждение политики заблокировано";
      return;
    }
    if (thresholds.feasibility === "INFEASIBLE") {
      policyMessage.value = "Профиль INFEASIBLE — утверждение политики заблокировано";
      return;
    }
    approving.value = true;
    try {
      const profile = buildProfile(input);
      const payload = await apiRequestJson<{ policy?: { version_label?: string } } | null>(
        "/api/portfolio/policies",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeoutMs: 8_000,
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
        },
      );
      policyMessage.value = `Политика ${payload?.policy?.version_label ?? versionLabel} утверждена`;
    } catch (error) {
      policyMessage.value = (error as Error).name === "AbortError"
        ? "Таймаут утверждения политики"
        : (error as Error).message;
    } finally {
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
    canApprove,
    applyOptimizerWeights,
    runFullGates,
    approveCurrentPolicy,
  };
}
