/**
 * @fileoverview Тесты парсеров календаря (кейсы C1–C6 ТЗ-2 §7) — чистые функции
 * без сети; защита кеша от пустых/ошибочных ответов (§5).
 */

import { describe, expect, it } from "vitest";
import { parseCbrCalendarHtml } from "../calendar-cbr";
import { parseIssBondizationEvents, parseIssCalendarDailytable, parseIssFortsExpirations } from "../calendar-iss";
import { parseDohodCalendarDividends } from "../calendar-dividends";
import { readSyncCache, saveSyncCache, markSyncError } from "../calendar-store";
import Database from "better-sqlite3";
import { applyCalendarSchema } from "../calendar-schema";

const YEAR = 2027;
const RATE_DATES = ["12.02", "19.03", "30.04", "11.06", "30.07", "10.09", "22.10", "17.12"];
const PUB_DATES = ["25.02", "25.03", "14.05", "25.06", "13.08", "24.09", "05.11", "29.12"];

function cbrFixture(): string {
  const day = (ddmm: string, title: string, important: boolean): string => `
    <div class="main-events_day">
      <div class="date">${ddmm}</div>
      <div class="info"><div class="title">${title}</div>${important ? '<div class="icon-important"></div>' : ""}</div>
    </div>`;
  const rateTitle = "Заседание Совета директоров Банка России по денежно-кредитной политике";
  const pubTitle = "Публикация «Резюме к ключевым решениям по ДКП»";
  const days = [
    ...RATE_DATES.map((d, i) => day(d, rateTitle, i % 2 === 0)),
    ...PUB_DATES.map((d) => day(d, pubTitle, false)),
  ];
  return `<html><div class="calendar-main-events">${days.join("")}</div></html>`;
}

describe("parseCbrCalendarHtml (C1)", () => {
  it("2027 → 16 событий: 8 cbr_rate (13:30 МСК, 4 опорных high) + 8 cbr_publication", () => {
    const events = parseCbrCalendarHtml(cbrFixture(), YEAR);
    expect(events).toHaveLength(16);
    const rates = events.filter((e) => e.type === "cbr_rate");
    const pubs = events.filter((e) => e.type === "cbr_publication");
    expect(rates).toHaveLength(8);
    expect(pubs).toHaveLength(8);
    expect(rates.every((e) => e.timeMsk === "13:30")).toBe(true);
    expect(rates.filter((e) => e.importance === "high")).toHaveLength(4);
    expect(rates[0]?.date).toBe("2027-02-12");
    expect(rates[7]?.date).toBe("2027-12-17");
    expect(pubs[0]?.date).toBe("2027-02-25");
    expect(pubs[7]?.date).toBe("2027-12-29");
    expect(events.every((e) => e.category === "dkp" && e.sourceKind === "cbr")).toBe(true);
    expect(events[0]?.id).toBe("cbr:rate:2027-02-12");
  });
});

describe("parseCbrCalendarHtml (C2)", () => {
  it("captcha/чужая вёрстка/0 событий → Error (кеш не перезаписывается)", () => {
    expect(() => parseCbrCalendarHtml("<html>captcha</html>", YEAR)).toThrow(/guard marker/);
    expect(() => parseCbrCalendarHtml("<html>calendar-main-events</html>", YEAR)).toThrow(/0 events/);
  });
});

function issJson(tables: Record<string, { columns: string[]; data: unknown[][] }>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(tables)) as Record<string, unknown>;
}

describe("parseIssBondizationEvents (C3)", () => {
  const secid = "RU000A107RZ0";
  const json = issJson({
    coupons: {
      columns: ["coupondate", "recorddate", "value", "valueprc", "value_rub"],
      data: [
        ["2025-08-05", "2025-08-04", 12.5, 12.5, 62.28],
        ["2026-02-05", "2026-02-04", null, null, null],
      ],
    },
    amortizations: {
      columns: ["amortdate", "value", "value_rub", "data_source"],
      data: [["2030-02-06", 1000, 1000, "maturity"]],
    },
    offers: {
      columns: ["offerdate", "offerdatestart", "offerdateend", "price", "offertype"],
      data: [
        ["2025-02-05", "2025-01-20", "2025-02-04", 100, "put"],
        ["2026-02-03", "2026-01-19", "2026-02-02", 100, "put"],
      ],
    },
  });
  const events = () => parseIssBondizationEvents(secid, json);

  it("купоны с recordDate, погашение из data_source=maturity, 2 оферты", () => {
    const eventsAll = events();
    const coupons = eventsAll.filter((e) => e.type === "bond_coupon");
    const maturity = eventsAll.filter((e) => e.type === "bond_maturity");
    const offers = eventsAll.filter((e) => e.type === "bond_offer");
    expect(coupons).toHaveLength(2);
    expect(coupons[0]?.recordDate).toBe("2025-08-04");
    expect(coupons[0]?.forecast).toBe("62.28 RUB");
    expect(maturity).toHaveLength(1);
    expect(maturity[0]?.date).toBe("2030-02-06");
    expect(maturity[0]?.importance).toBe("high");
    expect(offers.map((e) => e.date)).toEqual(["2025-02-05", "2026-02-03"]);
    expect(eventsAll.every((e) => e.tickers.includes(secid))).toBe(true);
    expect(eventsAll.every((e) => e.id.startsWith(`bond:${secid}:`))).toBe(true);
  });
  it("купон с value: null → unconfirmed: true, forecast: null", () => {
    const floating = events().find((e) => e.date === "2026-02-05");
    expect(floating?.unconfirmed).toBe(true);
    expect(floating?.forecast).toBeNull();
  });
});

