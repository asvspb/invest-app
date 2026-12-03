/**
 * @fileoverview Loads /api/portfolio/history-matrix for the advisor gates (TD-22).
 * One request on mount with an AbortController timeout; a structural guard keeps the
 * Worker payload structured-cloneable (shallowRef, never a reactive proxy).
 */

import { onUnmounted, ref, shallowRef, type Ref, type ShallowRef } from "vue";
import { ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";
import type { GatesHistory } from "@shared/portfolio-gates-run";

const HISTORY_URL = "/api/portfolio/history-matrix?days=1250";
const HISTORY_TIMEOUT_MS = 8_000;

export interface AdvisorHistoryState {
  history: ShallowRef<GatesHistory | null>;
  historyLabel: Ref<string>;
}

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

/** Fetches the matrix once; on success recomputes gates via `onLoaded`. */
export function useAdvisorHistory(onLoaded: () => void): AdvisorHistoryState {
  const history = shallowRef<GatesHistory | null>(null);
  const historyLabel = ref(historyLabelOf(null));
  let controller: AbortController | null = null;

  async function load(): Promise<void> {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const timeout = setTimeout(() => current.abort(), HISTORY_TIMEOUT_MS);
    try {
      const response = await fetch(HISTORY_URL, { signal: current.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsed = toHistory(await response.json());
      if (!parsed) throw new Error("unexpected history payload");
      if (controller !== current) return;
      history.value = parsed;
      historyLabel.value = historyLabelOf(parsed);
      onLoaded();
    } catch (error) {
      if ((error as Error).name !== "AbortError") {
        console.error("history-matrix unavailable", (error as Error).message);
      }
      if (controller === current) historyLabel.value = historyLabelOf(null);
    } finally {
      clearTimeout(timeout);
    }
  }

  void load();
  onUnmounted(() => controller?.abort());

  return { history, historyLabel };
}
