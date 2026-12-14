/**
 * @fileoverview Кривая RUONIA (ЦБ РФ, hd_base/ruonia/dynamics) для «Тестера стратегий»:
 * парсер HTML-таблицы `table.data` + SQLite-кеш `ruonia_daily` с TTL 12 ч,
 * инкрементальной догрузкой и stale-fallback.
 *
 * Инварианты: даты — `DD.MM.YYYY` → ISO, ставка с запятой → число 0..100;
 * пустая/битая страница бросает и не затирает кеш; порядок — по возрастанию даты.
 */

import type Database from "better-sqlite3";
import { fetchWithTimeout } from "./http";
import type { RuoniaPoint } from "../src/shared/ruonia-curve";

const RUONIA_URL = "https://www.cbr.ru/hd_base/ruonia/dynamics/";
const TTL_MS = 12 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 25_000;
const WARMUP_DELAY_MS = 2_000;
const OVERLAP_DAYS = 7;
const HISTORY_START_ISO = "2010-01-01";
const MS_PER_DAY = 86_400_000;
const UA = "Mozilla/5.0 (compatible; invest-app/1.0; +ruonia)";

export interface RuoniaResponse {
  points: RuoniaPoint[];
  stale: boolean;
  fetchedAt: string | null;
}

interface RuoniaRow {
  rate_date: string;
  rate_pct: number;
  fetched_at: string;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").trim();
}

function ruToIso(raw: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function isoToRu(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}.${month}.${year}`;
}

function daysBeforeIso(iso: string, days: number): string {
  const ts = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts - days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Парсер HTML ЦБ → точки RUONIA (asc по дате).
 * Бросает Error, если таблицы `table.data` нет или не распарсено ни одной строки.
 */
export function parseRuoniaHtml(html: string): RuoniaPoint[] {
  const tableStart = html.search(/<table[^>]*class="[^"]*\bdata\b/i);
  if (tableStart < 0) throw new Error("ruonia: table not found (redesign or captcha)");
  const tableEnd = html.indexOf("</table>", tableStart);
  if (tableEnd < 0) throw new Error("ruonia: table malformed");
  const table = html.slice(tableStart, tableEnd);
  const byDate = new Map<string, number>();
  for (const rowMatch of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowMatch[1]!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripTags(m[1]!));
    if (cells.length < 2) continue;
    const isoDate = ruToIso(cells[0]!);
    if (isoDate === null) continue;
    const rate = Number(cells[1]!.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) continue;
    byDate.set(isoDate, rate);
  }
  if (byDate.size === 0) throw new Error("ruonia: no valid rows parsed");
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, ratePct]) => ({ date, ratePct }));
}

function readMeta(db: Database.Database): { lastDate: string | null; fetchedAt: string | null } {
  const row = db.prepare(
    "SELECT MAX(rate_date) AS lastDate, MAX(fetched_at) AS fetchedAt FROM ruonia_daily",
  ).get() as { lastDate: string | null; fetchedAt: string | null };
  return { lastDate: row.lastDate ?? null, fetchedAt: row.fetchedAt ?? null };
}

function readPoints(db: Database.Database, from?: string): RuoniaPoint[] {
  const rows = from
    ? db.prepare("SELECT rate_date, rate_pct FROM ruonia_daily WHERE rate_date >= ? ORDER BY rate_date").all(from)
    : db.prepare("SELECT rate_date, rate_pct FROM ruonia_daily ORDER BY rate_date").all();
  return (rows as Array<{ rate_date: string; rate_pct: number }>).map((r) => ({ date: r.rate_date, ratePct: r.rate_pct }));
}

function writePoints(db: Database.Database, points: RuoniaPoint[], fetchedAt: string): void {
  const upsert = db.prepare(
    "INSERT OR REPLACE INTO ruonia_daily (rate_date, rate_pct, fetched_at) VALUES (?, ?, ?)",
  );
  const touch = db.prepare("UPDATE ruonia_daily SET fetched_at = ? WHERE rate_date = (SELECT MAX(rate_date) FROM ruonia_daily)");
  db.transaction(() => {
    for (const p of points) upsert.run(p.date, p.ratePct, fetchedAt);
    touch.run(fetchedAt);
  })();
}

function isFresh(fetchedAt: string | null, now: Date): boolean {
  if (fetchedAt === null) return false;
  const ts = Date.parse(fetchedAt);
  return Number.isFinite(ts) && now.getTime() - ts < TTL_MS && now.getTime() >= ts;
}

async function fetchRuoniaPage(fromIso: string, toIso: string): Promise<RuoniaPoint[]> {
  const url = `${RUONIA_URL}?UniDbQuery.Posted=True&UniDbQuery.From=${isoToRu(fromIso)}&UniDbQuery.To=${isoToRu(toIso)}`;
  const resp = await fetchWithTimeout(url, { timeoutMs: FETCH_TIMEOUT_MS, headers: { "User-Agent": UA } });
  if (!resp.ok) throw new Error(`ruonia: HTTP ${resp.status}`);
  return parseRuoniaHtml(await resp.text());
}

/** Публичная загрузка кривой RUONIA (кеш → инкрементальный запрос → stale-fallback). */
export async function loadRuonia(
  db: Database.Database,
  opts: { from?: string; refresh?: boolean; now?: Date } = {},
): Promise<RuoniaResponse> {
  const now = opts.now ?? new Date();
  const meta = readMeta(db);
  if (!opts.refresh && isFresh(meta.fetchedAt, now) && meta.lastDate !== null) {
    return { points: readPoints(db, opts.from), stale: false, fetchedAt: meta.fetchedAt };
  }
  const fetchFrom = meta.lastDate !== null
    ? daysBeforeIso(meta.lastDate, OVERLAP_DAYS)
    : HISTORY_START_ISO;
  const fetchTo = now.toISOString().slice(0, 10);
  try {
    const fresh = await fetchRuoniaPage(fetchFrom, fetchTo);
    const fetchedAt = now.toISOString();
    writePoints(db, fresh, fetchedAt);
    return { points: readPoints(db, opts.from), stale: false, fetchedAt };
  } catch (error) {
    const cached = readPoints(db, opts.from);
    if (cached.length > 0) {
      return { points: cached, stale: true, fetchedAt: meta.fetchedAt };
    }
    throw error;
  }
}

/** Прочитать закешированную кривую (без сети) — для CLI кросс-секции. */
export function readStoredRuonia(db: Database.Database): RuoniaPoint[] {
  return readPoints(db);
}

/** Фоновый прогрев кривой при старте сервера (не блокирует listen). */
export function scheduleRuoniaWarmup(db: Database.Database): void {
  const timer = setTimeout(() => {
    void loadRuonia(db).catch((e) => console.error("RUONIA warmup failed:", (e as Error).message));
  }, WARMUP_DELAY_MS);
  timer.unref?.();
}