describe("parseIssCalendarDailytable", () => {
  it("is_work_day=0 → moex_holiday; короткая сессия по stop_time < 19:00", () => {
    const json = issJson({
      dailytable: {
        columns: ["date", "is_work_day", "start_time", "stop_time"],
        data: [
          ["2027-01-04", 0, "", ""],
          ["2027-06-11", 1, "10:00", "14:00"],
          ["2027-06-14", 1, "10:00", "19:00"],
        ],
      },
    });
    const events = parseIssCalendarDailytable(json);
    expect(events).toHaveLength(2);
    expect(events[0]?.type).toBe("moex_holiday");
    expect(events[0]?.title).toContain("Нерабочий день");
    expect(events[1]?.title).toContain("Короткая сессия");
  });
});

describe("parseIssFortsExpirations (C6)", () => {
  it("вечные отброшены; MXH7+MMH7 одной даты → 1 событие с tickers ['IMOEX']", () => {
    const json = issJson({
      securities: {
        columns: ["SECID", "SHORTNAME", "LASTTRADEDATE", "ASSETCODE"],
        data: [
          ["MXH7", "Фьюч M X-6.27", "2027-03-18", "MIX"],
          ["MMH7", "Фьюч MiniMOEX", "2027-03-18", "MXI"],
          ["GLDRUBF", "Фьюч GOLD", "2100-01-01", "GOLD"],
          ["RTSH7", "Фьюч RTS", "2027-06-17", "RTS"],
          ["SIVH7", "Фьюч USD", "2027-03-18", "Si"],
        ],
      },
    });
    const events = parseIssFortsExpirations(json);
    expect(events.map((e) => e.id)).toEqual(["moex:exp:2027-03-18", "moex:exp:2027-06-17"]);
    const march = events[0]!;
    expect(march.tickers).toEqual(["IMOEX", "USDRUB"]);
    expect(march.type).toBe("moex_expiration");
    expect(events[1]?.tickers).toEqual(["RTSI"]);
  });
});

describe("parseDohodCalendarDividends (C5)", () => {
  const secid = "SBER";
  const html = `<html><h2>Все выплаты</h2><table>
    <tr><td>Дата объявления</td><td>Дата закрытия реестра</td><td>Год</td><td>Дивиденд</td></tr>
    <tr><td>15.05.2027</td><td>20.07.2027 (прогноз)</td><td>2027</td><td>45.2 ₽</td></tr>
    <tr><td>15.05.2026</td><td>20.07.2026</td><td>2026</td><td>37.64 ₽</td></tr>
  </table></html>`;

  it("прогноз 2027: unconfirmed=true, forecast='45.2 RUB', ex=T−1 реестра", () => {
    const events = parseDohodCalendarDividends(html, secid, []);
    const forecast = events.find((e) => e.recordDate === "2027-07-20");
    expect(forecast).toBeDefined();
    expect(forecast?.unconfirmed).toBe(true);
    expect(forecast?.forecast).toBe("45.2 RUB");
    expect(forecast?.date).toBe("2027-07-19");
    expect(forecast?.type).toBe("dividend_ex");
    expect(forecast?.details).toContain("T−1 от реестра 20.07.2027");
    expect(forecast?.details).toContain("45.2");
    expect(forecast?.id).toBe(`div:${secid}:ex:2027-07-19`);
  });
  it("подтверждённый 2026: unconfirmed=false, actual='37.64 RUB'", () => {
    const events = parseDohodCalendarDividends(html, secid, []);
    const confirmed = events.find((e) => e.recordDate === "2026-07-20");
    expect(confirmed?.unconfirmed).toBe(false);
    expect(confirmed?.actual).toBe("37.64 RUB");
    expect(confirmed?.date).toBe("2026-07-17");
  });
  it("guard: нет таблицы «Все выплаты» → Error", () => {
    expect(() => parseDohodCalendarDividends("<html>nothing</html>", secid, [])).toThrow(/guard marker/);
  });
  it("T−1 c праздником: реестр 2027-05-04 → ex 2027-04-30", () => {
    const htmlMay = html.replace("20.07.2027 (прогноз)", "04.05.2027 (прогноз)").replace("45.2", "5");
    const events = parseDohodCalendarDividends(htmlMay, secid, ["2027-05-03"]);
    expect(events[0]?.date).toBe("2027-04-30");
  });
});

describe("calendar_sync_cache: валидный кеш не портится (§5)", () => {
  const db = new Database(":memory:");
  applyCalendarSchema(db);
  const valid = parseIssFortsExpirations(issJson({
    securities: {
      columns: ["SECID", "SHORTNAME", "LASTTRADEDATE", "ASSETCODE"],
      data: [["MXH7", "Фьюч M", "2027-03-18", "MIX"]],
    },
  }));
  it("saveSyncCache пишет валидные события; пустые НЕ перезаписывают", () => {
    expect(saveSyncCache(db, "cbr:cal_mp", valid)).toBe(true);
    expect(readSyncCache(db, "cbr:cal_mp")?.events).toHaveLength(1);
    expect(saveSyncCache(db, "cbr:cal_mp", [])).toBe(false);
    expect(readSyncCache(db, "cbr:cal_mp")?.events).toHaveLength(1);
  });
  it("markSyncError фиксирует last_error, payload остаётся; свежая запись имеет fetched_at", () => {
    markSyncError(db, "cbr:cal_mp", "guard marker missing");
    const snapshot = readSyncCache(db, "cbr:cal_mp")!;
    expect(snapshot.events).toHaveLength(1);
    expect(snapshot.lastError).toBe("guard marker missing");
    expect(snapshot.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
