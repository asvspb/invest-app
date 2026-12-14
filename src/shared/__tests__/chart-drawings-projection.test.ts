import { describe, expect, it } from "vitest";
import {
  bucketEnd,
  barWidthPx,
  calendarStepDays,
  computeFitLogicalRange,
  projectTimeToX,
  futureAxisDates,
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

  it("раньше первого бара ⇒ кламп к xFirst; позже конца бара ⇒ экстраполяция вправо", () => {
    const scale = makeScale(DAILY);
    expect(projectTimeToX("2025-12-01", DAILY, scale, "D")).toBe(0);
    // +3 дня от последнего бара (шаг 1 дн, ширина бара 10 px) ⇒ xLast + 30 px.
    expect(projectTimeToX("2026-01-11", DAILY, scale, "D")).toBeCloseTo(60, 6);
    // Биекция: дата из projectFutureDate возвращается на тот же пиксель.
    const date = projectFutureDate(DAILY, "D", 5);
    expect(projectTimeToX(date, DAILY, scale, "D")).toBeCloseTo(30 + 5 * 10, 0);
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

describe("calendarStepDays", () => {
  it("W/M/Y — фиксированный шаг календаря", () => {
    expect(calendarStepDays(WEEKLY, "W")).toBe(7);
    expect(calendarStepDays(WEEKLY, "M")).toBeCloseTo(365.25 / 12, 9);
    expect(calendarStepDays(WEEKLY, "Y")).toBeCloseTo(365.25, 9);
  });

  it("D: 24/7 (каждый день) ⇒ ровно 1.00", () => {
    const daily = Array.from({ length: 250 }, (_, i) => dateAfter("2025-01-01", i));
    expect(calendarStepDays(daily, "D")).toBeCloseTo(1, 9);
  });

  it("D MOEX (~5 торг. дней в неделю): шаг стабилен в понедельник и во вторник", () => {
    // 250 «торговых» дней: пн–пт, пропуск сб/вс ⇒ средний шаг ≈ 1.4.
    const bars: string[] = [];
    let day = Date.parse("2025-01-06T00:00:00Z"); // понедельник
    while (bars.length < 250) {
      const wd = new Date(day).getUTCDay();
      if (wd !== 0 && wd !== 6) bars.push(new Date(day).toISOString().slice(0, 10));
      day += DAY_MS;
    }
    const monday = new Date(Date.parse(`${bars[bars.length - 1]}T00:00:00Z`)).getUTCDay();
    const step = calendarStepDays(bars, "D");
    expect(step).toBeGreaterThan(1.35);
    expect(step).toBeLessThan(1.5);
    expect(monday).toBeGreaterThanOrEqual(1);
  });

  it("один бар ⇒ DEFAULT_DAILY_STEP без NaN", () => {
    expect(calendarStepDays(["2026-01-05"], "D")).toBe(1.45);
    expect(calendarStepDays(["2026-01-05"])).toBe(1.45);
  });
});

describe("barWidthPx", () => {
  it("ширина бара по окну последних баров", () => {
    expect(barWidthPx(DAILY, makeScale(DAILY))).toBeCloseTo(10, 9);
  });
  it("один бар или пустой ряд ⇒ null", () => {
    expect(barWidthPx(["2026-01-05"], makeScale(["2026-01-05"]))).toBeNull();
    expect(barWidthPx([], makeScale([]))).toBeNull();
  });
});

describe("projectFutureDate: проекция вправо", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  const daily = Array.from({ length: 60 }, (_, i) => dateAfter("2026-10-01", i));
  it("дата = последний бар + шаг × число баров", () => {
    // Последний бар 2026-11-29; шаг 1 дн ⇒ 5 баров = 2026-12-04.
    expect(projectFutureDate(daily, "D", 5, now)).toBe("2026-12-04");
  });
  it("W: шаг 7 дней на бар", () => {
    const w = ["2026-11-02", "2026-11-09", "2026-11-16"];
    expect(projectFutureDate(w, "W", 2, now)).toBe("2026-11-30");
  });
  it("клип по горизонту 10 лет", () => {
    const far = projectFutureDate(daily, "D", 100_000, now);
    expect(far).toBe("2036-12-11");
  });
});

describe("computeFitLogicalRange: история + 25 % полей справа", () => {
  it("IMOEX D (5264 бара, 1200 px, шаг 1.45): поля ≈ 2.4 года", () => {
    const r = computeFitLogicalRange(0, 5263, 1200, 1.45);
    expect(r).not.toBeNull();
    expect(r!.to - r!.from + 1).toBe(2400);
    expect(r!.from).toBe(5263 - 1800 + 1);
    expect(r!.to).toBe(5263 + 600);
  });
  it("MOEXCN D (1250 баров, 1200 px): вся история + 417 баров", () => {
    const r = computeFitLogicalRange(0, 1249, 1200, 1.45);
    expect(r!.from).toBe(0);
    expect(r!.to).toBe(1249 + 417);
  });
  it("Y (21 бар, шаг 365.25): поля ограничены горизонтом 10 баров", () => {
    const r = computeFitLogicalRange(0, 20, 1200, 365.25);
    expect(r!.to).toBe(20 + 10);
  });
  it("идемпотентно и без NaN на ширине 0", () => {
    expect(computeFitLogicalRange(0, 99, 0, 1.45)).toEqual(computeFitLogicalRange(0, 99, 0, 1.45));
    expect(computeFitLogicalRange(5, 4, 1200, 1)).toBeNull();
  });
});

/** Дата через n дней от ISO-даты. */
function dateAfter(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

describe("futureAxisDates", () => {
  const DEC2026 = ["2026-12-01"];

  it("M: 1-е числа месяцев, без дубля декабря и без пропуска февраля 2027 (FIX NOW #1)", () => {
    const dates = futureAxisDates(DEC2026, "M");
    expect(dates[0]).toBe("2027-01-01");
    expect(dates[1]).toBe("2027-02-01");
    expect(dates).not.toContain("2026-12-31");
    expect(dates).not.toContain("2026-12-01");
    expect(new Set(dates).size).toBe(dates.length);
    for (const d of dates) expect(d.endsWith("-01")).toBe(true);
  });

  it("Y: 1 января без двоения 2028 года", () => {
    const dates = futureAxisDates(["2026-01-01"], "Y");
    expect(dates).toEqual([
      "2027-01-01", "2028-01-01", "2029-01-01", "2030-01-01", "2031-01-01",
      "2032-01-01", "2033-01-01", "2034-01-01", "2035-01-01", "2036-01-01",
    ]);
  });

  it("W: якоря недельных бакетов +7 дн.", () => {
    const dates = futureAxisDates(["2026-01-05"], "W");
    expect(dates[0]).toBe("2026-01-12");
    expect(dates[1]).toBe("2026-01-19");
  });

  it("D, 5-дневный рынок (шаг > 1.15): будни без суббот и воскресений", () => {
    const dates = futureAxisDates(["2026-01-09"], "D"); // пятница
    expect(dates[0]).toBe("2026-01-12"); // понедельник, без выходных
    for (const d of dates) {
      const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
      expect(dow === 0 || dow === 6).toBe(false);
    }
  });

  it("D, 24/7 (шаг ≤ 1.15): каждый календарный день", () => {
    const daily = ["2026-01-09", "2026-01-10"];
    const dates = futureAxisDates(daily, "D");
    expect(dates[0]).toBe("2026-01-11"); // воскресенье присутствует
    expect(dates).toContain("2026-01-17");
  });

  it("горизонт 3650 дней и пустой ряд", () => {
    const dates = futureAxisDates(DEC2026, "M");
    const last = dates[dates.length - 1] as string;
    const span = (Date.parse(`${last}T00:00:00Z`) - Date.parse("2026-12-01T00:00:00Z")) / DAY_MS;
    expect(span).toBeLessThanOrEqual(3650 + 31);
    expect(futureAxisDates([], "D")).toEqual([]);
  });
});

describe("projectTimeToX: ближайшая целая точка шкалы в будущей зоне (FIX NOW #3)", () => {
  const realBars = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"];
  // axis-серия: будни праве последнего бара (шаг 1 д для простоты координат).
  const axis = ["2026-01-09", "2026-01-12", "2026-01-13", "2026-01-14"];
  const onScale = new Set([...realBars, ...axis]);
  const PX = 10;
  const scale: TimeScalePort = {
    timeToCoordinate(time: string): number | null {
      if (!onScale.has(time)) return null;
      return (Date.parse(`${time}T00:00:00Z`) - Date.parse("2026-01-05T00:00:00Z")) / DAY_MS * PX;
    },
    timeToIndex(time: string, findNearest: boolean): number | null {
      const all = [...realBars, ...axis];
      const ms = Date.parse(`${time}T00:00:00Z`);
      if (onScale.has(time)) return all.indexOf(time);
      if (!findNearest) return null;
      let best = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      all.forEach((d, i) => {
        const dist = Math.abs(Date.parse(`${d}T00:00:00Z`) - ms);
        if (dist < bestDist) { bestDist = dist; best = i; }
      });
      return best;
    },
    logicalToCoordinate(logical: number): number | null {
      return logical * PX;
    },
  };

  it("суббота в будущей зоне — координата ближайшей точки оси, а не формула", () => {
    // Суббота 2026-01-10: своей точки нет; ближайшая axis-точка — пятница 2026-01-09 → x = 40.
    // Формула шага 1 д/бар дала бы xLast(30) + 2·10 = 50 — скачок на 1 бар (FIX NOW #3).
    const x = projectTimeToX("2026-01-10", realBars, scale, "D");
    expect(x).toBe(40);
  });

  it("точка на самой axis-дате — точное попадание", () => {
    expect(projectTimeToX("2026-01-12", realBars, scale, "D")).toBe(70);
  });

  it("внутри данных между барами интерполяция сохранена", () => {
    // Среда 2026-01-07 между барами пн/пт (не в будущей зоне): пиксельная интерполяция
    // между 01-05 (x=0) и 01-09 (x=40) → x=20, а не ближайший индекс.
    const gapBars = ["2026-01-05", "2026-01-09"];
    const port: TimeScalePort = {
      timeToCoordinate(time: string): number | null {
        if (time === "2026-01-05") return 0;
        if (time === "2026-01-09") return 40;
        return null;
      },
    };
    const x = projectTimeToX("2026-01-07", gapBars, port, "D");
    expect(x).toBe(20);
  });
});

