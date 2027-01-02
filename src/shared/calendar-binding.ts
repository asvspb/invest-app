/**
 * @fileoverview Привязка событий к тикерам/секторам (ТЗ-2 §4.1): справочник watchlist
 * (docs/monitoring-watchlist.md) ↔ SectorKey и фильтр релевантных событий для графика.
 */

import { SECTOR_WATCHLIST, type SectorKey } from "./sector-rules";
import { LEGAL_CATEGORIES, type LegalRuleKey } from "./legislation-types";
import type { CalendarEvent } from "./calendar-types";

/**
 * Справочник watchlist (акции «Графика»/«Портфеля»): 21 тикер топ-3 отраслевых
 * индексов светофора + 5 добавленных владельцем (ROSN, POSI, FEES, SBER, MGNT).
 * ТЗ-2 ссылается на headline «23 тикера» — фактический состав таблицы 26 записей;
 * расхождение headline отражено в отчёте исполнителя.
 */
export const WATCHLIST_TICKER_SECTOR: Readonly<Record<string, SectorKey>> = {
  LKOH: "oilgas", GAZP: "oilgas", TATN: "oilgas", ROSN: "oilgas",
  PLZL: "metals", GMKN: "metals", CHMF: "metals",
  OZON: "it", YDEX: "it", MTSS: "it", POSI: "it",
  LSNGP: "energy", IRAO: "energy", HYDR: "energy", FEES: "energy",
  T: "finance", VTBR: "finance", MOEX: "finance", SBER: "finance",
  X5: "consumer", MDMG: "consumer", LENT: "consumer", MGNT: "consumer",
  PHOR: "chemicals", AKRN: "chemicals", NKNCP: "chemicals",
};

/**
 * Экспирации, значимые для индексных событий (§4.1): ISS-события несут в `tickers`
 * тикер индекса ("IMOEX") — см. parseIssFortsExpirations; базовые активы оставлены
 * для совместимости с ручными событиями.
 */
const INDEX_EXPIRATION_ASSETS: ReadonlySet<string> = new Set(["IMOEX", "MIX", "MXI"]);

const MACRO_CREDIT_TICKERS: ReadonlySet<string> = new Set(["RGBI", "KEYRATE"]);
const MACRO_CURRENCY_TICKERS: ReadonlySet<string> = new Set(["USDRUB", "EURRUB", "CNYRUB"]);
const RU_YIELD_PATTERN = /^RU\d+Y$/;

const TAX_RULES: ReadonlySet<string> = new Set(LEGAL_CATEGORIES.tax);

/** `<SECID>.TQBR` → `SECID`; прочее — как есть. */
export function baseTickerOf(ticker: string): string {
  const dot = ticker.indexOf(".");
  return dot === -1 ? ticker : ticker.slice(0, dot);
}

export function sectorOfWatchlistTicker(ticker: string): SectorKey | null {
  return WATCHLIST_TICKER_SECTOR[baseTickerOf(ticker).toUpperCase()] ?? null;
}

const includesTicker = (event: CalendarEvent, ticker: string): boolean =>
  event.tickers.some((t) => t.toUpperCase() === ticker.toUpperCase());

const includesSector = (event: CalendarEvent, sector: string): boolean =>
  event.sectors.some((s) => s === sector);

const hasRule = (event: CalendarEvent, rules: ReadonlySet<string>): boolean =>
  event.impactRules.some((r) => rules.has(r));

const isDkp = (event: CalendarEvent): boolean =>
  event.type === "cbr_rate" || event.type === "cbr_publication"
  || event.type === "cbr_survey" || event.type === "rosstat_cpi";

const isIndexExpiration = (event: CalendarEvent): boolean =>
  event.type === "moex_expiration"
  && event.tickers.some((t) => INDEX_EXPIRATION_ASSETS.has(t.toUpperCase()));

/** «Общеэкономический» закон: без секторальной привязки (§4.1 — индексы/макро). */
const isGeneralLegislation = (event: CalendarEvent): boolean =>
  event.type === "legislation" && event.sectors.length === 0;

