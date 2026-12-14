import { describe, expect, it } from "vitest";
import {
  bucketEnd,
  projectTimeToX,
  projectFutureDate,
  snapDateToBars,
  type TimeScalePort,
} from "@shared/chart-drawings-projection";

const DAY_MS = 86_400_000;
const PX_PER_DAY = 10;

/** Шкала LWC: координата есть только у дат, присутствующих на шкале. */
function makeScale(dates: readonly string[]): TimeScalePort {
  const first = Date.parse(`${dates[0] as string}T00:00:00Z`);
  const onScale = new Set(dates);
  return {
    timeToCoordinate(time: string): number | null {
      if (!onScale.has(time)) return null;
      return ((Date.parse(`${time}T00:00:00Z`) - first) / DAY_MS) * PX_PER_DAY;
    },
  };
}

const DAILY = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"];
const WEEKLY = ["2026-01-05", "2026-01-12"];

describe("bucketEnd", () => {
  it("D — конец дня бара", () => {
    expect(bucketEnd("2026-01-05", "D")).toBe("2026-01-05");
  });

  it("W — конец недели бара (бар датирован понедельником ⇒ +6 дней)", () => {
    expect(bucketEnd("2026-01-05", "W")).toBe("2026-01-11");
    expect(bucketEnd("2026-12-28", "W")).toBe("2027-01-03");
  });

  it("M — конец месяца бара", () => {
    expect(bucketEnd("2026-12-01", "M")).toBe("2026-12-31");
    expect(bucketEnd("2026-02-01", "M")).toBe("2026-02-28");
    expect(bucketEnd("2024-02-01", "M")).toBe("2024-02-29");
  });

  it("Y — конец года бара", () => {
    expect(bucketEnd("2026-01-05", "Y")).toBe("2026-12-31");
    expect(bucketEnd("2024-05-05", "Y")).toBe("2024-12-31");
  });
});

describe("projectTimeToX", () => {
  it("дата точно равна бару ⇒ координата бара (0 px)", () => {
    const scale = makeScale(DAILY);
    expect(projectTimeToX("2026-01-07", DAILY, scale, "D")).toBe(20);
    expect(projectTimeToX("2026-01-05", DAILY, scale, "D")).toBe(0);
  });

  it("дата между барами ⇒ пиксельная интерполяция между соседями", () => {
    // Среда 07.01 между недельными барами 05.01 (x=0) и 12.01 (x=70): 2/7 недели.
    const scale = makeScale(WEEKLY);
    expect(projectTimeToX("2026-01-07", WEEKLY, scale, "W")).toBeCloseTo(20, 9);
  });

  it("нет накопленного дрейфа: середина интервала даёт ту же календарную позицию", () => {
    const weekly = makeScale(WEEKLY);
    const daily = makeScale(DAILY);
    const onWeek = projectTimeToX("2026-01-07", WEEKLY, weekly, "W");
    const onDay = projectTimeToX("2026-01-07", DAILY, daily, "D");
    expect(onWeek).toBeCloseTo(onDay ?? 0, 9);
  });

  it("дата внутри последнего бара (свежая котировка на M) ⇒ xLast, а не «вне диапазона»", () => {
    const bars = ["2026-12-01"];
    const scale = makeScale(bars);
    expect(projectTimeToX("2026-12-14", bars, scale, "M")).toBe(0);
    expect(projectTimeToX("2026-12-14", bars, scale, "Y")).toBe(0);
  });

  it("раньше первого бара ⇒ кламп к xFirst; позже конца бара ⇒ кламп к xLast", () => {
    const scale = makeScale(DAILY);
    expect(projectTimeToX("2025-12-01", DAILY, scale, "D")).toBe(0);
    expect(projectTimeToX("2030-01-01", DAILY, scale, "D")).toBe(30);
  });

  it("пустой ряд ⇒ null", () => {
    expect(projectTimeToX("2026-01-07", [], makeScale(DAILY), "D")).toBeNull();
  });
});

describe("snapDateToBars", () => {
  it("дата внутри диапазона остаётся как есть", () => {
    expect(snapDateToBars("2026-01-07", DAILY, "D")).toBe("2026-01-07");
  });

  it("дата раньше первого бара ⇒ первый бар; позже последнего ⇒ последний бар", () => {
    expect(snapDateToBars("2025-01-01", DAILY, "D")).toBe("2026-01-05");
    expect(snapDateToBars("2030-01-01", DAILY, "D")).toBe("2026-01-08");
  });

  it("дата внутри последнего бара (свежая котировка) — допустима", () => {
    expect(snapDateToBars("2026-12-14", ["2026-12-01"], "M")).toBe("2026-12-14");
  });

  it("нет даты или пустой ряд ⇒ null / последний бар", () => {
    expect(snapDateToBars(null, DAILY, "D")).toBe("2026-01-08");
    expect(snapDateToBars("2026-01-07", [], "D")).toBeNull();
  });
});

describe("projectFutureDate: проекция вправо", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  it("шаг берётся из последних двух баров", () => {
    expect(projectFutureDate("2026-12-11", "2026-12-10", 5, now)).toBe("2026-12-16");
    expect(projectFutureDate("2026-12-11", "2026-12-04", 2, now)).toBe("2026-12-25");
  });
  it("клип по горизонту 10 лет", () => {
    const far = projectFutureDate("2026-12-11", "2026-12-10", 100_000, now);
    expect(far).toBe("2036-12-11");
  });
  it("единственный бар в ряду — шаг 1 день", () => {
    expect(projectFutureDate("2026-12-11", null, 3, now)).toBe("2026-12-14");
  });
});
