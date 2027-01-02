/**
 * @fileoverview State for LegislationDrawer (ТЗ spec-legislative-watch §5.2).
 * All assembly/validation stays in .ts (TS 7 blind spot on .vue templates).
 * P1-4: после успешного сохранения вызывается колбэк `afterSave` (проброс reload
 * светофора из SectorTrafficLight.vue). P2-9: черновик перевода стадии — на строку.
 */

import { computed, ref } from "vue";
import type { LegislativeHorizonItem, LegalStage } from "@shared/legislation-types";
import { LEGAL_STAGES } from "@shared/legislation-rules";
import { UI_TEXT } from "./legislation-drawer-format";
import { apiRequestJson } from "../api-client";

const FETCH_TIMEOUT_MS = 10_000;
const MOSCOW_LOCALE = "sv-SE";
const MOSCOW_TZ = "Europe/Moscow";

interface LegislationListItem extends LegislativeHorizonItem {
  stage_date: string;
  probability: number | null;
  importance: string;
  impact_sectors: string | null;
  impact_rules: string | null;
  date_unconfirmed: number;
  /** Из ответа API: impact.ruleUpdateTasks (P2-2 — считаются сервером по TAX_RULE_KEYS). */
  ruleUpdateTasks?: string[];
}

interface ListResponse {
  items: (LegislationListItem & {
    impact?: { ruleUpdateTasks?: string[] };
  })[];
  lastUpdatedDays: number | null;
  staleData: boolean;
}

/** Черновик перевода стадии для конкретной записи (P2-9). */
export interface StageDraft {
  stage: LegalStage;
  effDate: string;
  probability: string;
}

const emptyDraft = (): StageDraft => ({ stage: "passed", effDate: "", probability: "" });

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  return apiRequestJson<T>(url, { ...init, timeoutMs: FETCH_TIMEOUT_MS });
}

export interface LegislationDrawerOptions {
  /** Вызывается после успешного create/applyStage/remove (reload светофора). */
  afterSave?: () => Promise<void> | void;
}

export function useLegislationDrawer(options: LegislationDrawerOptions = {}) {
  const ui = UI_TEXT;
  const open = ref(false);
  const items = ref<LegislationListItem[]>([]);
  const staleData = ref(false);
  const lastUpdatedDays = ref<number | null>(null);
  const loading = ref(false);
  const error = ref("");
  const info = ref("");

  const filterStage = ref<"all" | LegalStage>("all");
  const formStage = ref<LegalStage>("introduced");
  const fTitle = ref("");
  const fUrl = ref("");
  const fSectors = ref<string[]>([]);
  const fRules = ref<string[]>([]);
  const fProbability = ref("");
  const fEffective = ref("");
  const fDate = ref("");
  const fImportance = ref<"high" | "med" | "low">("high");
  const fUnconfirmed = ref(false);
  const busy = ref(false);

  /** Черновики перевода стадии по id записи; пересоздаются при каждой загрузке. */
  const drafts = ref<Record<number, StageDraft>>({});

  const filtered = computed(() =>
    filterStage.value === "all"
      ? items.value
      : items.value.filter((i) => i.stage === filterStage.value),
  );

  /** Черновик строки: гарантирует запись (шаблон может писать v-model напрямую). */
  function draftOf(id: number): StageDraft {
    if (!drafts.value[id]) drafts.value[id] = emptyDraft();
    return drafts.value[id];
  }

  function resetDrafts(): void {
    drafts.value = {};
  }

  function errText(err: unknown): string {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("write_forbidden") || msg.includes("csrf_forbidden")
      || msg.includes("401") || msg.includes("403")) return ui.sessionHint;
    return msg !== "" ? msg : ui.requestFailed;
  }

  async function load(): Promise<void> {
    loading.value = true;
    error.value = "";
    try {
      const data = await request<ListResponse>("/api/legislation");
      // P2-2: ruleUpdateTasks приходит из API (mapLegislationToImpact по TAX_RULE_KEYS).
      items.value = data.items.map((i) => ({
        ...i,
        ruleUpdateTasks: i.impact?.ruleUpdateTasks ?? [],
      }));
      staleData.value = data.staleData;
      lastUpdatedDays.value = data.lastUpdatedDays;
      resetDrafts();
    } catch (err) {
      error.value = errText(err);
      console.error("Legislation list failed:", err);
    } finally {
      loading.value = false;
    }
  }

  function bodyJson(): string {
    return JSON.stringify({
      title: fTitle.value.trim(),
      source_url: fUrl.value.trim(),
      stage: formStage.value,
      stage_date: fDate.value,
      probability: fProbability.value === "" ? null : Number(fProbability.value),
      effective_date: fEffective.value === "" ? null : fEffective.value,
      importance: fImportance.value,
      date_unconfirmed: fUnconfirmed.value,
      impact_sectors: fSectors.value.join(","),
      impact_rules: fRules.value.join(","),
    });
  }

  function resetForm(): void {
    fTitle.value = "";
    fUrl.value = "";
    fSectors.value = [];
    fRules.value = [];
    fProbability.value = "";
    fEffective.value = "";
    fDate.value = "";
    fUnconfirmed.value = false;
  }

  async function create(): Promise<void> {
    error.value = "";
    info.value = "";
    busy.value = true;
    try {
      await request("/api/legislation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyJson(),
      });
      resetForm();
      info.value = ui.createdInfo;
      await load();
      await options.afterSave?.();
    } catch (err) {
      error.value = errText(err);
    } finally {
      busy.value = false;
    }
  }

  async function applyStage(id: number): Promise<void> {
    const draft = draftOf(id);
    error.value = "";
    info.value = "";
    busy.value = true;
    try {
      await request(`/api/legislation/${id}/stage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: draft.stage,
          stage_date: new Date().toLocaleDateString(MOSCOW_LOCALE, { timeZone: MOSCOW_TZ }),
          effective_date: draft.effDate === "" ? null : draft.effDate,
          probability: draft.probability === "" ? null : Number(draft.probability),
        }),
      });
      info.value = `${ui.stagedInfo}: ${draft.stage}`;
      drafts.value = { ...drafts.value, [id]: emptyDraft() };
      await load();
      await options.afterSave?.();
    } catch (err) {
      error.value = errText(err);
    } finally {
      busy.value = false;
    }
  }

  async function remove(id: number): Promise<void> {
    error.value = "";
    info.value = "";
    busy.value = true;
    try {
      await request(`/api/legislation/${id}`, { method: "DELETE" });
      info.value = ui.removedInfo;
      await load();
      await options.afterSave?.();
    } catch (err) {
      error.value = errText(err);
    } finally {
      busy.value = false;
    }
  }

  function show(): void {
    open.value = true;
    void load();
  }

  function hide(): void {
    open.value = false;
  }

  return {
    ui, open, items, filtered, filterStage,
    staleData, lastUpdatedDays, loading, error, info, busy,
    formStage, fTitle, fUrl, fSectors, fRules, fProbability,
    fEffective, fDate, fImportance, fUnconfirmed,
    drafts, draftOf,
    stages: LEGAL_STAGES,
    load, create, applyStage, remove, show, hide,
  };
}

export type LegislationDrawerState = ReturnType<typeof useLegislationDrawer>;
