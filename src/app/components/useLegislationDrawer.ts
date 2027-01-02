/**
 * @fileoverview State for LegislationDrawer (ТЗ spec-legislative-watch §5.2).
 * All assembly/validation stays in .ts (TS 7 blind spot on .vue templates).
 */

import { computed, ref } from "vue";
import type { LegislativeHorizonItem, LegalStage } from "@shared/legislation-types";
import { LEGAL_STAGES, LEGISLATION_STALE_DAYS } from "@shared/legislation-rules";
import { apiRequestJson } from "../api-client";

const FETCH_TIMEOUT_MS = 10_000;
const STALE_HINT = "Законы: ревью > 10 дн.";
const SESSION_HINT = "Откройте сессию записи в сайдбаре";

const UI_TEXT = {
  staleBadge: STALE_HINT,
  sessionHint: SESSION_HINT,
  staleBadgeText: `ревью > ${LEGISLATION_STALE_DAYS} дн.`,
  title: "Законодательный watch",
  filterLabel: "Стадия",
  filterAll: "все стадии",
  addLabel: "Название законопроекта",
  urlLabel: "Источник (http(s))",
  sectorLabel: "Секторы",
  rulesLabel: "Правила",
  probLabel: "Вероятность",
  effLabel: "Дата вступления",
  impLabel: "Важность",
  unconfLabel: "Дата не подтверждена",
  createBtn: "Добавить",
  stageBtn: "Перевести",
  deleteBtn: "Удалить запись",
  reloadBtn: "Обновить",
  emptyList: "Записей пока нет",
} as const;

interface LegislationListItem extends LegislativeHorizonItem {
  stage_date: string;
  probability: number | null;
  importance: string;
  impact_sectors: string | null;
  impact_rules: string | null;
  date_unconfirmed: number;
  ruleUpdateTasks?: string[];
}

interface ListResponse {
  items: LegislationListItem[];
  lastUpdatedDays: number | null;
  staleData: boolean;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  return apiRequestJson<T>(url, { ...init, timeoutMs: FETCH_TIMEOUT_MS });
}

export function useLegislationDrawer() {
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

  const filtered = computed(() =>
    filterStage.value === "all"
      ? items.value
      : items.value.filter((i) => i.stage === filterStage.value),
  );

  function errText(err: unknown): string {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("write_forbidden") || msg.includes("csrf_forbidden")
      || msg.includes("401") || msg.includes("403")) return ui.sessionHint;
    return msg !== "" ? msg : "не удалось выполнить запрос";
  }

  async function load(): Promise<void> {
    loading.value = true;
    error.value = "";
    try {
      const data = await request<ListResponse>("/api/legislation");
      items.value = data.items.map((i) => ({
        ...i,
        ruleUpdateTasks: i.stage === "in_force"
          ? (i.impact_rules ?? "").split(",").map((s) => s.trim()).filter(Boolean)
          : [],
      }));
      staleData.value = data.staleData;
      lastUpdatedDays.value = data.lastUpdatedDays;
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
      info.value = "Запись добавлена";
      await load();
    } catch (err) {
      error.value = errText(err);
    } finally {
      busy.value = false;
    }
  }

  async function applyStage(id: number, stage: LegalStage, effDate: string): Promise<void> {
    error.value = "";
    info.value = "";
    busy.value = true;
    try {
      await request(`/api/legislation/${id}/stage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage,
          stage_date: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" }),
          effective_date: effDate === "" ? null : effDate,
        }),
      });
      info.value = `Стадия переведена: ${stage}`;
      await load();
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
      info.value = "Запись удалена";
      await load();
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
    stages: LEGAL_STAGES,
    load, create, applyStage, remove, show, hide,
  };
}

export type LegislationDrawerState = ReturnType<typeof useLegislationDrawer>;
