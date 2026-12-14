import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { loadRuonia, parseRuoniaHtml } from "../ruonia";

/** Фрагмент реальной таблицы ЦБ: даты по убыванию, ставка с запятой, шапка и лишние колонки. */
const RUONIA_HTML = `<html><body><table class="data">
  <tr><th>Дата ставки</th><th>Ставка RUONIA, % годовых</th><th>Объем сделок</th></tr>
  <tr><td>11.12.2026</td><td class="right">14,17</td><td class="right">1 225,81</td><td class="right">101</td></tr>
  <tr><td>10.12.2026</td><td class="right">14,08</td><td class="right">970,82</td><td class="right">88</td></tr>
  <tr><td>09.12.2026</td><td class="right">13,95</td><td class="right">1 182,84</td><td class="right">96</td></tr>
  <tr><td></td><td class="right">—</td><td></td><td></td></tr>
  <tr><td>08.12.2026</td><td class="right">abc</td><td></td><td></td></tr>
</table></body></html>`;

const EMPTY_HTML = `<html><body><table class="data"><tr><th>Дата</th></tr></table></body></html>`;
const NO_TABLE_HTML = `<html><body><h1>Проверка на робота</h1></body></html>`;

describe("ruonia: парсер HTML ЦБ", () => {
  it("даты → ISO, ставка с запятой → число, порядок по возрастанию; битые строки пропущены", () => {
    const points = parseRuoniaHtml(RUONIA_HTML);
    expect(points).toEqual([
      { date: "2026-12-09", ratePct: 13.95 },
      { date: "2026-12-10", ratePct: 14.08 },
      { date: "2026-12-11", ratePct: 14.17 },
    ]);
  });

  it("пустая таблица или капча без table.data → бросает (кеш не затирается)", () => {
    expect(() => parseRuoniaHtml(EMPTY_HTML)).toThrow(/no valid rows/);
    expect(() => parseRuoniaHtml(NO_TABLE_HTML)).toThrow(/table not found/);
  });
});

describe("ruonia: кеш, TTL, инкремент, stale, 503", () => {
  let db: Database.Database;
  const realFetch = globalThis.fetch;
  const calls: string[] = [];

  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
    calls.length = 0;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function stubFetch(html: string, status = 200): void {
    globalThis.fetch = (async (url: string | URL) => {
      calls.push(String(url));
      return new Response(html, { status });
    }) as typeof fetch;
  }

  it("первый запрос — с 2010 года, запись в SQLite, повтор в пределах TTL — из кеша", async () => {
    stubFetch(RUONIA_HTML);
    const first = await loadRuonia(db, { now: new Date("2026-12-14T00:00:00Z") });
    expect(first.points).toHaveLength(3);
    expect(first.stale).toBe(false);
    expect(calls[0]).toContain("From=01.01.2010");
    expect(calls[0]).toContain("To=14.12.2026");
    const count = (db.prepare("SELECT COUNT(*) AS n FROM ruonia_daily").get() as { n: number }).n;
    expect(count).toBe(3);
    // Второй вызов в пределах TTL — без сети.
    const second = await loadRuonia(db, { now: new Date("2026-12-14T06:00:00Z") });
    expect(calls).toHaveLength(1);
    expect(second.points).toEqual(first.points);
  });

  it("после TTL — инкрементальная догрузка с lastDate − 7 дней", async () => {
    stubFetch(RUONIA_HTML);
    await loadRuonia(db, { now: new Date("2026-12-14T00:00:00Z") });
    await loadRuonia(db, { now: new Date("2026-12-14T13:00:00Z") });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("From=04.12.2026"); // 11.12 − 7 дней
  });

  it("сбой апстрима при наличии кеша → stale: true с кешем", async () => {
    stubFetch(RUONIA_HTML);
    await loadRuonia(db, { now: new Date("2026-12-14T00:00:00Z") });
    stubFetch(NO_TABLE_HTML);
    const stale = await loadRuonia(db, { refresh: true, now: new Date("2026-12-15T00:00:00Z") });
    expect(stale.stale).toBe(true);
    expect(stale.points).toHaveLength(3);
  });

  it("пустой кеш + сбой апстрима → бросает (маршрут отдаёт 503)", async () => {
    stubFetch(NO_TABLE_HTML);
    await expect(loadRuonia(db)).rejects.toThrow(/table not found/);
  });

  it("фильтр from отдаёт точки начиная с даты", async () => {
    stubFetch(RUONIA_HTML);
    const res = await loadRuonia(db, { from: "2026-12-10", now: new Date("2026-12-14T00:00:00Z") });
    expect(res.points.map((p) => p.date)).toEqual(["2026-12-10", "2026-12-11"]);
  });
});
