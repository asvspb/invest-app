/**
 * @fileoverview State for the forecast book tab: lists, forms, mutations (API already exists).
 */

import { computed, onMounted, onUnmounted, ref } from "vue";
import type { Forecast, Observation, ScoredForecast } from "@shared/types";
import { apiRequestJson } from "../api-client";

const FETCH_TIMEOUT_MS = 8_000;
const DELETE_CONFIRM_MS = 5_000;
const DAYS_AHEAD = 30;

const todayMsk = (): string =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });

const plusDaysMsk = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  return apiRequestJson<T>(url, { ...init, timeoutMs: FETCH_TIMEOUT_MS });
}

export interface CaptureImpliedResult { ok: boolean; created: boolean; message: string; }

export function useForecastBook() {
  const forecasts = ref<Forecast[]>([]);
  const scored = ref<ScoredForecast[]>([]);
  const openOnly = ref(false);
  const listLoading = ref(false);
  const listError = ref("");
  const scoreLoading = ref(false);
  const scoreError = ref("");

  const fMetric = ref("key_rate");
  const fTarget = ref(plusDaysMsk(DAYS_AHEAD));
  const fValue = ref("");
  const fDirection = ref<"" | "up" | "down" | "flat">("");
  const fProbability = ref("");
  const fSource = ref("manual");
  const fAuthor = ref("");
  const fNotes = ref("");
  const formError = ref("");
  const formBusy = ref(false);

  const oMetric = ref("key_rate");
  const oDate = ref(todayMsk());
  const oValue = ref("");
  const oSource = ref("manual");
  const obsError = ref("");
  const obsBusy = ref(false);
  const obsConflict = ref(false);

  const deleteArmedId = ref<number | null>(null);
  let deleteTimer: ReturnType<typeof setTimeout> | null = null;

  const snapshotBusy = ref(false);

  const isRetrospective = computed(() => fTarget.value !== "" && fTarget.value < todayMsk());

  async function loadForecasts(): Promise<void> {
    listLoading.value = true;
    listError.value = "";
    try {
      const query = openOnly.value ? "?open=true" : "";
      forecasts.value = await request<Forecast[]>(`/api/fc/forecasts${query}`);
    } catch (err) {
      listError.value = err instanceof Error ? err.message : "ошибка загрузки";
      console.error("Forecast list failed:", err);
    } finally {
      listLoading.value = false;
    }
  }

  async function loadScore(): Promise<void> {
    scoreLoading.value = true;
    scoreError.value = "";
    try {
      scored.value = await request<ScoredForecast[]>("/api/fc/score");
    } catch (err) {
      scoreError.value = err instanceof Error ? err.message : "ошибка загрузки";
      console.error("Forecast score failed:", err);
    } finally {
      scoreLoading.value = false;
    }
  }

  async function refreshAll(): Promise<void> {
    await Promise.all([loadForecasts(), loadScore()]);
  }

  function resetForm(): void {
    fTarget.value = plusDaysMsk(DAYS_AHEAD);
    fValue.value = "";
    fDirection.value = "";
    fProbability.value = "";
    fAuthor.value = "";
    fNotes.value = "";
  }

  async function createForecast(): Promise<void> {
    formError.value = "";
    const value = Number(fValue.value);
    if (fValue.value.trim() === "" || !Number.isFinite(value)) {
      formError.value = "Введите числовой прогноз";
      return;
    }
    let probability: number | null = null;
    if (fProbability.value.trim() !== "") {
      probability = Number(fProbability.value);
      if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
        formError.value = "Вероятность должна быть от 0 до 1";
        return;
      }
    }
    if (fMetric.value === "event" && fNotes.value.trim() === "") {
      formError.value = "Для события нужна заметка с формулировкой вопроса";
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fTarget.value)) {
      formError.value = "Дата цели в формате YYYY-MM-DD";
      return;
    }
    formBusy.value = true;
    try {
      await request<Forecast>("/api/fc/forecasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          metric: fMetric.value,
          source: fSource.value,
          author: fAuthor.value.trim() === "" ? null : fAuthor.value.trim(),
          target_date: fTarget.value,
          predicted_value: value,
          direction: fDirection.value === "" ? null : fDirection.value,
          probability,
          notes: fNotes.value.trim() === "" ? null : fNotes.value.trim(),
        }),
      });
      resetForm();
      await refreshAll();
    } catch (err) {
      formError.value = err instanceof Error ? err.message : "не удалось сохранить";
      console.error("Create forecast failed:", err);
    } finally {
      formBusy.value = false;
    }
  }

  /** Ручная фиксация рыночного ориентира ОФЗ 1Y (Этап M5.2); недельная идемпотентность на сервере. */
  async function captureMarketImplied(): Promise<CaptureImpliedResult> {
    snapshotBusy.value = true;
    try {
      const result = await request<{ created: boolean }>("/api/fc/market-implied/snapshot", { method: "POST" });
      await refreshAll();
      return {
        ok: true,
        created: result.created,
        message: result.created ? "Ориентир ОФЗ 1Y зафиксирован" : "Ориентир ОФЗ 1Y уже зафиксирован на этой неделе",
      };
    } catch (err) {
      const status = (err as { status?: number }).status;
      const message = status === 401 || status === 403
        ? "Нет доступа на запись: откните write-сессию и повторите"
        : err instanceof Error ? err.message : "не удалось зафиксировать ориентир";
      console.error("Market implied snapshot failed:", err);
      return { ok: false, created: false, message };
    } finally {
      snapshotBusy.value = false;
    }
  }

  function armDelete(id: number): void {
    if (deleteArmedId.value === id) {
      void removeForecast(id);
      return;
    }
    deleteArmedId.value = id;
    if (deleteTimer) clearTimeout(deleteTimer);
    deleteTimer = setTimeout(() => {
      deleteArmedId.value = null;
    }, DELETE_CONFIRM_MS);
  }

  async function removeForecast(id: number): Promise<void> {
    deleteArmedId.value = null;
    try {
      await request<null>(`/api/fc/forecasts/${id}`, { method: "DELETE" });
      await refreshAll();
    } catch (err) {
      listError.value = err instanceof Error ? err.message : "не удалось удалить";
      console.error("Delete forecast failed:", err);
    }
  }

  async function createObservation(replace = false): Promise<void> {
    obsError.value = "";
    const value = Number(oValue.value);
    if (oValue.value.trim() === "" || !Number.isFinite(value)) {
      obsError.value = "Введите числовой факт";
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(oDate.value)) {
      obsError.value = "Дата в формате YYYY-MM-DD";
      return;
    }
    obsBusy.value = true;
    try {
      const suffix = replace ? "?replace=true" : "";
      await request<Observation>(`/api/fc/observations${suffix}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          metric: oMetric.value,
          as_of_date: oDate.value,
          value,
          source: oSource.value,
        }),
      });
      obsConflict.value = false;
      oValue.value = "";
      await loadScore();
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 409) {
        obsConflict.value = true;
        obsError.value = "запись за эту дату уже есть";
      } else {
        obsError.value = err instanceof Error ? err.message : "не удалось сохранить факт";
      }
      console.error("Create observation failed:", err);
    } finally {
      obsBusy.value = false;
    }
  }

  onMounted(() => {
    void refreshAll();
  });
  onUnmounted(() => {
    if (deleteTimer) clearTimeout(deleteTimer);
  });

  return {
    forecasts, scored, openOnly, listLoading, listError, scoreLoading, scoreError,
    fMetric, fTarget, fValue, fDirection, fProbability, fSource, fAuthor, fNotes,
    formError, formBusy,
    oMetric, oDate, oValue, oSource, obsError, obsBusy, obsConflict,
    deleteArmedId, isRetrospective, snapshotBusy,
    loadForecasts, loadScore, refreshAll, createForecast, armDelete, createObservation,
    captureMarketImplied,
  };
}
