/**
 * @fileoverview State for the traffic-light section: rows, manual margin/event inputs.
 * Colour is computed by the server only — every mutation triggers a refetch.
 */

import { computed, onMounted, onUnmounted, ref } from "vue";
import type { SectorSnapshot } from "@shared/types";
import { apiRequestJson } from "../api-client";
import { formatBalance, formatSupertrend, proVerdictLabel } from "./sector-pro-format";

const FETCH_TIMEOUT_MS = 8_000;
const DISMISS_CONFIRM_MS = 5_000;
const COPY_RESET_MS = 2_500;
const COPY_RULE =
  "Правило: рекомендация по сектору с цветом ≠ green — обосновать причинами светофора "
  + "и записать в книгу (source='advisor', metric='event', notes=мотивировка).";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  return apiRequestJson<T>(url, { ...init, timeoutMs: FETCH_TIMEOUT_MS });
}

export function useSectorTrafficLight() {
  const week = ref("");
  const sectors = ref<SectorSnapshot[]>([]);
  const loading = ref(false);
  const error = ref("");
  const legislationStale = ref(false);
  const legislationLastUpdatedDays = ref<number | null>(null);

  const mSector = ref("energy");
  const mTrend = ref<"up" | "down" | "flat">("down");
  const mStreak = ref("0");
  const mError = ref("");
  const mBusy = ref(false);

  const eSector = ref("consumer");
  const eNote = ref("");
  const eError = ref("");
  const eBusy = ref(false);

  const armedSector = ref<string | null>(null);
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;

  const copyState = ref<"idle" | "ok" | "fail">("idle");
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  const counts = computed(() => {
    const result = { red: 0, yellow: 0, green: 0, provisional: 0 };
    for (const item of sectors.value) {
      result[item.signal.color] += 1;
      if (item.signal.provisional) result.provisional += 1;
    }
    return result;
  });

  /** Сортировка таблицы: default | status | rs | balance; строки без данных всегда внизу. */
  const sortBy = ref<"default" | "status" | "rs" | "balance">("default");
  const sortDir = ref<"asc" | "desc">("desc");
  const STATUS_ORDER: Record<string, number> = { red: 0, yellow: 1, green: 2 };

  function toggleSort(key: "status" | "rs" | "balance"): void {
    if (sortBy.value === key) {
      if (sortDir.value === "desc") sortDir.value = "asc";
      else { sortBy.value = "default"; sortDir.value = "desc"; }
      return;
    }
    sortBy.value = key;
    sortDir.value = key === "status" ? "asc" : "desc";
  }

  const sortedSectors = computed(() => {
    const list = [...sectors.value];
    if (sortBy.value === "default") return list;
    const dir = sortDir.value === "asc" ? 1 : -1;
    const value = (item: SectorSnapshot): number | null => {
      if (sortBy.value === "status") return STATUS_ORDER[item.signal.color] ?? 9;
      if (sortBy.value === "rs") return item.row?.rs_6m ?? null;
      return item.proSignal?.balancePct ?? null;
    };
    return list.sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;   // null всегда внизу
      if (vb === null) return -1;
      return (va - vb) * dir;
    });
  });

  async function load(): Promise<void> {
    loading.value = true;
    error.value = "";
    try {
      const data = await request<{
        week: string; sectors: SectorSnapshot[];
        legislationStale?: boolean; legislationLastUpdatedDays?: number | null;
      }>("/api/sector/traffic-light");
      week.value = data.week;
      sectors.value = data.sectors;
      legislationStale.value = data.legislationStale === true;
      legislationLastUpdatedDays.value = data.legislationLastUpdatedDays ?? null;
    } catch (err) {
      error.value = err instanceof Error ? err.message : "не удалось загрузить светофор";
      console.error("Sector traffic-light failed:", err);
    } finally {
      loading.value = false;
    }
  }

  async function saveMargin(): Promise<void> {
    mError.value = "";
    const raw = String(mStreak.value).trim();
    const streak = Number(raw);
    if (raw === "" || !Number.isInteger(streak) || streak < 0) {
      mError.value = "streak — целое число от 0";
      return;
    }
    mBusy.value = true;
    try {
      await request("/api/sector/fundamentals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sector: mSector.value,
          margin_trend: mTrend.value,
          margin_streak: streak,
        }),
      });
      await load();
    } catch (err) {
      mError.value = err instanceof Error ? err.message : "не удалось сохранить маржу";
      console.error("Sector fundamentals failed:", err);
    } finally {
      mBusy.value = false;
    }
  }

  async function createEvent(): Promise<void> {
    eError.value = "";
    if (eNote.value.trim() === "") {
      eError.value = "Заметка обязательна";
      return;
    }
    eBusy.value = true;
    try {
      await request("/api/sector/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sector: eSector.value, note: eNote.value.trim() }),
      });
      eNote.value = "";
      await load();
    } catch (err) {
      eError.value = err instanceof Error ? err.message : "не удалось создать событие";
      console.error("Sector event failed:", err);
    } finally {
      eBusy.value = false;
    }
  }

  function armDismiss(sector: string): void {
    if (armedSector.value === sector) {
      void dismissEvent(sector);
      return;
    }
    armedSector.value = sector;
    if (dismissTimer) clearTimeout(dismissTimer);
    dismissTimer = setTimeout(() => {
      armedSector.value = null;
    }, DISMISS_CONFIRM_MS);
  }

  async function dismissEvent(sector: string): Promise<void> {
    armedSector.value = null;
    const item = sectors.value.find((s) => s.sector === sector);
    const id = item?.row?.event_id;
    if (id === undefined || id === null) return;
    try {
      await request(`/api/sector/event?id=${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      error.value = err instanceof Error ? err.message : "не удалось снять событие";
      console.error("Sector event dismiss failed:", err);
    }
  }

  /** Text block for the advisor: all sectors with colours, reasons and the Pro layer + the book rule. */
  const advisorBlock = computed(() => {
    const lines = sectors.value.map((item) => {
      const pro = item.proSignal ? ` | Pro: ${proVerdictLabel(item.proSignal)}, баланс ${formatBalance(item.proSignal.balancePct)}` : "";
      const st = item.proSignal?.supertrend ? `, ST ${formatSupertrend(item.proSignal.supertrend)}` : "";
      const tags = [
        item.proSignal?.squeeze.active ? "Пружина" : "",
        item.proSignal?.exhaustion.active ? "Выдыхание" : "",
      ].filter(Boolean).join(", ");
      const tagText = tags ? ` (${tags})` : "";
      return `${item.sector} — ${item.signal.color} (${item.signal.reasons.join("; ")})${pro}${st}${tagText}`;
    });
    return [`Светофор (неделя ${week.value || "—"}):`, ...lines, COPY_RULE].join("\n");
  });

  async function copyForAdvisor(): Promise<void> {
    if (copyTimer) clearTimeout(copyTimer);
    try {
      await navigator.clipboard.writeText(advisorBlock.value);
      copyState.value = "ok";
    } catch (err) {
      copyState.value = "fail";
      console.error("Clipboard copy failed:", err);
    }
    copyTimer = setTimeout(() => {
      copyState.value = "idle";
    }, COPY_RESET_MS);
  }

  onMounted(() => {
    void load();
  });
  onUnmounted(() => {
    if (dismissTimer) clearTimeout(dismissTimer);
    if (copyTimer) clearTimeout(copyTimer);
  });

  return {
    week, sectors, sortedSectors, loading, error, counts,
    legislationStale, legislationLastUpdatedDays, reload: load,
    sortBy, sortDir, toggleSort,
    mSector, mTrend, mStreak, mError, mBusy, saveMargin,
    eSector, eNote, eError, eBusy, createEvent,
    armedSector, armDismiss,
    copyState, copyForAdvisor,
  };
}
