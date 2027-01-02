/**
 * @fileoverview Юнит-тесты чистого ядра Legislative Watch (кейсы L2, L4–L7 ТЗ).
 */

import { describe, expect, it } from "vitest";
import {
  computeLastUpdatedDays,
  LEGAL_CATEGORIES,
  LEGAL_RULE_KEYS,
  LEGAL_STAGES,
  TAX_RULE_KEYS,
  mapLegislationToImpact,
  projectLegislationToCalendarItems,
} from "../legislation-rules";
import {
  isValidIsoDate,
  normalizeTickers,
  parseCsvList,
  validateLegislationInput,
  validateStageTransition,
} from "../legislation-validate";
import { trafficLight } from "../sector-rules";
import type { LegislativeRow } from "../legislation-types";

const MS_PER_DAY = 86_400_000;
const NOW = "2027-01-02";

function row(overrides: Partial<LegislativeRow>): LegislativeRow {
  return {
    id: 1,
    code: "LW-001",
    title: "Тестовый законопроект",
    source_name: "363-ФЗ / СОЗД",
    source_url: "https://pravo.gov.ru/doc",
    stage: "introduced",
    stage_date: "2027-01-10",
    probability: 0.4,
    effective_date: null,
    date_unconfirmed: 0,
    importance: "high",
    impact_sectors: "metals",
    impact_tickers: null,
    impact_rules: null,
    notes: null,
    created_at: "2027-01-02T10:00:00Z",
    updated_at: "2027-01-02T10:00:00Z",
    ...overrides,
  };
}

describe("parseCsvList / normalizeTickers", () => {
  it("split, trim, дедупликация с сохранением порядка", () => {
    expect(parseCsvList(" a , b,,a , ")).toEqual(["a", "b"]);
    expect(parseCsvList(null)).toEqual([]);
    expect(parseCsvList("")).toEqual([]);
  });

  it("normalizeTickers: uppercase + regex-валидация", () => {
    expect(normalizeTickers("sber.tqbr, vtbr.TQBR")).toEqual(["SBER.TQBR", "VTBR.TQBR"]);
    expect(normalizeTickers("bad ticker!")).toBeNull();
    expect(normalizeTickers("")).toBeNull();
  });
});

describe("isValidIsoDate", () => {
  it("календарно валидные даты", () => {
    expect(isValidIsoDate("2027-01-01")).toBe(true);
    expect(isValidIsoDate("2027-02-31")).toBe(false);
    expect(isValidIsoDate("2027-13-01")).toBe(false);
    expect(isValidIsoDate("01.01.2027")).toBe(false);
    expect(isValidIsoDate(42)).toBe(false);
  });
});

describe("validateLegislationInput (L5, L6)", () => {
  const good = {
    title: "Легальный ввод",
    source_url: "https://pravo.gov.ru/doc",
    stage: "introduced",
    stage_date: "2027-01-10",
    probability: 0.4,
    impact_sectors: "metals",
    impact_tickers: "sber.tqbr",
    impact_rules: "ndfl_rate",
  };

  it("валидный ввод нормализуется", () => {
    const res = validateLegislationInput(good);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.stage).toBe("introduced");
      expect(res.value.impact_tickers).toBe("SBER.TQBR");
      expect(res.value.effective_date).toBeNull();
      expect(res.value.importance).toBe("high");
      expect(res.value.date_unconfirmed).toBe(0);
    }
  });

  it("unknown stage / unknown sector → ошибка со списком допустимых", () => {
    const stage = validateLegislationInput({ ...good, stage: "foo" });
    expect(stage.ok).toBe(false);
    if (!stage.ok) expect(stage.error).toContain(LEGAL_STAGES.join(", "));

    const sector = validateLegislationInput({ ...good, impact_sectors: "banks" });
    expect(sector.ok).toBe(false);
    if (!sector.ok) expect(sector.error).toContain("finance");

    const rule = validateLegislationInput({ ...good, impact_rules: "nope" });
    expect(rule.ok).toBe(false);
    if (!rule.ok) expect(rule.error).toContain(LEGAL_RULE_KEYS.join(", "));
  });

  it("signed без effective_date / probability=1.5 / javascript: URL → 400-ошибки", () => {
    const noEff = validateLegislationInput({ ...good, stage: "signed" });
    expect(noEff.ok).toBe(false);
    if (!noEff.ok) expect(noEff.error).toContain("effective_date");

    const prob = validateLegislationInput({ ...good, probability: 1.5 });
    expect(prob.ok).toBe(false);
    if (!prob.ok) expect(prob.error).toContain("[0, 1]");

    const url = validateLegislationInput({ ...good, source_url: "javascript:alert(1)" });
    expect(url.ok).toBe(false);
    if (!url.ok) expect(url.error).toContain("http(s)");

    const calDate = validateLegislationInput({ ...good, stage_date: "2027-02-31" });
    expect(calDate.ok).toBe(false);
  });

  it("signed с probability=null → дефолт 1.0; date_unconfirmed boolean → 0|1", () => {
    const res = validateLegislationInput({
      ...good, stage: "in_force", effective_date: "2027-01-01", probability: null,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.probability).toBe(1.0);
      expect(res.value.effective_date).toBe("2027-01-01");
    }
    const un = validateLegislationInput({ ...good, date_unconfirmed: true });
    expect(un.ok).toBe(true);
    if (un.ok) expect(un.value.date_unconfirmed).toBe(1);
  });
});

