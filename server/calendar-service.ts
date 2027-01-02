/**
 * @fileoverview Сборка ответа календаря и SWR-оркестрация (ТЗ-2 §3.3/§5).
 * Слияние кешей ЦБ + MOEX + дивидендов watchlist + `legislative_watch` (ТЗ-1) +
 * налоговых дат + ручных событий; приватный слой (лоты/ЛДВ/portfolioMatch) —
 * только при canReadPrivateProfile. Падение источника не роняет ответ.
 */

import type Database from "better-sqlite3";
import { moscowTodayIso } from "./legislation-store";
import {
  buildLdvEventsForLots, buildMoexIndexReviewDates, buildRuTaxDeadlines,
} from "../src/shared/calendar-tax-dates";
import { mergeAndNormalizeEvents } from "../src/shared/calendar-core";
import { projectLegislationToCalendarItems } from "../src/shared/legislation-rules";
import { WATCHLIST_TICKER_SECTOR } from "../src/shared/calendar-binding";
import type { CalendarEvent, CalendarResponse, CalendarSourceHealth } from "../src/shared/calendar-types";
import type { SectorKey } from "../src/shared/sector-rules";
import { fetchCbrCalendarEvents } from "./calendar-cbr";
import { fetchBondizationEvents, parseIssCalendarDailytable, parseIssFortsExpirations } from "./calendar-iss";
import { fetchWatchlistDividends } from "./calendar-dividends";
import { fetchWithTimeout } from "./http";
import { listLegislation } from "./legislation-store";
import { listLots } from "./portfolio-store";
import {
  isCacheFresh, listManualEvents, markSyncError, readSyncCache, saveSyncCache,
  type CacheSnapshot,
} from "./calendar-store";

const ISS_DAILYTABLE_URL = "http://iss.moex.com/iss/engines/stock.json?iss.meta=off&iss.only=dailytable";
const ISS_FORTS_URL = "http://iss.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities.json"
  + "?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME,LASTTRADEDATE,ASSETCODE";

export type CalendarSyncGroup = "cbr" | "moex" | "dividends" | "bonds";
export const SYNC_GROUPS: readonly CalendarSyncGroup[] = ["cbr", "moex", "dividends", "bonds"];

const inFlight = new Map<string, Promise<void>>();

function yearsAround(todayMsk: string): number[] {
  const year = Number(todayMsk.slice(0, 4));
  return [year, year + 1];
}

// --- Отдельные источники: загрузка + запись валидного кеша ---

async function loadSource(db: Database.Database, sourceKey: string, load: () => Promise<CalendarEvent[]>): Promise<void> {
  try {
    saveSyncCache(db, sourceKey, await load());
  } catch (err) {
    markSyncError(db, sourceKey, (err as Error).message);
  }
}

async function syncCbr(db: Database.Database, todayMsk: string): Promise<void> {
  await loadSource(db, "cbr:cal_mp", () => fetchCbrCalendarEvents(yearsAround(todayMsk)));
}

async function syncMoex(db: Database.Database): Promise<void> {
  await loadSource(db, "moex:holidays", async () => {
    const response = await fetchWithTimeout(ISS_DAILYTABLE_URL);
    if (!response.ok) throw new Error(`dailytable HTTP ${response.status}`);
    return parseIssCalendarDailytable(await response.json() as Record<string, unknown>);
  });
  await loadSource(db, "moex:forts", async () => {
    const response = await fetchWithTimeout(ISS_FORTS_URL);
    if (!response.ok) throw new Error(`forts HTTP ${response.status}`);
    return parseIssFortsExpirations(await response.json() as Record<string, unknown>);
  });
}

function holidaysFromCache(db: Database.Database): string[] {
  return readSyncCache(db, "moex:holidays")?.events
    .filter((e) => e.type === "moex_holiday" && e.title.includes("Нерабочий день"))
    .map((e) => e.date) ?? [];
}

async function syncDividends(db: Database.Database, holidays: readonly string[]): Promise<void> {
  const secids = Object.keys(WATCHLIST_TICKER_SECTOR);
  const batches = await fetchWatchlistDividends(secids, holidays);
  for (const batch of batches) {
    if (batch.error !== null) markSyncError(db, `div:${batch.secid}`, batch.error);
    else saveSyncCache(db, `div:${batch.secid}`, batch.events);
  }
}

async function syncBonds(db: Database.Database, secids: readonly string[]): Promise<void> {
  for (const secid of secids) {
    await loadSource(db, `bond:${secid}`, () => fetchBondizationEvents(secid));
  }
}

