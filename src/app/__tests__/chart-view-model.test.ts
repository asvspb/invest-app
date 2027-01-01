import { describe, expect, it, vi } from "vitest";
import type { LegendArgs, LegendIndicator, ToastArgs } from "../components/chart-view-model";
import { buildLegendIndicators, buildToasts, ksCycleLivePointForBar, ksCyclePointAt } from "../components/chart-view-model";
import type { IndicatorPoint } from "@shared/indicators";
import type { MacroHistPoint } from "@shared/ks-expect-indicator";
import type { MacroPaneFlag } from "@shared/macro-hist-specs";
import type { KsCyclePoint } from "@shared/ks-cycle-types";

// chart-theme читает CSS-токены через getComputedStyle — вне DOM подставляем константы.
vi.mock("../components/chart-theme", () => ({
  lowerColor: () => "#lower",
  overlayColorByKey: () => "#overlay",
  regimeColor: () => "#regime",
  readToken: () => "#token",
}));

function argsBase(over: Partial<LegendArgs>): LegendArgs {
  return {
    index: 0,
    overlays: [],
    volume: [],
    showVolume: false,
    rvwap: null,
    showRvwap: false,
    rvwapWindow: 20,
    obvICalc: null,
    showObv: false,
    rsi: [],
    showRsi: false,
    atr: [],
    showAtr: false,
    rsPoints: [],
    showRs: false,
    date: "2026-12-14",
    rsByDate: new Map(),
    stPoint: null,
    showSt: false,
    dcPosPct: null,
    showDc: false,
    bbPoint: null,
    showBb: false,
    mrsPct: null,
    showMrs: false,
    rsiPoint: undefined,
    atrPoint: undefined,
    macroPoints: {},
    activeMacroFlags: [],
    rsiUptrend: true,
    ...over,
  };
}

function macroPoint(over: Partial<MacroHistPoint>): MacroHistPoint {
  return { date: "2026-12-14", value: null, ma200: null, hist: null, strengthening: false, ...over };
}

const overlayPoints: IndicatorPoint[] = [{ date: "2026-12-14", value: 0.224 }];
const overlay = { key: "ema20", label: "EMA 20", points: overlayPoints, color: "#f00" };

function toastBase(over: Partial<ToastArgs>): ToastArgs {
  return {
    tool: null, arity: undefined, draftCount: 0, selected: false, obvUnavailable: false,
    macroUnavailable: [],
    customError: "", error: "", rsError: "", drawingError: "",
    ...over,
  };
}

