/**
 * @fileoverview Чистое ядро «Сохранённых эталонов» Модельного конструктора:
 * типы, встроенный эталон v2.4, валидация, CRUD, (де)сериализация и сравнение снимков.
 */
import {
  PLAN_V24_SANDBOX_ROWS, sanitizeSandboxParams, sanitizeSandboxRows,
  type SandboxDraftParams, type SandboxDraftState,
} from "./sandbox-draft-sanitize";
import type { SandboxDraftRow } from "./sandbox-types";
export const SANDBOX_PRESETS_STORAGE_KEY = "invest_sandbox_presets_v1";
export const SANDBOX_PRESETS_VERSION = 1;
export const MAX_SANDBOX_PRESETS = 30;
export const MAX_PRESET_NAME_LEN = 60;
export const MAX_PRESET_NOTE_LEN = 160;
export const BUILTIN_V24_PRESET_ID = "builtin:v2.4";
export const BUILTIN_V24_PRESET_NAME = "Эталон v2.4";
export type SandboxPresetSource = "builtin" | "user";
export type PresetApplyMode = "full" | "basket_only";
export interface SandboxPresetSnapshot {
  rows: SandboxDraftRow[];
  /** null только для builtin:v2.4 («только состав»). */
  params: SandboxDraftParams | null;
}
export interface SandboxPreset {
  id: string; name: string; note: string; source: SandboxPresetSource;
  createdAt: string; updatedAt: string; snapshot: SandboxPresetSnapshot;
}
export type PresetErrorCode =
  | "empty_name" | "name_too_long" | "duplicate_name" | "empty_basket" | "zero_weights"
  | "limit_reached" | "not_found" | "readonly_preset" | "storage_quota" | "storage_unavailable";
export type PresetOpResult<T> = { ok: true; value: T } | { ok: false; error: PresetErrorCode };
export const PRESET_ERROR_MESSAGES_RU: Record<PresetErrorCode, string> = {
  empty_name: "Введите название эталона",
  name_too_long: `Название эталона — не более ${MAX_PRESET_NAME_LEN} символов`,
  duplicate_name: "Эталон с таким названием уже существует",
  empty_basket: "Корзина пуста — добавьте бумаги перед сохранением",
  zero_weights: "Сумма долей должна быть больше 0 % — задайте положительные веса",
  limit_reached: `Достигнут лимит ${MAX_SANDBOX_PRESETS} эталонов — перезапишите существующий`,
  not_found: "Эталон не найден",
  readonly_preset: "Встроенный эталон нельзя изменить или удалить",
  storage_quota: "Не удалось сохранить: не хватает места в хранилище браузера",
  storage_unavailable: "Локальное хранилище браузера недоступно",
};
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export const BUILTIN_V24_PRESET: SandboxPreset = {
  id: BUILTIN_V24_PRESET_ID, name: BUILTIN_V24_PRESET_NAME,
  note: "Встроенный состав Плана v2.4 (6 бумаг, без перезаписи параметров)",
  source: "builtin", createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z",
  snapshot: { rows: PLAN_V24_SANDBOX_ROWS.map((r) => ({ ...r })), params: null },
};
export const normalizePresetName = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const normalizePresetNote = (raw: string): string =>
  raw.trim().replace(/\s+/g, " ").slice(0, MAX_PRESET_NOTE_LEN);
