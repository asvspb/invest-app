/**
 * @fileoverview Тесты чистого ядра календаря (кейсы C4, C8-семантика, C10, C11 ТЗ-2 §7)
 * и фильтров панели.
 */

import { describe, expect, it } from "vitest";
import {
  BADGE_WINDOW_LONG_DAYS, BADGE_WINDOW_SHORT_DAYS,
  daysBetween, filterCalendarEvents, isWithinPortfolioBadgeWindow,
  mergeAndNormalizeEvents, moscowTodayIso, prevBusinessDay, resolveQueryRange,
} from "../calendar-core";
import {
  buildLdvEventsForLots, buildMoexIndexReviewDates, buildRuTaxDeadlines,
} from "../calendar-tax-dates";
import type { CalendarEvent } from "../calendar-types";

const TODAY = "2027-02-07";

function event(patch: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "test:event",
    date: "2027-02-12",
    timeMsk: null,
    timezone: "Europe/Moscow",
    type: "cbr_rate",
    category: "dkp",
    importance: "high",
    status: "planned",
    unconfirmed: false,
    movedFromDate: null,
    title: "Заседание КС",
    details: null,
    tickers: [],
    sectors: [],
    impactRules: [],
    sourceKind: "cbr",
    sourceName: "ЦБ РФ",
    sourceUrl: null,
    forecast: null,
    actual: null,
    previous: null,
    ...patch,
  };
}