describe("buildLegendIndicators", () => {
  it("L1: rate units switch ATR % → ATR п.п. (robustAtr)", () => {
    const list = buildLegendIndicators(argsBase({
      showAtr: true,
      unit: "п.п.",
      atrPoint: { robustAtr: 0.14, atrPct: null } as LegendArgs["atrPoint"],
    }));
    const atr = list.find((item: LegendIndicator) => item.label === "ATR п.п.");
    expect(atr).toBeDefined();
    expect(atr?.value).toBe(0.14);
    expect(list.some((item) => item.label === "ATR %")).toBe(false);
  });

  it("L2: percent unit also switches to ATR п.п. (rate units per spec §3A)", () => {
    const list = buildLegendIndicators(argsBase({
      showAtr: true,
      unit: "%",
      atrPoint: { robustAtr: 0.14, atrPct: 2.15 } as LegendArgs["atrPoint"],
    }));
    const atr = list.find((item) => item.label === "ATR п.п.");
    expect(atr?.value).toBe(0.14);
    expect(list.some((item) => item.label === "ATR %")).toBe(false);
  });

  it("L3: no unit → legacy ATR %", () => {
    const list = buildLegendIndicators(argsBase({ showAtr: true }));
    expect(list.find((item) => item.label === "ATR %")).toBeDefined();
  });

  it("L4: price overlays get precision, dimensionless indicators do not", () => {
    const list = buildLegendIndicators(argsBase({
      overlays: [overlay],
      unit: "г",
      pricePrecision: 3,
      showAtr: true,
      atrPoint: { robustAtr: 1, atrPct: 2.15 } as LegendArgs["atrPoint"],
    }));
    const ema = list.find((item) => item.label === "EMA 20");
    expect(ema?.precision).toBe(3);
    const atr = list.find((item) => item.label === "ATR %");
    expect(atr?.precision).toBeUndefined();
  });

  it("L5: KEYRATE легенда — «КС ЦБ−MA200», Δ в п.п., hint значения и MA200 в %", () => {
    const list = buildLegendIndicators(argsBase({
      activeMacroFlags: ["keyRate"],
      macroPoints: {
        keyRate: [macroPoint({ value: 16, ma200: 18.45, hist: -2.45, strengthening: true })],
      },
    }));
    const item = list.find((el) => el.label === "КС ЦБ−MA200");
    expect(item).toBeDefined();
    expect(item?.value).toBe(-2.45);
    expect(item?.unit).toBe("п.п.");
    expect(item?.precision).toBe(2);
    expect(item?.hint).toContain("16.00 %");
    expect(item?.hint).toContain("18.45 %");
    expect(item?.hint).toContain("Δ −2.45 п.п.");
  });

  it("L6: ZCYC_SLOPE легенда — «КБД 10−2−MA200», hint Δ в п.п.", () => {
    const list = buildLegendIndicators(argsBase({
      activeMacroFlags: ["zcycSlope"],
      macroPoints: {
        zcycSlope: [macroPoint({ value: 0.8, ma200: -0.2, hist: 1.0, strengthening: false })],
      },
    }));
    const item = list.find((el) => el.label === "КБД 10−2−MA200");
    expect(item).toBeDefined();
    expect(item?.value).toBe(1.0);
    expect(item?.unit).toBe("п.п.");
    expect(item?.hint).toContain("0.80 п.п.");
    expect(item?.hint).toContain("−0.20 п.п.");
    expect(item?.hint).toContain("Δ 1.00 п.п.");
  });

  it("L6b: инверсия zcycSlope — подпись легенды «КБД 10−2−MA200 (инв.)»", () => {
    const over = {
      activeMacroFlags: ["zcycSlope" as const],
      macroPoints: { zcycSlope: [macroPoint({ value: -0.8, ma200: 0.2, hist: -1.0 })] },
      zcycSlopeInvert: true,
    };
    const list = buildLegendIndicators(argsBase(over));
    const item = list.find((el) => el.label === "КБД 10−2−MA200 (инв.)");
    expect(item).toBeDefined();
    expect(item?.value).toBe(-1.0);
    // Без флага — базовая подпись.
    const plain = buildLegendIndicators(argsBase({ ...over, zcycSlopeInvert: false }));
    expect(plain.some((el) => el.label === "КБД 10−2−MA200")).toBe(true);
    expect(plain.some((el) => el.label?.includes("(инв.)"))).toBe(false);
  });

  it("L7: выключенный макро-флаг не попадает в легенду даже с данными", () => {
    const list = buildLegendIndicators(argsBase({
      activeMacroFlags: [],
      macroPoints: { ksExpect: [macroPoint({ value: 1, ma200: 0, hist: 1 })] },
    }));
    expect(list.some((item) => item.label === "КС−MA200")).toBe(false);
  });
});

describe("buildToasts: macroUnavailable", () => {
  it("по каждому недоступному макро-флагу — адресный тост с текстом реестра", () => {
    const flags: MacroPaneFlag[] = ["keyRate", "zcycSlope"];
    const list = buildToasts(toastBase({ macroUnavailable: flags }));
    const texts = list.map((t) => t.text);
    expect(list.filter((t) => t.id === "keyRate")).toHaveLength(1);
    expect(list.filter((t) => t.id === "zcycSlope")).toHaveLength(1);
    expect(texts).toContain("Данные «Ключевая ставка ЦБ» временно недоступны");
    expect(texts).toContain("Данные «Наклон КБД» временно недоступны");
    expect(list.every((t) => !t.error)).toBe(true);
  });

  it("пустой macroUnavailable — тостов нет", () => {
    expect(buildToasts(toastBase({})).filter((t) => !t.error)).toHaveLength(0);
  });
});

