/**
 * @fileoverview GLI Этап G4: резолюция Polymarket-контрактов `metric='event'`.
 * Исходы хранятся в observations (`metric='event'`, `source='event_res:'||author`)
 * — без миграций и без коллизий при совпадении target_date у разных контрактов.
 * docs/ai/spec-gli-stage4.md §2.5.
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";

export const EVENT_RES_SOURCE_PREFIX = "event_res:";
export const POLYMARKET_YES_MIN = 0.99;
export const POLYMARKET_NO_MAX = 0.01;
const GAMMA_API_BASE = "https://gamma-api.polymarket.com/markets";
const GAMMA_TIMEOUT_MS = 8_000;
const MAX_RESOLVE_BATCH = 20;

export type EventOutcome = 0 | 1;

export function eventResolutionSource(author: string): string {
  return EVENT_RES_SOURCE_PREFIX + author.trim();
}

function toFinite(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** outcomePrices: JSON-строка или массив строк/чисел → [pYes, pNo] | null. */
function parseOutcomePrices(raw: unknown): [number, number] | null {
  let arr: unknown[] | null = null;
  if (typeof raw === "string") {
    try { arr = JSON.parse(raw) as unknown[]; } catch { return null; }
  } else if (Array.isArray(raw)) {
    arr = raw;
  }
  if (!Array.isArray(arr) || arr.length < 2) return null;
  const pYes = toFinite(arr[0]);
  const pNo = toFinite(arr[1]);
  if (pYes === null || pNo === null) return null;
  return [pYes, pNo];
}

/** Закрытый рынок с крайними ценами → 0|1; иначе null (не резолвится автоматически). */
export function parsePolymarketResolution(market: unknown): EventOutcome | null {
  if (typeof market !== "object" || market === null) return null;
  const m = market as Record<string, unknown>;
  if (m.closed !== true) return null;
  const prices = parseOutcomePrices(m.outcomePrices);
  if (prices === null) return null;
  const [pYes, pNo] = prices;
  if (pYes >= POLYMARKET_YES_MIN && pNo <= POLYMARKET_NO_MAX) return 1;
  if (pYes <= POLYMARKET_NO_MAX && pNo >= POLYMARKET_YES_MIN) return 0;
  return null;
}

export function upsertEventResolution(
  db: Database.Database,
  params: { author: string; targetDate: string; outcome: EventOutcome },
): void {
  db.prepare(
    `INSERT INTO observations (metric, as_of_date, value, source) VALUES ('event', ?, ?, ?)
     ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value`,
  ).run(params.targetDate, params.outcome, eventResolutionSource(params.author));
}

export function lookupEventResolution(
  db: Database.Database,
  author: string,
  targetDate: string,
): EventOutcome | null {
  const row = db.prepare(
    "SELECT value FROM observations WHERE metric = 'event' AND as_of_date = ? AND source = ?",
  ).get(targetDate, eventResolutionSource(author)) as { value: number } | undefined;
  if (row === undefined) return null;
  return row.value === 0 || row.value === 1 ? (row.value as EventOutcome) : null;
}

export interface PolymarketResolveSummary {
  checked: number;
  resolved: number;
  skipped: number;
  errors: string[];
}

interface PendingEventRow {
  author: string | null;
  target_date: string;
  notes: string | null;
}

const NOTES_SLUG_PATTERNS: readonly RegExp[] = [
  /(?:^|[?&/\s])slug[=:]\s*([a-z0-9][a-z0-9-]*)/i,
  /\/markets?\/([a-z0-9][a-z0-9-]*)/i,
];

/** Валидный слаг Gamma API: строчные буквы/цифры/дефисы, не начинается с дефиса. */
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Слаг контракта (G4 P2 polish): ПРИОРИТЕТ notes (валидация SLUG_RE), потом
 *  author после префикса polymarket (trim + валидация SLUG_RE). Человекочитаемый
 *  author без валидного слага → null (skipped), а не мусорный HTTP-запрос к Gamma. */
export function slugOf(row: PendingEventRow): string | null {
  const notes = row.notes ?? "";
  for (const re of NOTES_SLUG_PATTERNS) {
    const m = re.exec(notes);
    const candidate = m?.[1]?.toLowerCase();
    if (candidate !== undefined && candidate !== "" && SLUG_RE.test(candidate)) return candidate;
  }
  if (row.author !== null) {
    const trimmed = row.author.trim();
    if (trimmed.toLowerCase().startsWith("polymarket")) {
      const fromAuthor = trimmed.slice("polymarket".length).replace(/^[:\s]+/, "").trim();
      if (fromAuthor !== "" && SLUG_RE.test(fromAuthor)) return fromAuthor;
    }
  }
  return null;
}

/** Синхронизация: закрытые Polymarket-события без резолва → Gamma API → observations. */
export async function resolveClosedPolymarketEvents(
  db: Database.Database,
  fetcher: typeof fetchWithTimeout = fetchWithTimeout,
): Promise<PolymarketResolveSummary> {
  // Уже разрезолвленные исключаются в SQL (иначе LIMIT залипает на первых 20 строках).
  const rows = db.prepare(
    `SELECT f.author, f.target_date, f.notes FROM forecasts f
     WHERE f.metric = 'event' AND f.source = 'polymarket'
       AND LOWER(TRIM(f.author)) LIKE 'polymarket%'
       AND f.target_date <= date('now', '+1 day')
       AND NOT EXISTS (
         SELECT 1 FROM observations o
         WHERE o.metric = 'event' AND o.as_of_date = f.target_date
           AND o.source = 'event_res:' || TRIM(f.author)
       )
     ORDER BY f.target_date ASC, f.author ASC
     LIMIT ?`,
  ).all(MAX_RESOLVE_BATCH) as PendingEventRow[];
  const summary: PolymarketResolveSummary = { checked: 0, resolved: 0, skipped: 0, errors: [] };
  for (const row of rows) {
    if (row.author === null) { summary.skipped += 1; continue; }
    if (lookupEventResolution(db, row.author, row.target_date) !== null) { summary.skipped += 1; continue; }
    const slug = slugOf(row);
    if (slug === null) { summary.skipped += 1; continue; }
    summary.checked += 1;
    try {
      const resp = await fetcher(`${GAMMA_API_BASE}?slug=${encodeURIComponent(slug)}`, {
        timeoutMs: GAMMA_TIMEOUT_MS,
      });
      if (!resp.ok) throw new Error(`gamma HTTP ${resp.status} для ${slug}`);
      const markets = (await resp.json()) as unknown[];
      const outcome = parsePolymarketResolution(markets[0]);
      if (outcome === null) { summary.skipped += 1; continue; }
      upsertEventResolution(db, { author: row.author, targetDate: row.target_date, outcome });
      summary.resolved += 1;
    } catch (err) {
      summary.errors.push(`resolve ${slug}: ${(err as Error).message}`);
    }
  }
  return summary;
}