describe("mapLegislationToImpact (L2, L4)", () => {
  it("L2: passed с prob ≥ 0.7 → sectorFlags red; цвета in_force не даёт", () => {
    const passed = mapLegislationToImpact(row({
      stage: "passed", probability: 0.8, stage_date: "2027-02-01",
    }));
    expect(passed.sectorFlags).toEqual([
      { sector: "metals", level: "red", note: "passed: Тестовый законопроект" },
    ]);
    expect(passed.forecastBookEntry).toBe(false);

    const lowProb = mapLegislationToImpact(row({ stage: "passed", probability: 0.6 }));
    expect(lowProb.sectorFlags).toEqual([]);

    const inForce = mapLegislationToImpact(row({
      stage: "in_force", effective_date: "2027-01-01", probability: 1.0,
    }));
    expect(inForce.sectorFlags).toEqual([]);
  });

  it("L4: LW-001 in_force → ruleUpdateTasks = 4, без секторных флагов, forecastBookEntry=false", () => {
    const lw1 = mapLegislationToImpact(row({
      stage: "in_force",
      effective_date: "2027-01-01",
      probability: 1.0,
      impact_sectors: "finance",
      impact_rules: "ndfl_rate,ndfl_scale_2027,deposit_tax,zipif_tax",
    }));
    expect(lw1.sectorFlags).toEqual([]);
    expect(lw1.ruleUpdateTasks).toHaveLength(4);
    expect(lw1.forecastBookEntry).toBe(false);
  });

  it("signed с effective_date → forecastBookEntry=true", () => {
    const signed = mapLegislationToImpact(row({
      stage: "signed", effective_date: "2027-07-01", probability: 0.95,
    }));
    expect(signed.forecastBookEntry).toBe(true);
  });
});

describe("projectLegislationToCalendarItems (L4)", () => {
  it("LW-001 in_force: 1 элемент effective, status=done, unconfirmed=false", () => {
    const items = projectLegislationToCalendarItems(row({
      stage: "in_force", effective_date: "2027-01-01", stage_date: "2027-01-01",
      probability: 1.0, impact_sectors: "finance",
      impact_rules: "ndfl_rate,ndfl_scale_2027,deposit_tax,zipif_tax",
    }));
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item).toBeDefined();
    expect(item?.date).toBe("2027-01-01");
    expect(item?.dateKind).toBe("effective");
    expect(item?.status).toBe("done");
    expect(item?.unconfirmed).toBe(false);
    expect(item?.key).toBe("leg:1:effective");
    expect(item?.sectors).toEqual(["finance"]);
  });

  it("ранняя стадия без effective_date → stage-ориентир, unconfirmed=true", () => {
    const items = projectLegislationToCalendarItems(row({ effective_date: null }));
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item?.dateKind).toBe("stage");
    expect(item?.date).toBe("2027-01-10");
    expect(item?.unconfirmed).toBe(true);
    expect(item?.status).toBe("done");
  });

  it("signed без in_force → status=planned; rejected → пусто", () => {
    const signed = projectLegislationToCalendarItems(row({
      stage: "signed", effective_date: "2027-07-01", probability: 0.95,
    }));
    expect(signed[0]?.status).toBe("planned");
    expect(signed[0]?.unconfirmed).toBe(false);
    expect(projectLegislationToCalendarItems(row({ stage: "rejected" }))).toEqual([]);
  });
});

