import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { detectDohodCurrency, loadDividends, parseDohodDividends } from "../chart-dividends";

const PAGE_HEAD = `<html><body><p class="table-title">Совокупные выплаты по годам</p>
<table class="content-table"><tr><th>Год</th><th>Дивиденд (руб.)</th></tr></table>`;

function tableHtml(rows: string): string {
  return `${PAGE_HEAD}<p class="table-title">Все выплаты</p><table class="content-table">
<tr><th>Дата объявления дивиденда</th><th>Дата закрытия реестра</th><th>Год для учета дивиденда</th><th>Дивиденд</th></tr>
${rows}</table></body></html>`;
}

/** Реальные строки dohod.ru: прогноз без слова «прогноз» + обычная выплата. */
const LKOH_HTML = tableHtml(`
<tr class="forecast"><td class="black"> n/a </td><td class="black">09.12.2027 <img title="x" src="/i.png" /></td><td> n/a </td><td class="black">557 </td></tr>
<tr class="forecast"><td class="black"> n/a </td><td class="black">04.05.2027 (прогноз) </td><td> n/a </td><td class="black">550 </td></tr>
<tr> <td> 09.10.2026 </td> <td>09.12.2026</td> <td>2026</td> <td>535</td> </tr>
<tr> <td> 20.03.2026 </td> <td>04.05.2026</td> <td>2026</td> <td>278</td> </tr>`);

/** VTBR: две выплаты на одну дату реестра 15.07.2021 (0.087 и 6.91). */
const VTBR_HTML = tableHtml(`
<tr> <td> 18.06.2021 </td> <td>15.07.2021</td> <td>2021</td> <td>0.087</td> </tr>
<tr> <td> 18.06.2021 </td> <td>15.07.2021</td> <td>2021</td> <td>6.91</td> </tr>
<tr> <td> 30.03.2021 </td> <td>20.05.2021</td> <td>2021</td> <td>0.0014</td> </tr>`);

const LENT_HTML = `${PAGE_HEAD}</body></html>`;
const CAPTCHA_HTML = `<html><body><h1>Проверка на робота</h1><form>captcha</form></body></html>`;

describe("chart-dividends: парсер dohod.ru", () => {
  const now = new Date("2026-12-14T00:00:00Z");

  it("LKOH: прогноз без слова «(прогноз)» (n/a в объявлении/году) отфильтрован", () => {
    const rows = parseDohodDividends(LKOH_HTML, now);
    expect(rows.map((r) => r.registryCloseDate)).toEqual(["2026-05-04", "2026-12-09"]);
    expect(rows.some((r) => r.value === 557 || r.value === 550)).toBe(false);
    expect(rows.find((r) => r.registryCloseDate === "2026-12-09")?.value).toBe(535);
    expect(rows[0]!.currency).toBe("RUB");
  });

  it("VTBR: дубли даты реестра 15.07.2021 суммированы в 6.997", () => {
    const rows = parseDohodDividends(VTBR_HTML, now);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.registryCloseDate === "2021-07-15")?.value).toBeCloseTo(6.997, 6);
    expect(rows.find((r) => r.registryCloseDate === "2021-05-20")?.value).toBeCloseTo(0.0014, 8);
  });

  it("LENT: валидная страница без таблицы «Все выплаты» → пустой список, не ошибка", () => {
    expect(parseDohodDividends(LENT_HTML, now)).toEqual([]);
  });

  it("капча/битый HTML без маркера dohod.ru → бросает (кеш не затирается)", () => {
    expect(() => parseDohodDividends(CAPTCHA_HTML, now)).toThrow(/page marker/);
  });

  it("будущая отсечка > today и нечисловое значение отбрасываются", () => {
    const html = tableHtml(`
<tr> <td> 01.01.2026 </td> <td>15.01.2027</td> <td>2027</td> <td>5</td> </tr>
<tr> <td> 01.01.2026 </td> <td>15.01.2026</td> <td>2026</td> <td>n/a</td> </tr>
<tr> <td> 01.01.2026 </td> <td>15.01.2026</td> <td>2026</td> <td>0</td> </tr>`);
    expect(parseDohodDividends(html, now)).toEqual([]);
  });

  it("валюта из заголовка: руб. → RUB, USD → USD", () => {
    expect(detectDohodCurrency(LKOH_HTML)).toBe("RUB");
    expect(detectDohodCurrency("<th>Дивиденд (USD)</th>")).toBe("USD");
  });
});

describe("chart-dividends: кеш, TTL, stale, 503", () => {
  let db: Database.Database;
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    db = new Database(":memory:");
    applyChartSchema(db);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("не-TQBR → supported: false без сетевого запроса", async () => {
    const res = await loadDividends(db, "IMOEX");
    expect(res).toEqual({ ticker: "IMOEX", supported: false, dividends: [], stale: false, fetchedAt: null });
  });

  it("TQBR: запрос, запись в SQLite, повтор из кеша; при сбое — stale: true", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(LKOH_HTML, { status: 200 });
    }) as typeof fetch;
    const first = await loadDividends(db, "LKOH.TQBR", { now: new Date("2026-12-14T00:00:00Z") });
    expect(first.supported).toBe(true);
    expect(first.dividends).toHaveLength(2);
    const count = (db.prepare("SELECT COUNT(*) AS n FROM chart_dividends WHERE secid = 'LKOH'").get() as { n: number }).n;
    expect(count).toBe(2);
    // Второй вызов в пределах TTL — из кеша, без сети.
    const second = await loadDividends(db, "LKOH.TQBR", { now: new Date("2026-12-14T01:00:00Z") });
    expect(calls).toBe(1);
    expect(second.dividends).toHaveLength(2);
    // Сеть сломалась, refresh=true → stale: true с кешем.
    globalThis.fetch = (async () => new Response(CAPTCHA_HTML, { status: 200 })) as typeof fetch;
    const stale = await loadDividends(db, "LKOH.TQBR", { refresh: true, now: new Date("2026-12-15T00:00:00Z") });
    expect(stale.stale).toBe(true);
    expect(stale.dividends).toHaveLength(2);
  });

  it("пустой кеш + ошибка апстрима → бросает (маршрут отдаёт 503)", async () => {
    globalThis.fetch = (async () => new Response(CAPTCHA_HTML, { status: 200 })) as typeof fetch;
    await expect(loadDividends(db, "GMKN.TQBR")).rejects.toThrow(/page marker/);
  });

  it("404 dohod.ru → валидный пустой список", async () => {
    globalThis.fetch = (async () => new Response("not found", { status: 404 })) as typeof fetch;
    const res = await loadDividends(db, "SBER.TQBR", { now: new Date("2026-12-14T00:00:00Z") });
    expect(res.dividends).toEqual([]);
    expect(res.stale).toBe(false);
  });
});
