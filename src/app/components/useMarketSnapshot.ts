/**
 * @fileoverview State and loading for the "Рынок" tab (market snapshot, stage 4a).
 * Four independent groups: one failing must not blank the others.
 */

import { onMounted, reactive, ref } from "vue";
import type {
  CbrMetalPrice,
  CbrMetalsResponse,
  CbrRatesResponse,
  MoexRateResponse,
} from "@shared/types";
import type { MoneyMarketPayload } from "@shared/implied-money-rate";

export type Loadable<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** Short cause for the title attribute (full stack stays in console). */
  detail: string;
  date: string;
};

const MOEX_CODES = ["USD", "EUR", "CNY"] as const;
type MoexCode = (typeof MOEX_CODES)[number];
const FETCH_TIMEOUT_MS = 8_000;

function empty<T>(): Loadable<T> {
  return { data: null, loading: false, error: null, detail: "", date: "" };
}

const cause = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const resp = await fetch(url, signal ? { signal } : undefined);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const contentType = resp.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error(`ответ не JSON (${contentType || "тип не указан"})`);
  }
  return (await resp.json()) as T;
}

export function useMarketSnapshot() {
  const keyRate = reactive(empty<number>());
  const cbrRates = reactive(empty<Record<string, number>>());
  const metals = reactive(empty<CbrMetalPrice>());
  const moneyMarket = reactive(empty<MoneyMarketPayload>());
  const moex = reactive<Record<MoexCode, Loadable<number>>>(
    Object.fromEntries(MOEX_CODES.map((code) => [code, empty<number>()])) as Record<
      MoexCode,
      Loadable<number>
    >,
  );
  const moexMeta = reactive<Record<MoexCode, { time: string }>>(
    Object.fromEntries(MOEX_CODES.map((code) => [code, { time: "" }])) as Record<
      MoexCode,
      { time: string }
    >,
  );

  const lastUpdated = ref("");
  const refreshing = ref(false);
  let refreshId = 0;
  let controllers: AbortController[] = [];

  function markLoading(): void {
    for (const group of [keyRate, cbrRates, metals, moneyMarket]) {
      group.loading = true;
      group.error = null;
    }
    for (const code of MOEX_CODES) {
      moex[code].loading = true;
      moex[code].error = null;
    }
  }

  async function loadKeyRate(id: number, signal: AbortSignal): Promise<void> {
    try {
      const data = await getJson<{ rate: number }>("/api/cbr-key-rate", signal);
      if (id !== refreshId) return;
      keyRate.data = data.rate;
      keyRate.error = null;
    } catch (err) {
      if (id !== refreshId) return;
      keyRate.error = "нет данных";
      keyRate.detail = cause(err);
      console.error("Market: CBR key rate failed:", err);
    } finally {
      if (id === refreshId) keyRate.loading = false;
    }
  }

  async function loadCbrRates(id: number, signal: AbortSignal): Promise<void> {
    try {
      const data = await getJson<CbrRatesResponse>("/api/cbr-rates", signal);
      if (id !== refreshId) return;
      cbrRates.data = data.rates;
      cbrRates.date = data.date;
      cbrRates.error = null;
    } catch (err) {
      if (id !== refreshId) return;
      cbrRates.error = "нет данных";
      cbrRates.detail = cause(err);
      console.error("Market: CBR rates failed:", err);
    } finally {
      if (id === refreshId) cbrRates.loading = false;
    }
  }

  async function loadMetals(id: number, signal: AbortSignal): Promise<void> {
    try {
      const data = await getJson<CbrMetalsResponse>("/api/cbr-metals", signal);
      if (id !== refreshId) return;
      metals.data = data.metals;
      metals.date = data.date;
      metals.error = null;
    } catch (err) {
      if (id !== refreshId) return;
      metals.error = "нет данных";
      metals.detail = cause(err);
      console.error("Market: CBR metals failed:", err);
    } finally {
      if (id === refreshId) metals.loading = false;
    }
  }

  async function loadMoneyMarket(id: number, signal: AbortSignal): Promise<void> {
    try {
      const data = await getJson<MoneyMarketPayload>("/api/money-market/implied", signal);
      if (id !== refreshId) return;
      moneyMarket.data = data;
      moneyMarket.date = data.asOf ?? "";
      moneyMarket.error = null;
    } catch (err) {
      if (id !== refreshId) return;
      moneyMarket.error = "нет данных";
      moneyMarket.detail = cause(err);
      console.error("Market: implied money rate failed:", err);
    } finally {
      if (id === refreshId) moneyMarket.loading = false;
    }
  }

  async function loadMoex(code: MoexCode, id: number, signal: AbortSignal): Promise<void> {
    try {
      const data = await getJson<MoexRateResponse>(
        `/api/moex-rate?code=${encodeURIComponent(code)}`,
        signal,
      );
      if (id !== refreshId) return;
      moex[code].data = data.price;
      moex[code].date = data.date;
      moex[code].error = null;
      moexMeta[code].time = data.time;
    } catch (err) {
      if (id !== refreshId) return;
      moex[code].error = "нет данных";
      moex[code].detail = cause(err);
      console.error(`Market: MOEX ${code} failed:`, err);
    } finally {
      if (id === refreshId) moex[code].loading = false;
    }
  }

  const stamp = (): string =>
    new Date().toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow" });

  async function refreshAll(): Promise<void> {
    refreshId += 1;
    const id = refreshId;

    // Abort the previous round; a late answer is additionally filtered by refreshId.
    for (const controller of controllers) controller.abort();
    // 1 key rate + 1 CBR rates + 1 metals + 1 implied money rate + one per MOEX code.
    controllers = Array.from({ length: 4 + MOEX_CODES.length }, () => new AbortController());
    const [cbrSignal, ratesSignal, metalsSignal, moneySignal, ...moexSignals] = controllers;
    if (!cbrSignal || !ratesSignal || !metalsSignal || !moneySignal) return;

    markLoading();
    refreshing.value = true;

    // Client-side cap: proxy has its own timeout, this bounds slow-network waits.
    const timeoutTimer = setTimeout(() => {
      for (const controller of controllers) controller.abort();
    }, FETCH_TIMEOUT_MS);

    await Promise.allSettled([
      loadKeyRate(id, cbrSignal.signal),
      loadCbrRates(id, ratesSignal.signal),
      loadMetals(id, metalsSignal.signal),
      loadMoneyMarket(id, moneySignal.signal),
      ...MOEX_CODES.map((code, i) => {
        const signal = moexSignals[i]?.signal;
        return signal ? loadMoex(code, id, signal) : Promise.resolve();
      }),
    ]);
    clearTimeout(timeoutTimer);

    if (id !== refreshId) return;
    refreshing.value = false;
    lastUpdated.value = stamp();
  }

  onMounted(() => {
    void refreshAll();
  });

  return {
    MOEX_CODES,
    keyRate,
    cbrRates,
    metals,
    moneyMarket,
    moex,
    moexMeta,
    lastUpdated,
    refreshing,
    refreshAll,
    FETCH_TIMEOUT_MS,
  };
}