describe("computeLastUpdatedDays (L7)", () => {
  it("12 дней с последнего обновления → stale", () => {
    const updated = new Date(Date.parse(`${NOW}T00:00:00Z`) - 12 * MS_PER_DAY).toISOString();
    const fresh = computeLastUpdatedDays([{ updated_at: updated, stage_date: "2026-11-30" }], NOW);
    expect(fresh.lastUpdatedDays).toBe(12);
    expect(fresh.staleData).toBe(true);
  });

  it("свежее обновление → не stale; пустая таблица → null/stale", () => {
    const fresh = computeLastUpdatedDays([{ updated_at: "2027-01-01T09:00:00Z", stage_date: "2026-12-01" }], NOW);
    expect(fresh.lastUpdatedDays).toBe(1);
    expect(fresh.staleData).toBe(false);
    expect(computeLastUpdatedDays([], NOW)).toEqual({ lastUpdatedDays: null, staleData: true });
  });
});

describe("trafficLight + legislativePreRed", () => {
  const baseRow = { rs_6m: 5, margin_streak: 0, regulatory_flag: 0 };

  it("pre-red → red, provisional=false, причина с названием закона", () => {
    const signal = trafficLight({
      row: baseRow,
      previousColor: "green",
      legislativePreRed: { title: "Пошлины на экспорт", stage: "passed" },
    });
    expect(signal.color).toBe("red");
    expect(signal.provisional).toBe(false);
    expect(signal.reasons[0]).toBe("законодательный pre-red (passed): Пошлины на экспорт");
  });

  it("регуляторный флаг имеет приоритет над pre-red; без pre-red поведение прежнее", () => {
    const regulated = trafficLight({
      row: { ...baseRow, regulatory_flag: 1 },
      previousColor: "green",
      legislativePreRed: { title: "X", stage: "passed" },
    });
    expect(regulated.color).toBe("red");
    expect(regulated.reasons[0]).toContain("регуляторное событие");

    const normal = trafficLight({ row: baseRow, previousColor: "green" });
    expect(normal.color).toBe("green");
    expect(normal.provisional).toBe(false);
  });
});

describe("P2-3 ревью: границы pre-red и справочники", () => {
  it("prob = 0.7 (passed) → pre-red есть; 0.69 → нет", () => {
    const at = mapLegislationToImpact(row({ stage: "passed", probability: 0.7 }));
    expect(at.sectorFlags).toHaveLength(1);
    const below = mapLegislationToImpact(row({ stage: "passed", probability: 0.69 }));
    expect(below.sectorFlags).toEqual([]);
  });

  it("LEGAL_CATEGORIES: tax-ключи совпадают с TAX_RULE_KEYS; легальные ключи уникальны", () => {
    const taxKeys = LEGAL_CATEGORIES.tax;
    expect(taxKeys.every((k) => TAX_RULE_KEYS.has(k))).toBe(true);
    const all = Object.values(LEGAL_CATEGORIES).flat();
    expect(new Set(all).size).toBe(all.length);
    expect([...LEGAL_RULE_KEYS]).toEqual(all);
  });

  it("validateStageTransition: частичный патч сохраняет probability/date_unconfirmed строки", () => {
    const existing = { probability: 0.55, effective_date: null, date_unconfirmed: 1 };
    const res = validateStageTransition(
      { stage: "passed", stage_date: "2027-03-01" }, existing,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.probability).toBe(0.55);
      expect(res.value.date_unconfirmed).toBe(1);
      expect(res.value.effective_date).toBeNull();
    }
    const toSigned = validateStageTransition(
      { stage: "signed", stage_date: "2027-03-01", effective_date: "2027-07-01" }, existing,
    );
    expect(toSigned.ok).toBe(true);
    if (toSigned.ok) expect(toSigned.value.probability).toBe(1.0);
    const withProb = validateStageTransition(
      { stage: "passed", stage_date: "2027-03-01", probability: 0.8 }, existing,
    );
    if (withProb.ok) expect(withProb.value.probability).toBe(0.8);
  });

  it("P2-1: impact_tickers пустая строка → ок; массив → 400-ошибка", () => {
    const empty = validateLegislationInput({
      title: "T", source_url: "https://x.ru", stage: "introduced", stage_date: "2027-01-10",
      impact_tickers: "",
    });
    expect(empty.ok).toBe(true);
    const arr = validateLegislationInput({
      title: "T", source_url: "https://x.ru", stage: "introduced", stage_date: "2027-01-10",
      impact_tickers: ["SBER.TQBR"],
    });
    expect(arr.ok).toBe(false);
    if (!arr.ok) expect(arr.error).toContain("строка CSV");
  });
});
