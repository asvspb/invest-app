/**
 * @fileoverview Gates + optimizer candidates for the advisor tab (Iteration 1 §7).
 * The heavy pipeline runs in a module Web Worker (TD-24) with a synchronous fallback;
 * recompute is debounced 250 ms, stale results are dropped by runId.
 */

import { onUnmounted, ref, shallowRef, watch, type Ref } from "vue";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AdvisorInputs, Allocation, AssetClassId } from "@shared/advisor-types";
import { optimizerAllocation } from "@shared/portfolio-optimizer";
import {
  runGates,
  type GatesHistory,
  type GatesRunRequest,
  type GatesRunResult,
  type GatesThresholds,
  type GatesWorkerRequest,
  type GatesWorkerResponse,
} from "@shared/portfolio-gates-run";
import type {
  CanonicalStressReport,
  OptimizerResult,
  RiskProfileInput,
  Weights,
} from "@shared/portfolio-types";

const DEBOUNCE_MS = 250;
const ADVISOR_INFLATION = 0.06;
const ADVISOR_TAX = 0.13;
const ADVISOR_FEE_DRAG = 0.003;
const WORKER_TIMEOUT_MS = 20_000;
const HISTORY_URL = "/api/portfolio/history-matrix?days=1250";
const HISTORY_TIMEOUT_MS = 8_000;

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
    expectedInflation: ADVISOR_INFLATION,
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

/** Structural guard for the history-matrix payload (no user input, but never trust JSON). */
function toHistory(value: unknown): GatesHistory | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const rawReturns = record.returns;
  if (typeof rawReturns !== "object" || rawReturns === null) return null;
  const source = rawReturns as Record<string, unknown>;
  const returns = {} as Record<AssetClassId, number[]>;
  for (const id of ASSET_ORDER) {
    const series = source[id];
    if (!Array.isArray(series)) return null;
    returns[id] = series.map((item) => (typeof item === "number" && Number.isFinite(item) ? item : 0));
  }
  return {
    returns,
    dates: Array.isArray(record.dates)
      ? record.dates.filter((item): item is string => typeof item === "string")
      : [],
    asOfDate: typeof record.asOfDate === "string" ? record.asOfDate : "",
    source: record.source === "sqlite" ? "sqlite" : "snapshot_fallback",
    stale: record.stale !== false,
  };
}

function historyLabelOf(value: GatesHistory | null): string {
  if (!value) {
    return "Живая история недоступна — расчёт на эталонном снапшоте 2022 (предварительный)";
  }
  if (value.source === "snapshot_fallback") {
    return `Снапшот 2022 (${value.asOfDate}) — таблица истории пуста, расчёт предварительный`;
  }
  return value.stale
    ? `Живая история ${value.asOfDate} — данные устарели (stale)`
    : `Живая история ${value.asOfDate} — SQLite`;
}

export interface AdvisorGateState {
  canonicalReport: Ref<CanonicalStressReport | null>;
  optimizerOptions: Ref<OptimizerResult[]>;
  gatesBusy: Ref<boolean>;
  bootstrapLabel: Ref<string>;
  riskThresholds: Ref<GatesThresholds | null>;
  historyLabel: Ref<string>;
  applyOptimizerWeights: (method: "ERC" | "HRP" | "CVAR") => void;
  runFullGates: () => void;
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
  // shallowRef: a deep reactive proxy cannot be structured-cloned into the Worker.
  const history = shallowRef<GatesHistory | null>(null);
  const historyLabel = ref(historyLabelOf(null));
  let historyController: AbortController | null = null;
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

  async function loadHistory(): Promise<void> {
    historyController?.abort();
    const controller = new AbortController();
    historyController = controller;
    const timeout = setTimeout(() => controller.abort(), HISTORY_TIMEOUT_MS);
    try {
      const response = await fetch(HISTORY_URL, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed = toHistory(await response.json());
      if (!parsed) throw new Error("unexpected history payload");
      if (historyController !== controller) return;
      history.value = parsed;
      historyLabel.value = historyLabelOf(parsed);
      schedule();
    } catch (error) {
      if ((error as Error).name !== "AbortError") {
        console.error("history-matrix unavailable", (error as Error).message);
      }
      if (historyController === controller) historyLabel.value = historyLabelOf(null);
    } finally {
      clearTimeout(timeout);
    }
  }

  watch([inputs, allocation], schedule, { deep: true, immediate: true });
  void loadHistory();
  onUnmounted(() => {
    historyController?.abort();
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

  return {
    canonicalReport,
    optimizerOptions,
    gatesBusy,
    bootstrapLabel,
    riskThresholds,
    historyLabel,
    applyOptimizerWeights,
    runFullGates,
  };
}
