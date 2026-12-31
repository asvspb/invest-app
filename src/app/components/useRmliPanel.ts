/**
 * @fileoverview Композабл панели RMLI (Этап R3B): загрузка прогноза и ручной
 * снимок в Книгу прогнозов через api-client (таймаут 12 c, отмена устаревших
 * ответов по номеру поколения), inline-уведомления без всплывающих окон и тихих catch.
 */

import { onMounted, onUnmounted, ref, watch } from "vue";
import { apiFetchRaw, NETWORK_OFFLINE_ERROR } from "../api-client";
import type { RmliForecastPayload } from "../../shared/rmli-model-types";
import { RMLI_HORIZONS, type RmliHorizonDays } from "../../shared/rmli-types";
import { RMLI_UI_TEXT, formatHorizonLabel } from "../../shared/rmli-view-model";

const FETCH_TIMEOUT_MS = 12_000;
const STATUS_FORBIDDEN_401 = 401;
const STATUS_FORBIDDEN_403 = 403;
const STATUS_SNAPSHOT_CREATED = 201;
const STATUS_SNAPSHOT_NOOP = 200;
const STATUS_NETWORK_FAIL = 0;

export type RmliSnapshotNoteKind = "ok" | "info" | "err";

export interface RmliSnapshotNote {
  kind: RmliSnapshotNoteKind;
  text: string;
}

interface RmliSnapshotResponse {
  createdCount: number;
  horizonDays: number;
}

export function useRmliPanel() {
  const horizon = ref<RmliHorizonDays>(63);
  const data = ref<RmliForecastPayload | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const snapshotBusy = ref(false);
  const snapshotNote = ref<RmliSnapshotNote | null>(null);

  /** Номер поколения запроса: ответы устаревших поколений отбрасываются. */
  let generation = 0;

  function nextGeneration(): number {
    generation += 1;
    return generation;
  }

  async function loadForecast(forceRefresh = false): Promise<void> {
    const requestGeneration = nextGeneration();
    loading.value = true;
    error.value = null;
    const refresh = forceRefresh ? "&refresh=1" : "";
    const { ok, status, body, networkError } = await apiFetchRaw<RmliForecastPayload>(
      `/api/rmli/forecast?horizon=${horizon.value}${refresh}`,
      { timeoutMs: FETCH_TIMEOUT_MS },
    );
    if (requestGeneration !== generation) return;
    if (ok && body) {
      data.value = body;
    } else {
      error.value = status === STATUS_NETWORK_FAIL
        ? networkError ?? NETWORK_OFFLINE_ERROR
        : RMLI_UI_TEXT.loadError;
    }
    loading.value = false;
  }

  async function captureSnapshot(): Promise<void> {
    const requestGeneration = nextGeneration();
    snapshotBusy.value = true;
    snapshotNote.value = null;
    const { ok, status, body, networkError } = await apiFetchRaw<RmliSnapshotResponse>("/api/rmli/snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ horizon: horizon.value }),
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (requestGeneration !== generation) return;
    snapshotBusy.value = false;
    if (status === STATUS_FORBIDDEN_401 || status === STATUS_FORBIDDEN_403) {
      snapshotNote.value = { kind: "err", text: RMLI_UI_TEXT.snapshotForbidden };
    } else if (status === STATUS_SNAPSHOT_CREATED) {
      snapshotNote.value = {
        kind: "ok",
        text: RMLI_UI_TEXT.snapshotOk(body?.createdCount ?? 0, formatHorizonLabel(horizon.value)),
      };
    } else if (ok && status === STATUS_SNAPSHOT_NOOP) {
      snapshotNote.value = { kind: "info", text: RMLI_UI_TEXT.snapshotAlready };
    } else {
      snapshotNote.value = {
        kind: "err",
        text: status === STATUS_NETWORK_FAIL
          ? networkError ?? NETWORK_OFFLINE_ERROR
          : RMLI_UI_TEXT.snapshotError,
      };
    }
  }

  watch(horizon, () => {
    snapshotNote.value = null;
    void loadForecast();
  });
  onMounted(() => void loadForecast());

  /** Сброс in-flight поколения при размонтировании (KeepAlive держит состояние). */
  function dispose(): void {
    generation += 1;
  }
  onUnmounted(dispose);

  return {
    horizons: RMLI_HORIZONS,
    horizon, data, loading, error, snapshotBusy, snapshotNote,
    loadForecast, captureSnapshot,
  };
}
