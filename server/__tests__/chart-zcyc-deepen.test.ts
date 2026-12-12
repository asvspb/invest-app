import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { deepenZcycHistory, zcycTargetStart } from "../chart-zcyc-deepen";

const ZCYC_TICKERS = ["RU01Y", "RU02Y", "RU03Y", "RU05Y", "RU10Y"];

/** Таблица КБД с одним сроком и одной датой — формат как у ЦБ (дата dd.mm.yyyy). */
function zcycHtml(isoDate: string, value: string): string {
  const [yyyy, mm, dd] = isoDate.split("-");
  const date = `${dd}.${mm}.${yyyy}`;
  return `<table class="data spaced">
    <tr><th rowspan="2">Дата</th><th colspan="12">Срок до погашения, лет</th></tr>
    <tr><th>0,25</th><th>0,5</th><th>0,75</th><th>1</th><th>2</th><th>3</th>
        <th>5</th><th>7</th><th>10</th><th>15</th><th>20</th><th>30</th></tr>
    <tr><td>${date}</td><td>${value}</td><td>${value}</td><td>${value}</td><td>${value}</td>
        <td>${value}</td><td>${value}</td><td>${value}</td><td>${value}</td><td>${value}</td>
        <td>${value}</td><td>${value}</td><td>${value}</td></tr>
  </table>`;
}

/** Шапка КБД без строк данных — так ЦБ отвечает на диапазон без котировок. */
function zcycHtmlWithoutRows(): string {
  return `<table class="data spaced">
    <tr><th rowspan="2">Дата</th><th colspan="12">Срок до погашения, лет</th></tr>
    <tr><th>0,25</th><th>0,5</th><th>0,75</th><th>1</th><th>2</th><th>3</th>
        <th>5</th><th>7</th><th>10</th><th>15</th><th>20</th><th>30</th></tr>
  </table>`;
}

function seedFirstDate(db: Database.Database, date: string): void {
  const insert = db.prepare(
    "INSERT OR REPLACE INTO chart_candles_daily"
    + " (ticker, source, trade_date, open, high, low, close, volume) VALUES (?, 'cbr_zcyc', ?, 1, 1, 1, 1, NULL)",
  );
  for (const ticker of ZCYC_TICKERS) insert.run(ticker, date);
}

function firstDate(db: Database.Database): string | null {
  const row = db.prepare("SELECT MIN(trade_date) AS first FROM chart_candles_daily").get() as { first: string | null };
  return row.first;
}

describe("chart-zcyc-deepen: фоновое углубление истории КБД", () => {
  const realFetch = globalThis.fetch;
  let db: Database.Database;

  beforeEach(() => {
    vi.restoreAllMocks();
    db = new Database(":memory:");
    applyChartSchema(db);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    db.close();
  });

  it("догружает чанк до целевой границы и помечает историю полной", async () => {
    const now = new Date("2026-12-12T00:00:00Z");
    const target = zcycTargetStart(now);
    // Отправляемся от границы: цена между target и target+180 дней.
    const earliest = new Date(Date.parse(`${target}T00:00:00Z`) + 100 * 86_400_000)
      .toISOString().slice(0, 10);
    seedFirstDate(db, earliest);
    const requests: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requests.push(url);
      return new Response(zcycHtml(target, "16,00"), { status: 200 });
    }) as typeof fetch;

    const loaded = await deepenZcycHistory(db, 4, now);
    expect(loaded).toBe(1);
    // Запрос начинается ровно с целевой границы — не выходит за неё.
    // Дата в URL у ЦБ в формате dd.mm.yyyy.
    expect(requests).toHaveLength(1);
    const [yyyy, mm, dd] = target.split("-");
    expect(requests[0]).toContain(`UniDbQuery.From=${dd}.${mm}.${yyyy}`);
    expect(firstDate(db)).toBe(target);
    const meta = db.prepare("SELECT history_complete FROM chart_feed_meta WHERE ticker = 'RU10Y'").get() as
      { history_complete: number };
    expect(meta.history_complete).toBe(1);
  });

  it("пустой ответ ЦБ обрывает цикл — повторных запросов нет", async () => {
    const now = new Date("2026-12-12T00:00:00Z");
    const target = zcycTargetStart(now);
    const earliest = new Date(Date.parse(`${target}T00:00:00Z`) + 100 * 86_400_000)
      .toISOString().slice(0, 10);
    seedFirstDate(db, earliest);
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      // ЦБ отдал шапку, но ни одной строки данных.
      return new Response(zcycHtmlWithoutRows(), { status: 200 });
    }) as typeof fetch;

    const loaded = await deepenZcycHistory(db, 4, now);
    expect(loaded).toBe(0);
    expect(calls).toBe(1);
  });

  it("история уже глубже цели — запросов не делаем", async () => {
    const now = new Date("2026-12-12T00:00:00Z");
    seedFirstDate(db, "2015-01-01");
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response(zcycHtml("2014-01-01", "15,00"), { status: 200 });
    }) as typeof fetch;

    const loaded = await deepenZcycHistory(db, 4, now);
    expect(loaded).toBe(0);
    expect(calls).toBe(0);
  });
});