describe("buildLegendIndicators: объём следует за курсором (V / RVOL / CAP)", () => {
  const volumes = Array.from({ length: 30 }, (_, i) => ({
    date: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
    volume: 1000 + i,
    base: 1000,
    rvol: i / 10,
    tier: "normal" as const,
    isUp: true,
    isCapped: i === 5,
  }));

  it("индекс 5 читает volume[5], а не последний бар; isCapped → (×0.5 CAP)", () => {
    const list = buildLegendIndicators(argsBase({ index: 5, volume: volumes, showVolume: true }));
    const v = list.find((item) => item.label.startsWith("V"));
    expect(v?.value).toBe(1005);
    expect(v?.label).toBe("V (×0.5 CAP)");
  });

  it("неполный вне guard: V (×0.5 → ~×1.6, неполн.) и guard: V (×0.2, неполн.)", () => {
    const pBase = volumes[0]!;
    const list1 = buildLegendIndicators(argsBase({
      index: 0, showVolume: true,
      volume: [{ ...pBase, volume: 400, rvol: 0.5, isIncomplete: true, paceRvol: 1.6, paceGuard: false }],
    }));
    expect(list1.find((item) => item.label.startsWith("V"))?.label).toBe("V (×0.5 → ~×1.6, неполн.)");
    const list2 = buildLegendIndicators(argsBase({
      index: 0, showVolume: true,
      volume: [{ ...pBase, volume: 200, rvol: 0.2, isIncomplete: true, paceRvol: null, paceGuard: true }],
    }));
    expect(list2.find((item) => item.label.startsWith("V"))?.label).toBe("V (×0.2, неполн.)");
  });

  it("закрытый бар без CAP → V (×2.9) на индексе 29", () => {
    const list = buildLegendIndicators(argsBase({ index: 29, volume: volumes, showVolume: true }));
    const v = list.find((item) => item.label.startsWith("V"));
    expect(v?.value).toBe(1029);
    expect(v?.label).toBe("V (×2.9)");
  });
});

describe("M5: легенда V при пропусках объёма", () => {
  const mk = (i: number, over: Record<string, unknown> = {}) => ({
    date: `2026-12-${String(i + 1).padStart(2, "0")}`, volume: 1000, base: 1000, rvol: 1,
    tier: "normal" as const, isUp: true, isCapped: false, hasVolume: true, ...over,
  });

  it("единичный пропуск (<5%) → V (н/д), value null, hint задан", () => {
    const volume = Array.from({ length: 25 }, (_, i) => mk(i, i === 5 ? { hasVolume: false, volume: 0, base: null, rvol: null } : {}));
    const list = buildLegendIndicators(argsBase({ index: 5, volume, showVolume: true }));
    const v = list.find((item) => item.label.startsWith("V"));
    expect(v).toMatchObject({ label: "V (н/д)", value: null });
    expect(v?.hint).toBe("Нет данных об объёме на этом баре");
  });

  it("серия 20 баров с 4 пропусками (20%) → · пропуски и hint с 4 из 20", () => {
    const volume = Array.from({ length: 20 }, (_, i) => mk(i, i < 4 ? { hasVolume: false, volume: 0, base: null, rvol: null } : {}));
    const valid = buildLegendIndicators(argsBase({ index: 10, volume, showVolume: true }));
    const vValid = valid.find((item) => item.label.startsWith("V"));
    expect(vValid?.label).toContain("· пропуски");
    expect(vValid?.hint).toContain("4 из 20");
    expect(vValid?.hint).toContain("20%");
    const missing = buildLegendIndicators(argsBase({ index: 0, volume, showVolume: true }));
    expect(missing.find((item) => item.label.startsWith("V"))).toMatchObject({ label: "V (н/д · пропуски)", value: null });
  });
});

