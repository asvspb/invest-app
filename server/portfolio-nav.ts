/**
 * @fileoverview Daily NAV storage and drawdown triggers (iteration 4, §4).
 * TWR ignores external flows; HWM never decreases; stale days do not move counters.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { getValuation } from "./portfolio-valuation";
import { listPolicies } from "./portfolio-store";
import {
  computeNavStep,
  drawdownTrigger,
  type DrawdownTrigger,
  type NavPoint,
} from "../src/shared/portfolio-nav";

const DEFAULT_D_STOP = 0.125;
const DEFAULT_D_BUFFER = 0.02;
const DEFAULT_DAYS = 365;
const MIN_DAYS = 30;
const MAX_DAYS = 3650;
const AFTER_CLOSE_HOUR = 19;
const AFTER_CLOSE_MINUTE = 30;

interface NavRow {
  as_of_date: string;
  total_value_rub: number;
  external_flow_rub: number;
  total_return_index: number;
  hwm_peak: number;
  drawdown: number;
  days_below_d_test: number;
  days_below_d_stop: number;
  valuation_stale: number;
}

function toPoint(row: NavRow): NavPoint {
  return {
    asOfDate: row.as_of_date,
    totalValueRub: row.total_value_rub,
    externalFlowRub: row.external_flow_rub,
    totalReturnIndex: row.total_return_index,
    hwmPeak: row.hwm_peak,
    drawdown: row.drawdown,
    daysBelowDTest: row.days_below_d_test,
    daysBelowDStop: row.days_below_d_stop,
    valuationStale: row.valuation_stale === 1,
  };
}

function mskDateOf(tsIso: string): string {
  const date = new Date(tsIso);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

export function todayMsk(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function flowBetween(db: Database.Database, fromExclusive: string | null, toInclusive: string): number {
  const rows = db.prepare(
    "SELECT ts, kind, amount_rub FROM portfolio_transactions WHERE kind IN ('deposit_in','withdraw')",
  ).all() as Array<{ ts: string; kind: string; amount_rub: number }>;
  let flow = 0;
  for (const row of rows) {
    const date = mskDateOf(row.ts);
    if (!date || date > toInclusive) continue;
    if (fromExclusive && date <= fromExclusive) continue;
    const amount = Math.abs(row.amount_rub);
    flow += row.kind === "deposit_in" ? amount : -amount;
  }
  return flow;
}

function policyLimits(db: Database.Database): { dStop: number; dBuffer: number; policyVersionId: number | null } {
  const policy = listPolicies(db).find((row) => row.is_active === 1);
  if (!policy) return { dStop: DEFAULT_D_STOP, dBuffer: DEFAULT_D_BUFFER, policyVersionId: null };
  return {
    dStop: Number.isFinite(policy.d_stop) ? policy.d_stop : DEFAULT_D_STOP,
    dBuffer: Number.isFinite(policy.d_buffer) ? policy.d_buffer : DEFAULT_D_BUFFER,
    policyVersionId: policy.id,
  };
}

export interface NavComputeResult {
  point: NavPoint | null;
  skipped: "empty_portfolio" | null;
}

export interface ValuationLike {
  totals: { marketValueRub: number };
  stale: boolean;
}

/** Pure-ish builder (reads DB, no writes); exported for tests. */
export function buildNavForDate(
  db: Database.Database,
  date: string,
  valuation: ValuationLike,
): NavComputeResult {
  if (valuation.totals.marketValueRub <= 0) return { point: null, skipped: "empty_portfolio" };
  const previousRow = db.prepare(
    "SELECT * FROM portfolio_nav WHERE as_of_date < ? ORDER BY as_of_date DESC LIMIT 1",
  ).get(date) as NavRow | undefined;
  let previous = previousRow ? toPoint(previousRow) : null;
  let flowFrom = previousRow?.as_of_date ?? null;
  if (previousRow?.valuation_stale === 1) {
    const lastValid = db.prepare(
      "SELECT * FROM portfolio_nav WHERE as_of_date < ? AND valuation_stale = 0 ORDER BY as_of_date DESC LIMIT 1",
    ).get(date) as NavRow | undefined;
    previous = lastValid ? toPoint(lastValid) : null;
    flowFrom = lastValid?.as_of_date ?? null;
  }

  const { dStop, dBuffer } = policyLimits(db);
  const flow = flowBetween(db, flowFrom, date);
  const step = computeNavStep({
    asOfDate: date,
    totalValueRub: valuation.totals.marketValueRub,
    externalFlowRub: flow,
    dStop,
    dBuffer,
    valuationStale: valuation.stale,
    previous,
  });

  const maxHwm = (db.prepare("SELECT MAX(hwm_peak) AS peak FROM portfolio_nav").get() as { peak: number | null }).peak ?? 0;
  let point = step;
  if (maxHwm > step.hwmPeak && step.valuationStale) {
    // Even a stale recompute must not lower the historical peak.
    point = { ...step, hwmPeak: maxHwm };
  } else if (maxHwm > step.hwmPeak) {
    const hwm = maxHwm;
    const drawdown = Math.max(0, (hwm - step.totalReturnIndex) / hwm);
    const dTest = Math.max(0, dStop - dBuffer);
    const belowTest = drawdown >= dTest - 1e-12;
    const belowStop = drawdown >= dStop - 1e-12;
    point = {
      ...step,
      hwmPeak: hwm,
      drawdown,
      daysBelowDTest: belowTest ? (previous?.daysBelowDTest ?? 0) + 1 : 0,
      daysBelowDStop: belowStop ? (previous?.daysBelowDStop ?? 0) + 1 : 0,
    };
  }

  return { point, skipped: null };
}

