/**
 * @fileoverview MOEX ISS /history/ прокси для тела облигации: резолв борды,
 * пагинация, инкрементальный догруз и SQLite-кеш (bond_history_daily).
 * HTTP-only ISS (HTTPS на этой сети не проходит), stale-fallback при сбоях.
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout, isHostCoolingDown, isRecord } from "./http";
import { parseIsoDate, toIsoDate } from "../src/shared/bond-dates";
import {
  normalizeFaceUnit, parseBondHistoryPage, type BondHistoryPoint, type BondHistoryResponse,
} from "../src/shared/bond-history";
import { attachFxRates, loadCbrFxHistory } from "./cbr-fx-history";
import {
  lastBondHistoryFetch, readBondHistory, touchBondHistoryFetch, writeBondHistory,
  type BondHistoryStored,
} from "./bond-history-schema";

const ISS_ROOT = "http://iss.moex.com/iss";
const HISTORY_PAGE_SIZE = 100;
const HISTORY_MAX_PAGES = 40;
const HISTORY_TOTAL_TIMEOUT_MS = 25_000;
const HISTORY_PAGE_TIMEOUT_MS = 8_000;
const HISTORY_TTL_MS = 3_600_000;
const BOARD_TTL_MS = 86_400_000;
const BOARD_PATTERN = /^[A-Z0-9]{2,8}$/;
const SECID_PATTERN = /^[A-Z0-9_-]{3,20}$/;
const DEFAULT_BOARD = "TQOB";
const DAY_MS = 86_400_000;

/** Следующий календарный день (ISO → ISO); мусор возвращается как есть. */
function addDaysIso(iso: string, days: number): string {
  const ms = parseIsoDate(iso);
  return ms === null ? iso : toIsoDate(ms + days * DAY_MS);
}
const HISTORY_COLUMNS = [
  "TRADEDATE", "TRADINGSESSION", "OPEN", "HIGH", "LOW", "CLOSE",
  "LEGALCLOSEPRICE", "WAPRICE", "FACEVALUE", "FACEUNIT", "YIELDCLOSE", "VOLUME", "VALUE",
].join(",");

interface BoardEntry { boardId: string; ts: number }

const boardCache = new Map<string, BoardEntry>();
const inFlight = new Map<string, Promise<BondHistoryResponse>>();

export class BondHistoryUnavailableError extends Error {
  readonly unavailable = true;
  constructor(message: string) {
    super(message);
    this.name = "BondHistoryUnavailableError";
  }
}

/** Резолв основной борды бумаги (is_primary=1, market=bonds); RAM-кеш 24 ч. */
export async function resolvePrimaryBoard(secid: string): Promise<string> {
  const cached = boardCache.get(secid);
  if (cached !== undefined && Date.now() - cached.ts < BOARD_TTL_MS) return cached.boardId;
  const url = `${ISS_ROOT}/securities/${encodeURIComponent(secid)}.json?iss.meta=off&iss.only=boards`;
  const resp = await fetchWithTimeout(url, { timeoutMs: HISTORY_PAGE_TIMEOUT_MS });
  if (!resp.ok) throw new BondHistoryUnavailableError(`MOEX boards HTTP ${resp.status}`);
  const raw: unknown = await resp.json();
  const boardId = pickPrimaryBoard(raw);
  if (boardId === null) throw new BondHistoryUnavailableError(`MOEX: no bond board for ${secid}`);
  boardCache.set(secid, { boardId, ts: Date.now() });
  return boardId;
}

function pickPrimaryBoard(raw: unknown): string | null {
  if (!isRecord(raw) || !isRecord(raw.boards)) return null;
  const table = raw.boards;
  if (!Array.isArray(table.columns) || !Array.isArray(table.data)) return null;
  const columns = table.columns.filter((c): c is string => typeof c === "string");
  const idx = (name: string): number => columns.indexOf(name);
  const rows = table.data.filter((row): row is unknown[] => Array.isArray(row));
  const read = (row: unknown[], name: string): unknown => {
    const at = idx(name);
    return at >= 0 && at < row.length ? row[at] : null;
  };
  const traded = rows.filter((row) => read(row, "market") === "bonds" && read(row, "is_traded") === 1);
  const primary = traded.find((row) => read(row, "is_primary") === 1);
  const chosen = primary ?? traded[0];
  const boardId = chosen ? read(chosen, "boardid") : null;
  return typeof boardId === "string" && BOARD_PATTERN.test(boardId) ? boardId : null;
}

