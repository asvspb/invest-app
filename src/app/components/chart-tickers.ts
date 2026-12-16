/**
 * @fileoverview Ticker registry for the «График» tab (must match the server whitelist,
 * see `server/external-candles.ts`, `server/chart-moex.ts` and `server/chart-cbr.ts`).
 */

import type { ChartTimeframe } from "@shared/candles-aggregate";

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
      { value: "RUSFAR", label: "RUSFAR — ставка о/н (репо с НКЦ), % годовых" },
    ],
  },
  {
    label: "Акции MOEX",
    items: [
      { value: "SBER.TQBR", label: "Сбербанк (SBER)" },
      { value: "VTBR.TQBR", label: "ВТБ (VTBR)" },
      { value: "T.TQBR", label: "Т-Технологии (T)" },
      { value: "MOEX.TQBR", label: "МосБиржа (MOEX)" },
      { value: "LKOH.TQBR", label: "Лукойл (LKOH)" },
      { value: "GAZP.TQBR", label: "Газпром (GAZP)" },
      { value: "TATN.TQBR", label: "Татнефть (TATN)" },
      { value: "ROSN.TQBR", label: "Роснефть (ROSN)" },
      { value: "NVTK.TQBR", label: "Новатэк (NVTK)" },
      { value: "PLZL.TQBR", label: "Полюс (PLZL)" },
      { value: "GMKN.TQBR", label: "Норникель (GMKN)" },
      { value: "CHMF.TQBR", label: "Северсталь (CHMF)" },
      { value: "OZON.TQBR", label: "Озон (OZON)" },
      { value: "YDEX.TQBR", label: "Яндекс (YDEX)" },
      { value: "MTSS.TQBR", label: "МТС (MTSS)" },
      { value: "POSI.TQBR", label: "Positive Technologies (POSI)" },
      { value: "LSNGP.TQBR", label: "Ленэнерго-п (LSNGP)" },
      { value: "IRAO.TQBR", label: "Интер РАО (IRAO)" },
      { value: "HYDR.TQBR", label: "РусГидро (HYDR)" },
      { value: "FEES.TQBR", label: "Россети (FEES)" },
      { value: "X5.TQBR", label: "ИКС 5 (X5)" },
      { value: "MDMG.TQBR", label: "МД Медикал Груп (MDMG)" },
      { value: "LENT.TQBR", label: "Лента (LENT)" },
      { value: "MGNT.TQBR", label: "Магнит (MGNT)" },
      { value: "PHOR.TQBR", label: "ФосАгро (PHOR)" },
      { value: "AKRN.TQBR", label: "Акрон (AKRN)" },
      { value: "NKNCP.TQBR", label: "НКНХ ап (NKNCP)" },
      { value: "URKA.TQBR", label: "Уралкалий (URKA)" },
    ],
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
