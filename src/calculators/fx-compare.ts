/**
 * @fileoverview "Банк против биржи" mode for the currency calculator.
 * Spec: docs/ai/spec-fx-bank-vs-exchange.md §4. UI only: reads DOM, renders numbers.
 */

import { compareFxChannels } from "@shared/fx-channels";
import { formatDecimal, formatNumber, formatRate, parseFormattedNumber } from "@shared/format";
import type { MoexRateResponse } from "@shared/types";
import { byId, byInput, bySelect } from "./dom";

/** Codes with a MOEX trading pair (server whitelist, spec §1). */
const FX_TRADED_CODES = ["USD", "EUR", "CNY"];
/** Frontend timeout for our own proxy (AGENTS.md §7 — no hanging fetch). */
const FX_FETCH_TIMEOUT_MS = 8_000;

function isCompareMode(): boolean {
  return byInput("fx-mode-compare").checked;
}

function hasExchangePair(): boolean {
  return FX_TRADED_CODES.includes(bySelect("currency-code").value);
}

/** Show/hide mode-specific blocks; called on mode and currency change. */
export function applyFxMode(): void {
  const compare = isCompareMode();
  const supported = hasExchangePair();
  byId("fx-compare-inputs").hidden = !compare;
  byId("fx-trade-prices").hidden = compare;
  byId("fx-trade-result").hidden = compare;
  byId("fx-fetch-rate").hidden = !supported;
  // Never show stale numbers from a previous mode/currency: results are recalculated.
  byId("fx-compare-result").hidden = true;
  const statusEl = byId("fx-status");
  statusEl.textContent = "";
  statusEl.hidden = true;
  if (compare && !supported) {
    statusEl.textContent = "Для этой валюты нет биржевой пары — сравнение недоступно.";
    statusEl.hidden = false;
  }
}

export function initFxMode(): void {
  for (const id of ["fx-mode-trade", "fx-mode-compare"]) {
    byInput(id).addEventListener("change", applyFxMode);
  }
  // Currency change invalidates the exchange quote: never price CNY with a USD rate.
  bySelect("currency-code").addEventListener("change", () => {
    byInput("fx-market-price").value = "";
    byId("fx-rate-hint").textContent = "";
    applyFxMode();
  });
  applyFxMode();
}

export function fetchFxRate(): void {
  const hint = byId("fx-rate-hint");
  const code = bySelect("currency-code").value;
  if (!hasExchangePair()) {
    hint.textContent = "нет биржевой пары";
    return;
  }

  hint.textContent = "…";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FX_FETCH_TIMEOUT_MS);
  fetch(`/api/moex-rate?code=${encodeURIComponent(code)}`, { signal: controller.signal })
    .then((resp: Response) => {
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return resp.json() as Promise<MoexRateResponse>;
    })
    .then((data) => {
      byInput("fx-market-price").value = formatRate(data.price);
      const stale = data.stale === true ? " · устаревший кэш" : "";
      const time = data.time ? ` ${data.time}` : "";
      hint.textContent = `${formatRate(data.price)} ₽/ед. · на ${data.date}${time}${stale}`;
    })
    .catch((err: unknown) => {
      console.error("Failed to fetch MOEX rate:", err);
      hint.textContent = "биржа недоступна, введите цену вручную";
    })
    .finally(() => clearTimeout(timer));
}

function showStatus(message: string): void {
  const statusEl = byId("fx-status");
  statusEl.textContent = message;
  statusEl.hidden = false;
  byId("fx-compare-result").hidden = true;
}

export function calculateFxCompare(): void {
  const statusEl = byId("fx-status");
  statusEl.textContent = "";
  statusEl.hidden = true;
  byId("fx-trade-result").hidden = true;

  if (!hasExchangePair()) {
    showStatus("Для этой валюты нет биржевой пары — сравнение недоступно.");
    return;
  }

  const amount = parseFormattedNumber(byInput("currency-amount").value);
  const marketPrice = parseFloat(byInput("fx-market-price").value);
  const bankSpreadPercent = parseFloat(byInput("fx-bank-spread").value);
  const brokerFeePercent = parseFloat(byInput("fx-broker-fee").value);

  if (!(amount > 0)) {
    showStatus("Введите корректную сумму");
    return;
  }
  if (!(marketPrice > 0)) {
    showStatus("Введите биржевую цену или нажмите ↻");
    return;
  }
  if (!(bankSpreadPercent >= 0) || !(brokerFeePercent >= 0)) {
    showStatus("Проверьте проценты: они не могут быть отрицательными");
    return;
  }

  const r = compareFxChannels({ amount, marketPrice, bankSpreadPercent, brokerFeePercent });

  byId("fx-bank-buy").textContent = formatRate(r.bank.buyPrice);
  byId("fx-bank-sell").textContent = formatRate(r.bank.sellPrice);
  byId("fx-bank-cost").textContent = formatNumber(Math.abs(r.bank.net)) + " ₽";
  byId("fx-bank-cost-pct").textContent = formatDecimal(r.bank.costPercent) + " %";
  byId("fx-bank-net").textContent = formatNumber(r.bank.proceeds) + " ₽";

  byId("fx-exch-buy").textContent = formatRate(r.exchange.buyPrice);
  byId("fx-exch-sell").textContent = formatRate(r.exchange.sellPrice);
  byId("fx-exch-cost").textContent = formatNumber(Math.abs(r.exchange.net)) + " ₽";
  byId("fx-exch-cost-pct").textContent = formatDecimal(r.exchange.costPercent) + " %";
  byId("fx-exch-net").textContent = formatNumber(r.exchange.proceeds) + " ₽";

  const channelLabel = { bank: "Банк", exchange: "Биржа", equal: "Одинаково" } as const;
  const betterText =
    r.better === "equal"
      ? channelLabel.equal
      : `${channelLabel[r.better]}, экономия ≈ ${formatNumber(r.savingsRub)} ₽`;
  byId("fx-better").textContent = betterText;

  byId("fx-breakeven").textContent =
    `+${formatDecimal(r.bank.breakEvenGrowthPercent)} % до ${formatRate(r.bank.breakEvenPrice)} ₽/ед. (банк) · ` +
    `+${formatDecimal(r.exchange.breakEvenGrowthPercent)} % до ${formatRate(r.exchange.breakEvenPrice)} ₽/ед. (биржа)`;

  byId("fx-compare-result").hidden = false;
}
