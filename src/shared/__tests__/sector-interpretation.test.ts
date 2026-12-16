import { describe, expect, it } from "vitest";
import {
  buildSectorSynthesis, formatMarginLabel, formatRsTooltip, getThresholdZone,
  resolveTrendDirection, sectorEventWatchNext, sectorMarginWatchNext, sectorProWatchNext,
  sectorTrafficWatchNext,
} from "../sector-interpretation";
import { SECTOR_SYNTHESIS_MATRIX } from "../sector-interpretation-text";
import type { SectorProSignal } from "../sector-signals";

function pro(over: Partial<SectorProSignal> = {}): SectorProSignal {
  return {
    verdict: "neutral", verdictText: "Смешанные сигналы / ожидание", balancePct: 0,
    availableAxes: 4, supertrend: { dir: 1, level: 100, distPct: 1 }, squeeze: { active: false, bwRank: null },
    exhaustion: { active: false, reasons: [] }, topInsights: [], lastDate: "2026-12-15", ...over,
  };
}

describe("sector-interpretation: маржа", () => {
  it("formatMarginLabel — число кварталов, нули/NaN и null", () => {
    expect(formatMarginLabel("down", 2)).toBe("маржа ↓ 2 кв.");
    expect(formatMarginLabel("up", 3)).toBe("маржа ↑ 3 кв.");
    expect(formatMarginLabel("down", 0)).toBe("маржа ↓");
    expect(formatMarginLabel("flat", 0)).toBe("маржа →");
    expect(formatMarginLabel("down", -2)).toBe("маржа ↓");
    expect(formatMarginLabel("down", Number.NaN)).toBe("маржа ↓");
    expect(formatMarginLabel(null, 0)).toBe("—");
  });
});

describe("sector-interpretation: RS 6м", () => {
  it("положительный / отрицательный / нулевой RS расшифровывает базу 183 дня", () => {
    expect(formatRsTooltip(4.02)).toContain("относительная сила к IMOEX за 183 дня: +4.02 % = сектор опередил индекс за полгода; не изменение цены; база — ценовый IMOEX, без дивидендов");
    expect(formatRsTooltip(-3)).toContain("сектор отстал от индекса за полгода");
    expect(formatRsTooltip(0)).toContain("вровень с индексом");
  });
  it("null RS — прогрев истории по coverageDays", () => {
    expect(formatRsTooltip(null, 42)).toContain("накоплено 42/180 дн. истории");
  });
});

describe("sector-interpretation: пороговая зона", () => {
  it("MOEXEU-кейс: neutral при −60 % → «Флет ↔ Снижение»", () => {
    const zone = getThresholdZone(pro({ balancePct: -60, supertrend: { dir: -1, level: 1586, distPct: 3.95 } }));
    expect(zone).not.toBeNull();
    expect(zone!.pair).toBe("Флет ↔ Снижение");
    expect(zone!.tooltip).toContain("±20 п.п.");
  });
  it("границы: neutral ±50 и направленные ±75, уверенные тренды и caution — вне зоны", () => {
    expect(getThresholdZone(pro({ balancePct: -50 }))!.pair).toBe("Флет ↔ Снижение");
    expect(getThresholdZone(pro({ balancePct: 53 }))!.pair).toBe("Флет ↔ Рост");
    expect(getThresholdZone(pro({ verdict: "bearish", balancePct: -73 }))!.pair).toBe("Снижение ↔ Флет");
    expect(getThresholdZone(pro({ verdict: "bearish", balancePct: -80 }))).toBeNull();
    expect(getThresholdZone(pro({ verdict: "bearish", balancePct: -100 }))).toBeNull();
    expect(getThresholdZone(pro({ verdict: "bullish", balancePct: 60 }))!.pair).toBe("Рост ↔ Флет");
    expect(getThresholdZone(pro({ verdict: "bullish", balancePct: 80 }))).toBeNull();
    expect(getThresholdZone(pro({ verdict: "caution", balancePct: -50 }))).toBeNull();
    expect(getThresholdZone(null)).toBeNull();
  });
});

