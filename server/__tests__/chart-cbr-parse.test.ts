import { describe, expect, it } from "vitest";
import {
  buildDateChunks,
  parseCbrDate,
  parseCbrDynamicXml,
  parseCbrKeyRateHtml,
  parseCbrNumber,
  parseCbrZcycHtml,
} from "../chart-cbr-parse";

/** Фрагмент реальной таблицы КБД ЦБ (структура: «Дата» + сроки в шапке). */
const ZCYC_HTML = `
<table class="data spaced">
  <tr><th rowspan="2">Дата</th><th colspan="12">Срок до погашения, лет</th></tr>
  <tr><th>0,25</th><th>0,5</th><th>0,75</th><th>1</th><th>2</th><th>3</th>
      <th>5</th><th>7</th><th>10</th><th>15</th><th>20</th><th>30</th></tr>
  <tr><td><a href="zcyc/?DateTo=11.12.2026">11.12.2026</a></td>
      <td>14,95</td><td>14,62</td><td>14,53</td><td>14,59</td><td>15,27</td><td>15,94</td>
      <td>16,73</td><td>17,09</td><td>17,27</td><td>17,35</td><td>17,41</td><td>17,54</td></tr>
  <tr><td><a href="zcyc/?DateTo=10.12.2026">10.12.2026</a></td>
      <td>14,58</td><td>14,39</td><td>14,40</td><td>14,53</td><td>15,32</td><td>15,96</td>
      <td>16,69</td><td>17,03</td><td>17,22</td><td>17,30</td><td>17,35</td><td>17,46</td></tr>
  <tr><td><a href="zcyc/?DateTo=09.12.2026">09.12.2026</a></td>
      <td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>
      <td>16,00</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>
</table>`;

describe("chart-cbr-parse: даты и числа", () => {
  it("dd.mm.yyyy → yyyy-mm-dd", () => {
    expect(parseCbrDate("11.12.2026")).toBe("2026-12-11");
  });

  it("не-дата → null", () => {
    expect(parseCbrDate("2026-12-11")).toBeNull();
    expect(parseCbrDate("")).toBeNull();
  });

  it("запятая — десятичная точка; прочерк — не число", () => {
    expect(parseCbrNumber("82,7717")).toBeCloseTo(82.7717);
    expect(parseCbrNumber("—")).toBeNull();
    expect(parseCbrNumber("-")).toBeNull();
    expect(parseCbrNumber("")).toBeNull();
  });
});

describe("chart-cbr-parse: курс валюты (XML_dynamic)", () => {
  it("курс = Value / Nominal, даты по возрастанию", () => {
    const xml = `<ValCurs ID="R01235">
      <Record Date="11.12.2026"><Nominal>1</Nominal><Value>82,7717</Value></Record>
      <Record Date="10.12.2026"><Nominal>10</Nominal><Value>123,507</Value></Record>
    </ValCurs>`;
    const candles = parseCbrDynamicXml(xml);
    expect(candles.map((c) => c.date)).toEqual(["2026-12-10", "2026-12-11"]);
    expect(candles[0]!.close).toBeCloseTo(12.3507);
    expect(candles[1]!.close).toBeCloseTo(82.7717);
    // Линейный ряд: open = high = low = close.
    expect(candles[1]!.open).toBe(candles[1]!.high);
    expect(candles[1]!.low).toBe(candles[1]!.close);
  });

  it("битая запись пропускается", () => {
    const xml = `<Record Date="11.12.2026"><Nominal>1</Nominal><Value>abc</Value></Record>`;
    expect(parseCbrDynamicXml(xml)).toEqual([]);
  });
});

describe("chart-cbr-parse: кривая КБД (HTML)", () => {
  it("доходности по срокам из шапки таблицы", () => {
    const series = parseCbrZcycHtml(ZCYC_HTML);
    expect(series["1"]?.at(-1)?.close).toBeCloseTo(14.59);
    expect(series["2"]?.at(-1)?.close).toBeCloseTo(15.27);
    expect(series["3"]?.at(-1)?.close).toBeCloseTo(15.94);
    expect(series["5"]?.at(-1)?.close).toBeCloseTo(16.73);
    expect(series["10"]?.at(-1)?.close).toBeCloseTo(17.27);
    expect(series["1"]?.at(-1)?.date).toBe("2026-12-11");
  });

  it("прочерк в ячейке — пропуск значения, а не падение", () => {
    const series = parseCbrZcycHtml(ZCYC_HTML);
    // У срока 1 значение за 09.12 отсутствует (прочерк) — остаётся одна точка.
    expect(series["1"]).toHaveLength(2);
    expect(series["5"]).toHaveLength(3);
  });

  it("сломанная шапка → ошибка", () => {
    expect(() => parseCbrZcycHtml("<table><tr><td>Дата</td></tr></table>"))
      .toThrow(/unexpected table header/);
  });
});

/** Фрагмент реальной таблицы KeyRate ЦБ (строки идут от новых к старым). */
const KEYRATE_HTML = `
<table class="data">
  <tr><th>Дата</th><th>Ставка</th></tr>
  <tr><td>18.12.2026</td><td>14,00</td></tr>
  <tr><td>17.12.2026</td><td>14,00</td></tr>
  <tr><td>13.09.2013</td><td>5,50</td></tr>
  <tr><td>битая строка</td><td>13,00</td></tr>
  <tr><td>12.09.2013</td><td>—</td></tr>
</table>`;

describe("chart-cbr-parse: история ключевой ставки", () => {
  it("даты и ставки по возрастанию даты; плоский бар O=H=L=C=ставка", () => {
    const rows = parseCbrKeyRateHtml(KEYRATE_HTML);
    expect(rows.map((r) => r.date)).toEqual(["2013-09-13", "2026-12-17", "2026-12-18"]);
    expect(rows[0]).toEqual({ date: "2013-09-13", open: 5.5, high: 5.5, low: 5.5, close: 5.5 });
    expect(rows.at(-1)?.close).toBeCloseTo(14, 6);
  });

  it("битая строка и прочерк пропускаются", () => {
    expect(parseCbrKeyRateHtml(KEYRATE_HTML)).toHaveLength(3);
  });

  it("нет таблицы или ни одной валидной строки → ошибка (кеш не затирается)", () => {
    expect(() => parseCbrKeyRateHtml("<html><body>нет таблицы</body></html>")).toThrow(/table not found/);
    expect(() => parseCbrKeyRateHtml('<table class="data"><tr><td>18.12.2026</td><td>—</td></tr></table>'))
      .toThrow(/no valid rows/);
  });
});

describe("chart-cbr-parse: чанки диапазона", () => {
  it("диапазон режется на неперекрывающиеся чанки по 180 дней", () => {
    const chunks = buildDateChunks("2026-01-01", "2026-12-11", 180);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]?.from).toBe("2026-01-01");
    expect(chunks.at(-1)?.till).toBe("2026-12-11");
    for (let i = 1; i < chunks.length; i += 1) {
      expect(chunks[i]!.from > chunks[i - 1]!.till).toBe(true);
    }
  });

  it("пустой или обратный диапазон → ни одного чанка", () => {
    expect(buildDateChunks("2026-12-11", "2026-01-01", 180)).toEqual([]);
    expect(buildDateChunks("2026-01-01", "2026-01-01", 180)).toHaveLength(1);
  });
});