function historyUrl(secid: string, boardId: string, start: number, from?: string): string {
  const fromParam = from !== undefined ? `&from=${encodeURIComponent(from)}` : "";
  return `${ISS_ROOT}/history/engines/stock/markets/bonds/boards/${encodeURIComponent(boardId)}`
    + `/securities/${encodeURIComponent(secid)}.json?iss.meta=off&tradingsession=3`
    + `&limit=${HISTORY_PAGE_SIZE}&start=${start}&history.columns=${HISTORY_COLUMNS}${fromParam}`;
}

/** Инъекция HTTP-получателя для тестов (по умолчанию — fetchWithTimeout с cooldown). */
export type BondHistoryFetcher = (url: string, options?: { timeoutMs?: number }) => Promise<Response>;

const defaultFetcher: BondHistoryFetcher = (url, options) => fetchWithTimeout(url, options);

interface FetchOutcome { points: BondHistoryPoint[]; truncated: boolean }

/** Полный бэкфилл с нуля; обрыв по таймауту/сети → исключение (обрубок не пишем). */
async function fetchFullHistory(
  secid: string,
  boardId: string,
  fetcher: BondHistoryFetcher,
): Promise<FetchOutcome> {
  const startedAt = Date.now();
  const points: BondHistoryPoint[] = [];
  let carryFace = 1000;
  let carryUnit = "RUB";
  for (let page = 0; page < HISTORY_MAX_PAGES; page += 1) {
    if (Date.now() - startedAt > HISTORY_TOTAL_TIMEOUT_MS) {
      throw new BondHistoryUnavailableError("MOEX history: total timeout");
    }
    const resp = await fetcher(historyUrl(secid, boardId, page * HISTORY_PAGE_SIZE), {
      timeoutMs: HISTORY_PAGE_TIMEOUT_MS,
    });
    if (!resp.ok) throw new BondHistoryUnavailableError(`MOEX history HTTP ${resp.status}`);
    const parsed = parseBondHistoryPage(await resp.json(), carryFace, carryUnit);
    points.push(...parsed.points);
    const last = parsed.points[parsed.points.length - 1];
    if (last) { carryFace = last.faceValue; carryUnit = last.faceUnit; }
    if (parsed.rawRowCount < HISTORY_PAGE_SIZE) return { points, truncated: false };
  }
  return { points, truncated: true };
}

/** Инкрементальный догруз: from = день после последней сохранённой даты. */
async function fetchIncremental(
  secid: string,
  boardId: string,
  latestDate: string,
  fetcher: BondHistoryFetcher,
): Promise<FetchOutcome> {
  const startedAt = Date.now();
  const from = addDaysIso(latestDate, 1);
  const points: BondHistoryPoint[] = [];
  let carryFace = 1000;
  let carryUnit = "RUB";
  for (let page = 0; page < 3; page += 1) {
    if (Date.now() - startedAt > HISTORY_TOTAL_TIMEOUT_MS) {
      throw new BondHistoryUnavailableError("MOEX history: total timeout");
    }
    const resp = await fetcher(historyUrl(secid, boardId, page * HISTORY_PAGE_SIZE, from), {
      timeoutMs: HISTORY_PAGE_TIMEOUT_MS,
    });
    if (!resp.ok) throw new BondHistoryUnavailableError(`MOEX history HTTP ${resp.status}`);
    const parsed = parseBondHistoryPage(await resp.json(), carryFace, carryUnit);
    points.push(...parsed.points);
    const last = parsed.points[parsed.points.length - 1];
    if (last) { carryFace = last.faceValue; carryUnit = last.faceUnit; }
    if (parsed.rawRowCount < HISTORY_PAGE_SIZE) break;
  }
  return { points, truncated: false };
}

