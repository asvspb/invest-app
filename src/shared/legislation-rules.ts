/**
 * @fileoverview Legislative Watch — справочники, валидация и чистые проекции.
 * Без Express/DOM: используется и сервером (маршруты), и календарём ТЗ-2.
 */

import { SECTOR_WATCHLIST } from "./sector-rules";
import { parseCsvList, SIGNED_STAGES } from "./legislation-validate";
import type {
  LegislationFreshness,
  LegislativeCalendarProjection,
  LegislativeImpact,
  LegislativeRow,
  LegalStage,
} from "./legislation-types";

// --- Справочники (именованные константы, AGENTS.md §6.4) ---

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

export const PRE_RED_STAGES = new Set<LegalStage>(["passed", "signed"]);
export const PRE_RED_MIN_PROBABILITY = 0.7;
export const LEGISLATION_STALE_DAYS = 10;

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

export const SECTOR_KEYS: readonly string[] = SECTOR_WATCHLIST.map((s) => s.key);

const MS_PER_DAY = 86_400_000;

// --- Маппинг воздействия ---

/** Вероятность записи с дефолтом по стадии (ТЗ §2.3). */
function effectiveProbability(row: LegislativeRow): number {
  if (row.probability !== null && row.probability !== undefined) return row.probability;
  return SIGNED_STAGES.has(row.stage) ? 1 : 0;
}

/** ТЗ §2.3: pre-red флаги, факт для книги прогнозов, задачи кодеру по налоговым правилам. */
export function mapLegislationToImpact(row: LegislativeRow): LegislativeImpact {
  const sectors = parseCsvList(row.impact_sectors);
  const rules = parseCsvList(row.impact_rules);
  const prob = effectiveProbability(row);

  const sectorFlags = sectors.map((sector) => ({
    sector,
    level: "red" as const,
    note: `${row.stage}: ${row.title}`,
  })).filter(() => PRE_RED_STAGES.has(row.stage) && prob >= PRE_RED_MIN_PROBABILITY);

  const forecastBookEntry = row.stage === "signed" && row.effective_date !== null;

  const ruleUpdateTasks = row.stage === "in_force"
    ? rules.filter((r) => TAX_RULE_KEYS.has(r)).map(
      (r) => `${r}: проверить/обновить расчётные константы по ТЗ (см. src/shared/tax.ts / bonds-v2.ts)`,
    )
    : [];

  return { sectorFlags, forecastBookEntry, ruleUpdateTasks };
}

// --- Проекция в Календарь (ТЗ-2) ---

/** ТЗ §2.4: effective_date всегда; при неизвестной effective — stage_date как ориентир. */
export function projectLegislationToCalendarItems(
  row: LegislativeRow,
): LegislativeCalendarProjection[] {
  if (row.stage === "rejected") return [];
  const base = {
    key: "",
    legislationId: row.id,
    code: row.code,
    title: row.title,
    stage: row.stage,
    importance: row.importance,
    sectors: parseCsvList(row.impact_sectors),
    tickers: parseCsvList(row.impact_tickers),
    rules: parseCsvList(row.impact_rules),
    sourceName: row.source_name ?? "Законодательство РФ",
    sourceUrl: row.source_url,
    probability: row.probability,
  };
  const items: LegislativeCalendarProjection[] = [];
  if (row.effective_date !== null) {
    items.push({
      ...base,
      key: `leg:${row.id}:effective`,
      date: row.effective_date,
      dateKind: "effective",
      status: row.stage === "in_force" ? "done" : "planned",
      unconfirmed: row.date_unconfirmed === 1 || !SIGNED_STAGES.has(row.stage),
    });
  } else {
    items.push({
      ...base,
      key: `leg:${row.id}:stage`,
      date: row.stage_date,
      dateKind: "stage",
      status: "done",
      unconfirmed: true,
    });
  }
  return items;
}

// --- Свежесть ручного контура ---

/** ТЗ §2.5: максимум из updated_at и stage_date; пустая таблица → null/stale. */
export function computeLastUpdatedDays(
  rows: Array<Pick<LegislativeRow, "updated_at" | "stage_date">>,
  todayIso: string,
): LegislationFreshness {
  if (rows.length === 0) return { lastUpdatedDays: null, staleData: true };
  const candidates = rows.flatMap((r) => [r.updated_at.slice(0, 10), r.stage_date]);
  const maxDate = candidates.reduce((a, b) => (a > b ? a : b));
  const days = Math.max(0, Math.round(
    (Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${maxDate}T00:00:00Z`)) / MS_PER_DAY,
  ));
  return { lastUpdatedDays: days, staleData: days > LEGISLATION_STALE_DAYS };
}
