/**
 * @fileoverview Источники P1/P3 MOEX ISS — HTTP-only `http://iss.moex.com/iss`
 * (сертификат MOEX отсутствует в trust store Node — см. server/bonds.ts:12):
 * bondization (купоны/амортизации/оферты, пагинация), праздники/короткие сессии,
 * экспирации FORTS RFUD.
 */

import { fetchWithTimeout } from "./http";
import { prevBusinessDay } from "../src/shared/calendar-core";
import type { CalendarEvent } from "../src/shared/calendar-types";

const ISS_BASE = "http://iss.moex.com/iss";
const ISS_TIMEOUT_MS = 15_000;
const BONDIZATION_PAGE_SIZE = 100;
const BONDIZATION_MAX_PAGES = 10;
const EXPIRATION_EVERGREEN_FROM = "2099-01-01";
/** Allowlist базовых активов FORTS для экспираций (§2 P3). */
const EXPIRATION_ASSETS: ReadonlySet<string> = new Set(["MIX", "MXI", "RTS", "Si", "CNY", "GOLD", "BR"]);
const EXPIRATION_ASSET_TO_TICKER: Readonly<Record<string, string>> = {
  MIX: "IMOEX", MXI: "IMOEX", RTS: "RTSI", Si: "USDRUB", CNY: "CNYRUB", GOLD: "XAU", BR: "BR",
};
/** Нестандартный stop_time раньше конца основной сессии = короткая сессия (§2 P3). */
const FULL_SESSION_STOP_TIME = "19:00";

interface IssTable {
  columns: string[];
  data: unknown[][];
}

function tableOf(json: Record<string, unknown>, key: string): IssTable {
  const table = json[key];
  if (typeof table !== "object" || table === null) return { columns: [], data: [] };
  const record = table as { columns?: unknown; data?: unknown };
  return {
    columns: Array.isArray(record.columns) ? record.columns.map(String) : [],
    data: Array.isArray(record.data) ? record.data as unknown[][] : [],
  };
}

function rowMap(table: IssTable): Record<string, unknown>[] {
  return table.data.map((row) => {
    const out: Record<string, unknown> = {};
    table.columns.forEach((col, i) => { out[col] = row[i]; });
    return out;
  });
}

const isoOrNull = (value: unknown): string | null => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  return value.slice(0, 10);
};

function eventBase(id: string, date: string, title: string, sourceUrl: string): CalendarEvent {
  return {
    id, date, timeMsk: null, timezone: "Europe/Moscow", type: "bond_coupon",
    category: "bonds", importance: "med", status: "planned", unconfirmed: false,
    movedFromDate: null, title, details: null, tickers: [], sectors: [], impactRules: [],
    sourceKind: "moex_iss", sourceName: "MOEX ISS", sourceUrl, forecast: null,
    actual: null, previous: null, recordDate: null,
  };
}

const BONDIZATION_URL = (secid: string, start: number): string =>
  `${ISS_BASE}/securities/${secid}/bondization.json?iss.meta=off`
  + `&iss.only=coupons,amortizations,offers&limit=${BONDIZATION_PAGE_SIZE}&start=${start}`;

/** Разбор bondization-ответа (кейс C3): купоны/погашения/оферты по одному SECID. */
export function parseIssBondizationEvents(secid: string, json: Record<string, unknown>): CalendarEvent[] {
  const coupons = rowMap(tableOf(json, "coupons"));
  const amorts = rowMap(tableOf(json, "amortizations"));
  const offers = rowMap(tableOf(json, "offers"));
  const events: CalendarEvent[] = [];
  for (const row of coupons) {
    const date = isoOrNull(row.coupondate);
    if (date === null) continue;
    const value = typeof row.value_rub === "number" ? row.value_rub : null;
    const valuePct = typeof row.valueprc === "number" ? row.valueprc : null;
    events.push({
      ...eventBase(`bond:${secid}:coupon:${date}`, date, `Купон ${secid}`, BONDIZATION_URL(secid, 0)),
      tickers: [secid],
      unconfirmed: value === null,
      forecast: value === null ? null : `${value} RUB`,
      details: valuePct === null ? null : `Ставка купона ${valuePct} %`,
      recordDate: isoOrNull(row.recorddate),
    });
  }
  for (const row of amorts) {
    const date = isoOrNull(row.amortdate);
    if (date === null) continue;
    const isMaturity = row.data_source === "maturity";
    events.push({
      ...eventBase(`bond:${secid}:${isMaturity ? "maturity" : "amort"}:${date}`, date,
        isMaturity ? `Погашение ${secid}` : `Амортизация ${secid}`, BONDIZATION_URL(secid, 0)),
      type: isMaturity ? "bond_maturity" : "bond_amortization",
      importance: isMaturity ? "high" : "med",
      tickers: [secid],
      forecast: typeof row.value_rub === "number" ? `${row.value_rub} RUB` : null,
      unconfirmed: row.value_rub === null || row.value_rub === undefined,
    });
  }
  for (const row of offers) {
    const date = isoOrNull(row.offerdate);
    if (date === null) continue;
    events.push({
      ...eventBase(`bond:${secid}:offer:${date}`, date, `Оферта ${secid}`, BONDIZATION_URL(secid, 0)),
      type: "bond_offer",
      importance: "high",
      tickers: [secid],
      details: typeof row.offertype === "string" ? `Тип оферты: ${row.offertype}` : null,
      unconfirmed: row.price === null || row.price === undefined,
    });
  }
  return events;
}

