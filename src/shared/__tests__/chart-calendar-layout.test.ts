/**
 * @fileoverview Юнит-тесты чистого ядра календарных чипов (ТЗ-UX §4, кейсы CU1–CU7):
 * раскладка layoutCalendarChips, отсев закадровых X, стек снизу вверх, кламп конца
 * месяца в calendarFromDateIso, санитайзер historyMonths.
 */
import { describe, expect, it } from "vitest";
import {
  CHIP_HEIGHT, CHIP_BOTTOM_MARGIN, CHIP_GAP_Y, layoutCalendarChips,
  MAX_STACK_ROWS, type ChipLayoutInput,
} from "../chart-calendar-layout";
import {
  calendarFromDateIso, DEFAULT_CALENDAR_HISTORY_MONTHS, MAX_CALENDAR_HISTORY_MONTHS,
  MIN_CALENDAR_HISTORY_MONTHS, sanitizeChartCalendar,
} from "../chart-settings-calendar";

const PANE_WIDTH = 800;
const PANE_HEIGHT = 400;

function chip(id: string, x: number, width = 60, priority = 0): ChipLayoutInput {
  return { id, x, width, label: id, color: "#000", priority };
}

/** y нижнего ряда при paneHeight 400. */
const BOTTOM_Y = PANE_HEIGHT - CHIP_BOTTOM_MARGIN - CHIP_HEIGHT; // 382

describe("layoutCalendarChips — CU1: закадровые события отбрасываются", () => {
  it("x < 0, x = -1 и x > paneWidth не дают ни одного чипа", () => {
    const placed = layoutCalendarChips(
      [chip("a", -120), chip("b", -1), chip("c", PANE_WIDTH + 5)],
      PANE_WIDTH, PANE_HEIGHT,
    );
    expect(placed).toHaveLength(0);
  });

  it("границы окна [0, paneWidth] допустимы и не клиппятся к краям", () => {
    const placed = layoutCalendarChips([chip("a", 0), chip("b", PANE_WIDTH)], PANE_WIDTH, PANE_HEIGHT);
    expect(placed).toHaveLength(2);
    expect(placed[0]?.lineX).toBe(0);
    expect(placed[1]?.lineX).toBe(PANE_WIDTH);
    for (const p of placed) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x + p.width).toBeLessThan(PANE_WIDTH);
    }
  });
});

describe("layoutCalendarChips — CU2: одиночный чип у нижней границы pane 0", () => {
  it("row = 0, x = 270, y = 382", () => {
    const placed = layoutCalendarChips([chip("a", 300, 60)], PANE_WIDTH, PANE_HEIGHT);
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({ row: 0, x: 270, y: 382, lineX: 300, width: 60, height: CHIP_HEIGHT });
    expect(placed[0]?.y).toBe(BOTTOM_Y);
    expect(placed[0]?.y).not.toBe(0);
  });
});

describe("layoutCalendarChips — CU3: близкие чипы стекаются снизу вверх", () => {
  it("3 пересекающихся прямоугольника → ряды 0/1/2, y = 382/366/350", () => {
    const placed = layoutCalendarChips(
      [chip("a", 200), chip("b", 225), chip("c", 240)],
      PANE_WIDTH, PANE_HEIGHT,
    );
    expect(placed.map((p) => p.row)).toEqual([0, 1, 2]);
    expect(placed.map((p) => p.y)).toEqual([
      PANE_HEIGHT - CHIP_BOTTOM_MARGIN - CHIP_HEIGHT,
      PANE_HEIGHT - CHIP_BOTTOM_MARGIN - 2 * CHIP_HEIGHT - CHIP_GAP_Y,
      PANE_HEIGHT - CHIP_BOTTOM_MARGIN - 3 * CHIP_HEIGHT - 2 * CHIP_GAP_Y,
    ]);
    expect(placed.map((p) => p.y)).toEqual([382, 366, 350]);
    // Ни одна пара прямоугольников в одном ряду не пересекается с учётом CHIP_GAP_X.
    for (const a of placed) {
      for (const b of placed) {
        if (a.row !== b.row || a.id >= b.id) continue;
        expect(Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)).toBeLessThanOrEqual(0);
      }
    }
  });
});

describe("layoutCalendarChips — CU4: непересекающиеся чипы делят нижний ряд", () => {
  it("оба в row = 0 при y = 382", () => {
    const placed = layoutCalendarChips([chip("a", 100, 50), chip("b", 200, 50)], PANE_WIDTH, PANE_HEIGHT);
    expect(placed).toHaveLength(2);
    expect(placed.every((p) => p.row === 0 && p.y === 382)).toBe(true);
  });
});

