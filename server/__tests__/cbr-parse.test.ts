import { describe, it, expect } from "vitest";
import { parseCbrMetallXml } from "../cbr-parse";

describe("parseCbrMetallXml", () => {
  it("парсит одну дату и 4 металла", () => {
    const xml =
      '<Metall><Record Date="05.12.2026" Code="1"><Buy>7500,50</Buy><Sell>7650,00</Sell></Record>' +
      '<Record Date="05.12.2026" Code="2"><Buy>90,10</Buy><Sell>92,00</Sell></Record>' +
      '<Record Date="05.12.2026" Code="3"><Buy>3000,00</Buy><Sell>3100,00</Sell></Record>' +
      '<Record Date="05.12.2026" Code="4"><Buy>1500,00</Buy><Sell>1550,00</Sell></Record></Metall>';
    const r = parseCbrMetallXml(xml);
    expect(r.date).toBe("05.12.2026");
    expect(r.metals).toEqual({ Au: 7500.5, Ag: 90.1, Pt: 3000, Pd: 1500 });
  });

  it("окно за N дней: выбирает самую свежую дату по каждому металлу (ЦБ не публикует по выходным)", () => {
    const xml =
      '<Metall>' +
      '<Record Date="01.12.2026" Code="1"><Buy>7400,00</Buy><Sell>7500,00</Sell></Record>' +
      '<Record Date="01.12.2026" Code="2"><Buy>88,00</Buy><Sell>90,00</Sell></Record>' +
      '<Record Date="05.12.2026" Code="1"><Buy>7500,50</Buy><Sell>7650,00</Sell></Record>' +
      '<Record Date="05.12.2026" Code="2"><Buy>90,10</Buy><Sell>92,00</Sell></Record>' +
      '</Metall>';
    const r = parseCbrMetallXml(xml);
    expect(r.date).toBe("05.12.2026");
    expect(r.metals).toEqual({ Au: 7500.5, Ag: 90.1 });
  });

  it("пустой XML (выходной без публикаций) → date null и пустые metals", () => {
    const r = parseCbrMetallXml('<Metall></Metall>');
    expect(r.date).toBeNull();
    expect(r.metals).toEqual({});
  });

  it("неизвестные коды игнорируются", () => {
    const xml = '<Record Date="05.12.2026" Code="9"><Buy>1,00</Buy><Sell>2,00</Sell></Record>';
    const r = parseCbrMetallXml(xml);
    expect(r.date).toBeNull();
    expect(r.metals).toEqual({});
  });
});
