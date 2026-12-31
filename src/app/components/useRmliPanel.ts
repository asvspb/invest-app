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

/** Холодный расчёт /api/rmli/forecast?refresh=1 ~20 с; таймаут с запасом (45 с). */
const FETCH_TIMEOUT_MS = 45_000;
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

  /** Раздельные поколения: загрузка прогноза и снимок не сбрасывают друг друга (P2-1 R3). */
  let loadGen = 0;
  let snapshotGen = 0;

  async function loadForecast(forceRefresh = false): Promise<void> {
    const requestGeneration = ++loadGen;
    loading.value = true;
    error.value = null;
    try {
      const refresh = forceRefresh ? "&refresh=1" : "";
      const { ok, status, body, networkError } = await apiFetchRaw<RmliForecastPayload>(
        `/api/rmli/forecast?horizon=${horizon.value}${refresh}`,
        { timeoutMs: FETCH_TIMEOUT_MS },
      );
      if (requestGeneration !== loadGen) return;
      if (ok && body) {
        data.value = body;
      } else {
        error.value = status === STATUS_NETWORK_FAIL
          ? networkError ?? NETWORK_OFFLINE_ERROR
          : RMLI_UI_TEXT.loadError;
      }
    } finally {
      if (requestGeneration === loadGen) loading.value = false;
    }
  }

  async function captureSnapshot(): Promise<void> {
    const requestGeneration = ++snapshotGen;
    snapshotBusy.value = true;
    snapshotNote.value = null;
    // Горизонт фиксируется до await: смена селектора во время запроса не искрит снимок.
    const capturedHorizon = horizon.value;
    try {
      const { ok, status, body, networkError } = await apiFetchRaw<RmliSnapshotResponse>("/api/rmli/snapshot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ horizon: capturedHorizon }),
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      if (requestGeneration !== snapshotGen) return;
      if (status === STATUS_FORBIDDEN_401 || status === STATUS_FORBIDDEN_403) {
        snapshotNote.value = { kind: "err", text: RMLI_UI_TEXT.snapshotForbidden };
      } else if (status === STATUS_SNAPSHOT_CREATED) {
        snapshotNote.value = {
          kind: "ok",
          text: RMLI_UI_TEXT.snapshotOk(body?.createdCount ?? 0, formatHorizonLabel(capturedHorizon)),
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
    } finally {
      if (requestGeneration === snapshotGen) snapshotBusy.value = false;
    }
  }

  // P2-2 R3: прогноз уже содержит все 3 горизонта — смена 1М/3М/6М мгновенна,
  // повторный GET только если данные ещё не загружены.
  watch(horizon, () => {
    snapshotNote.value = null;
    if (data.value === null) void loadForecast();
  });
  onMounted(() => void loadForecast());

  /** Сброс in-flight поколений при размонтировании (KeepAlive держит состояние). */
  function dispose(): void {
    loadGen += 1;
    snapshotGen += 1;
  }
  onUnmounted(dispose);

  return {
    horizons: RMLI_HORIZONS,
    horizon, data, loading, error, snapshotBusy, snapshotNote,
    loadForecast, captureSnapshot,
  };
}
