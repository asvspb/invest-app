import { describe, expect, it } from "vitest";
import type { SectorSnapshot } from "../types";
import { MIN_COVERAGE_DAYS, MARGIN_STREAK_RED, RS_6M_RED, RS_6M_YELLOW } from "../sector-rules";
import {
  SECTOR_SIGNAL_LEGEND,
  buildSectorSignalGuide,
  sectorSignalAriaLabel,
  sectorSignalTitle,
  signalLevelOf,
} from "../sector-signal-guide";

function snap(overrides: Partial<SectorSnapshot> = {}): SectorSnapshot {
  const base: SectorSnapshot = {
    sector: "it",
    ticker: "MOEXIT",
    inPortfolio: true,
    row: {
      id: 1, sector: "it", week: "2026-W50", index_value: 100, imoex_value: 100,
      rs_6m: 2, margin_trend: "flat", margin_streak: 0,
      regulatory_flag: 0, regulatory_note: null, event_id: null,
    },
    signal: { color: "green", provisional: false, reasons: ["ok"], reminder: "" },
    coverageDays: 250,
  };
  return { ...base, ...overrides };
}

const withRow = (item: SectorSnapshot, row: Partial<NonNullable<SectorSnapshot["row"]>>): SectorSnapshot =>
  ({ ...item, row: { ...item.row, ...row } as NonNullable<SectorSnapshot["row"]> });

describe("signalLevelOf", () => {
  it("green → 3, yellow → 2, red → 1", () => {
    expect(signalLevelOf("green")).toBe(3);
    expect(signalLevelOf("yellow")).toBe(2);
    expect(signalLevelOf("red")).toBe(1);
  });
});

describe("buildSectorSignalGuide: green", () => {
  it("portfolio vs candidate дают разные actions; provisionalNote/reminder пустые", () => {
    const pf = buildSectorSignalGuide(snap());
    const cd = buildSectorSignalGuide(snap({ inPortfolio: false }));
    expect(pf.actions).not.toEqual(cd.actions);
    expect(pf.provisionalNote).toBeNull();
    expect(pf.reminder).toBe("");
    expect(cd.reminder).toBe("");
  });
});

describe("buildSectorSignalGuide: yellow, короткая история", () => {
  const item = withRow(snap({ signal: { color: "yellow", provisional: true, reasons: [], reminder: "" } }), { rs_6m: null });
  it("rs_6m === null → isShortHistory, ветка накопления истории, provisionalNote", () => {
    const g = buildSectorSignalGuide(item);
    expect(g.isShortHistory).toBe(true);
    expect(g.actions.some((a) => a.includes(String(MIN_COVERAGE_DAYS)))).toBe(true);
    expect(g.provisionalNote).not.toBeNull();
  });
});

describe("buildSectorSignalGuide: yellow с rs_6m = -7", () => {
  const base = withRow(snap({ signal: { color: "yellow", provisional: false, reasons: [], reminder: "" } }), { rs_6m: -7 });
  it("портфель: пауза докупок и проверка маржи", () => {
    const g = buildSectorSignalGuide(base);
    expect(g.isShortHistory).toBe(false);
    expect(g.actions.some((a) => a.includes("пауз"))).toBe(true);
    expect(g.actions.some((a) => a.toLowerCase().includes("марж"))).toBe(true);
  });
  it("кандидат: ожидание выхода из отставания", () => {
    const g = buildSectorSignalGuide({ ...base, inPortfolio: false });
    expect(g.actions.some((a) => a.includes(String(RS_6M_YELLOW)))).toBe(true);
    expect(g.actions.some((a) => a.includes("Не входить"))).toBe(true);
  });
});

describe("buildSectorSignalGuide: red", () => {
  const red = withRow(
    snap({ signal: { color: "red", provisional: false, reasons: [], reminder: "REM" } }),
    { rs_6m: -12, margin_streak: MARGIN_STREAK_RED },
  );
  it("портфель: reminder про Прогнозную книгу непустой", () => {
    expect(buildSectorSignalGuide(red).reminder).not.toBe("");
  });
  it("кандидат: reminder пустой и запрет входа", () => {
    const g = buildSectorSignalGuide({ ...red, inPortfolio: false });
    expect(g.reminder).toBe("");
    expect(g.actions.some((a) => a.includes("Исключить"))).toBe(true);
  });
});

describe("buildSectorSignalGuide: регуляторный флаг", () => {
  it("note попадает в facts, provisional === false, действие про флаг", () => {
    const g = buildSectorSignalGuide(
      withRow(snap({ signal: { color: "red", provisional: false, reasons: [], reminder: "REM" } }), {
        rs_6m: 1, regulatory_flag: 1, regulatory_note: "ЦБ ограничила операции",
      }),
    );
    expect(g.provisional).toBe(false);
    expect(g.facts.some((f) => f.includes("ЦБ ограничила операции"))).toBe(true);
    expect(g.actions.some((a) => a.includes("флаг"))).toBe(true);
  });
});

describe("SECTOR_SIGNAL_LEGEND", () => {
  it("ровно 3 уровня (3,2,1), пороги согласованы с константами", () => {
    expect(SECTOR_SIGNAL_LEGEND.map((e) => e.level)).toEqual([3, 2, 1]);
    const text = SECTOR_SIGNAL_LEGEND.map((e) => e.condition).join(" ");
    expect(text).toContain(String(RS_6M_YELLOW));
    expect(text).toContain(String(RS_6M_RED));
    expect(text).toContain(String(MARGIN_STREAK_RED));
  });
});

describe("метки доступности", () => {
  it("aria-label и title следуют формату ТЗ", () => {
    expect(sectorSignalAriaLabel("ИТ", "yellow", true))
      .toBe("Сектор ИТ: сигнал 2 из 3 (Внимание, предварительно). Открыть подсказку");
    expect(sectorSignalTitle("green")).toBe("Норма (3/3) — нажмите для подсказки действий");
  });
});