export const normalizePresetNameKey = (raw: string): string => normalizePresetName(raw).toLowerCase();
export function validatePresetName(
  rawName: string, existingUserPresets: readonly SandboxPreset[], ignoreId?: string,
): PresetOpResult<string> {
  const name = normalizePresetName(rawName);
  if (!name) return { ok: false, error: "empty_name" };
  if (name.length > MAX_PRESET_NAME_LEN) return { ok: false, error: "name_too_long" };
  const key = name.toLowerCase();
  if (key === normalizePresetNameKey(BUILTIN_V24_PRESET_NAME)) return { ok: false, error: "duplicate_name" };
  const duplicate = existingUserPresets.some(
    (p) => p.id !== ignoreId && normalizePresetNameKey(p.name) === key,
  );
  return duplicate ? { ok: false, error: "duplicate_name" } : { ok: true, value: name };
}
export function validatePresetBasket(rows: readonly SandboxDraftRow[]): PresetOpResult<SandboxDraftRow[]> {
  const clean = sanitizeSandboxRows(rows);
  if (clean.length === 0) return { ok: false, error: "empty_basket" };
  if (clean.reduce((s, r) => s + r.weightPercent, 0) <= 0) return { ok: false, error: "zero_weights" };
  return { ok: true, value: clean };
}
export function snapshotFromDraft(draft: SandboxDraftState): SandboxPresetSnapshot {
  return { rows: sanitizeSandboxRows(draft.rows), params: sanitizeSandboxParams(draft) };
}
const sortByUpdatedDesc = (presets: readonly SandboxPreset[]): SandboxPreset[] =>
  [...presets].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