describe("layoutCalendarChips — CU5: потолок MAX_STACK_ROWS и приоритет high > med > low", () => {
  it("6 чипов в одной точке → ровно 4 размещено: high и med; low вытеснены", () => {
    const items = [
      chip("low-1", 300, 60, 2), chip("low-2", 300, 60, 2),
      chip("med-1", 300, 60, 1), chip("med-2", 300, 60, 1),
      chip("high-1", 300, 60, 0), chip("high-2", 300, 60, 0),
    ];
    const placed = layoutCalendarChips(items, PANE_WIDTH, PANE_HEIGHT);
    expect(placed).toHaveLength(MAX_STACK_ROWS);
    const ids = new Set(placed.map((p) => p.id));
    expect(ids.has("high-1")).toBe(true);
    expect(ids.has("high-2")).toBe(true);
    expect(ids.has("med-1")).toBe(true);
    expect(ids.has("med-2")).toBe(true);
    expect(ids.has("low-1")).toBe(false);
    expect(ids.has("low-2")).toBe(false);
    expect([...new Set(placed.map((p) => p.row))].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe("layoutCalendarChips — деградации", () => {
  it("нулевой/отрицательный pane → пустой массив", () => {
    expect(layoutCalendarChips([chip("a", 10)], 0, PANE_HEIGHT)).toEqual([]);
    expect(layoutCalendarChips([chip("a", 10)], PANE_WIDTH, 0)).toEqual([]);
  });

  it("экстремально низкий pane: y < 0 → чип пропущен без ошибок", () => {
    const placed = layoutCalendarChips([chip("a", 300)], PANE_WIDTH, CHIP_HEIGHT);
    expect(placed).toHaveLength(0);
  });

  it("NaN-координата отброшена", () => {
    expect(layoutCalendarChips([chip("a", Number.NaN)], PANE_WIDTH, PANE_HEIGHT)).toHaveLength(0);
  });
});

describe("calendarFromDateIso — CU6: кламп конца месяца", () => {
  it("2027-03-31 − 1 мес → 2027-02-28 (не 2027-03-03)", () => {
    expect(calendarFromDateIso("2027-03-31", 1)).toBe("2027-02-28");
  });

  it("2024-03-31 − 1 мес → 2024-02-29 (високосный)", () => {
    expect(calendarFromDateIso("2024-03-31", 1)).toBe("2024-02-29");
  });

  it("2027-01-02 − 12 мес → 2026-01-02", () => {
    expect(calendarFromDateIso("2027-01-02", 12)).toBe("2026-01-02");
  });

  it("месяцы клампятся в [1, 60] и округляются", () => {
    expect(calendarFromDateIso("2027-01-02", 0)).toBe(calendarFromDateIso("2027-01-02", MIN_CALENDAR_HISTORY_MONTHS));
    expect(calendarFromDateIso("2027-01-02", 120)).toBe(calendarFromDateIso("2027-01-02", MAX_CALENDAR_HISTORY_MONTHS));
    expect(calendarFromDateIso("2027-01-02", 18.4)).toBe(calendarFromDateIso("2027-01-02", 18));
  });
});

describe("sanitizeChartCalendar — CU7: historyMonths", () => {
  it("отсутствие → дефолт 12", () => {
    expect(sanitizeChartCalendar({}).historyMonths).toBe(DEFAULT_CALENDAR_HISTORY_MONTHS);
    expect(sanitizeChartCalendar({ enabled: true, showAll: true }).historyMonths).toBe(12);
  });

  it("0 → 1 (MIN), 120 → 60 (MAX)", () => {
    expect(sanitizeChartCalendar({ historyMonths: 0 }).historyMonths).toBe(MIN_CALENDAR_HISTORY_MONTHS);
    expect(sanitizeChartCalendar({ historyMonths: 120 }).historyMonths).toBe(MAX_CALENDAR_HISTORY_MONTHS);
  });

  it("18.4 → 18 (округление)", () => {
    expect(sanitizeChartCalendar({ historyMonths: 18.4 }).historyMonths).toBe(18);
  });

  it("булевы поля сохраняются; нечисловой historyMonths → дефолт", () => {
    const out = sanitizeChartCalendar({ enabled: false, showAll: true, historyMonths: "many" });
    expect(out).toEqual({ enabled: false, showAll: true, historyMonths: 12 });
  });
});
