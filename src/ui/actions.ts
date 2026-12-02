/**
 * @fileoverview Single binding point for calculator buttons (TD-2).
 * Replaces the former `window.*` registry + inline `onclick` attributes.
 * Deleted wholesale when the Vue layer lands.
 */

import { calculateBankProfit, clearBankForm } from "../calculators/bank";
import {
  calculateCurrency,
  clearCurrencyForm,
  fetchCbrRates,
} from "../calculators/currency";
import { fetchFxRate } from "../calculators/fx-compare";
import { calculateMetal, clearMetalForm, fetchCbrMetals } from "../calculators/metals";
import { calculateRetail, clearRetailForm } from "../calculators/retail";
import { fetchCbrRate } from "../cbr";

/** id → click handler; one addEventListener per button, no globals. */
const ACTIONS: ReadonlyArray<readonly [string, () => void]> = [
  ["fetch-cbr-rate", fetchCbrRate],
  ["adv-fetch-rate", fetchCbrRate],
  ["bank-calculate", calculateBankProfit],
  ["bank-clear", clearBankForm],
  ["retail-calculate", calculateRetail],
  ["retail-clear", clearRetailForm],
  ["fetch-cbr-rates-btn", fetchCbrRates],
  ["fx-fetch-rate", fetchFxRate],
  ["currency-calculate", calculateCurrency],
  ["currency-clear", clearCurrencyForm],
  ["metal-fetch-btn", fetchCbrMetals],
  ["metal-calculate", calculateMetal],
  ["metal-clear", clearMetalForm],
];

let bound = false;

export function initActions(): void {
  if (bound) return; // repeated init must not attach duplicate handlers
  bound = true;
  for (const [id, handler] of ACTIONS) {
    document.getElementById(id)?.addEventListener("click", handler);
  }
}