function findMutableTarget(presets: readonly SandboxPreset[], id: string): PresetOpResult<SandboxPreset> {
  if (id === BUILTIN_V24_PRESET_ID) return { ok: false, error: "readonly_preset" };
  const target = presets.find((p) => p.id === id);
  if (!target) return { ok: false, error: "not_found" };
  return target.source === "user" ? { ok: true, value: target } : { ok: false, error: "readonly_preset" };
}
type PresetDraftInput = { draft: SandboxDraftState; nowIso: string };
export function addSandboxPreset(
  presets: readonly SandboxPreset[],
  input: PresetDraftInput & { name: string; note: string; id: string },
): PresetOpResult<{ preset: SandboxPreset; presets: SandboxPreset[] }> {
  if (presets.length >= MAX_SANDBOX_PRESETS) return { ok: false, error: "limit_reached" };
  const nameRes = validatePresetName(input.name, presets);
  if (!nameRes.ok) return nameRes;
  const basketRes = validatePresetBasket(input.draft.rows);
  if (!basketRes.ok) return basketRes;
  const snapshot = { rows: basketRes.value, params: sanitizeSandboxParams(input.draft) };
  const record: SandboxPreset = {
    id: input.id, name: nameRes.value, note: normalizePresetNote(input.note), source: "user",
    createdAt: input.nowIso, updatedAt: input.nowIso, snapshot,
  };
  return { ok: true, value: { preset: record, presets: [record, ...presets] } };
}
export function overwriteSandboxPreset(
  presets: readonly SandboxPreset[],
  input: PresetDraftInput & { id: string; note?: string },
): PresetOpResult<{ preset: SandboxPreset; presets: SandboxPreset[] }> {
  const targetRes = findMutableTarget(presets, input.id);
  if (!targetRes.ok) return targetRes;
  const basketRes = validatePresetBasket(input.draft.rows);
  if (!basketRes.ok) return basketRes;
  const target = targetRes.value;
  const updated: SandboxPreset = {
    ...target,
    note: input.note !== undefined ? normalizePresetNote(input.note) : target.note,
    updatedAt: input.nowIso,
    snapshot: { rows: basketRes.value, params: sanitizeSandboxParams(input.draft) },
  };
  const next = sortByUpdatedDesc(presets.map((p) => (p.id === updated.id ? updated : p)));
  return { ok: true, value: { preset: updated, presets: next } };
}
export function renameSandboxPreset(
  presets: readonly SandboxPreset[],
  input: { id: string; name: string; note?: string; nowIso: string },
): PresetOpResult<{ preset: SandboxPreset; presets: SandboxPreset[] }> {
  const targetRes = findMutableTarget(presets, input.id);
  if (!targetRes.ok) return targetRes;
  const nameRes = validatePresetName(input.name, presets, input.id);
  if (!nameRes.ok) return nameRes;
  const target = targetRes.value;
  const updated: SandboxPreset = {
    ...target, name: nameRes.value, updatedAt: input.nowIso,
    note: input.note !== undefined ? normalizePresetNote(input.note) : target.note,
  };
  const next = sortByUpdatedDesc(presets.map((p) => (p.id === updated.id ? updated : p)));
  return { ok: true, value: { preset: updated, presets: next } };
}
export function removeSandboxPreset(presets: readonly SandboxPreset[], id: string): PresetOpResult<SandboxPreset[]> {
  const targetRes = findMutableTarget(presets, id);
  if (!targetRes.ok) return targetRes;
  return { ok: true, value: presets.filter((p) => p.id !== id) };
}
export const serializeSandboxPresetsStorage = (presets: readonly SandboxPreset[]): string =>
  JSON.stringify({ version: SANDBOX_PRESETS_VERSION, presets });
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isValidIsoDate = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));
function parsePresetEntry(raw: unknown, seenIds: Set<string>, seenNames: Set<string>): SandboxPreset | null {
  if (!isPlainObject(raw) || Object.keys(raw).some((key) => FORBIDDEN_KEYS.has(key))) return null;
  if (raw.source !== "user") return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id || id === BUILTIN_V24_PRESET_ID || seenIds.has(id)) return null;
  const name = typeof raw.name === "string" ? normalizePresetName(raw.name) : "";
  const nameKey = name.toLowerCase();
  if (!name || name.length > MAX_PRESET_NAME_LEN) return null;
  if (nameKey === normalizePresetNameKey(BUILTIN_V24_PRESET_NAME) || seenNames.has(nameKey)) return null;
  if (!isValidIsoDate(raw.createdAt) || !isValidIsoDate(raw.updatedAt)) return null;
  if (!isPlainObject(raw.snapshot) || !isPlainObject(raw.snapshot.params)) return null;
  const basketRes = validatePresetBasket(sanitizeSandboxRows(raw.snapshot.rows));
  if (!basketRes.ok) return null;
  seenIds.add(id);
  seenNames.add(nameKey);
  return {
    id, name, source: "user", createdAt: raw.createdAt, updatedAt: raw.updatedAt,
    note: typeof raw.note === "string" ? normalizePresetNote(raw.note) : "",
    snapshot: { rows: basketRes.value, params: sanitizeSandboxParams(raw.snapshot.params) },
  };
}
export function parseSandboxPresetsStorage(rawJson: string | null): SandboxPreset[] {
  if (!rawJson) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!isPlainObject(parsed) || parsed.version !== SANDBOX_PRESETS_VERSION || !Array.isArray(parsed.presets)) {
    return [];
  }
  const out: SandboxPreset[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const entry of parsed.presets) {
    if (out.length >= MAX_SANDBOX_PRESETS) break;
    const preset = parsePresetEntry(entry, seenIds, seenNames);
    if (preset) out.push(preset);
  }
  return sortByUpdatedDesc(out);
}
function rowsEqual(a: readonly SandboxDraftRow[], b: readonly SandboxDraftRow[]): boolean {
  return a.length === b.length && a.every((row, i) => {
    const other = b[i];
    return other !== undefined && row.secid === other.secid
      && row.weightPercent === other.weightPercent && row.account === other.account;
  });
}
export function isDraftMatchingPreset(
  draft: SandboxDraftState, preset: SandboxPreset, applyMode: PresetApplyMode,
): boolean {
  if (!rowsEqual(draft.rows, preset.snapshot.rows)) return false;
  if (applyMode !== "full" || preset.snapshot.params === null) return true;
  // Оба объекта приходят из sanitizeSandboxParams с фиксированным порядком ключей и точек.
  return JSON.stringify(sanitizeSandboxParams(draft))
    === JSON.stringify(sanitizeSandboxParams(preset.snapshot.params));
}