/** SWR: дедуп per-группы — параллельные вызовы ждут один и тот же промис. */
export function ensureSyncGroup(
  db: Database.Database,
  group: CalendarSyncGroup,
  privateBondSecids: readonly string[] = [],
): Promise<void> {
  const pending = inFlight.get(group);
  if (pending) return pending;
  const todayMsk = moscowTodayIso();
  const job: Promise<void> = (async () => {
    if (group === "cbr") return syncCbr(db, todayMsk);
    if (group === "moex") return syncMoex(db);
    if (group === "dividends") return syncDividends(db, holidaysFromCache(db));
    return syncBonds(db, privateBondSecids);
  })()
    .catch((err) => { console.error(`[calendar-sync:${group}]`, (err as Error).message); })
    .finally(() => { inFlight.delete(group); });
  inFlight.set(group, job);
  return job;
}

export function isGroupInFlight(group: CalendarSyncGroup): boolean {
  return inFlight.has(group);
}

// --- Сборка авто-событий из кешей ---

function cacheEvents(db: Database.Database, sourceKey: string): CalendarEvent[] {
  return readSyncCache(db, sourceKey)?.events ?? [];
}

function cacheHealth(
  db: Database.Database,
  sourceKey: string,
  nowMs: number,
  error: string | null,
): CalendarSourceHealth {
  const snapshot: CacheSnapshot | null = readSyncCache(db, sourceKey);
  // Пустой payload (источник ещё не был успешно загружен) — тоже stale, иначе панель
  // показывает «свежие» пустые данные при last_error (см. calendar_sync_cache).
  const stale = snapshot === null || !isCacheFresh(snapshot, nowMs) || snapshot.events.length === 0;
  return { key: sourceKey, updatedAt: snapshot?.fetchedAt ?? null, stale, error: error ?? snapshot?.lastError ?? null };
}

function legislationEvents(db: Database.Database): CalendarEvent[] {
  return listLegislation(db, {}).flatMap((row) =>
    projectLegislationToCalendarItems(row).map((item) => ({
      id: item.key,
      date: item.date,
      timeMsk: null,
      timezone: "Europe/Moscow" as const,
      type: "legislation",
      category: "legislation",
      importance: item.importance,
      status: item.status,
      unconfirmed: item.unconfirmed,
      movedFromDate: null,
      title: item.title,
      details: `Закон (${item.stage})${item.code !== null ? ` · ${item.code}` : ""}`,
      tickers: item.tickers,
      sectors: item.sectors as SectorKey[],
      impactRules: item.rules as CalendarEvent["impactRules"],
      sourceKind: "legislation" as const,
      sourceName: item.sourceName,
      sourceUrl: item.sourceUrl,
      forecast: item.probability === null ? null : `Вероятность ${Math.round(item.probability * 100)} %`,
      actual: null,
      previous: null,
      recordDate: null,
    })));
}

/** Всё авто: кеши источников + налоговые даты + ориентиры MOEX + законы (0 HTTP на лету). */
export function collectAutoEvents(db: Database.Database, todayMsk: string): CalendarEvent[] {
  const years = yearsAround(todayMsk);
  return [
    ...cacheEvents(db, "cbr:cal_mp"),
    ...cacheEvents(db, "moex:holidays"),
    ...cacheEvents(db, "moex:forts"),
    ...Object.keys(WATCHLIST_TICKER_SECTOR).flatMap((secid) => cacheEvents(db, `div:${secid}`)),
    ...buildRuTaxDeadlines(years[0]!, todayMsk),
    ...buildRuTaxDeadlines(years[1]!, todayMsk),
    ...buildMoexIndexReviewDates(years[0]!, todayMsk),
    ...buildMoexIndexReviewDates(years[1]!, todayMsk),
    ...legislationEvents(db),
  ];
}

/** Облигационные asset_class лотов — только они гоняются в ISS bondization (P1-4б). */
const BOND_LOT_ASSET_CLASSES: ReadonlySet<string> = new Set([
  "ofz_pd_ladder", "corporate_bonds", "replacement_bonds", "bonds",
]);

export function isBondLotAssetClass(assetClass: string): boolean {
  return BOND_LOT_ASSET_CLASSES.has(assetClass);
}

interface PortfolioLayer {
  lots: Array<{ secid: string; account_type: string; buy_date: string }>;
  ldvEvents: CalendarEvent[];
  bondSecids: string[];
}

