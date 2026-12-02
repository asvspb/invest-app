/**
 * @fileoverview Sector Monitor REST: weekly snapshots, manual fundamentals/events, traffic light.
 * Pure rules live in src/shared/sector-rules.ts; here only data access and HTTP.
 */

import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import {
  SECTOR_WATCHLIST,
  computeRs6m,
  trafficLight,
  type SectorKey,
} from "../src/shared/sector-rules";
import { IMOEX_TICKER, backfillSectorHistory, fetchCurrent, getSeries, touchSeries } from "./sector-data";
import type { SectorRow, SectorSignal } from "../src/shared/types";

const DEFAULT_WEEKS = 26;
const SECTOR_KEYS = SECTOR_WATCHLIST.map((s) => s.key) as readonly string[];

const isSector = (value: unknown): value is SectorKey =>
  typeof value === "string" && SECTOR_KEYS.includes(value);

const bad = (res: Response, error: string): void => {
  res.status(400).json({ error });
};

/** ISO date of the current week's Monday (Moscow calendar). */
export function currentWeekIso(): string {
  const iso = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
  const d = new Date(`${iso}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

const latest = (sector: string): SectorRow | undefined =>
  getDb()
    .prepare(
      `SELECT si.*,
              (SELECT e.id FROM sector_events e WHERE e.sector = si.sector
               ORDER BY e.id DESC LIMIT 1) AS event_id
       FROM sector_indicators si WHERE si.sector = ? ORDER BY si.week DESC LIMIT 1`,
    )
    .get(sector) as SectorRow | undefined;

function previousRow(sector: string, week: string): SectorRow | undefined {
  return getDb()
    .prepare("SELECT * FROM sector_indicators WHERE sector = ? AND week < ? ORDER BY week DESC LIMIT 1")
    .get(sector, week) as SectorRow | undefined;
}

function colorOf(row: SectorRow): SectorSignal["color"] {
  return trafficLight({ row, previousColor: null }).color;
}

/** Weekly snapshot: current index values + RS from in-memory history (backfilled at start). */
export async function ensureWeekSnapshot(): Promise<void> {
  const week = currentWeekIso();
  const missing = SECTOR_WATCHLIST.some(
    (s) => !getDb()
      .prepare("SELECT 1 FROM sector_indicators WHERE sector = ? AND week = ?")
      .get(s.key, week),
  );
  if (!missing) return;
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });

  let imoexNow: number | null = null;
  try {
    imoexNow = await fetchCurrent(IMOEX_TICKER);
    if (imoexNow !== null) touchSeries(IMOEX_TICKER, imoexNow, day);
  } catch (err) {
    console.error("Sector snapshot IMOEX failed:", (err as Error).message);
  }
  const imoexSeries = getSeries(IMOEX_TICKER);
  const imoexValue = imoexNow ?? imoexSeries[imoexSeries.length - 1]?.value ?? 0;
  if (imoexValue === 0) return;

  for (const sector of SECTOR_WATCHLIST) {
    const exists = getDb()
      .prepare("SELECT 1 FROM sector_indicators WHERE sector = ? AND week = ?")
      .get(sector.key, week);
    if (exists) continue;
    try {
      let current: number | null = null;
      try {
        current = await fetchCurrent(sector.moexTicker);
      } catch (err) {
        console.error(`Sector snapshot ${sector.key} failed:`, (err as Error).message);
      }
      if (current !== null) touchSeries(sector.moexTicker, current, day);
      const series = getSeries(sector.moexTicker);
      const indexValue = current ?? series[series.length - 1]?.value ?? 0;
      if (indexValue === 0) continue;

      const rs = computeRs6m(series, imoexSeries);
      const prev = latest(sector.key);
      getDb()
        .prepare(
          `INSERT INTO sector_indicators
           (sector, week, index_value, imoex_value, rs_6m, margin_trend, margin_streak,
            regulatory_flag, regulatory_note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(sector, week) DO UPDATE SET
             index_value = excluded.index_value, imoex_value = excluded.imoex_value,
             rs_6m = excluded.rs_6m`,
        )
        .run(
          sector.key, week, indexValue, imoexValue, rs.rsPercent,
          prev?.margin_trend ?? null, prev?.margin_streak ?? null,
          prev?.regulatory_flag ?? 0, prev?.regulatory_note ?? null,
        );
    } catch (err) {
      console.error(`Sector snapshot ${sector.key} failed:`, (err as Error).message);
    }
  }
}

function signalFor(row: SectorRow): SectorSignal & { rsWindow?: { from: string; to: string } } {
  const prev = previousRow(row.sector, row.week);
  const sector = SECTOR_WATCHLIST.find((s) => s.key === row.sector);
  return trafficLight({
    row,
    previousColor: prev ? colorOf(prev) : null,
    inPortfolio: sector?.inPortfolio ?? false,
  });
}

export function registerSectorRoutes(app: Express): void {
  app.get("/api/sector/traffic-light", async (_req: Request, res: Response) => {
    try {
      await ensureWeekSnapshot();
      const week = currentWeekIso();
      const rows = getDb()
        .prepare(
          `SELECT si.*,
                  (SELECT e.id FROM sector_events e WHERE e.sector = si.sector
                   ORDER BY e.id DESC LIMIT 1) AS event_id
           FROM sector_indicators si WHERE si.week = ? ORDER BY si.sector`,
        )
        .all(week) as SectorRow[];
      const payload = SECTOR_WATCHLIST.map((sector) => {
        const row = rows.find((r) => r.sector === sector.key) ?? latest(sector.key);
        if (!row) return { sector: sector.key, ticker: sector.moexTicker, row: null, signal: null };
        return {
          sector: sector.key,
          ticker: sector.moexTicker,
          inPortfolio: sector.inPortfolio,
          row,
          signal: signalFor(row),
        };
      });
      res.json({ week, sectors: payload });
    } catch (err) {
      console.error("Sector traffic-light failed:", (err as Error).message);
      res.status(500).json({ error: "sector snapshot unavailable" });
    }
  });

  app.get("/api/sector/history", (req: Request, res: Response) => {
    const sector = req.query.sector;
    if (sector !== undefined && !isSector(sector)) {
      return bad(res, `unknown sector; allowed: ${SECTOR_KEYS.join(", ")}`);
    }
    const weeks = Number(req.query.weeks ?? DEFAULT_WEEKS);
    const limit = Number.isFinite(weeks) && weeks > 0 ? Math.min(weeks, 260) : DEFAULT_WEEKS;
    const rows = sector
      ? getDb()
          .prepare("SELECT * FROM sector_indicators WHERE sector = ? ORDER BY week DESC LIMIT ?")
          .all(sector, limit)
      : getDb()
          .prepare("SELECT * FROM sector_indicators ORDER BY week DESC LIMIT ?")
          .all(limit);
    res.json(rows);
  });

  app.post("/api/sector/fundamentals", async (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    if (!isSector(b.sector)) return bad(res, `unknown sector; allowed: ${SECTOR_KEYS.join(", ")}`);
    const trend = b.margin_trend;
    if (!["up", "down", "flat"].includes(String(trend))) {
      return bad(res, "margin_trend must be up | down | flat");
    }
    const streak = Number(b.margin_streak ?? 0);
    if (!Number.isInteger(streak) || streak < 0) return bad(res, "margin_streak must be >= 0");

    await ensureWeekSnapshot();
    const week = currentWeekIso();
    getDb()
      .prepare(
        `UPDATE sector_indicators SET margin_trend = ?, margin_streak = ?
         WHERE sector = ? AND week = ?`,
      )
      .run(String(trend), streak, b.sector, week);
    const row = getDb()
      .prepare("SELECT * FROM sector_indicators WHERE sector = ? AND week = ?")
      .get(b.sector, week) as SectorRow;
    res.json(row);
  });

  app.post("/api/sector/event", async (req: Request, res: Response) => {
    const b = req.body as Record<string, unknown>;
    if (!isSector(b.sector)) return bad(res, `unknown sector; allowed: ${SECTOR_KEYS.join(", ")}`);
    if (typeof b.note !== "string" || b.note.trim() === "") return bad(res, "note required");

    await ensureWeekSnapshot();
    const info = getDb()
      .prepare("INSERT INTO sector_events (sector, created_at, note) VALUES (?, ?, ?)")
      .run(b.sector, new Date().toISOString(), b.note.trim());
    getDb()
      .prepare(
        `UPDATE sector_indicators SET regulatory_flag = 1, regulatory_note = ?
         WHERE sector = ? AND week = ?`,
      )
      .run(b.note.trim(), b.sector, currentWeekIso());
    res.status(201).json({ id: info.lastInsertRowid, sector: b.sector, note: b.note.trim() });
  });

  app.delete("/api/sector/event", (req: Request, res: Response) => {
    const id = Number(req.query.id);
    if (!Number.isInteger(id)) return bad(res, "id must be an integer");
    const event = getDb().prepare("SELECT * FROM sector_events WHERE id = ?").get(id) as
      | { id: number; sector: string }
      | undefined;
    if (!event) {
      res.status(404).json({ error: "not found" });
      return;
    }
    getDb().prepare("DELETE FROM sector_events WHERE id = ?").run(id);
    const remaining = getDb()
      .prepare("SELECT COUNT(*) AS n FROM sector_events WHERE sector = ?")
      .get(event.sector) as { n: number };
    if (remaining.n === 0) {
      getDb()
        .prepare(
          "UPDATE sector_indicators SET regulatory_flag = 0, regulatory_note = NULL WHERE sector = ?",
        )
        .run(event.sector);
    }
    console.info(`Sector event #${id} dismissed for ${event.sector}`);
    res.status(204).end();
  });
}

/** Startup: backfill history, then make sure the current week has a snapshot. */
export async function initSectorMonitor(): Promise<void> {
  await backfillSectorHistory();
  await ensureWeekSnapshot();
}