describe("Цикл КС (P1-2): живая точка выравнивается на дату последней свечи ТФ", () => {
  const mkPoint = (date: string): KsCyclePoint => ({
    date, phase: "easing_working", direction: "easing", score: 0.5, strength: 50,
    confirmCount: 2, availableStages: 3, inOrder: true, warmupMa200: false,
    isLiveBar: true, divergences: [],
    stages: {
      zcyc: { key: "zcyc", order: 1, obsDate: date, lagDays: 0, rawValue: 1, ma200: 1, levelDev: 0, levelEasing: 0, levelDir: 1, slope20: 1, thresholdEnter: 1, confirmedDir: 1, vote: 1, stageScore: 1, phase: "confirmed_trend", isTurn: false, isEarlyBeforeMa200: false, decelerating: false },
      ksExpect: { key: "ksExpect", order: 2, obsDate: date, lagDays: 0, rawValue: 1, ma200: 1, levelDev: 0, levelEasing: 0, levelDir: 1, slope20: 1, thresholdEnter: 1, confirmedDir: 1, vote: 1, stageScore: 1, phase: "confirmed_trend", isTurn: false, isEarlyBeforeMa200: false, decelerating: false },
      rgbi: { key: "rgbi", order: 3, obsDate: "2026-12-25", lagDays: 0, rawValue: 100, ma200: 100, levelDev: 1, levelEasing: 1, levelDir: 1, slope20: 1, thresholdEnter: 1, confirmedDir: 1, vote: 1, stageScore: 1, phase: "confirmed_trend", isTurn: false, isEarlyBeforeMa200: false, decelerating: false },
    },
  });

  it("KC11b D/W/M/Y: time живого бара = time последней свечи (замена бара, дублей нет)", () => {
    // Конвенция дат баров — candles-aggregate.ts (bucketKey/mergeGroup): W-бар
    // датируется понедельником недели (первым торговым днём недели), M/Y — первым
    // ключом периода (1-е число месяца / 1 января); дата live-тика = реальный
    // торговый день. Точка заменяет последний бар, не вставляя новый.
    for (const [liveDate, lastBarDate] of [
      ["2026-12-25", "2026-12-25"], // D: live-тик в пятницу
      ["2026-12-25", "2026-12-21"], // W: live-тик в пятницу, W-бар = понедельник недели
      ["2026-12-31", "2026-12-01"], // M
      ["2026-12-31", "2026-01-01"], // Y
    ] as const) {
      const out = ksCycleLivePointForBar(mkPoint(liveDate), lastBarDate);
      expect(out!.date).toBe(lastBarDate);
      expect(out!.score).toBe(0.5);
      expect(out!.isLiveBar).toBe(true);
    }
  });

  it("live-дата раньше последнего отрисованного бара → точка отброшена (вставки нет)", () => {
    expect(ksCycleLivePointForBar(mkPoint("2026-12-24"), "2026-12-25")).toBeNull();
    expect(ksCycleLivePointForBar(null, "2026-12-25")).toBeNull();
    expect(ksCycleLivePointForBar(mkPoint("2026-12-25"), "")).toBeNull();
  });

  it("ksCyclePointAt: O(1) по индексу кроссхейра, fallback — последняя непустая", () => {
    const rows = [null, mkPoint("2026-12-18"), mkPoint("2026-12-25")];
    expect(ksCyclePointAt(rows, 2)?.date).toBe("2026-12-25");
    expect(ksCyclePointAt(rows, 0)?.date).toBe("2026-12-25");
    expect(ksCyclePointAt(null, 2)).toBeNull();
  });
});
