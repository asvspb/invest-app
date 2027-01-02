/**
 * @fileoverview Legislative Watch — валидация и CSV-парсинг ввода (ТЗ spec-legislative-watch §2.2).
 * Чистые функции без Express/DOM; вынесены из legislation-rules.ts (лимит 300 строк).
 */

import { LEGAL_IMPORTANCE, LEGAL_RULE_KEYS, LEGAL_STAGES, SECTOR_KEYS, type LegalRuleKey } from "./legislation-rules";
import type {
  LegislationValidation,
  LegalImportance,
  LegalStage,
  ValidatedLegislation,
} from "./legislation-types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TICKER_PATTERN = /^[A-Z0-9._-]{1,20}$/i;
const MAX_TITLE_LEN = 400;
const MAX_URL_LEN = 500;
export const SIGNED_STAGES: ReadonlySet<LegalStage> = new Set<LegalStage>(["signed", "in_force"]);

// --- CSV-парсинг ---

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

// --- Валидация дат ---

/** Строгий YYYY-MM-DD с проверкой календарной валидности (2027-02-31 → false). */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).toISOString().slice(0, 10) === value;
}

// --- Валидация ввода ---

function validateStrings(raw: Record<string, unknown>, error: (msg: string) => void): void {
  const title = raw.title;
  if (typeof title !== "string" || title.trim() === "" || title.length > MAX_TITLE_LEN) {
    error(`title обязателен (строка 1..${MAX_TITLE_LEN} символов)`);
  }
  const url = raw.source_url;
  if (typeof url !== "string" || url.length > MAX_URL_LEN) {
    error(`source_url обязателен (строка до ${MAX_URL_LEN} символов)`);
    return;
  }
  let protocol = "";
  try {
    protocol = new URL(url).protocol;
  } catch {
    error("source_url: некорректный URL");
    return;
  }
  if (protocol !== "http:" && protocol !== "https:") {
    error("source_url: допускаются только http(s)-протоколы");
  }
}

function validateStageAndDates(raw: Record<string, unknown>, error: (msg: string) => void): void {
  const stage = raw.stage;
  if (typeof stage !== "string" || !LEGAL_STAGES.includes(stage as LegalStage)) {
    error(`unknown stage; allowed: ${LEGAL_STAGES.join(", ")}`);
    return;
  }
  if (!isValidIsoDate(raw.stage_date)) {
    error("stage_date обязателен в формате YYYY-MM-DD (календарно валидный)");
  }
  const legalStage = stage as LegalStage;
  if (SIGNED_STAGES.has(legalStage)) {
    if (!isValidIsoDate(raw.effective_date)) {
      error(`effective_date обязательна для stage=${legalStage} (YYYY-MM-DD)`);
    }
  } else if (raw.effective_date !== null && raw.effective_date !== undefined
    && raw.effective_date !== "" && !isValidIsoDate(raw.effective_date)) {
    error("effective_date: null или YYYY-MM-DD");
  }
}

function validateProbability(raw: Record<string, unknown>, error: (msg: string) => void): void {
  const probability = raw.probability;
  if (probability === null || probability === undefined || probability === "") return;
  if (typeof probability !== "number" || !Number.isFinite(probability)
    || probability < 0 || probability > 1) {
    error("probability: null или конечное число в [0, 1]");
  }
}

function validateLists(raw: Record<string, unknown>, error: (msg: string) => void): void {
  const sectors = parseCsvList(typeof raw.impact_sectors === "string" ? raw.impact_sectors : "");
  const unknownSectors = sectors.filter((s) => !SECTOR_KEYS.includes(s));
  if (unknownSectors.length > 0) {
    error(`unknown impact_sectors: ${unknownSectors.join(", ")}; allowed: ${SECTOR_KEYS.join(", ")}`);
  }
  const rules = parseCsvList(typeof raw.impact_rules === "string" ? raw.impact_rules : "");
  const unknownRules = rules.filter((r) => !LEGAL_RULE_KEYS.includes(r as LegalRuleKey));
  if (unknownRules.length > 0) {
    error(`unknown impact_rules: ${unknownRules.join(", ")}; allowed: ${LEGAL_RULE_KEYS.join(", ")}`);
  }
}

/** Нормализация списка тикеров: regex-валидация + uppercase. */
export function normalizeTickers(raw: string | null | undefined): string[] | null {
  const items = parseCsvList(raw);
  if (items.length === 0) return null;
  const normalized = items.map((t) => t.toUpperCase());
  for (const ticker of normalized) {
    if (!TICKER_PATTERN.test(ticker)) return null;
  }
  return normalized;
}

/**
 * Валидация ввода POST/POST-stage (ТЗ §2.2). Все ошибки — человекочитаемые строки
 * для 400-ответа маршрута. Вероятность `signed|in_force` без значения → дефолт 1.0.
 */
