import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import {
  attachFxRates, ensureCbrFxHistorySchema, loadCbrFxHistory, parseCbrDynamicXml,
  resetCbrFxCaches, type CbrFxFetcher,
} from "../cbr-fx-history";
import type { BondHistoryPoint } from "../../src/shared/bond-history";

function record(dd: string, mm: string, yyyy: string, nominal: string, value: string): string {
  return `<Record Date="${dd}.${mm}.${yyyy}" Id="R01235"><Nominal>${nominal}</Nominal><Value>${value}</Value></Record>`;
}

function xml(...records: string[]): string {
  return `<Valute ID="R01235"><ValCurs>${records.join("")}</ValCurs></Valute>`;
}

// neededFrom = 17.11.2026 (выходной/праздник без записи) → первая запись ЦБ 19.11 ≤ fromDate 01.12.
const MAIN_XML = xml(
  record("19", "11", "2026", "1", "82,0000"),
  record("17", "12", "2026", "1", "83,2900"),
  record("16", "12", "2026", "10", "832,9000"),
  record("15", "12", "2026", "100", "8329,0000"),
);
const BACKFILL_XML = xml(record("20", "09", "2026", "1", "80,0000"), record("17", "12", "2026", "1", "83,2900"));
const FORWARD_XML = xml(record("18", "12", "2026", "1", "84,0000"));

function fakeFetch(body: string, log: string[], status = 200): CbrFxFetcher {
  return async (url) => {
    log.push(url);
    return new Response(body, { status });
  };
}

const NOW = Date.parse("2026-12-18T09:00:00Z");
const NOW_PLUS_DAY = Date.parse("2026-12-19T09:00:00Z");

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  ensureCbrFxHistorySchema(db);
  resetCbrFxCaches();
});

describe("cbr-fx-history: парсер XML_dynamic", () => {
  it("1. Nominal 1/10/100 → rate = Value/Nominal; сортировка по дате", () => {
    const rows = parseCbrDynamicXml(MAIN_XML);
    expect(rows.map((r) => r.rateDate)).toEqual(["2026-11-19", "2026-12-15", "2026-12-16", "2026-12-17"]);
    expect(rows[1]?.rate).toBeCloseTo(83.29, 6);
    expect(rows[1]?.rate).toBeCloseTo(83.29, 6);
    expect(rows[2]?.rate).toBeCloseTo(83.29, 6);
  });

  it("2. Мусорные записи и дубли дат пропускаются", () => {
    const rows = parseCbrDynamicXml(xml(
      record("17", "12", "2026", "1", "83,29"),
      record("17", "12", "2026", "1", "99,00"),
      record("32", "13", "2026", "1", "83,29"),
      record("16", "12", "2026", "0", "83,29"),
      record("15", "12", "2026", "1", "oops"),
    ));
    expect(rows).toEqual([{ rateDate: "2026-12-17", rate: 83.29 }]);
  });
});

describe("cbr-fx-history: SQLite-кеш", () => {
  it("3. Первый прогрев: запрос XML_dynamic, запись строк; повтор — без сети (даже если minDate > neededFrom)", async () => {
    const log: string[] = [];
    const rows = await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch(MAIN_XML, log), () => NOW);
    expect(log).toHaveLength(1);
    expect(log[0]).toContain("date_req1=17/11/2026");
    expect(log[0]).toContain("date_req2=18/12/2026");
    expect(log[0]).toContain("VAL_NM_RQ=R01235");
    expect(rows.map((r) => r.rateDate)).toEqual(["2026-11-19", "2026-12-15", "2026-12-16", "2026-12-17"]);
    expect(rows[1]?.rate).toBeCloseTo(83.29, 6);

    const again = await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch(MAIN_XML, log), () => NOW);
    expect(log).toHaveLength(1);
    expect(again).toHaveLength(4);
  });

  it("4. Бэкфилл назад: запрошенная дата раньше minDate → догруз с neededFrom", async () => {
    const log: string[] = [];
    await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch(MAIN_XML, log), () => NOW);
    const rows = await loadCbrFxHistory(db, "USD", "2026-10-01", false, fakeFetch(BACKFILL_XML, log), () => NOW);
    expect(log).toHaveLength(2);
    expect(log[1]).toContain("date_req1=17/09/2026");
    expect(rows[0]?.rateDate).toBe("2026-09-20");
    expect(rows).toHaveLength(5);
  });

  it("5. Инкремент вперёд после TTL: from = maxDate+1, новые строки дописываются", async () => {
    const log: string[] = [];
    await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch(MAIN_XML, log), () => NOW);
    const rows = await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch(FORWARD_XML, log), () => NOW_PLUS_DAY);
    expect(log).toHaveLength(2);
    expect(log[1]).toContain("date_req1=18/12/2026");
    expect(log[1]).toContain("date_req2=19/12/2026");
    expect(rows.map((r) => r.rateDate)).toEqual(["2026-11-19", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
  });

  it("6. Ошибка сети/HTTP: с кешем → кеш, без кеша → []", async () => {
    const log: string[] = [];
    const empty = await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch("down", log, 500), () => NOW);
    expect(empty).toEqual([]);
    await loadCbrFxHistory(db, "USD", "2026-12-01", false, fakeFetch(MAIN_XML, log), () => NOW);
    const cached = await loadCbrFxHistory(db, "USD", "2026-12-01", true, fakeFetch("down", log, 500), () => NOW);
    expect(cached).toHaveLength(4);
  });

  it("7. Неизвестная валюта → [] без запроса", async () => {
    const log: string[] = [];
    const rows = await loadCbrFxHistory(db, "XXX", "2026-12-01", false, fakeFetch(MAIN_XML, log), () => NOW);
    expect(rows).toEqual([]);
    expect(log).toHaveLength(0);
  });
});

describe("cbr-fx-history: attachFxRates", () => {
  const point = (date: string): BondHistoryPoint => ({
    date, open: 90, high: 91, low: 89, close: 90, faceValue: 1000, faceUnit: "USD",
    ytm: null, volume: null, valueRub: null,
  });
  const fx = (rateDate: string, rate: number) => ({ currency: "USD", rateDate, rate });

  it("8. Точная дата / лаг ≤ 14 дней; лаг > 14 и дата до первого курса → null", () => {
    const points = [
      point("2026-12-14"), point("2026-12-15"), point("2026-12-16"), point("2026-12-17"),
      point("2026-12-31"), point("2027-01-01"),
    ];
    const result = attachFxRates(points, [fx("2026-12-15", 83), fx("2026-12-17", 85)]);
    expect(result.map((p) => p.fxRate)).toEqual([null, 83, 83, 85, 85, null]);
  });

  it("9. Пустой список курсов → все fxRate=null", () => {
    const result = attachFxRates([point("2026-12-15")], []);
    expect(result).toHaveLength(1);
    expect(result[0]?.fxRate).toBeNull();
  });
});
