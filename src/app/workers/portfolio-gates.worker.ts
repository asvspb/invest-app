/**
 * @fileoverview Portfolio gates Web Worker (Iteration 2 §4, TD-24).
 * Receives { runId, mode, weights, profile, keyRatePercent } and posts
 * { runId, result } or { runId, error }. Vite bundles this module worker directly.
 */

import {
  runGates,
  type GatesWorkerRequest,
  type GatesWorkerResponse,
} from "@shared/portfolio-gates-run";

interface WorkerScope {
  onmessage: ((event: MessageEvent<GatesWorkerRequest>) => void) | null;
  postMessage: (message: GatesWorkerResponse) => void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { runId, ...request } = event.data;
  try {
    scope.postMessage({ runId, result: runGates(request) });
  } catch (error) {
    scope.postMessage({
      runId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