describe("sector-interpretation: направление тренда и синтез", () => {
  it("MOEXEU: neutral −60 % + Supertrend −1 → down", () => {
    expect(resolveTrendDirection(pro({ balancePct: -60, supertrend: { dir: -1, level: 1586, distPct: 3.95 } }))).toBe("down");
    expect(resolveTrendDirection(null)).toBe("flat");
    expect(resolveTrendDirection(pro({ verdict: "bullish" }))).toBe("up");
  });

  it("все 36 ячеек матрицы — непустые строки без NaN", () => {
    for (const rs of ["pos", "flat", "neg"] as const) {
      for (const trend of ["up", "flat", "down"] as const) {
        for (const margin of ["up", "flat", "down", "none"] as const) {
          const cell = SECTOR_SYNTHESIS_MATRIX[rs][trend][margin];
          expect(cell.length).toBeGreaterThan(5);
        }
      }
    }
  });

  it("эталон: RS+ / тренд↓ / маржа↓ — «полгода силы против рынка сменились локальным спадом; фундаментально слабеет»", () => {
    expect(buildSectorSynthesis({
      rs6m: 4.02, proSignal: pro({ verdict: "bearish", balancePct: -80, supertrend: { dir: -1, level: 1586, distPct: 3.95 } }),
      marginTrend: "down", marginStreak: 1, regulatoryFlag: false,
    })).toBe("полгода силы против рынка сменились локальным спадом; фундаментально слабеет");
  });

  it("эталон «восстановление после отставания» и «лидер по всем слоям»", () => {
    expect(buildSectorSynthesis({ rs6m: -6, proSignal: pro({ verdict: "bullish" }), marginTrend: "up", marginStreak: 1, regulatoryFlag: false }))
      .toContain("восстановление после отставания при растущей марже");
    expect(buildSectorSynthesis({ rs6m: 5, proSignal: pro({ verdict: "bullish" }), marginTrend: "up", marginStreak: 2, regulatoryFlag: false }))
      .toBe("лидер по всем слоям");
  });

  it("фолбэки: rs=null, proSignal=null, регуляторный хвост", () => {
    expect(buildSectorSynthesis({ rs6m: null, proSignal: null, marginTrend: null, marginStreak: null, regulatoryFlag: false }))
      .toBe("недостаточно истории для оценки слоёв; наблюдение по мере накопления данных");
    expect(buildSectorSynthesis({ rs6m: null, proSignal: pro({ verdict: "bullish" }), marginTrend: "up", marginStreak: 1, regulatoryFlag: false }))
      .toContain("история RS < 6 мес.; локальный тренд направлен вверх; маржа растёт");
    expect(buildSectorSynthesis({ rs6m: 2, proSignal: null, marginTrend: null, marginStreak: null, regulatoryFlag: false }))
      .toContain("дневной Pro-слой ещё прогревается");
    expect(buildSectorSynthesis({ rs6m: 5, proSignal: pro({ verdict: "bullish" }), marginTrend: "up", marginStreak: 2, regulatoryFlag: true }))
      .toContain(" · действует ручной регуляторный флаг");
  });
});

describe("sector-interpretation: что смотреть дальше", () => {
  it("маржа: спад <2 кв. предупреждает о жёлтом, ≥2 — о снятии триггера", () => {
    expect(sectorMarginWatchNext("down", 1)).toContain("жёлтый");
    expect(sectorMarginWatchNext("down", 2)).toContain("снимет триггер");
    expect(sectorMarginWatchNext(null, null)).toContain("не заполнена");
  });
  it("событие и светофор", () => {
    expect(sectorEventWatchNext(true)).toContain("Снять событие");
    expect(sectorTrafficWatchNext({ signal: { color: "green" }, coverageDays: 183, row: { regulatory_flag: 0 } })).toContain("удержание зелёного");
    expect(sectorTrafficWatchNext({ signal: { color: "yellow", provisional: true }, coverageDays: 42, row: { regulatory_flag: 0 } })).toContain("прогрев");
    expect(sectorTrafficWatchNext(null)).toContain("не попал в снапшот");
  });
  it("Pro: уровень Supertrend и прогрев", () => {
    expect(sectorProWatchNext(null)).toContain("прогревается");
    expect(sectorProWatchNext(pro({ supertrend: { dir: -1, level: 1586, distPct: 3.95 } }))).toContain("закрытие выше уровня Supertrend 1586");
  });
});
