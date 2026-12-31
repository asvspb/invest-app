/**
 * @fileoverview Композабл панели GLI (Этап G3B): параллельная загрузка
 * forecast + book-audit, таймаут 30 с (холодный расчёт ~2.8 с после прогрева —
 * TD-77), раздельные поколения load/snapshot, мгновенная смена горизонта
 * на клиенте без сетевых запросов. Логика — функции уровня модуля (≤80 строк/функция).
 */

import { onMounted, ref } from "vue";
import { apiFetchRaw, NETWORK_OFFLINE_ERROR } from "../api-client";
import type { GliForecastPayload } from "../../shared/gli-model-types";
import type { GliHorizonDays } from "../../shared/gli-types";
import { GLI_HORIZONS_G2 } from "../../shared/gli-model-types";
import { GLI_UI_TEXT } from "../../shared/gli-view-model";
import type { GliBookAuditPayload, GliSnapshotNote } from "../../shared/gli-view-model";

/** Холодный расчёт forecast ~2.8 с (TD-77) + запас; ручный ?refresh=1. */
const FETCH_TIMEOUT_MS = 30_000;
const STATUS_SNAPSHOT_CREATED = 201;
const STATUS_SNAPSHOT_NOOP = 200;
const STATUS_AUTH_401 = 401;
const STATUS_AUTH_403 = 403;

interface GliPanelRefs {
  data: ReturnType<typeof ref<GliForecastPayload | null>>;
  bookAudit: ReturnType<typeof ref<GliBookAuditPayload | null>>;
  error: ReturnType<typeof ref<string | null>>;
  loading: ReturnType<typeof ref<boolean>>;
  snapshotBusy: ReturnType<typeof ref<boolean>>;
  snapshotNote: ReturnType<typeof ref<GliSnapshotNote | null>>;
}

async function loadInto(
  refs: GliPanelRefs,
  gen: number,
  loadGen: { value: number },
  refresh: boolean,
): Promise<void> {
  refs.loading.value = true;
  refs.error.value = null;
  try {
    const [forecastRes, auditRes] = await Promise.all([
      apiFetchRaw<GliForecastPayload>(refresh ? "/api/gli/forecast?refresh=1" : "/api/gli/forecast",
        { timeoutMs: FETCH_TIMEOUT_MS }),
      apiFetchRaw<GliBookAuditPayload>("/api/gli/book-audit", { timeoutMs: FETCH_TIMEOUT_MS }),
    ]);
    if (gen !== loadGen.value) return;
    if (forecastRes.networkError || auditRes.networkError) {
      refs.error.value = NETWORK_OFFLINE_ERROR;
      return;
    }
    if (!forecastRes.ok) {
      refs.error.value = `Ошибка загрузки прогноза (HTTP ${forecastRes.status})`;
      return;
    }
    refs.data.value = forecastRes.body;
    refs.bookAudit.value = auditRes.ok ? auditRes.body : null;
  } finally {
    if (gen === loadGen.value) refs.loading.value = false;
  }
}

function snapshotNoteFor(status: number): GliSnapshotNote {
  if (status === STATUS_SNAPSHOT_CREATED) {
    return { kind: "ok", text: GLI_UI_TEXT.snapshotOk };
  }
  if (status === STATUS_SNAPSHOT_NOOP) {
    return { kind: "info", text: GLI_UI_TEXT.snapshotNoop };
  }
  if (status === STATUS_AUTH_401 || status === STATUS_AUTH_403) {
    return { kind: "err", text: GLI_UI_TEXT.snapshotAuth };
  }
  return { kind: "err", text: `Ошибка фиксации (HTTP ${status})` };
}

async function captureSnapshotInto(
  refs: GliPanelRefs,
  gen: number,
  snapshotGen: { value: number },
  horizonAtCall: GliHorizonDays,
): Promise<void> {
  refs.snapshotBusy.value = true;
  refs.snapshotNote.value = null;
  try {
    const { status, networkError } = await apiFetchRaw<{ created: boolean }>("/api/gli/snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ horizon: horizonAtCall }),
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (gen !== snapshotGen.value) return;
    refs.snapshotNote.value = networkError
      ? { kind: "err", text: NETWORK_OFFLINE_ERROR }
      : snapshotNoteFor(status);
    const audit = await apiFetchRaw<GliBookAuditPayload>("/api/gli/book-audit", { timeoutMs: FETCH_TIMEOUT_MS });
    if (gen === snapshotGen.value && audit.ok) refs.bookAudit.value = audit.body;
  } finally {
    if (gen === snapshotGen.value) refs.snapshotBusy.value = false;
  }
}

export function useGliPanel() {
  const horizon = ref<GliHorizonDays>(20);
  const data = ref<GliForecastPayload | null>(null);
  const bookAudit = ref<GliBookAuditPayload | null>(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  const snapshotBusy = ref(false);
  const snapshotNote = ref<GliSnapshotNote | null>(null);
  const loadGen = { value: 0 };
  const snapshotGen = { value: 0 };
  const refs: GliPanelRefs = { data, bookAudit, error, loading, snapshotBusy, snapshotNote };

  const load = async (refresh = false): Promise<void> =>
    loadInto(refs, ++loadGen.value, loadGen, refresh);
  const captureSnapshot = async (): Promise<void> =>
    captureSnapshotInto(refs, ++snapshotGen.value, snapshotGen, horizon.value);

  onMounted(() => { void load(false); });

  return {
    horizon, data, bookAudit, loading, error, snapshotBusy, snapshotNote,
    horizons: GLI_HORIZONS_G2,
    load, captureSnapshot,
  };
}