export function validateLegislationInput(raw: unknown): LegislationValidation {
  const errors: string[] = [];
  const error = (msg: string): void => { errors.push(msg); };
  if (raw === null || typeof raw !== "object") {
    return { ok: false, error: "тело запроса должно быть JSON-объектом" };
  }
  const body = raw as Record<string, unknown>;
  validateStrings(body, error);
  validateStageAndDates(body, error);
  validateProbability(body, error);
  validateLists(body, error);
  const importance = body.importance;
  if (importance !== null && importance !== undefined && importance !== ""
    && !LEGAL_IMPORTANCE.includes(importance as LegalImportance)) {
    error(`unknown importance; allowed: ${LEGAL_IMPORTANCE.join(", ")}`);
  }
  const tickers = normalizeTickers(typeof body.impact_tickers === "string" ? body.impact_tickers : "");
  if (typeof body.impact_tickers === "string" && tickers === null) {
    error("impact_tickers: каждый тикер должен соответствовать /^[A-Z0-9._-]{1,20}$/i");
  }
  if (errors.length > 0) return { ok: false, error: errors.join("; ") };
  return { ok: true, value: buildValidated(body) };
}

function buildValidated(body: Record<string, unknown>): ValidatedLegislation {
  const stage = body.stage as LegalStage;
  const signed = SIGNED_STAGES.has(stage);
  const rawProbability = body.probability;
  const probability = rawProbability === null || rawProbability === undefined || rawProbability === ""
    ? (signed ? 1.0 : null)
    : (rawProbability as number);
  const csvOrNull = (value: unknown): string | null => {
    const items = parseCsvList(typeof value === "string" ? value : "");
    return items.length > 0 ? items.join(",") : null;
  };
  return {
    title: String(body.title).trim(),
    source_url: String(body.source_url),
    stage,
    stage_date: String(body.stage_date),
    probability,
    effective_date: signed
      ? String(body.effective_date)
      : (isValidIsoDate(body.effective_date) ? String(body.effective_date) : null),
    date_unconfirmed: body.date_unconfirmed === true || body.date_unconfirmed === 1 ? 1 : 0,
    importance: (body.importance === null || body.importance === undefined
      || body.importance === ""
      ? "high"
      : body.importance) as LegalImportance,
    impact_sectors: csvOrNull(body.impact_sectors),
    impact_tickers: normalizeTickers(typeof body.impact_tickers === "string"
      ? body.impact_tickers
      : "")?.join(",") ?? null,
    impact_rules: csvOrNull(body.impact_rules),
    notes: typeof body.notes === "string" && body.notes.trim() !== "" ? body.notes.trim() : null,
  };
}


// --- Валидация быстрого перевода стадии (POST /api/legislation/:id/stage) ---

/** Нормализованный патч перевода стадии — только поля, меняющие жизненный цикл. */
export interface ValidatedStagePatch {
  stage: LegalStage;
  stage_date: string;
  probability: number | null;
  effective_date: string | null;
  date_unconfirmed: 0 | 1;
}

export type StagePatchValidation =
  | { ok: true; value: ValidatedStagePatch }
  | { ok: false; error: string };

/** ТЗ §3: stage+stage_date обязательны; signed|in_force требуют effective_date (из тела или строки). */
export function validateStageTransition(
  raw: Record<string, unknown>,
  existingEffectiveDate: string | null,
): StagePatchValidation {
  const stage = raw.stage;
  if (typeof stage !== "string" || !LEGAL_STAGES.includes(stage as LegalStage)) {
    return { ok: false, error: `unknown stage; allowed: ${LEGAL_STAGES.join(", ")}` };
  }
  const legalStage = stage as LegalStage;
  if (!isValidIsoDate(raw.stage_date)) {
    return { ok: false, error: "stage_date обязателен в формате YYYY-MM-DD" };
  }
  const probability = raw.probability;
  if (probability !== null && probability !== undefined
    && (typeof probability !== "number" || !Number.isFinite(probability)
      || probability < 0 || probability > 1)) {
    return { ok: false, error: "probability: null или конечное число в [0, 1]" };
  }
  const effective =
    isValidIsoDate(raw.effective_date) ? String(raw.effective_date) : existingEffectiveDate;
  if (SIGNED_STAGES.has(legalStage) && effective === null) {
    return { ok: false, error: `effective_date обязательна для stage=${legalStage}` };
  }
  const optionalEffective = !isValidIsoDate(raw.effective_date) && !SIGNED_STAGES.has(legalStage)
    ? null
    : effective;
  return {
    ok: true,
    value: {
      stage: legalStage,
      stage_date: String(raw.stage_date),
      probability: probability === null || probability === undefined
        ? (SIGNED_STAGES.has(legalStage) ? 1.0 : null)
        : probability,
      effective_date: optionalEffective,
      date_unconfirmed: raw.date_unconfirmed === true || raw.date_unconfirmed === 1 ? 1 : 0,
    },
  };
}
