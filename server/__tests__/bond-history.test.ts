import { beforeEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { applyBondHistorySchema } from "../bond-history-schema";
import {
  BondHistoryUnavailableError,
  loadBondHistory,
  resetBondHistoryCaches,
  type BondHistoryFetcher,
} from "../bond-history";

const COLUMNS = [
  "TRADEDATE", "TRADINGSESSION", "OPEN", "HIGH", "LOW", "CLOSE",
  "LEGALCLOSEPRICE", "WAPRICE", "FACEVALUE", "FACEUNIT", "YIELDCLOSE", "VOLUME", "VALUE",
];

function row(date: string, close: number, extra: Partial<Record<string, unknown>> = {}): unknown[] {
  const base: Record<string, unknown> = {
    TRADEDATE: date, TRADINGSESSION: 3, OPEN: close, HIGH: close, LOW: close, CLOSE: close,
    LEGALCLOSEPRICE: close, WAPRICE: close, FACEVALUE: 1000, FACEUNIT: "RUB",
    YIELDCLOSE: 16.5, VOLUME: 1000, VALUE: 990_000,
  };
  const merged = { ...base, ...extra };
  return COLUMNS.map((key) => merged[key]);
}

function pageOf(rows: unknown[][]): Response {
  const body = JSON.stringify({
    history: { columns: COLUMNS, data: rows },
    "history.cursor": { columns: ["INDEX", "TOTAL", "PAGESIZE"], data: [[0, rows.length, 100]] },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
}

interface CallLog { url: string }

const DAY_MS = 86_400_000;
/** Уникальные последовательные даты от базовой (без повторов и невалидных дней). */
function dateAt(startIso: string, offset: number): string {
  return new Date(Date.parse(`${startIso}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** Фейковый ISS: страницы 0/100 из готового массива строк; опционально падение. */
function fakeIss(rows: unknown[][], log: CallLog[], failOn?: number): BondHistoryFetcher {
  return async (url) => {
    log.push({ url });
    const start = Number(new URL(url).searchParams.get("start") ?? "0");
    const from = new URL(url).searchParams.get("from");
    const source = from === null ? rows : rows.filter((r) => String(r[0]) >= from);
    if (failOn !== undefined && log.length === failOn) {
      return new Response("boom", { status: 500 });
    }
    const startIndex = from === null ? start : 0;
    return pageOf(source.slice(startIndex, startIndex + 100));
  };
}

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  applyBondHistorySchema(db);
  resetBondHistoryCaches();
});

describe("server bond-history: SQLite-кеш и пагинация", () => {
  it("9. Две страницы бэкфилла пишутся в SQLite; повторный вызов — cached:true без сети", async () => {
    const rows: unknown[][] = [];
    for (let i = 0; i < 150; i += 1) rows.push(row(dateAt("2025-06-02", i), 90 + i / 10));
    const log: CallLog[] = [];
    const first = await loadBondHistory(db, "SU26238RMFS4", "TQOB", false, fakeIss(rows, log));
    expect(log).toHaveLength(2);
    expect(first.points).toHaveLength(150);
    expect(first.cached).toBe(false);
    expect(first.boardId).toBe("TQOB");
    const stored = db.prepare("SELECT COUNT(*) AS n FROM bond_history_daily").get() as { n: number };
    expect(stored.n).toBe(150);
    const callsAfterFirst = log.length;
    const second = await loadBondHistory(db, "SU26238RMFS4", "TQOB", false, fakeIss(rows, log));
    expect(log).toHaveLength(callsAfterFirst);
    expect(second.cached).toBe(true);
    expect(second.points).toHaveLength(150);
  });

  it("10. Инкрементальный догруз: from = день после последней даты, старая история не дублируется", async () => {
    const seed = [row("2026-12-15", 50), row("2026-12-16", 49.8)];
    await loadBondHistory(db, "SU26238RMFS4", "TQOB", false, fakeIss(seed, []));
    const fresh = [...seed, row("2026-12-17", 49.649)];
    const log: CallLog[] = [];
    const result = await loadBondHistory(db, "SU26238RMFS4", "TQOB", true, fakeIss(fresh, log));
    expect(log).toHaveLength(1);
    expect(log[0]?.url).toContain("from=2026-12-17");
    expect(log[0]?.url).toContain("start=0");
    expect(result.points.map((p) => p.date)).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
    const stored = db.prepare("SELECT COUNT(*) AS n FROM bond_history_daily").get() as { n: number };
    expect(stored.n).toBe(3);
  });

  it("11. Сбой ISS без кеша → BondHistoryUnavailableError; с кешем → stale:true и данные на месте", async () => {
    const failing: BondHistoryFetcher = async () => new Response("down", { status: 503 });
    await expect(loadBondHistory(db, "SU26238RMFS4", "TQOB", false, failing))
      .rejects.toBeInstanceOf(BondHistoryUnavailableError);
    const empty = db.prepare("SELECT COUNT(*) AS n FROM bond_history_daily").get() as { n: number };
    expect(empty.n).toBe(0);

    await loadBondHistory(db, "SU26238RMFS4", "TQOB", false, fakeIss([row("2026-12-16", 49.8)], []));
    const stale = await loadBondHistory(db, "SU26238RMFS4", "TQOB", true, failing);
    expect(stale.stale).toBe(true);
    expect(stale.cached).toBe(true);
    expect(stale.points).toHaveLength(1);
  });

  it("11b. Обрыв полного бэкфилла на второй странице не пишет обрубок", async () => {
    const rows: unknown[][] = [];
    for (let i = 0; i < 150; i += 1) rows.push(row(dateAt("2025-01-02", i), 95 + i / 100));
    const log: CallLog[] = [];
    await expect(loadBondHistory(db, "SU26238RMFS4", "TQOB", false, fakeIss(rows, log, 2)))
      .rejects.toBeInstanceOf(BondHistoryUnavailableError);
    const stored = db.prepare("SELECT COUNT(*) AS n FROM bond_history_daily").get() as { n: number };
    expect(stored.n).toBe(0);
  });

  it("11c. Валидация secid/board: мусор отклоняется до сети", async () => {
    const log: CallLog[] = [];
    await expect(loadBondHistory(db, "X", "TQOB", false, fakeIss([], log)))
      .rejects.toBeInstanceOf(BondHistoryUnavailableError);
    await expect(loadBondHistory(db, "SU26238RMFS4", "toolongboard", false, fakeIss([], log)))
      .rejects.toBeInstanceOf(BondHistoryUnavailableError);
    expect(log).toHaveLength(0);
  });
});
