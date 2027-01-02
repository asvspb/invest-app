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

// --- Справочники (значения, не только типы; живут здесь ради разрыва цикла
// импортов legislation-rules ↔ legislation-validate, P2-8 ревью) ---

export const LEGAL_STAGES = [
  "introduced",
  "first_reading",
  "second_reading",
  "passed",
  "signed",
  "in_force",
  "rejected",
] as const;

export const LEGAL_IMPORTANCE = ["high", "med", "low"] as const;

export const LEGAL_CATEGORIES = {
  tax: ["ndfl_rate", "ndfl_scale_2027", "iis3", "ldv_min_period", "deposit_tax", "zipif_tax"],
  sectoral: ["export_duty", "windfall_tax", "tariffs"],
  instruments: ["margin_rules", "qualified_investor", "precious_metals"],
  infrastructure: ["depository", "sanctions", "transfer_limits"],
} as const;

export type LegalRuleKey = (typeof LEGAL_CATEGORIES)[keyof typeof LEGAL_CATEGORIES][number];
export type LegalRuleCategory = keyof typeof LEGAL_CATEGORIES;

export const TAX_RULE_KEYS: ReadonlySet<string> = new Set(LEGAL_CATEGORIES.tax);

/** Плоский реестр допустимых ключей воздействия (для валидации и подсказок 400). */
export const LEGAL_RULE_KEYS: readonly LegalRuleKey[] = Object.values(LEGAL_CATEGORIES).flat();

/** Стадии, с которых сектор получает pre-red до вступления в силу. */
export const PRE_RED_STAGES = new Set<LegalStage>(["passed", "signed"]);
export const PRE_RED_MIN_PROBABILITY = 0.7;
export const LEGISLATION_STALE_DAYS = 10;

/** Стадии факта (`signed`/`in_force`): effective_date обязательна, probability → 1. */
export const SIGNED_STAGES: ReadonlySet<LegalStage> = new Set<LegalStage>(["signed", "in_force"]);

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


// --- CSV-парсинг и проверка дат (утилиты слоя; P2-8: живут здесь ради отсутствия циклов) ---

/** Split по `,`, trim, отбросить пустые, дедуплицировать с сохранением порядка. */
export function parseCsvList(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const item = part.trim();
    if (item !== "" && !out.includes(item)) out.push(item);
  }
  return out;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TICKER_PATTERN = /^[A-Z0-9._-]{1,20}$/i;

/** Строгий YYYY-MM-DD с проверкой календарной валидности (2027-02-31 → false). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

/** Нормализация списка тикеров: regex-валидация + uppercase; null при невалидном элементе. */
export function normalizeTickers(raw: string | null | undefined): string[] | null {
  const items = parseCsvList(raw);
  if (items.length === 0) return null;
  const normalized = items.map((t) => t.toUpperCase());
  for (const ticker of normalized) {
    if (!TICKER_PATTERN.test(ticker)) return null;
  }
  return normalized;
}