describe("moscowTodayIso / daysBetween (C11)", () => {
  it("today — YYYY-MM-DD; daysUntil: 5 для 2027-02-12 и 0 для сегодня", () => {
    expect(moscowTodayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(daysBetween(TODAY, "2027-02-12")).toBe(5);
    expect(daysBetween(TODAY, TODAY)).toBe(0);
    expect(daysBetween(TODAY, "2027-02-05")).toBe(-2);
  });
});

describe("prevBusinessDay (C4)", () => {
  it("понедельник 2027-07-19 без праздников → пятница 2027-07-16", () => {
    expect(prevBusinessDay("2027-07-19")).toBe("2027-07-16");
  });
  it("2027-05-04 с праздником 2027-05-03 и выходными → 2027-04-30", () => {
    expect(prevBusinessDay("2027-05-04", ["2027-05-03"])).toBe("2027-04-30");
  });
});

describe("mergeAndNormalizeEvents", () => {
  it("прошедшее плановое авто-событие ЦБ → done; unconfirmed остаётся planned", () => {
    const merged = mergeAndNormalizeEvents([
      event({ id: "a:past", date: "2027-02-01" }),
      event({ id: "a:unconf", date: "2027-02-01", unconfirmed: true, forecast: "6,5" }),
      event({ id: "a:future", date: "2027-02-12" }),
    ], [], TODAY);
    const byId = new Map(merged.map((e) => [e.id, e]));
    expect(byId.get("a:past")?.status).toBe("done");
    expect(byId.get("a:unconf")?.status).toBe("planned");
    expect(byId.get("a:future")?.status).toBe("planned");
    expect(byId.get("a:past")?.daysUntil).toBe(-6);
  });

  it("ручное событие авто-источника в прошлом не закрывается done", () => {
    const merged = mergeAndNormalizeEvents([], [
      event({ id: "manual:1", manualId: 1, date: "2027-02-01", sourceKind: "manual" }),
    ], TODAY);
    expect(merged[0]?.status).toBe("planned");
    expect(merged[0]?.manualId).toBe(1);
  });

  it("C8-семантика: override перекрывает статус/дату без дубля на исходной дате", () => {
    const auto = event({ id: "cbr:rate:2027-03-19", date: "2027-03-19" });
    const override = event({
      id: "cbr:rate:2027-03-19", manualId: 7, date: "2027-03-26",
      status: "moved", movedFromDate: "2027-03-19", details: "перенос",
    });
    const merged = mergeAndNormalizeEvents([auto], [override], TODAY);
    expect(merged).toHaveLength(1);
    const one = merged[0]!;
    expect(one.date).toBe("2027-03-26");
    expect(one.status).toBe("moved");
    expect(one.movedFromDate).toBe("2027-03-19");
    expect(one.manualId).toBe(7);
    expect(one.sourceKind).toBe("cbr");
    expect(one.title).toBe("Заседание КС");
    expect(one.daysUntil).toBe(daysBetween(TODAY, "2027-03-26"));
  });

  it("сортировка: date ASC → time NULLS LAST → importance", () => {
    const merged = mergeAndNormalizeEvents([
      event({ id: "b", date: "2027-02-12", timeMsk: "13:30" }),
      event({ id: "c", date: "2027-02-13", importance: "low", timeMsk: "10:00" }),
      event({ id: "a", date: "2027-02-12", timeMsk: null }),
      event({ id: "d", date: "2027-02-12", timeMsk: "13:30", importance: "med" }),
    ], [], TODAY);
    expect(merged.map((e) => e.id)).toEqual(["b", "d", "a", "c"]);
  });
});

describe("filterCalendarEvents / resolveQueryRange", () => {
  const events = [
    event({ id: "e1", date: "2027-02-08", type: "bond_coupon", category: "bonds", tickers: ["SBER"] }),
    event({ id: "e2", date: "2027-03-01", type: "cbr_rate", category: "dkp", tickers: [] }),
    event({ id: "e3", date: "2027-05-01", type: "dividend_ex", category: "dividends", tickers: ["SBER"], portfolioMatch: { lotCount: 1, accounts: ["BROKER"], secids: ["SBER"] } }),
    event({ id: "e4", date: "2027-02-09", type: "dividend_ex", category: "dividends", status: "cancelled" }),
    event({ id: "e5", date: "2027-02-01", type: "cbr_publication", category: "dkp" }),
  ];
  it("окно 30 дней от TODAY включает e1–e2, отбрасывает прошлое/дальнее/отменённое", () => {
    const out = filterCalendarEvents(events, { windowDays: 30 }, TODAY);
    expect(out.map((e) => e.id)).toEqual(["e1", "e2"]);
  });
  it("окно 30 дней → [TODAY, TODAY+30]", () => {
    expect(resolveQueryRange({ windowDays: 30 }, TODAY)).toEqual({ from: TODAY, to: "2027-03-09" });
  });
  it("фильтры category/ticker/onlyPortfolio/includeCancelled", () => {
    expect(filterCalendarEvents(events, { categories: ["dividends"] }, TODAY).map((e) => e.id))
      .toEqual(["e3"]);
    expect(filterCalendarEvents(events, { ticker: "sber" }, TODAY).map((e) => e.id))
      .toEqual(["e1", "e3"]);
    expect(filterCalendarEvents(events, { onlyPortfolio: true }, TODAY).map((e) => e.id))
      .toEqual(["e3"]);
    expect(filterCalendarEvents(events, { includePast: true }, TODAY).map((e) => e.id))
      .toEqual(["e1", "e2", "e3", "e5"]);
  });
});

describe("buildRuTaxDeadlines (C10)", () => {
  it("2027 → ровно 4 события 30.04 / 15.07 / 01.12 / 31.12", () => {
    const out = buildRuTaxDeadlines(2027, TODAY);
    expect(out.map((e) => e.date)).toEqual(["2027-04-30", "2027-07-15", "2027-12-01", "2027-12-31"]);
    expect(out.every((e) => e.type === "tax_deadline" && e.category === "legislation")).toBe(true);
    const notify = out.find((e) => e.date === "2027-12-01")!;
    expect(notify.impactRules).toContain("deposit_tax");
  });
  it("прошедший год помечается done", () => {
    expect(buildRuTaxDeadlines(2026, TODAY)[0]?.status).toBe("done");
  });
});

describe("buildMoexIndexReviewDates", () => {
  it("4 квартальных ориентира, 3-я пятница, unconfirmed=true, категория moex (P1-3)", () => {
    const out = buildMoexIndexReviewDates(2027, TODAY);
    expect(out).toHaveLength(4);
    expect(out[0]?.date).toBe("2027-03-19"); // 3-я пятница марта 2027
    expect(out[3]?.date).toBe("2027-12-17");
    expect(out.every((e) => e.unconfirmed && e.type === "moex_index_review")).toBe(true);
    expect(out.every((e) => e.category === "moex" && e.sourceKind === "moex_iss")).toBe(true);
    expect(out.every((e) => e.status === "planned" && e.tickers.includes("IMOEX"))).toBe(true);
  });
  it("прошедший год остаётся planned (ориентир не «состоялся»)", () => {
    expect(buildMoexIndexReviewDates(2026, TODAY)[0]?.status).toBe("planned");
  });
});

describe("buildLdvEventsForLots", () => {
  it("только BROKER, buy_date+3y, прошедшие отбрасываются", () => {
    const out = buildLdvEventsForLots([
      { secid: "SBER", account_type: "BROKER", buy_date: "2024-03-15" },
      { secid: "SU26238RMFS4", account_type: "IIS3", buy_date: "2024-03-15" },
      { secid: "GAZP", account_type: "BROKER", buy_date: "2020-01-10" },
      { secid: "OZON", account_type: "BROKER", buy_date: "invalid" },
    ], TODAY);
    expect(out).toHaveLength(1);
    expect(out[0]?.date).toBe("2027-03-15");
    expect(out[0]?.sourceKind).toBe("portfolio");
    expect(out[0]?.tickers).toEqual(["SBER"]);
  });
});

describe("бейдж-окна портфеля (§9 п.3)", () => {
  it("оферта/погашение ≤ 60, купон/див/ЛДВ ≤ 30", () => {
    expect(BADGE_WINDOW_LONG_DAYS).toBe(60);
    expect(BADGE_WINDOW_SHORT_DAYS).toBe(30);
    expect(isWithinPortfolioBadgeWindow("bond_offer", 45)).toBe(true);
    expect(isWithinPortfolioBadgeWindow("bond_maturity", 55)).toBe(true);
    expect(isWithinPortfolioBadgeWindow("bond_coupon", 45)).toBe(false);
    expect(isWithinPortfolioBadgeWindow("bond_coupon", 12)).toBe(true);
    expect(isWithinPortfolioBadgeWindow("dividend_ex", 30)).toBe(true);
    expect(isWithinPortfolioBadgeWindow("ldv_date", 31)).toBe(false);
    expect(isWithinPortfolioBadgeWindow("bond_offer", -1)).toBe(false);
  });
});