function portfolioLayer(db: Database.Database, todayMsk: string): PortfolioLayer {
  const openLots = listLots(db, "open");
  const lots = openLots.map((lot) => ({
    secid: lot.secid, account_type: lot.account_type, buy_date: lot.buy_date,
  }));
  return {
    lots,
    ldvEvents: buildLdvEventsForLots(lots, todayMsk),
    bondSecids: [...new Set(
      openLots.filter((lot) => isBondLotAssetClass(lot.asset_class)).map((lot) => lot.secid),
    )],
  };
}

/** portfolioMatch: только счётчики (лотCount/счета/SECID), никаких сумм (приватность §5). */
function enrichPortfolioMatch(events: CalendarEvent[], lots: PortfolioLayer["lots"]): CalendarEvent[] {
  return events.map((event) => {
    const matched = lots.filter((lot) => event.tickers.includes(lot.secid));
    if (matched.length === 0) return event;
    return {
      ...event,
      portfolioMatch: {
        lotCount: matched.length,
        accounts: [...new Set(matched.map((lot) => lot.account_type))],
        secids: [...new Set(matched.map((lot) => lot.secid))],
      },
    };
  });
}

export interface CalendarBuildOptions {
  db: Database.Database;
  canReadPrivateProfile: boolean;
  onlyPortfolio?: boolean;
  extraBondSecids?: readonly string[];
  todayMsk?: string;
}

/** Сборка CalendarResponse (GET /api/calendar/events): слияние + приватный слой + SWR-флаги. */
export function buildCalendarResponse(options: CalendarBuildOptions): CalendarResponse {
  const todayMsk = options.todayMsk ?? moscowTodayIso();
  const layer = options.canReadPrivateProfile ? portfolioLayer(options.db, todayMsk) : null;
  const publicBondSecids = [...new Set([...(options.extraBondSecids ?? [])])];
  const bondSecids = layer === null
    ? publicBondSecids
    : [...new Set([...publicBondSecids, ...layer.bondSecids])];
  const auto = [
    ...collectAutoEvents(options.db, todayMsk),
    ...bondSecids.flatMap((secid) => cacheEvents(options.db, `bond:${secid}`)),
  ];
  const manual = listManualEvents(options.db);
  const merged = layer !== null
    ? enrichPortfolioMatch(mergeAndNormalizeEvents([...auto, ...layer.ldvEvents], manual, todayMsk), layer.lots)
    : mergeAndNormalizeEvents(auto, manual, todayMsk);
  const nowMs = Date.now();
  const healthKeys = [...publicBondSecids.map((secid) => `bond:${secid}`)];
  const sources = ["cbr:cal_mp", "moex:holidays", "moex:forts", ...healthKeys]
    .map((key) => cacheHealth(options.db, key, nowMs, null));
  return {
    todayMsk,
    events: merged,
    sources,
    stale: sources.some((source) => source.stale),
    revalidating: SYNC_GROUPS.some(isGroupInFlight),
    // C9 ТЗ-2 §7: аноним → true, сессия/Bearer → false (без утечки факта наличия лотов).
    portfolioLocked: layer === null,
  };
}

/** Фоновый прогрев: протухшие кеши обновляются без блокировки ответа (SWR, §5). */
export function warmStaleSources(
  db: Database.Database,
  canReadPrivateProfile: boolean,
  todayMsk: string,
  extraBondSecids: readonly string[] = [],
): void {
  const nowMs = Date.now();
  const isStale = (key: string): boolean => {
    const snapshot = readSyncCache(db, key);
    return snapshot === null || !isCacheFresh(snapshot, nowMs) || snapshot.events.length === 0;
  };
  if (isStale("cbr:cal_mp")) void ensureSyncGroup(db, "cbr");
  if (isStale("moex:holidays") || isStale("moex:forts")) void ensureSyncGroup(db, "moex");
  if (Object.keys(WATCHLIST_TICKER_SECTOR).some((s) => isStale(`div:${s}`))) {
    void ensureSyncGroup(db, "dividends");
  }
  const bondSecids = [...new Set(extraBondSecids)];
  if (canReadPrivateProfile) {
    for (const secid of portfolioLayer(db, todayMsk).bondSecids) bondSecids.push(secid);
  }
  const staleBonds = bondSecids.filter((s) => isStale(`bond:${s}`));
  if (staleBonds.length > 0) void ensureSyncGroup(db, "bonds", staleBonds);
}

export const CALENDAR_SYNC_GROUP_KEYS = SYNC_GROUPS;