function storedToResponse(
  secid: string,
  boardId: string,
  rows: BondHistoryStored[],
  cached: boolean,
  stale: boolean,
): BondHistoryResponse {
  const last = rows[rows.length - 1];
  return {
    secid,
    boardId,
    faceUnit: last?.faceUnit ?? "RUB",
    points: rows,
    cached,
    stale,
  };
}

/** Валютная бумага: присоединить курс ЦБ к точкам; сбой ЦБ не валит ответ. */
async function withFxRates(
  db: Database.Database,
  response: BondHistoryResponse,
  refresh: boolean,
): Promise<BondHistoryResponse> {
  const first = response.points[0];
  if (normalizeFaceUnit(response.faceUnit) === "RUB" || first === undefined) return response;
  try {
    const fxRows = await loadCbrFxHistory(db, response.faceUnit, first.date, refresh);
    return { ...response, points: attachFxRates(response.points, fxRows) };
  } catch (err) {
    console.warn(`CBR FX history attach failed (${response.secid}):`, (err as Error).message);
    return response;
  }
}

/** Загрузка истории с кешем: свежий кеш → инкремент → полный бэкфилл → stale. */
export async function loadBondHistory(
  db: Database.Database,
  secid: string,
  requestedBoard: string | null,
  refresh: boolean,
  fetcher: BondHistoryFetcher = defaultFetcher,
): Promise<BondHistoryResponse> {
  if (!SECID_PATTERN.test(secid)) throw new BondHistoryUnavailableError("invalid secid");
  if (requestedBoard !== null && !BOARD_PATTERN.test(requestedBoard)) {
    throw new BondHistoryUnavailableError("invalid board");
  }
  const boardId = requestedBoard !== null ? requestedBoard : await resolvePrimaryBoard(secid);
  const key = `${secid}:${boardId}`;
  const running = inFlight.get(key);
  if (running !== undefined) return running;
  const task = loadWithCache(db, secid, boardId, refresh, fetcher).finally(() => inFlight.delete(key));
  inFlight.set(key, task);
  return task;
}

async function loadWithCache(
  db: Database.Database,
  secid: string,
  boardId: string,
  refresh: boolean,
  fetcher: BondHistoryFetcher,
): Promise<BondHistoryResponse> {
  const cachedRows = readBondHistory(db, secid, boardId);
  const fetchedAt = lastBondHistoryFetch(db, secid, boardId);
  const fresh = fetchedAt !== null && Date.now() - Date.parse(fetchedAt) < HISTORY_TTL_MS;
  if (cachedRows.length > 0 && !refresh && fresh) {
    return withFxRates(db, storedToResponse(secid, boardId, cachedRows, true, false), refresh);
  }
  if (cachedRows.length === 0 && isHostCoolingDown(ISS_ROOT)) {
    throw new BondHistoryUnavailableError("MOEX host cooling down, no cache");
  }
  try {
    const latestDate = cachedRows[cachedRows.length - 1]?.date ?? null;
    const outcome = cachedRows.length > 0 && latestDate !== null
      ? await fetchIncremental(secid, boardId, latestDate, fetcher)
      : await fetchFullHistory(secid, boardId, fetcher);
    const fetchedNow = new Date().toISOString();
    const written = writeBondHistory(db, secid, boardId, outcome.points, fetchedNow);
    if (written === 0 && cachedRows.length > 0) touchBondHistoryFetch(db, secid, boardId, fetchedNow);
    const rows = readBondHistory(db, secid, boardId);
    const response = storedToResponse(secid, boardId, rows, false, false);
    if (outcome.truncated) response.truncated = true;
    return withFxRates(db, response, refresh);
  } catch (err) {
    if (cachedRows.length > 0) {
      return withFxRates(db, storedToResponse(secid, boardId, cachedRows, true, true), refresh);
    }
    throw err instanceof BondHistoryUnavailableError
      ? err : new BondHistoryUnavailableError((err as Error).message);
  }
}

/** Тестовый сброс RAM-кешей (борды и in-flight) без перезагрузки процесса. */
export function resetBondHistoryCaches(): void {
  boardCache.clear();
  inFlight.clear();
}
