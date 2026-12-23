/**
 * @fileoverview Ticker registry for the «График» tab (must match the server whitelist,
 * see `server/external-candles.ts`, `server/chart-moex.ts` and `server/chart-cbr.ts`).
 */

import type { ChartTimeframe } from "@shared/candles-aggregate";
import { SYNTHETIC_SPECS } from "@shared/synthetic-series";

export interface ChartTickerOption {
  value: string;
  label: string;
}

export interface ChartTickerGroup {
  label: string;
  items: ChartTickerOption[];
}

export const CHART_TICKER_GROUPS: ChartTickerGroup[] = [
  {
    label: "Индексы MOEX",
    items: [
      { value: "IMOEX", label: "IMOEX — Индекс МосБиржи (IRUS)" },
      { value: "MREFTR", label: "MREFTR — Индекс недвижимости (TR)" },
      { value: "MOEXEU", label: "MOEXEU — Электроэнергетика" },
      { value: "MOEXIT", label: "MOEXIT — ИТ" },
      { value: "MOEXOG", label: "MOEXOG — Нефть и газ" },
      { value: "MOEXMM", label: "MOEXMM — Металлы и добыча" },
      { value: "MOEXFN", label: "MOEXFN — Финансы" },
      { value: "MOEXCN", label: "MOEXCN — Потребительский сектор" },
      { value: "MOEXCH", label: "MOEXCH — Химия и нефтехимия" },
      { value: "MOEXINN", label: "MOEXINN — Инновации" },
      { value: "RTSI", label: "RTSI — Индекс РТС" },
      { value: "MCFTR", label: "MCFTR — Индекс полной доходности MOEX" },
      { value: "RGBI", label: "RGBI — Индекс гос. облигаций" },
    ],
  },
  {
    label: "Валюты",
    items: [
      { value: "USDRUB.CBR", label: "USD/RUB — курс ЦБ РФ" },
      { value: "USDRUB.CETS", label: "USD/RUB — биржа MOEX (CETS)" },
      { value: "CNYRUB.CETS", label: "CNY/RUB — биржа MOEX (CETS)" },
    ],
  },
  {
    label: "ОФЗ: доходности (КБД ЦБ)",
    items: [
      { value: "RU01Y", label: "ОФЗ 1 год, % годовых" },
      { value: "RU02Y", label: "ОФЗ 2 года, % годовых" },
      { value: "RU03Y", label: "ОФЗ 3 года, % годовых" },
      { value: "RU05Y", label: "ОФЗ 5 лет, % годовых" },
      { value: "RU10Y", label: "ОФЗ 10 лет, % годовых" },
    ],
  },
  {
    label: "Денежный рынок",
    items: [
      { value: "KEYRATE", label: "Ключевая ставка ЦБ РФ, % годовых" },
      { value: "RUSFAR", label: "RUSFAR — ставка о/н (репо с НКЦ), % годовых" },
    ],
  },
  // Акции MOEX разбиты по отраслевым группам — названия секторов совпадают
  // с отраслевыми индексами MOEX (MOEXOG/MOEXFN/MOEXMM/MOEXIT/MOEXCN/MOEXCH/MOEXEU).
  {
    label: "Акции · Нефть и газ",
    items: [
      { value: "LKOH.TQBR", label: "Лукойл (LKOH) · Нефть и газ" },
      { value: "GAZP.TQBR", label: "Газпром (GAZP) · Нефть и газ" },
      { value: "TATN.TQBR", label: "Татнефть (TATN) · Нефть и газ" },
      { value: "ROSN.TQBR", label: "Роснефть (ROSN) · Нефть и газ" },
      { value: "NVTK.TQBR", label: "Новатэк (NVTK) · Нефть и газ" },
    ],
  },
  {
    label: "Акции · Финансы",
    items: [
      { value: "SBER.TQBR", label: "Сбербанк (SBER) · Финансы" },
      { value: "VTBR.TQBR", label: "ВТБ (VTBR) · Финансы" },
      { value: "T.TQBR", label: "Т-Технологии (T) · Финансы" },
      { value: "MOEX.TQBR", label: "МосБиржа (MOEX) · Финансы" },
    ],
  },
  {
    label: "Акции · Металлы и добыча",
    items: [
      { value: "PLZL.TQBR", label: "Полюс (PLZL) · Металлы и добыча" },
      { value: "GMKN.TQBR", label: "Норникель (GMKN) · Металлы и добыча" },
      { value: "CHMF.TQBR", label: "Северсталь (CHMF) · Металлы и добыча" },
    ],
  },
  {
    label: "Акции · ИТ",
    items: [
      { value: "YDEX.TQBR", label: "Яндекс (YDEX) · ИТ" },
      { value: "POSI.TQBR", label: "Positive Technologies (POSI) · ИТ" },
    ],
  },
  {
    label: "Акции · Потребительский сектор",
    items: [
      { value: "OZON.TQBR", label: "Озон (OZON) · Потребительский" },
      { value: "X5.TQBR", label: "ИКС 5 (X5) · Потребительский" },
      { value: "LENT.TQBR", label: "Лента (LENT) · Потребительский" },
      { value: "MGNT.TQBR", label: "Магнит (MGNT) · Потребительский" },
    ],
  },
  {
    label: "Акции · Химия и нефтехимия",
    items: [
      { value: "PHOR.TQBR", label: "ФосАгро (PHOR) · Химия" },
      { value: "AKRN.TQBR", label: "Акрон (AKRN) · Химия" },
      { value: "NKNCP.TQBR", label: "НКНХ ап (NKNCP) · Нефтехимия" },
    ],
  },
  {
    label: "Акции · Электроэнергетика",
    items: [
      { value: "LSNGP.TQBR", label: "Ленэнерго-п (LSNGP) · Электроэнергетика" },
      { value: "IRAO.TQBR", label: "Интер РАО (IRAO) · Электроэнергетика" },
      { value: "HYDR.TQBR", label: "РусГидро (HYDR) · Электроэнергетика" },
      { value: "FEES.TQBR", label: "Россети (FEES) · Электроэнергетика" },
    ],
  },
  {
    label: "Акции · Прочее",
    items: [
      { value: "MTSS.TQBR", label: "МТС (MTSS) · Телеком" },
      { value: "MDMG.TQBR", label: "МД Медикал Груп (MDMG) · Здравоохранение" },
    ],
  },
  {
    label: "Синтетика / Рацио",
    items: SYNTHETIC_SPECS.map((s) => ({ value: s.ticker, label: s.label })),
  },
  {
    label: "Внешние",
    items: [
      { value: "xauusd", label: "Золото (XAU/USD)" },
      { value: "xagusd", label: "Серебро (XAG/USD)" },
      { value: "xptusd", label: "Платина (XPT/USD)" },
      { value: "hg.f", label: "Медь (HG.F)" },
      { value: "cb.f", label: "Brent (UKOIL / CB.F)" },
      { value: "cl.f", label: "WTI (CL.F)" },
      { value: "dx.f", label: "Индекс доллара (DXY / DX.F)" },
      { value: "btc.v", label: "Биткоин (BTCUSD)" },
    ],
  },
];

