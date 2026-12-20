import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_KEY_RATE_POINTS } from "../../shared/key-rate-curve";
import { PLAN_V24_SANDBOX_ROWS, type SandboxDraftState } from "../../shared/sandbox-draft-sanitize";
import {
  BUILTIN_V24_PRESET_ID,
  SANDBOX_PRESETS_STORAGE_KEY,
  addSandboxPreset,
  serializeSandboxPresetsStorage,
} from "../../shared/sandbox-presets";
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number { return this.store.size; }
  clear(): void { this.store.clear(); }
  getItem(key: string): string | null { return this.store.has(key) ? this.store.get(key)! : null; }
  key(index: number): string | null { return [...this.store.keys()][index] ?? null; }
  removeItem(key: string): void { this.store.delete(key); }
  setItem(key: string, value: string): void { this.store.set(key, String(value)); }
}
function stubWindow(): Array<(event: { key: string | null }) => void> {
  const listeners: Array<(event: { key: string | null }) => void> = [];
  vi.stubGlobal("window", {
    addEventListener: (type: string, fn: (event: { key: string | null }) => void) => {
      if (type === "storage") listeners.push(fn);
    },
  });
  return listeners;
}
async function freshStores() {
  vi.resetModules();
  const sandboxStore = await import("../sandbox-store");
  const forecastStore = await import("../key-rate-forecast-store");
  const presetsStore = await import("../sandbox-presets-store");
  return { sandboxStore, forecastStore, presetsStore };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});
