/**
 * @fileoverview MOEX ISS autoload state for the bond calculator.
 * Timeout via AbortSignal, stale responses dropped through a requestId counter.
 */

import { ref } from "vue";
import type {
  BondDetailsResponse,
  BondIssDetails,
  BondSearchItem,
  BondSearchResponse,
} from "@shared/types";

const REQUEST_TIMEOUT_MS = 8_000;
const MIN_QUERY_LENGTH = 2;

async function fetchJson<T>(url: string): Promise<T> {
  const resp = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!resp.ok) {
    let message = `HTTP ${resp.status}`;
    const text = await resp.text();
    if (text !== "") {
      try {
        const body = JSON.parse(text) as { error?: unknown };
        if (typeof body.error === "string") message = body.error;
      } catch {
        message = text.slice(0, 120);
      }
    }
    throw new Error(message);
  }
  return (await resp.json()) as T;
}

export function useBondAutoload() {
  const searchQuery = ref("");
  const candidates = ref<BondSearchItem[]>([]);
  const isSearching = ref(false);
  const isLoadingDetails = ref(false);
  const autoloadError = ref("");
  const loadedBond = ref<BondIssDetails | null>(null);
  const isStale = ref(false);
  let requestId = 0;

  async function searchBonds(): Promise<void> {
    const query = searchQuery.value.trim();
    if (query.length < MIN_QUERY_LENGTH) {
      autoloadError.value = "Введите минимум 2 символа: ISIN, код или название";
      return;
    }

    const id = ++requestId;
    isSearching.value = true;
    autoloadError.value = "";
    try {
      const data = await fetchJson<BondSearchResponse>(
        `/api/bonds/search?q=${encodeURIComponent(query)}`,
      );
      if (id !== requestId) return;
      candidates.value = data.items;
      isStale.value = data.stale;
      if (data.items.length === 0) autoloadError.value = "Облигации не найдены";
    } catch (err) {
      if (id !== requestId) return;
      autoloadError.value = `Не удалось выполнить поиск: ${(err as Error).message}`;
    } finally {
      if (id === requestId) isSearching.value = false;
    }
  }

  async function selectBond(secid: string): Promise<BondIssDetails | null> {
    const id = ++requestId;
    isLoadingDetails.value = true;
    autoloadError.value = "";
    try {
      const data = await fetchJson<BondDetailsResponse>(
        `/api/bonds/${encodeURIComponent(secid)}`,
      );
      if (id !== requestId) return null;
      loadedBond.value = data.bond;
      isStale.value = data.stale;
      candidates.value = [];
      return data.bond;
    } catch (err) {
      if (id !== requestId) return null;
      autoloadError.value = `Не удалось загрузить бумагу: ${(err as Error).message}`;
      return null;
    } finally {
      if (id === requestId) isLoadingDetails.value = false;
    }
  }

  function clearAutoload(): void {
    requestId += 1;
    loadedBond.value = null;
    candidates.value = [];
    autoloadError.value = "";
    isStale.value = false;
  }

  return {
    searchQuery,
    candidates,
    isSearching,
    isLoadingDetails,
    autoloadError,
    loadedBond,
    isStale,
    searchBonds,
    selectBond,
    clearAutoload,
  };
}
