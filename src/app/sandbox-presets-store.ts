/**
 * @fileoverview Реактивный стор сохранённых эталонов «Модельного конструктора»:
 * localStorage["invest_sandbox_presets_v1"], откат при QuotaExceededError,
 * межвкладочный storage-синк и in-memory undo последней загрузки.
 */
import { computed, ref } from "vue";
import {
  BUILTIN_V24_PRESET, BUILTIN_V24_PRESET_ID, SANDBOX_PRESETS_STORAGE_KEY,
  addSandboxPreset, isDraftMatchingPreset, overwriteSandboxPreset, parseSandboxPresetsStorage,
  removeSandboxPreset, renameSandboxPreset, serializeSandboxPresetsStorage,
  type PresetApplyMode, type PresetOpResult, type SandboxPreset,
} from "@shared/sandbox-presets";
import type { SandboxDraftParams, SandboxDraftState } from "@shared/sandbox-draft-sanitize";
import type { SandboxDraftRow } from "@shared/sandbox-types";
import { useSandboxStore } from "./sandbox-store";
export { PRESET_ERROR_MESSAGES_RU } from "@shared/sandbox-presets";
export type ApplyDraftFn = (rows: SandboxDraftRow[], params: SandboxDraftParams | null) => void;

function readFromStorage(): SandboxPreset[] {
  try {
    if (typeof localStorage === "undefined") return [];
    return parseSandboxPresetsStorage(localStorage.getItem(SANDBOX_PRESETS_STORAGE_KEY));
  } catch (err) {
    console.warn("[sandbox-presets] read failed", err);
    return [];
  }
}
function persistPresets(next: SandboxPreset[]): PresetOpResult<void> {
  if (typeof localStorage === "undefined") return { ok: false, error: "storage_unavailable" };
  try {
    localStorage.setItem(SANDBOX_PRESETS_STORAGE_KEY, serializeSandboxPresetsStorage(next));
    return { ok: true, value: undefined };
  } catch (err) {
    console.warn("[sandbox-presets] persist failed", err);
    return { ok: false, error: "storage_quota" };
  }
}
const cloneRows = (rows: readonly SandboxDraftRow[]): SandboxDraftRow[] => rows.map((r) => ({ ...r }));
function cloneDraft(draft: SandboxDraftState): SandboxDraftState {
  return {
    ...draft,
    customKeyRatePoints: draft.customKeyRatePoints.map((p) => ({ ...p })),
    rows: cloneRows(draft.rows),
  };
}
const cloneParams = (params: SandboxDraftParams): SandboxDraftParams => ({
  ...params, customKeyRatePoints: params.customKeyRatePoints.map((p) => ({ ...p })),
});
function createPresetId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return `user:${crypto.randomUUID()}`;
  return `user:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const sandboxDraft = useSandboxStore().draft;
const userPresets = ref<SandboxPreset[]>(readFromStorage());
const allPresets = computed<readonly SandboxPreset[]>(() => [BUILTIN_V24_PRESET, ...userPresets.value]);
const activePresetId = ref<string>(
  isDraftMatchingPreset(sandboxDraft.value, BUILTIN_V24_PRESET, "full") ? BUILTIN_V24_PRESET_ID : "",
);
const applyParamsOnLoad = ref<boolean>(true);
const undoDraftSnapshot = ref<SandboxDraftState | null>(null);

export function reloadSandboxPresetsFromStorage(): void {
  userPresets.value = readFromStorage();
  const active = activePresetId.value;
  if (active && active !== BUILTIN_V24_PRESET_ID && !userPresets.value.some((p) => p.id === active)) {
    activePresetId.value = "";
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key === SANDBOX_PRESETS_STORAGE_KEY) reloadSandboxPresetsFromStorage();
  });
}

const activePreset = computed<SandboxPreset | null>(() =>
  allPresets.value.find((p) => p.id === activePresetId.value) ?? null);
const isActiveModified = computed<boolean>(() => {
  const preset = activePreset.value;
  if (!preset) return false;
  const mode: PresetApplyMode = applyParamsOnLoad.value ? "full" : "basket_only";
  return !isDraftMatchingPreset(sandboxDraft.value, preset, mode);
});
function resolveActivePresetId(draft: SandboxDraftState): string {
  if (isDraftMatchingPreset(draft, BUILTIN_V24_PRESET, "basket_only")) return BUILTIN_V24_PRESET_ID;
  return userPresets.value.find((p) => isDraftMatchingPreset(draft, p, "full"))?.id ?? "";
}

export function useSandboxPresetsStore() {
  const saveNewPreset = (name: string, note: string, draft: SandboxDraftState): PresetOpResult<SandboxPreset> => {
    const res = addSandboxPreset(userPresets.value, {
      name, note, draft, nowIso: new Date().toISOString(), id: createPresetId(),
    });
    if (!res.ok) return res;
    const persisted = persistPresets(res.value.presets);
    if (!persisted.ok) return persisted;
    userPresets.value = res.value.presets;
    activePresetId.value = res.value.preset.id;
    undoDraftSnapshot.value = null;
    return { ok: true, value: res.value.preset };
  };
  const overwritePreset = (id: string, note: string, draft: SandboxDraftState): PresetOpResult<SandboxPreset> => {
    const res = overwriteSandboxPreset(userPresets.value, { id, note, draft, nowIso: new Date().toISOString() });
    if (!res.ok) return res;
    const persisted = persistPresets(res.value.presets);
    if (!persisted.ok) return persisted;
    userPresets.value = res.value.presets;
    activePresetId.value = id;
    undoDraftSnapshot.value = null;
    return { ok: true, value: res.value.preset };
  };
  const renamePreset = (id: string, name: string, note: string): PresetOpResult<SandboxPreset> => {
    const res = renameSandboxPreset(userPresets.value, { id, name, note, nowIso: new Date().toISOString() });
    if (!res.ok) return res;
    const persisted = persistPresets(res.value.presets);
    if (!persisted.ok) return persisted;
    userPresets.value = res.value.presets;
    return { ok: true, value: res.value.preset };
  };
  const deletePreset = (id: string): PresetOpResult<SandboxPreset> => {
    const target = userPresets.value.find((p) => p.id === id);
    const res = removeSandboxPreset(userPresets.value, id);
    if (!res.ok) return res;
    const persisted = persistPresets(res.value);
    if (!persisted.ok) return persisted;
    userPresets.value = res.value;
    if (activePresetId.value === id) activePresetId.value = "";
    return target ? { ok: true, value: target } : { ok: false, error: "not_found" };
  };
  const loadPreset = (
    id: string, currentDraft: SandboxDraftState, applyDraftFn: ApplyDraftFn, mode?: PresetApplyMode,
  ): PresetOpResult<SandboxPreset> => {
    const preset = allPresets.value.find((p) => p.id === id);
    if (!preset) return { ok: false, error: "not_found" };
    undoDraftSnapshot.value = cloneDraft(currentDraft);
    const effectiveMode: PresetApplyMode = preset.snapshot.params === null ? "basket_only"
      : mode ?? (applyParamsOnLoad.value ? "full" : "basket_only");
    const params = effectiveMode === "full" && preset.snapshot.params
      ? cloneParams(preset.snapshot.params) : null;
    applyDraftFn(cloneRows(preset.snapshot.rows), params);
    activePresetId.value = preset.id;
    return { ok: true, value: preset };
  };
  const undoLastLoad = (applyDraftFn: ApplyDraftFn): boolean => {
    const prev = undoDraftSnapshot.value;
    if (!prev) return false;
    undoDraftSnapshot.value = null;
    const restored = cloneDraft(prev);
    applyDraftFn(cloneRows(restored.rows), restored);
    activePresetId.value = resolveActivePresetId(restored);
    return true;
  };
  return {
    userPresets, allPresets, activePresetId, applyParamsOnLoad, undoDraftSnapshot, isActiveModified,
    saveNewPreset, overwritePreset, renamePreset, deletePreset, loadPreset, undoLastLoad,
  };
}