const NOW = "2026-12-20T10:00:00.000Z";
describe("sandbox-presets-store", () => {
  it("full меняет rows+params и синхронизирует прогноз КС; basket_only и builtin — только rows", async () => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    stubWindow();
    const { sandboxStore, forecastStore, presetsStore } = await freshStores();
    const store = sandboxStore.useSandboxStore();
    const presets = presetsStore.useSandboxPresetsStore();
    const forecast = forecastStore.useKeyRateForecastStore();
    const basePoints = DEFAULT_KEY_RATE_POINTS.map((p) => ({ ...p }));
    const target: SandboxDraftState = {
      ...store.draft.value,
      capitalRub: 2_000_000,
      horizonYears: 9,
      iisOpenYear: 2028,
      reinvestMode: "none",
      taxScaleMode: "2027_363fz",
      keyRatePreset: "custom",
      customKeyRatePoints: [
        { months: 12, ratePercent: 18 },
        { months: 24, ratePercent: 15 },
        { months: 36, ratePercent: 11 },
      ],
      macroPreset: "custom",
      customFxCagrPercent: 4.1,
      customXauUsdCagrPercent: 11.2,
      rows: [
        { secid: "LQDT", weightPercent: 50, account: "iis3" },
        { secid: "OBLG", weightPercent: 50, account: "iis3" },
      ],
    };
    const saved = presets.saveNewPreset("ИИС-3 длинные ОФЗ", "заметка", target);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const id = saved.value.id;
    store.applyDraftSnapshot([{ secid: "SBER", weightPercent: 100, account: "iis3" }], {
      ...target, capitalRub: 15_000_000, horizonYears: 7, keyRatePreset: "base", customKeyRatePoints: basePoints,
    });
    expect(forecast.value.preset).toBe("base");
    expect(presets.loadPreset(id, store.draft.value, store.applyDraftSnapshot, "full").ok).toBe(true);
    expect(store.draft.value.capitalRub).toBe(2_000_000);
    expect(store.draft.value.horizonYears).toBe(9);
    expect(store.draft.value.reinvestMode).toBe("none");
    expect(store.draft.value.rows).toEqual(target.rows);
    expect(store.draft.value.keyRatePreset).toBe("custom");
    expect(forecast.value.preset).toBe("custom");
    expect(forecast.value.points).toEqual(target.customKeyRatePoints);
    store.applyDraftSnapshot([{ secid: "SBER", weightPercent: 100, account: "iis3" }], {
      ...target, capitalRub: 5_000_000, horizonYears: 4, keyRatePreset: "base", customKeyRatePoints: basePoints,
    });
    expect(forecast.value.preset).toBe("base");
    expect(presets.loadPreset(id, store.draft.value, store.applyDraftSnapshot, "basket_only").ok).toBe(true);
    expect(store.draft.value.rows).toEqual(target.rows);
    expect(store.draft.value.capitalRub).toBe(5_000_000);
    expect(store.draft.value.horizonYears).toBe(4);
    expect(store.draft.value.keyRatePreset).toBe("base");
    expect(forecast.value.preset).toBe("base");
    expect(presets.loadPreset(BUILTIN_V24_PRESET_ID, store.draft.value, store.applyDraftSnapshot).ok).toBe(true);
    expect(store.draft.value.rows).toEqual(PLAN_V24_SANDBOX_ROWS);
    expect(store.draft.value.capitalRub).toBe(5_000_000);
    expect(store.draft.value.horizonYears).toBe(4);
    expect(forecast.value.preset).toBe("base");
  });
  it("undoLastLoad возвращает исходный черновик и пересчитывает активный эталон/маркер изменён", async () => {
    vi.stubGlobal("localStorage", new MemoryStorage());
    stubWindow();
    const { sandboxStore, presetsStore } = await freshStores();
    const store = sandboxStore.useSandboxStore();
    const presets = presetsStore.useSandboxPresetsStore();
    const initial = store.draft.value;
    const target: SandboxDraftState = {
      ...initial,
      capitalRub: 2_000_000,
      horizonYears: 9,
      rows: [{ secid: "LQDT", weightPercent: 100, account: "iis3" }],
    };
    const saved = presets.saveNewPreset("Только LQDT", "", target);
    if (!saved.ok) throw new Error("seed failed");
    const id = saved.value.id;
    expect(presets.activePresetId.value).toBe(id);
    expect(presets.isActiveModified.value).toBe(true);
    expect(presets.loadPreset(id, store.draft.value, store.applyDraftSnapshot).ok).toBe(true);
    expect(store.draft.value.rows).toEqual(target.rows);
    expect(presets.isActiveModified.value).toBe(false);
    store.updateParams({ horizonYears: 3 });
    expect(presets.isActiveModified.value).toBe(true);
    expect(presets.undoLastLoad(store.applyDraftSnapshot)).toBe(true);
    expect(store.draft.value.rows).toEqual(initial.rows);
    expect(store.draft.value.capitalRub).toBe(initial.capitalRub);
    expect(store.draft.value.horizonYears).toBe(initial.horizonYears);
    expect(presets.activePresetId.value).toBe(BUILTIN_V24_PRESET_ID);
    expect(presets.undoLastLoad(store.applyDraftSnapshot)).toBe(false);
  });
  it("QuotaExceededError: saveNewPreset → storage_quota, in-memory список не меняется", async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("localStorage", storage);
    stubWindow();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sandboxStore, presetsStore } = await freshStores();
    const store = sandboxStore.useSandboxStore();
    const presets = presetsStore.useSandboxPresetsStore();
    storage.setItem = () => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    };
    const res = presets.saveNewPreset("X", "", store.draft.value);
    expect(res).toEqual({ ok: false, error: "storage_quota" });
    expect(presets.userPresets.value).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
  it("storage-событие по ключу эталонов подтягивает новый список", async () => {
    const storage = new MemoryStorage();
    vi.stubGlobal("localStorage", storage);
    const listeners = stubWindow();
    const { sandboxStore, presetsStore } = await freshStores();
    const store = sandboxStore.useSandboxStore();
    const presets = presetsStore.useSandboxPresetsStore();
    expect(presets.userPresets.value).toEqual([]);
    const added = addSandboxPreset([], {
      name: "Из другой вкладки",
      note: "",
      draft: store.draft.value,
      nowIso: NOW,
      id: "u9",
    });
    if (!added.ok) throw new Error("seed failed");
    storage.setItem(SANDBOX_PRESETS_STORAGE_KEY, serializeSandboxPresetsStorage(added.value.presets));
    expect(listeners.length).toBeGreaterThan(0);
    for (const fn of listeners) fn({ key: SANDBOX_PRESETS_STORAGE_KEY });
    expect(presets.userPresets.value.map((p) => p.name)).toEqual(["Из другой вкладки"]);
    for (const fn of listeners) fn({ key: "other-key" });
    expect(presets.userPresets.value).toHaveLength(1);
  });
});
