import { createApp } from "vue";
import BankCalculator from "./components/BankCalculator.vue";
import RetailCalculator from "./components/RetailCalculator.vue";
import CurrencyCalculator from "./components/CurrencyCalculator.vue";
import MetalsCalculator from "./components/MetalsCalculator.vue";
import AdvisorCalculator from "./components/AdvisorCalculator.vue";

/** Stage 2: bank calculator is fully Vue-owned inside its tab panel. */
export function mountBankCalculator(): void {
  const el = document.getElementById("bank-root");
  if (!el) throw new Error("[vue] missing #bank-root");
  createApp(BankCalculator).mount(el);
}

/** Stage 3: retail calculator is fully Vue-owned inside its tab panel. */
export function mountRetailCalculator(): void {
  const el = document.getElementById("retail-root");
  if (!el) throw new Error("[vue] missing #retail-root");
  createApp(RetailCalculator).mount(el);
}

/** Stage 4: currency calculator is fully Vue-owned inside its tab panel. */
export function mountCurrencyCalculator(): void {
  const el = document.getElementById("currency-root");
  if (!el) throw new Error("[vue] missing #currency-root");
  createApp(CurrencyCalculator).mount(el);
}

/** Stage 5: metals calculator is fully Vue-owned inside its tab panel. */
export function mountMetalsCalculator(): void {
  const el = document.getElementById("metals-root");
  if (!el) throw new Error("[vue] missing #metals-root");
  createApp(MetalsCalculator).mount(el);
}

/** Advisor tab is fully Vue-owned inside its tab panel. */
export function mountAdvisorCalculator(): void {
  const el = document.getElementById("advisor-root");
  if (!el) throw new Error("[vue] missing #advisor-root");
  createApp(AdvisorCalculator).mount(el);
}
