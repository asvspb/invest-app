/**
 * @fileoverview Композабл панели GLI (Этап G3B): параллельная загрузка
 * forecast + book-audit, таймаут 30 с (холодный расчёт ~2.8 с после прогрева —
 * TD-77), раздельные поколения load/snapshot, мгновенная смена горизонта
 * на клиенте без сетевых запросов.
 */

import { onMounted, ref } from "vue";
import { apiFetchRaw, NETWORK_OFFLINE_ERROR } from "../api-client";
import type { GliForecastPayload } from "../../shared/gli-model-types";
import type { GliHorizonDays } from "../../shared/gli-types";
import { GLI_HORIZONS_G2 } from "../../shared/gli-model-types";
import type { GliBookAuditPayload } from "../../shared/gli-view-model";

/** Холодный расчёт forecast ~2.8 с (TD-77) + запас; ручный ?refresh=1. */
const FETCH_TIMEOUT_MS = 30_000;
const STATUS_SNAPSHOT_CREATED = 201;
const STATUS_SNAPSHOT_NOOP = 200;
const STATUS_AUTH_401 = 401;
const STATUS_AUTH_403 = 403;

export interface GliSnapshotNote { kind: "ok" | "info" | "err"; text: string }

interface SnapshotResponse { created: boolean; targetDate: string | null }

export function useGliPanel() {
  const horizon = ref<GliHorizonDays>(20);
  const data = ref<GliForecastPayload | null>(null);
  const bookAudit = ref<GliBookAuditPayload | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const snapshotBusy = ref(false);
  const snapshotNote = ref<GliSnapshotNote | null>(null);
  let loadGen = 0;
  let snapshotGen = 0;

  async function load(refresh = false): Promise<void> {
    const gen = ++loadGen;
    loading.value = true;
    error.value = null;
    try {
      const url = refresh ? "/api/gli/forecast?refresh=1" : "/api/gli/forecast";
      const auditUrl = "/api/gli/book-audit";
      const [forecastRes, auditRes] = await Promise.all([
        apiFetchRaw<GliForecastPayload>(url, { timeoutMs: FETCH_TIMEOUT_MS }),
        apiFetchRaw<GliBookAuditPayload>(auditUrl, { timeoutMs: FETCH_TIMEOUT_MS }),
      ]);
      if (gen !== loadGen) return;
      if (forecastRes.networkError || auditRes.networkError) {
        error.value = NETWORK_OFFLINE_ERROR;
        return;
      }
      if (!forecastRes.ok) {
        error.value = `Ошибка загрузки прогноза (HTTP ${forecastRes.status})`;
        return;
      }
      data.value = forecastRes.body;
      bookAudit.value = auditRes.ok ? auditRes.body : null;
    } finally {
      if (gen === loadGen) loading.value = false;
    }
  }

  async function captureSnapshot(): Promise<void> {
    const gen = ++snapshotGen;
    const horizonAtCall = horizon.value;
    snapshotBusy.value = true;
    snapshotNote.value = null;
    try {
      const { status, networkError } = await apiFetchRaw<SnapshotResponse>("/api/gli/snapshot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ horizon: horizonAtCall }),
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      if (gen !== snapshotGen) return;
      if (networkError) {
        snapshotNote.value = { kind: "err", text: NETWORK_OFFLINE_ERROR };
        return;
      }
      if (status === STATUS_AUTH_401 || status === STATUS_AUTH_403) {
        snapshotNote.value = { kind: "err", text: "Требуется вход для записи (токен/сессия отсутствуют)" };
        return;
      }
      if (status === STATUS_SNAPSHOT_CREATED) {
        snapshotNote.value = { kind: "ok", text: "Прогноз зафиксирован в Книге прогнозов" };
      } else if (status === STATUS_SNAPSHOT_NOOP) {
        snapshotNote.value = { kind: "info", text: "На этой неделе прогноз уже зафиксирован" };
      } else {
        snapshotNote.value = { kind: "err", text: `Ошибка фиксации (HTTP ${status})` };
        return;
      }
      const audit = await apiFetchRaw<GliBookAuditPayload>("/api/gli/book-audit", { timeoutMs: FETCH_TIMEOUT_MS });
      if (gen === snapshotGen && audit.ok) bookAudit.value = audit.body;
    } finally {
      if (gen === snapshotGen) snapshotBusy.value = false;
    }
  }

  onMounted(() => { void load(false); });

  return {
    horizon, data, bookAudit, loading, error, snapshotBusy, snapshotNote,
    horizons: GLI_HORIZONS_G2,
    load, captureSnapshot,
  };
}