/** Налоговый/облигационный закон: ключи из налоговой категории (§4.1 — облигации). */
const isTaxLegislation = (event: CalendarEvent): boolean =>
  event.type === "legislation" && hasRule(event, TAX_RULES);

export type TickerKind = "equity" | "bond" | "macro_credit" | "macro_index" | "sector_index" | "other";

/** Классификация тикера «Графика» для матрицы привязки §4.1. */
export function tickerKindOf(ticker: string): TickerKind {
  const base = baseTickerOf(ticker).toUpperCase();
  if (sectorOfWatchlistTicker(base) !== null) return "equity";
  if (MACRO_CREDIT_TICKERS.has(base) || RU_YIELD_PATTERN.test(base)) return "macro_credit";
  if (base === "IMOEX" || base === "MCFTR") return "macro_index";
  if (MACRO_CURRENCY_TICKERS.has(base)) return "other";
  if (base.startsWith("MOEX") || base === "MREFTR") return "sector_index";
  // Облигации (SU*/RU000*) и прочие инструменты «Лестницы»/«Портфеля» — bond-матрица.
  return "bond";
}

/** Отраслевой индекс MOEX* / MREFTR → SectorKey (обратный lookup по moexTicker). */
function sectorIndexKey(ticker: string): SectorKey | null {
  const base = baseTickerOf(ticker).toUpperCase();
  const found = SECTOR_WATCHLIST.find((s) => s.moexTicker.toUpperCase() === base);
  return (found?.key ?? null) as SectorKey | null;
}

function relevantEquity(event: CalendarEvent, base: string, sector: SectorKey): boolean {
  if (includesTicker(event, base)) return true;
  if (includesSector(event, sector)) return true;
  if (event.type === "cbr_rate") return true;
  return isIndexExpiration(event);
}

function relevantBond(event: CalendarEvent, base: string): boolean {
  if (includesTicker(event, base)) return true;
  if (event.type === "cbr_rate") return true;
  return isTaxLegislation(event);
}

function relevantMacroCredit(event: CalendarEvent): boolean {
  if (isDkp(event)) return true;
  if (event.type === "tax_deadline") return true;
  return isTaxLegislation(event);
}

function relevantMacroIndex(event: CalendarEvent): boolean {
  if (event.type === "cbr_rate") return true;
  if (isIndexExpiration(event) || event.type === "moex_index_review") return true;
  if (event.type === "moex_holiday") return true;
  return isGeneralLegislation(event) || isTaxLegislation(event);
}

/**
 * Фильтр релевантных событий для графика тикера (§4.1): акции — совпадение тикера
 * + события сектора + ДКП + индексные экспирации; облигации — свои потоки + ДКП +
 * налоговые законы; макро/индексные тикеры — по своей группе.
 */
export function relevantEventsForTicker(
  events: readonly CalendarEvent[],
  ticker: string,
): CalendarEvent[] {
  const base = baseTickerOf(ticker).toUpperCase();
  const kind = tickerKindOf(ticker);
  const out: CalendarEvent[] = [];
  for (const event of events) {
    if (event.status === "cancelled") continue;
    let relevant = false;
    if (kind === "equity") {
      const sector = sectorOfWatchlistTicker(base);
      relevant = sector !== null && relevantEquity(event, base, sector);
    } else if (kind === "bond") {
      relevant = relevantBond(event, base);
    } else if (kind === "macro_credit") {
      relevant = relevantMacroCredit(event);
    } else if (kind === "macro_index") {
      relevant = relevantMacroIndex(event);
    } else if (kind === "sector_index") {
      const sector = sectorIndexKey(ticker);
      relevant = event.type === "cbr_rate" || (sector !== null && includesSector(event, sector));
    }
    if (relevant) out.push(event);
  }
  return out;
}

/** Реэкспорт для ручного дровера: допустимые ключи воздействия (валидация impact_rules). */
export const CALENDAR_LEGAL_RULE_KEYS: readonly LegalRuleKey[] =
  Object.values(LEGAL_CATEGORIES).flat();
