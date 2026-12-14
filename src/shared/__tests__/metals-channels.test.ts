import { describe, expect, it } from "vitest";
import { compareMetalsChannels } from "@shared/metals-channels";

const base = {
  amount: 100_000,
  basePrice: 9_753.47,
  barsSpreadPercent: 6,
  omsSpreadPercent: 1.5,
  fundFeePercent: 0.5,
  exchangeFeePercent: 0.05,
};

describe("compareMetalsChannels — золото (без НДС)", () => {
  const r = compareMetalsChannels({ ...base, metal: "Au" });
  const bars = r.channels.find((c) => c.channel === "bars");
  const exch = r.channels.find((c) => c.channel === "exchange");

  it("слитки: спред 6% делится пополам, НДС нет", () => {
    expect(bars?.buyPrice).toBeCloseTo(10_046.07, 2);
    expect(bars?.sellPrice).toBeCloseTo(9_460.87, 2);
  });

  it("биржевой канал: комиссия 0.05% на сторону", () => {
    expect(exch?.buyPrice).toBeCloseTo(9_758.35, 2);
    expect(exch?.sellPrice).toBeCloseTo(9_748.59, 2);
    expect(exch?.costPercent).toBeCloseTo(0.1, 2);
  });

  it("break-even — рост рыночной цены, а не цена покупки", () => {
    expect(exch?.breakEvenPrice).toBeCloseTo(9_763.23, 2);
    expect(exch?.breakEvenGrowthPercent).toBeCloseTo(0.1, 1);
  });

  it("выгоднее биржа, экономия — разрыв с худшим каналом", () => {
    expect(r.better).toBe("exchange");
    expect(r.savingsRub).toBeCloseTo(5_725.29, 2);
  });
});

describe("compareMetalsChannels — НДС на слитки только у серебра", () => {
  const au = compareMetalsChannels({ ...base, metal: "Au" });
  const ag = compareMetalsChannels({ ...base, metal: "Ag" });
  const auBars = au.channels.find((c) => c.channel === "bars");
  const agBars = ag.channels.find((c) => c.channel === "bars");

  it("покупка слитков серебра дороже на НДС 20%", () => {
    expect(agBars?.buyPrice).toBeCloseTo(12_055.29, 2);
    expect((agBars?.buyPrice ?? 0) / (auBars?.buyPrice ?? 1)).toBeCloseTo(1.2, 4);
  });

  it("платина и палладий в слитках — без НДС, цены как у золота", () => {
    for (const metal of ["Pt", "Pd"]) {
      const bars = compareMetalsChannels({ ...base, metal }).channels.find(
        (c) => c.channel === "bars",
      );
      expect(bars?.buyPrice).toBeCloseTo(auBars?.buyPrice ?? 0, 6);
      expect(bars?.costPercent).toBeCloseTo(auBars?.costPercent ?? 0, 6);
    }
  });

  it("издержки слитков: Au/Pt/Pd ≈ 5,83 %, Ag ≈ 21,5 %", () => {
    expect(auBars?.costPercent).toBeCloseTo(5.83, 1);
    expect(agBars?.costPercent).toBeCloseTo(21.5, 1);
  });

  it("ОМС НДС не облагается — цены совпадают с золотом", () => {
    const auOms = au.channels.find((c) => c.channel === "oms");
    const agOms = ag.channels.find((c) => c.channel === "oms");
    expect(agOms?.buyPrice).toBeCloseTo(auOms?.buyPrice ?? 0, 6);
  });
});

describe("TD-39: санитизация compareMetalsChannels", () => {
  const allFinite = (r: ReturnType<typeof compareMetalsChannels>): void => {
    for (const ch of r.channels) for (const v of Object.values(ch)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    expect(Number.isFinite(r.savingsRub)).toBe(true);
  };
  it("amount = 0 → все 4 канала конечны (0), savingsRub 0", () => {
    const r = compareMetalsChannels({ ...base, amount: 0, metal: "Au" });
    allFinite(r);
    for (const ch of r.channels) {
      expect(ch.units).toBe(0);
      expect(ch.net).toBe(0);
      expect(ch.costPercent).toBe(0);
    }
    expect(r.savingsRub).toBe(0);
  });
  it("basePrice = 0 → все каналы конечны (0), savingsRub 0", () => {
    const r = compareMetalsChannels({ ...base, basePrice: 0, metal: "Au" });
    allFinite(r);
    for (const ch of r.channels) {
      expect(ch.units).toBe(0);
      expect(ch.breakEvenPrice).toBe(0);
      expect(ch.breakEvenGrowthPercent).toBe(0);
    }
    expect(r.savingsRub).toBe(0);
  });
  it("barsSpreadPercent = 200 → bars.sellPrice 0, безубыток 0, без Infinity", () => {
    const r = compareMetalsChannels({ ...base, metal: "Au", barsSpreadPercent: 200 });
    allFinite(r);
    const bars = r.channels.find((c) => c.channel === "bars")!;
    expect(bars.sellPrice).toBe(0);
    expect(bars.breakEvenPrice).toBe(0);
    expect(bars.breakEvenGrowthPercent).toBe(0);
  });
});
