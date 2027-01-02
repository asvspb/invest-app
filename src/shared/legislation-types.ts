/**
 * @fileoverview Контракты слоя Legislative Watch (ТЗ spec-legislative-watch.md).
 * Вынесены из types.ts (потолок 300 строк, AGENTS.md §6.1).
 */

/** Жизненный цикл законопроекта (в порядке движения, `rejected` — терминальная). */
export type LegalStage =
  | "introduced"
  | "first_reading"
  | "second_reading"
  | "passed"
  | "signed"
  | "in_force"
  | "rejected";

export type LegalImportance = "high" | "med" | "low";

/** Строка таблицы `legislative_watch` (SQLite) в терминах приложения. */
export interface LegislativeRow {
  id: number;
  code: string | null;
  title: string;
  source_name: string | null;
  source_url: string;
  stage: LegalStage;
  stage_date: string;
  probability: number | null;
  effective_date: string | null;
  date_unconfirmed: number;
  importance: LegalImportance;
  impact_sectors: string | null;
  impact_tickers: string | null;
  impact_rules: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** Строка истории переводов стадии (`legislative_stage_history`). */
export interface LegislativeStageHistory {
  id: number;
  legislation_id: number;
  from_stage: LegalStage | null;
  to_stage: LegalStage;
  stage_date: string;
  changed_at: string;
  note: string | null;
}

/** Pre-red флаг для секторного светофора. */
export interface LegislativeSectorFlag {
  sector: string;
  level: "red";
  note: string;
}

/** Результат маппинга воздействия записи на систему (светофор, книга, задачи кодеру). */
export interface LegislativeImpact {
  sectorFlags: LegislativeSectorFlag[];
  /** true → запись должна быть в «Книге прогнозов» (source='legislation'). */
  forecastBookEntry: boolean;
  /** Явные задачи кодеру (никогда не автоправка констант). */
  ruleUpdateTasks: string[];
}

/** Компактная карточка в горизонте секторного светофора. */
export interface LegislativeHorizonItem {
  id: number;
  code: string | null;
  title: string;
  stage: LegalStage;
  probability: number | null;
  effective_date: string | null;
  date_unconfirmed: number;
  source_url: string;
}

/** Элемент проекции в «Календарь событий» (ТЗ-2). */
export interface LegislativeCalendarProjection {
  key: string;
  legislationId: number;
  code: string | null;
  date: string;
  dateKind: "effective" | "stage";
  title: string;
  stage: LegalStage;
  status: "done" | "planned";
  unconfirmed: boolean;
  importance: LegalImportance;
  sectors: string[];
  tickers: string[];
  rules: string[];
  sourceName: string;
  sourceUrl: string;
  probability: number | null;
}

/** Свежесть ручного контура: null при пустой таблице. */
export interface LegislationFreshness {
  lastUpdatedDays: number | null;
  staleData: boolean;
}

/** Результат валидации ввода: either value or 400-message. */
export type LegislationValidation =
  | { ok: true; value: ValidatedLegislation }
  | { ok: false; error: string };

/** Нормализованный ввод после `validateLegislationInput`. */
export interface ValidatedLegislation {
  title: string;
  source_url: string;
  stage: LegalStage;
  stage_date: string;
  probability: number | null;
  effective_date: string | null;
  date_unconfirmed: 0 | 1;
  importance: LegalImportance;
  impact_sectors: string | null;
  impact_tickers: string | null;
  impact_rules: string | null;
  notes: string | null;
}