/** Idempotent upsert of one day; the HWM floor is already applied by the builder. */
export function storeNavPoint(db: Database.Database, point: NavPoint): void {
  db.prepare(
    "INSERT OR REPLACE INTO portfolio_nav (as_of_date, total_value_rub, external_flow_rub,"
    + " total_return_index, hwm_peak, drawdown, days_below_d_test, days_below_d_stop,"
    + " valuation_stale, computed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    point.asOfDate, point.totalValueRub, point.externalFlowRub, point.totalReturnIndex,
    point.hwmPeak, point.drawdown, point.daysBelowDTest, point.daysBelowDStop,
    point.valuationStale ? 1 : 0, new Date().toISOString(),
  );
}

export async function computeAndStoreNav(date: string, refresh = false): Promise<NavComputeResult> {
  const db = getDb();
  const result = buildNavForDate(db, date, await getValuation(refresh));
  if (result.point) storeNavPoint(db, result.point);
  return result;
}

export function listNavPoints(db: Database.Database, days: number): NavPoint[] {
  const rows = db.prepare("SELECT * FROM portfolio_nav ORDER BY as_of_date DESC LIMIT ?")
    .all(days) as NavRow[];
  return rows.reverse().map(toPoint);
}

export function latestNavPoint(db: Database.Database): NavPoint | null {
  const row = db.prepare("SELECT * FROM portfolio_nav ORDER BY as_of_date DESC LIMIT 1")
    .get() as NavRow | undefined;
  return row ? toPoint(row) : null;
}

export function currentNavTrigger(db: Database.Database): DrawdownTrigger | null {
  const point = latestNavPoint(db);
  if (!point) return null;
  const { dStop, dBuffer } = policyLimits(db);
  return drawdownTrigger(point, dStop, dBuffer);
}

/** Scheduler: once per trading day after the close, idempotent. */
export function startPortfolioNav(): void {
  const timer = setInterval(() => {
    void (async () => {
      const now = new Date();
      const weekday = now.toLocaleDateString("en-US", { weekday: "short", timeZone: "Europe/Moscow" });
      if (weekday === "Sat" || weekday === "Sun") return;
      const time = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
      const [hours, minutes] = time.split(":").map(Number);
      if (!(Number(hours) > AFTER_CLOSE_HOUR
        || (Number(hours) === AFTER_CLOSE_HOUR && Number(minutes) >= AFTER_CLOSE_MINUTE))) return;
      const today = todayMsk();
      const existing = getDb().prepare("SELECT 1 FROM portfolio_nav WHERE as_of_date = ?").get(today);
      if (existing) return;
      await computeAndStoreNav(today).catch((error) => {
        console.error("portfolio nav failed:", (error as Error).message);
      });
    })();
  }, 10 * 60 * 1000);
  timer.unref();
}

function tradingDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0;
  let days = 0;
  for (let time = from + 86_400_000; time <= to; time += 86_400_000) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
  }
  return days;
}

export function registerPortfolioNavRoutes(app: Express): void {
  app.get("/api/portfolio/nav", (req: Request, res: Response) => {
    try {
      const days = Number(req.query.days);
      const limit = Number.isFinite(days) ? Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.round(days))) : DEFAULT_DAYS;
      const db = getDb();
      const points = listNavPoints(db, limit);
      const current = points[points.length - 1] ?? null;
      const { dStop, dBuffer, policyVersionId } = policyLimits(db);
      const trigger = current
        ? drawdownTrigger(current, dStop, dBuffer)
        : { level: "normal" as const, active: false, days: 0, reasonRu: "Просадка в норме" };
      const gap = current ? tradingDaysBetween(current.asOfDate, todayMsk()) : 0;
      res.json({
        points,
        current,
        trigger,
        dStop,
        dBuffer,
        policyVersionId,
        stale: (current?.valuationStale ?? false) || gap > 5,
      });
    } catch (error) {
      console.error("portfolio nav read failed:", (error as Error).message);
      res.status(500).json({ error: "nav_failed" });
    }
  });

  app.post("/api/portfolio/nav/recompute", async (req: Request, res: Response) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
      const requested = typeof body.date === "string" ? body.date : todayMsk();
      if (requested !== todayMsk()) {
        res.status(400).json({ error: "only today's date can be recomputed" });
        return;
      }
      const result = await computeAndStoreNav(requested, true);
      res.json(result);
    } catch (error) {
      console.error("portfolio nav recompute failed:", (error as Error).message);
      res.status(500).json({ error: "nav_failed" });
    }
  });
}
