/**
 * @fileoverview Single binding point for calculator buttons (TD-2).
 * Replaces the former `window.*` registry + inline `onclick` attributes.
 * Deleted wholesale when the Vue layer lands.
 */

import { fetchCbrRate } from "../cbr";

/** id → click handler; one addEventListener per button, no globals. */
const ACTIONS: ReadonlyArray<readonly [string, () => void]> = [
  ["adv-fetch-rate", fetchCbrRate],
];

let bound = false;

export function initActions(): void {
  if (bound) return; // repeated init must not attach duplicate handlers
  bound = true;
  for (const [id, handler] of ACTIONS) {
    document.getElementById(id)?.addEventListener("click", handler);
  }
}
