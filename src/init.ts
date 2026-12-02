/**
 * @fileoverview DOMContentLoaded wiring: input formatting, defaults, synced CBR rate.
 * Logic ported 1:1 from the DOMContentLoaded handler in script.js.
 * Dead id 'retail-rate' (removed in retail-model refactor) dropped.
 */

import { CBR_RATE_INPUTS, fetchCbrRate } from "./cbr";

function getInput(id: string): HTMLInputElement | null {
  const el = document.getElementById(id);
  return el instanceof HTMLInputElement ? el : null;
}

function initSyncedCbrRate(): void {
  CBR_RATE_INPUTS.forEach((id) => {
    const input = getInput(id);
    if (!input) return;
    input.addEventListener("input", () => {
      const val = input.value;
      CBR_RATE_INPUTS.forEach((otherId) => {
        if (otherId !== id) {
          const other = getInput(otherId);
          if (other) other.value = val;
        }
      });
    });
  });
}

export function init(): void {
  initSyncedCbrRate();
  // Background fetch — silent on failure (default rate stays).
  void fetchCbrRate();
}