export const CHART_TIMEFRAME_OPTIONS: Array<{ value: ChartTimeframe; label: string }> = [
  { value: "D", label: "D" },
  { value: "W", label: "W" },
  { value: "M", label: "M" },
  { value: "Y", label: "Y" },
];

/** Custom TQBR share: `<SECID>.TQBR`, same rule as the server whitelist. */
const TQBR_TICKER_RE = /^[A-Z0-9]{1,12}\.TQBR$/;

export function normalizeCustomTicker(raw: string): string | null {
  const value = raw.trim().toUpperCase();
  return TQBR_TICKER_RE.test(value) ? value : null;
}

/** Секторные индексы: панель RS считается против IMOEX (за 6 мес — «RS 6M»). */
const SECTOR_INDEXES = new Set(["MOEXEU", "MOEXIT", "MOEXOG", "MOEXMM", "MOEXFN", "MOEXCN", "MOEXCH", "MOEXINN"]);

/** The relative-strength pane: IMOEX/RGBI pair and sector indexes vs IMOEX. */
export function hasRsPane(ticker: string): boolean {
  return ticker === "IMOEX" || ticker === "RGBI" || SECTOR_INDEXES.has(ticker);
}

/** The other index of the RS pair. */
export function rsPeer(ticker: string): string {
  if (SECTOR_INDEXES.has(ticker)) return "IMOEX";
  return ticker === "IMOEX" ? "RGBI" : "IMOEX";
}
