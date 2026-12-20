import { describe, expect, it } from "vitest";
import {
  MAX_SANDBOX_ROWS, PLAN_V24_SANDBOX_ROWS, defaultSandboxParams, defaultSandboxState,
  sanitizeSandboxDraft, sanitizeSandboxParams, sanitizeSandboxRows, type SandboxDraftState,
} from "../sandbox-draft-sanitize";
import {
  BUILTIN_V24_PRESET, BUILTIN_V24_PRESET_ID, BUILTIN_V24_PRESET_NAME, MAX_PRESET_NAME_LEN,
  MAX_SANDBOX_PRESETS, SANDBOX_PRESETS_STORAGE_KEY, addSandboxPreset, isDraftMatchingPreset,
  normalizePresetName, normalizePresetNote, overwriteSandboxPreset, parseSandboxPresetsStorage,
  removeSandboxPreset, renameSandboxPreset, serializeSandboxPresetsStorage, snapshotFromDraft,
  validatePresetBasket, validatePresetName, type SandboxPreset,
} from "../sandbox-presets";
const NOW = "2026-12-20T10:00:00.000Z";
const LATER = "2026-12-20T11:00:00.000Z";
function customDraft(): SandboxDraftState {
  return {
    capitalRub: 15_000_000, horizonYears: 7, iisOpenYear: 2027, reinvestMode: "target_roll",
    taxScaleMode: "2027_363fz", entryMode: "auto_peak", customKeyRatePercent: 14, keyRatePreset: "custom",
    customKeyRatePoints: [
      { months: 12, ratePercent: 18 }, { months: 24, ratePercent: 15 }, { months: 36, ratePercent: 11 },
    ],
    macroPreset: "custom", customFxCagrPercent: 3.5, customXauUsdCagrPercent: 9.25,
    rows: [
      { secid: "LQDT", weightPercent: 60, account: "iis3" },
      { secid: "GLDRUB_TOM", weightPercent: 40, account: "bs" },
    ],
  };
}
function userPresets30(): SandboxPreset[] {
  const snapshot = snapshotFromDraft(customDraft());
  return Array.from({ length: MAX_SANDBOX_PRESETS }, (_, i) => ({
    id: `user:${i}`, name: `Эталон ${i}`, note: "", source: "user" as const,
    createdAt: NOW, updatedAt: NOW, snapshot: { rows: snapshot.rows.map((r) => ({ ...r })), params: snapshot.params },
  }));
}
describe("sandbox-draft-sanitize", () => {
  it("legacy customKeyRatePercent восстанавливает [12,24,36] и preset=custom", () => {
    const draft = sanitizeSandboxDraft({
      ...defaultSandboxState(), customKeyRatePercent: 16, customKeyRatePoints: undefined, keyRatePreset: undefined,
    });
    expect(draft.keyRatePreset).toBe("custom");
    expect(draft.customKeyRatePercent).toBeNull();
    expect(draft.customKeyRatePoints).toEqual([
      { months: 12, ratePercent: 16 }, { months: 24, ratePercent: 16 }, { months: 36, ratePercent: 16 },
    ]);
  });
  it("строки: дубликаты, кламп, округление до 0.5, лимит 25", () => {
    const raw = [
      { secid: " lqdt ", weightPercent: 33.333, account: "bs" },
      { secid: "LQDT", weightPercent: 10, account: "iis3" },
      { secid: "OBLG", weightPercent: 150, account: "weird" },
      { secid: "SBER", weightPercent: -5, account: "iis3" },
      { secid: "BAD", weightPercent: "12" },
      { secid: "", weightPercent: 5 }, null, { secid: "X1", weightPercent: 0, account: "iis3" },
      ...Array.from({ length: 40 }, (_, i) => ({ secid: `T${i}`, weightPercent: 1, account: "iis3" })),
    ];
    const rows = sanitizeSandboxRows(raw);
    expect(rows.length).toBe(MAX_SANDBOX_ROWS);
    expect(rows[0]).toEqual({ secid: "LQDT", weightPercent: 33.5, account: "bs" });
    expect(rows[1]).toEqual({ secid: "OBLG", weightPercent: 100, account: "iis3" });
    expect(rows[2]).toEqual({ secid: "SBER", weightPercent: 0, account: "iis3" });
    expect(rows[3]).toEqual({ secid: "BAD", weightPercent: 0, account: "iis3" });
    expect(sanitizeSandboxRows("not-array")).toEqual([]);
  });
  it("параметры: allowlist и клампы, мусор → дефолты", () => {
    const p = sanitizeSandboxParams({
      capitalRub: -100, horizonYears: 99, iisOpenYear: 1999, reinvestMode: "hack", taxScaleMode: "hack",
      keyRatePreset: "hack", macroPreset: "hack", customFxCagrPercent: 999, customXauUsdCagrPercent: -999,
    });
    expect(p.capitalRub).toBe(0);
    expect(p.horizonYears).toBe(15);
    expect(p.iisOpenYear).toBe(2024);
    expect(p.reinvestMode).toBe("fdm_curve");
    expect(p.taxScaleMode).toBe("2026_13_15");
    expect(p.keyRatePreset).toBe("base");
    expect(p.macroPreset).toBe("hist_10y");
    expect(p.customFxCagrPercent).toBe(40);
    expect(p.customXauUsdCagrPercent).toBe(-20);
    expect(sanitizeSandboxParams(null)).toEqual(defaultSandboxParams());
  });
  it("битый черновик → defaultSandboxState", () => {
    expect(sanitizeSandboxDraft(null)).toEqual(defaultSandboxState());
    expect(sanitizeSandboxDraft({ rows: "no" })).toEqual(defaultSandboxState());
    expect(sanitizeSandboxDraft("bad")).toEqual(defaultSandboxState());
  });
  it("entryMode: старый черновик/эталон без поля → lump_sum, мусор → lump_sum, валидный сохраняется", () => {
    const legacy = { ...customDraft() } as Partial<SandboxDraftState>;
    delete legacy.entryMode;
    expect(sanitizeSandboxDraft(legacy).entryMode).toBe("lump_sum");
    expect(sanitizeSandboxParams({ entryMode: "hack" }).entryMode).toBe("lump_sum");
    expect(sanitizeSandboxParams({ entryMode: "auto_peak" }).entryMode).toBe("auto_peak");
    expect(sanitizeSandboxParams({ entryMode: "dca_4q" }).entryMode).toBe("dca_4q");
  });
});
describe("sandbox-presets: сериализация и имена", () => {
  it("round-trip serialize → parse сохраняет все поля", () => {
    const res = addSandboxPreset([], {
      name: "  ИИС-3   длинные ОФЗ ", note: "  заметка  про  эталон ", draft: customDraft(), nowIso: NOW, id: "user:abc",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const preset = res.value.preset;
    expect(preset.name).toBe("ИИС-3 длинные ОФЗ");
    expect(preset.note).toBe("заметка про эталон");
    expect(preset.source).toBe("user");
    expect(preset.createdAt).toBe(NOW);
    expect(preset.updatedAt).toBe(NOW);
    const raw = serializeSandboxPresetsStorage([preset]);
    expect(JSON.parse(raw)).toMatchObject({ version: 1 });
    expect(parseSandboxPresetsStorage(raw)).toEqual([preset]);
  });
  it("валидация имени: пустое, длинное, пробелы, дубли без регистра, builtin", () => {
    expect(validatePresetName("   ", [])).toEqual({ ok: false, error: "empty_name" });
    expect(validatePresetName("a".repeat(MAX_PRESET_NAME_LEN + 1), []))
      .toEqual({ ok: false, error: "name_too_long" });
    expect(normalizePresetName(" ОФЗ   база ")).toBe("ОФЗ база");
    expect(validatePresetName(" ОФЗ   база ", [])).toEqual({ ok: true, value: "ОФЗ база" });
    const existing: SandboxPreset[] = [{ ...BUILTIN_V24_PRESET, id: "u1", name: "Мой Портфель", source: "user" }];
    expect(validatePresetName("мой портфель", existing)).toEqual({ ok: false, error: "duplicate_name" });
    expect(validatePresetName("мой портфель", existing, "u1")).toEqual({ ok: true, value: "мой портфель" });
    expect(validatePresetName(" эталон v2.4 ", [])).toEqual({ ok: false, error: "duplicate_name" });
    expect(normalizePresetNote(" x ".repeat(200)).length).toBeLessThanOrEqual(160);
  });
  it("валидация корзины: пустая, нулевые веса, 85% допустимо", () => {
    expect(validatePresetBasket([])).toEqual({ ok: false, error: "empty_basket" });
    expect(validatePresetBasket([{ secid: "LQDT", weightPercent: 0, account: "iis3" }]))
      .toEqual({ ok: false, error: "zero_weights" });
    expect(validatePresetBasket([{ secid: "lqdt", weightPercent: 85, account: "iis3" }]))
      .toEqual({ ok: true, value: [{ secid: "LQDT", weightPercent: 85, account: "iis3" }] });
  });
});
describe("sandbox-presets: CRUD и защита builtin", () => {
  function seed(): { presets: SandboxPreset[]; id: string } {
    const res = addSandboxPreset([], { name: "Первый", note: "n1", draft: customDraft(), nowIso: NOW, id: "u1" });
    if (!res.ok) throw new Error("seed failed");
    return { presets: res.value.presets, id: res.value.preset.id };
  }
  it("создание → перезапись сохраняет createdAt → переименование → удаление", () => {
    const { presets, id } = seed();
    expect(presets).toHaveLength(1);
    expect(BUILTIN_V24_PRESET.snapshot.params).toBeNull();
    expect(BUILTIN_V24_PRESET.snapshot.rows).toEqual(PLAN_V24_SANDBOX_ROWS);
    const changed = customDraft();
    changed.rows = [{ secid: "OBLG", weightPercent: 100, account: "iis3" }];
    const ow = overwriteSandboxPreset(presets, { id, note: "new note", draft: changed, nowIso: LATER });
    expect(ow.ok).toBe(true);
    if (!ow.ok) return;
    expect(ow.value.preset.createdAt).toBe(NOW);
    expect(ow.value.preset.updatedAt).toBe(LATER);
    expect(ow.value.preset.note).toBe("new note");
    expect(ow.value.preset.snapshot.rows).toEqual([{ secid: "OBLG", weightPercent: 100, account: "iis3" }]);
    const rn = renameSandboxPreset(ow.value.presets, { id, name: "Переименован", nowIso: LATER });
    expect(rn.ok).toBe(true);
    if (!rn.ok) return;
    expect(rn.value.preset.name).toBe("Переименован");
    expect(rn.value.preset.note).toBe("new note");
    expect(rn.value.preset.snapshot).toEqual(ow.value.preset.snapshot);
    expect(renameSandboxPreset(rn.value.presets, { id, name: "пЕРЕИМЕНОВАН", nowIso: LATER }).ok).toBe(true);
    const conflict = addSandboxPreset(rn.value.presets, {
      name: "Второй", note: "", draft: customDraft(), nowIso: NOW, id: "u2",
    });
    if (!conflict.ok) return;
    expect(renameSandboxPreset(conflict.value.presets, { id: "u2", name: "ПЕРЕИМЕНОВАН", nowIso: LATER }))
      .toEqual({ ok: false, error: "duplicate_name" });
    const rm = removeSandboxPreset(conflict.value.presets, id);
    expect(rm.ok).toBe(true);
    if (!rm.ok) return;
    expect(rm.value.map((p) => p.id)).toEqual(["u2"]);
    expect(removeSandboxPreset(rm.value, id)).toEqual({ ok: false, error: "not_found" });
  });
  it("любая мутация builtin:v2.4 → readonly_preset", () => {
    const { presets, id } = seed();
    expect(overwriteSandboxPreset(presets, { id: BUILTIN_V24_PRESET_ID, draft: customDraft(), nowIso: NOW }))
      .toEqual({ ok: false, error: "readonly_preset" });
    expect(renameSandboxPreset(presets, { id: BUILTIN_V24_PRESET_ID, name: "X", nowIso: NOW }))
      .toEqual({ ok: false, error: "readonly_preset" });
    expect(removeSandboxPreset(presets, BUILTIN_V24_PRESET_ID)).toEqual({ ok: false, error: "readonly_preset" });
    const builtinInList: SandboxPreset[] = [...presets, BUILTIN_V24_PRESET];
    expect(overwriteSandboxPreset(builtinInList, { id: BUILTIN_V24_PRESET_ID, draft: customDraft(), nowIso: NOW }))
      .toEqual({ ok: false, error: "readonly_preset" });
    expect(overwriteSandboxPreset(presets, { id: "missing", draft: customDraft(), nowIso: NOW }))
      .toEqual({ ok: false, error: "not_found" });
    expect(removeSandboxPreset(presets, id)).toMatchObject({ ok: true });
  });
  it("лимит 30: 31-й → limit_reached, перезапись при 30 работает", () => {
    const presets = userPresets30();
    expect(addSandboxPreset(presets, { name: "31-й", note: "", draft: customDraft(), nowIso: NOW, id: "u31" }))
      .toEqual({ ok: false, error: "limit_reached" });
    expect(overwriteSandboxPreset(presets, { id: "user:0", draft: customDraft(), nowIso: LATER }).ok).toBe(true);
  });
});
describe("sandbox-presets: битое хранилище и безопасность", () => {
  it("мусор возвращает [] без исключений", () => {
    expect(parseSandboxPresetsStorage(null)).toEqual([]);
    expect(parseSandboxPresetsStorage("")).toEqual([]);
    expect(parseSandboxPresetsStorage("{bad")).toEqual([]);
    expect(parseSandboxPresetsStorage(JSON.stringify({ version: 99, presets: [] }))).toEqual([]);
    expect(parseSandboxPresetsStorage(JSON.stringify({ version: 1, presets: "no" }))).toEqual([]);
  });
  it("__proto__, source=builtin, дубли id/имён, пустые корзины — отсеиваются", () => {
    const good = addSandboxPreset([], { name: "Good", note: "", draft: customDraft(), nowIso: NOW, id: "u1" });
    if (!good.ok) throw new Error("seed failed");
    const gp = good.value.preset;
    const protoEntry = JSON.stringify(gp).replace(/^\{/, '{"__proto__":{"polluted":true},');
    const others = [
      { ...gp, id: "u2", name: "Second" }, { ...gp, id: "u2", name: "Dup id" },
      { ...gp, id: "u3", name: "second" }, { ...gp, id: "u4", name: "Builtin", source: "builtin" },
      { ...gp, id: "u5", name: "Empty", snapshot: { rows: [], params: gp.snapshot.params } },
      { ...gp, id: "", name: "NoId" }, { ...gp, id: BUILTIN_V24_PRESET_ID, name: "FakeBuiltin" },
    ].map((entry) => JSON.stringify(entry)).join(",");
    const raw = `{"version":1,"presets":[${protoEntry},${others}]}`;
    const parsed = parseSandboxPresetsStorage(raw);
    expect(parsed.map((p) => p.id)).toEqual(["u2"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(SANDBOX_PRESETS_STORAGE_KEY).toBe("invest_sandbox_presets_v1");
  });
  it("parse обрезает до MAX_SANDBOX_PRESETS и сортирует по updatedAt DESC", () => {
    const base = userPresets30();
    const oldest = { ...base[0]!, id: "old", name: "Old", updatedAt: "2020-01-01T00:00:00.000Z" };
    const newest = { ...base[0]!, id: "new", name: "New", updatedAt: "2030-01-01T00:00:00.000Z" };
    const list = [...base.map((p, i) => ({ ...p, id: `u${i}`, name: `N${i}` })), oldest, newest];
    const parsed = parseSandboxPresetsStorage(JSON.stringify({ version: 1, presets: list }));
    expect(parsed).toHaveLength(MAX_SANDBOX_PRESETS);
    expect(parsed.map((p) => p.id)).not.toContain("old");
    expect(parsed.map((p) => p.id)).not.toContain("new");
  });
});
describe("isDraftMatchingPreset", () => {
  const draft = customDraft();
  const created = addSandboxPreset([], { name: "P", note: "", draft, nowIso: NOW, id: "u1" });
  if (!created.ok) throw new Error("seed failed");
  const preset = created.value.preset;
  it("точное совпадение true, изменение веса false", () => {
    expect(isDraftMatchingPreset(draft, preset, "full")).toBe(true);
    const changed = { ...draft, rows: draft.rows.map((r, i) => (i === 0 ? { ...r, weightPercent: 59.5 } : r)) };
    expect(isDraftMatchingPreset(changed, preset, "full")).toBe(false);
  });
  it("horizonYears: false в full, true в basket_only", () => {
    const changed = { ...draft, horizonYears: 9 };
    expect(isDraftMatchingPreset(changed, preset, "full")).toBe(false);
    expect(isDraftMatchingPreset(changed, preset, "basket_only")).toBe(true);
  });
  it("entryMode входит в сравнение full-снимка эталона", () => {
    expect(preset.snapshot.params?.entryMode).toBe("auto_peak");
    const changed = { ...draft, entryMode: "auto_balanced" as const };
    expect(isDraftMatchingPreset(changed, preset, "full")).toBe(false);
    expect(isDraftMatchingPreset(changed, preset, "basket_only")).toBe(true);
  });
  it("builtin:v2.4 игнорирует параметры в любом режиме", () => {
    const other: SandboxDraftState = {
      ...defaultSandboxState(), rows: PLAN_V24_SANDBOX_ROWS.map((r) => ({ ...r })),
      capitalRub: 99_000_000, horizonYears: 12,
    };
    expect(isDraftMatchingPreset(other, BUILTIN_V24_PRESET, "full")).toBe(true);
    expect(isDraftMatchingPreset(other, BUILTIN_V24_PRESET, "basket_only")).toBe(true);
    expect(BUILTIN_V24_PRESET.name).toBe(BUILTIN_V24_PRESET_NAME);
  });
});