/** Загрузка bondization с пагинацией по 100 (до 10 страниц); ошибка/пусто — наверх. */
export async function fetchBondizationEvents(secid: string): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];
  for (let start = 0; start < BONDIZATION_MAX_PAGES * BONDIZATION_PAGE_SIZE; start += BONDIZATION_PAGE_SIZE) {
    const response = await fetchWithTimeout(BONDIZATION_URL(secid, start), { timeoutMs: ISS_TIMEOUT_MS });
    if (!response.ok) throw new Error(`bondization ${secid} HTTP ${response.status}`);
    const json = await response.json() as Record<string, unknown>;
    const couponsOnPage = tableOf(json, "coupons").data.length;
    events.push(...parseIssBondizationEvents(secid, json));
    // Остановка пагинации — по числу строк coupons (offers/amortizations могут быть короче).
    if (couponsOnPage < BONDIZATION_PAGE_SIZE) break;
  }
  return events;
}

/** Разбор `engines/stock.json?iss.only=dailytable`: праздники и короткие сессии MOEX. */
export function parseIssCalendarDailytable(json: Record<string, unknown>): CalendarEvent[] {
  const rows = rowMap(tableOf(json, "dailytable"));
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const date = isoOrNull(row.date);
    if (date === null) continue;
    const isWork = row.is_work_day === 1;
    if (!isWork) {
      events.push({
        ...eventBase(`moex:holiday:${date}`, date, "Нерабочий день MOEX", `${ISS_BASE}/engines/stock.json`),
        type: "moex_holiday", category: "moex", importance: "low",
      });
    } else if (typeof row.stop_time === "string" && row.stop_time < FULL_SESSION_STOP_TIME) {
      events.push({
        ...eventBase(`moex:short:${date}`, date,
          `Короткая сессия MOEX (до ${row.stop_time} МСК)`, `${ISS_BASE}/engines/stock.json`),
        type: "moex_holiday", category: "moex", importance: "low",
      });
    }
  }
  return events;
}

/** Разбор FORTS RFUD: allowlist базовых активов, вечные контракты отсечены, группировка по дате (C6). */
export function parseIssFortsExpirations(json: Record<string, unknown>): CalendarEvent[] {
  const rows = rowMap(tableOf(json, "securities"));
  const byDate = new Map<string, Set<string>>();
  for (const row of rows) {
    const asset = typeof row.ASSETCODE === "string" ? row.ASSETCODE : "";
    const date = isoOrNull(row.LASTTRADEDATE);
    if (!EXPIRATION_ASSETS.has(asset) || date === null) continue;
    if (date >= EXPIRATION_EVERGREEN_FROM) continue;
    const assets = byDate.get(date) ?? new Set<string>();
    assets.add(asset);
    byDate.set(date, assets);
  }
  return [...byDate.entries()].map(([date, assets]) => {
    const tickers = [...assets].map((a) => EXPIRATION_ASSET_TO_TICKER[a] ?? a);
    return {
      ...eventBase(`moex:exp:${date}`, date, "Экспирация фьючерсов FORTS", `${ISS_BASE}/engines/futures/markets/forts/boards/RFUD/securities.json`),
      type: "moex_expiration",
      category: "moex",
      importance: "med",
      details: `Базовые активы: ${[...assets].sort().join(", ")}`,
      tickers: [...new Set(tickers)],
    };
  });
}

/** Дивидендная отсечка: последний торговый день до даты закрытия реестра (T−1, §3.3 п.2). */
export function dividendExDate(registryCloseDate: string, holidays: readonly string[]): string {
  return prevBusinessDay(registryCloseDate, holidays);
}
