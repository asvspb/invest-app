/**
 * @fileoverview GET /api/market/valuation — премия за риск акций (ERP РФ) и
 * реальная доходность ОФЗ-ИН (Этап M3). ERP-контур: MCFTR/IMOEX/RU05Y/RUSFAR
 * через loadChartSeries; ОФЗ-ИН: loadOfzBoard (TTL 15 мин, дедуп) + КБД из БД.
 * ИПЦ — справочно из observations/forecasts Книги прогнозов. TD-49: ничего
 * не пишет в SQLite. Graceful degradation: падение одного контура не роняет другой.
 */

import type Database from "better-sqlite3";
import type { Express, Request, Response } from "express";
import {
  computeErpSnapshot,
  toValuationSummary,
  type MarketValuationSnapshot,
  type ValuationCompactSummary,
} from "../src/shared/equity-risk-premium";
import {
  computeRealYieldSnapshot,
  type CpiContext,
  type RealYieldSnapshot,
} from "../src/shared/real-yield-breakeven";
import type { RawBondCandidate } from "../src/shared/screener-types";
import type { ZcycPoint } from "../src/shared/credit-stress";
import { loadChartSeries } from "./chart-feed";
import { getDb } from "./db";
import { loadOfzBoard } from "./screener-iss";
import { readMoneyMarket } from "./money-market";

const ERP_TICKERS = ["MCFTR", "IMOEX", "RU05Y", "RUSFAR"] as const;
/** Метрики фактической инфляции в observations (Книга прогнозов). */
const CPI_METRICS_SQL = "('cpi', 'inflation', 'cpi_yoy')";

export type OfzRowsLoader = (refresh: boolean) => Promise<RawBondCandidate[]>;

export interface MarketValuationLoadOptions {
  refresh?: boolean;
  /** Уже загруженная доска ОФЗ (dedup: 0 повторных запросов к TQOB). */
  preloadedOfzRows?: RawBondCandidate[];
  /** Инъекция для тестов: замена loadOfzBoard. */
  loadOfzRows?: OfzRowsLoader;
  /** Инъекция для тестов: дата «сегодня» для фильтра срочности ОФЗ-ИН. */
  asOfDate?: string;
}

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function readZcycPoints(db: Database.Database): ZcycPoint[] {
  try {
    return readMoneyMarket(db).items
      .filter((row) => row.ytmPercent !== null)
      .map((row) => ({ tenorYears: row.tenorYears, ytmPercent: row.ytmPercent! }));
  } catch (err) {
    console.warn("ZCYC unavailable for valuation, breakeven skipped:", (err as Error).message);
    return [];
  }
}

/** Последняя фактическая инфляция: observations (metric cpi/inflation/cpi_yoy), иначе forecasts. */
function readLatestCpi(db: Database.Database): CpiContext {
  const obs = db.prepare(
    `SELECT as_of_date, value, source FROM observations WHERE metric IN ${CPI_METRICS_SQL}`
      + " ORDER BY as_of_date DESC LIMIT 1",
  ).get() as { as_of_date: string; value: number; source: string } | undefined;
  if (obs) return { pct: obs.value, date: obs.as_of_date, source: obs.source };
  const fc = db.prepare(
    `SELECT target_date, predicted_value, source FROM forecasts WHERE metric IN ${CPI_METRICS_SQL}`
      + " ORDER BY target_date DESC LIMIT 1",
  ).get() as { target_date: string; predicted_value: number; source: string } | undefined;
  if (fc) return { pct: fc.predicted_value, date: fc.target_date, source: fc.source };
  return { pct: null, date: null, source: null };
}

/** ERP-контур: 4 ноги loadChartSeries → computeErpSnapshot. */
async function loadErpLeg(
  db: Database.Database,
  refresh: boolean,
): Promise<MarketValuationSnapshot["erp"]> {
  const settled = await Promise.allSettled(
    ERP_TICKERS.map((ticker) => loadChartSeries(db, ticker, { refresh })),
  );
  const points = settled.map((r) => (r.status === "fulfilled" ? r.value.points : []));
  const failed = settled
    .map((r, i) => (r.status === "rejected" ? ERP_TICKERS[i] : null))
    .filter((t): t is (typeof ERP_TICKERS)[number] => t !== null);
  const missing = settled.filter((r) => r.status === "fulfilled" && r.value.points.length === 0).length;
  const snapshot = computeErpSnapshot(points[0]!, points[1]!, points[2]!, points[3]!);
  if (failed.length > 0 || missing === ERP_TICKERS.length) {
    console.warn(`ERP legs incomplete: failed=${failed.join(",") || "none"} empty=${missing}`);
  }
  return snapshot;
}

/** Контур ОФЗ-ИН: доска TQOB (или preloaded) + КБД + ИПЦ → computeRealYieldSnapshot. */
async function loadRealYieldLeg(
  db: Database.Database,
  options: MarketValuationLoadOptions,
): Promise<RealYieldSnapshot> {
  const loader = options.loadOfzRows ?? ((refresh: boolean) => loadOfzBoard(refresh).then((b) => b.data));
  const rows = options.preloadedOfzRows ?? await loader(options.refresh === true);
  const asOfDate = options.asOfDate ?? mskToday();
  // Признак закрытости борда ISS в parseBondsFromIss не отдаётся; прокси — нет
  // сделок по всему борду (0 объёмов): порог ликвидности тогда не применяется.
  const marketClosed = rows.length > 0 && rows.every((r) => r.dailyVolumeRub === 0);
  return computeRealYieldSnapshot(rows, readZcycPoints(db), asOfDate, { marketClosed, cpi: readLatestCpi(db) });
}

/**
 * Полный снимок оценки: два контура через Promise.allSettled — падение одного
 * (сеть ISS, пустая доска) отдаёт null по этому контуру, не роняя снимок.
 */
export async function loadMarketValuationSnapshot(
  db: Database.Database,
  options: MarketValuationLoadOptions = {},
): Promise<MarketValuationSnapshot> {
  const [erpResult, realYieldResult] = await Promise.allSettled([
    loadErpLeg(db, options.refresh === true),
    loadRealYieldLeg(db, options),
  ]);
  const errors: string[] = [];
  const erp = erpResult.status === "fulfilled" ? erpResult.value : null;
  const realYield = realYieldResult.status === "fulfilled" ? realYieldResult.value : null;
  if (erpResult.status === "rejected") errors.push(`erp: ${(erpResult.reason as Error).message}`);
  if (realYieldResult.status === "rejected") errors.push(`realYield: ${(realYieldResult.reason as Error).message}`);
  return { asOf: new Date().toISOString(), erp, realYield, errors };
}

export function registerMarketValuationRoute(
  app: Express,
  db?: Database.Database,
  routeOptions: Partial<MarketValuationLoadOptions> = {},
): void {
  app.get("/api/market/valuation", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const snapshot = await loadMarketValuationSnapshot(db ?? getDb(), {
        ...routeOptions,
        refresh: req.query.refresh === "true" || req.query.refresh === "1",
      });
      const body: MarketValuationSnapshot & { valuation: ValuationCompactSummary } = {
        ...snapshot,
        valuation: toValuationSummary(snapshot),
      };
      res.json(body);
    } catch (err) {
      console.error("Market valuation failed:", (err as Error).message);
      res.status(502).json({ error: "market valuation unavailable" });
    }
  });
}
