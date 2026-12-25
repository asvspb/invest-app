/**
 * @fileoverview REST routes for the two-stage instrument screener (/api/screener).
 */

import type { Express, Request, Response } from "express";
import { getCachedKeyRate } from "./key-rate-state";
import { loadFundsBoard, loadGoldBoard, loadOfzBoard, loadReplacementBoard, loadTqcbBoard } from "./screener-iss";
import { enrichFundsWithBpif } from "./screener-bpif-iss";
import { loadBpifHistory, parseBpifHistoryQuery } from "./screener-bpif-history";
import { loadEquitiesBoard, loadIndicesBoard } from "./screener-equities-iss";
import { getDb } from "./db";
import { readMoneyMarket } from "./money-market";
import { enrichScreenerBondsCreditStress, type ZcycPoint } from "../src/shared/credit-stress";
import { evaluateCorpRubCandidates, evaluateOfzCandidates, evaluateReplacementCandidates } from "../src/shared/screener-bonds";
import { evaluateEquityCandidates } from "../src/shared/screener-equities";
import { evaluateFundCandidates, evaluateGoldCandidates } from "../src/shared/screener-funds-gold";
import { evaluateIndexCandidates } from "../src/shared/screener-indices";
import { computeOfz3to5yYtm, evaluateRotationSignals } from "../src/shared/regime-signals";
import { toValuationSummary, type ValuationCompactSummary } from "../src/shared/equity-risk-premium";
import { loadMarketValuationSnapshot } from "./market-valuation";
import type { ScreenerEvalContext, ScreenerGroup, ScreenerStrategyMode } from "../src/shared/screener-types";

const ALLOWED_GROUPS = new Set<ScreenerGroup>([
  "ofz", "corp_bonds", "replacement", "funds", "gold", "equities", "indices",
]);
const DEFAULT_HORIZON = 4;

function parseHorizon(raw: unknown): number {
  const n = typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_HORIZON;
  return Math.min(20, Math.max(1, Math.round(n)));
}

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

/** Снимок КБД для кредитного стресса; сбой БД не роняет /api/screener. */
function readZcycSnapshot(): { points: ZcycPoint[]; asOf: string | null } {
  try {
    const market = readMoneyMarket(getDb());
    return {
      points: market.items
        .filter((row) => row.ytmPercent !== null)
        .map((row) => ({ tenorYears: row.tenorYears, ytmPercent: row.ytmPercent! })),
      asOf: market.asOf,
    };
  } catch (err) {
    console.error("ZCYC snapshot unavailable, credit stress skipped:", (err as Error).message);
    return { points: [], asOf: null };
  }
}

export function registerScreenerRoutes(app: Express): void {
  app.get("/api/screener", async (req: Request, res: Response) => {
    const groupRaw = typeof req.query.group === "string" ? req.query.group : "ofz";
    if (!ALLOWED_GROUPS.has(groupRaw as ScreenerGroup)) {
      res.status(400).json({ error: "Invalid group: expected ofz | corp_bonds | replacement | funds | gold | equities | indices" });
      return;
    }
    const group = groupRaw as ScreenerGroup;
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    const strategyMode: ScreenerStrategyMode = req.query.mode === "htm" ? "htm" : "active";
    const ctx: ScreenerEvalContext = {
      asOfDate: mskToday(),
      keyRatePercent: getCachedKeyRate(),
      horizonYears: parseHorizon(req.query.horizon),
      strategyMode,
    };

    try {
      const isBondGroup = group === "ofz" || group === "replacement" || group === "corp_bonds";
      const zcyc = isBondGroup ? readZcycSnapshot() : null;
      if (group === "ofz") {
        const board = await loadOfzBoard(refresh);
        const out = evaluateOfzCandidates(board.data, ctx);
        res.json({ ...enrichScreenerBondsCreditStress(out, board.data, zcyc!.points, zcyc!.asOf), stale: board.stale });
        return;
      }
      if (group === "replacement") {
        const board = await loadReplacementBoard(refresh);
        const out = evaluateReplacementCandidates(board.data.rows, { ...ctx, fxRates: board.data.fxRates });
        res.json({ ...enrichScreenerBondsCreditStress(out, board.data.rows, zcyc!.points, zcyc!.asOf), stale: board.stale });
        return;
      }
      if (group === "funds") {
        const board = await loadFundsBoard(refresh);
        const evaluated = evaluateFundCandidates(board.data, ctx);
        const enriched = await enrichFundsWithBpif(evaluated.items, board.data, refresh);
        res.json({
          ...evaluated,
          items: enriched.rows,
          bpifBenchmarks: enriched.bpifBenchmarks,
          stale: board.stale,
        });
        return;
      }
      if (group === "corp_bonds") {
        const board = await loadTqcbBoard(refresh);
        const out = evaluateCorpRubCandidates(board.data, ctx);
        res.json({ ...enrichScreenerBondsCreditStress(out, board.data, zcyc!.points, zcyc!.asOf), stale: board.stale });
        return;
      }
      if (group === "equities") {
        const board = await loadEquitiesBoard(refresh);
        res.json({ ...evaluateEquityCandidates(board.data.rows, board.data.imoexSeries, ctx), stale: board.stale });
        return;
      }
      if (group === "indices") {
        const board = await loadIndicesBoard(refresh);
        const ofz = computeOfz3to5yYtm(board.data.ofzRows, ctx.asOfDate);
        const mcftrSeries = board.data.indices.find((i) => i.secid === "MCFTR")?.series ?? [];
        const rotationSignals = evaluateRotationSignals({
          keyRatePercent: ctx.keyRatePercent,
          rusfarAnnualPct: board.data.rusfarAnnualPct,
          rusfarFallbackUsed: board.data.rusfarFallbackUsed,
          ytmOfz3to5y: ofz.ytmPercent,
          ofzSampleCount: ofz.sampleCount,
          imoexSeries: board.data.imoexSeries,
          mcftrSeries,
        });
        let valuationContext: ValuationCompactSummary | null = null;
        try {
          const valuation = await loadMarketValuationSnapshot(getDb(), { refresh, preloadedOfzRows: board.data.ofzRows });
          valuationContext = toValuationSummary(valuation);
        } catch (err) {
          console.warn("Valuation context skipped:", (err as Error).message);
        }
        res.json({
          ...evaluateIndexCandidates(board.data.indices, { imoexSeries: board.data.imoexSeries, rusfarAnnualPct: board.data.rusfarAnnualPct }, ctx),
          rotationSignals,
          valuationContext,
          stale: board.stale || board.data.ofzStale,
        });
        return;
      }
      const board = await loadGoldBoard(refresh);
      res.json({ ...evaluateGoldCandidates(board.data, ctx), stale: board.stale });
    } catch (err) {
      console.error(`Screener error (${group}):`, (err as Error).message);
      res.status(503).json({ error: "MOEX ISS временно недоступен" });
    }
  });

  app.get("/api/screener/bpif-history", async (req: Request, res: Response) => {
    const query = parseBpifHistoryQuery(req.query as Record<string, unknown>);
    if (query === null) {
      res.status(400).json({ error: "Неверные параметры: secid, inavId, inavCurrency, benchmarkId" });
      return;
    }
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    try {
      res.json(await loadBpifHistory(query, refresh));
    } catch (err) {
      console.error(`BPIF history error (${query.secid}):`, (err as Error).message);
      res.status(503).json({ error: "История MOEX ISS временно недоступна", unavailable: true });
    }
  });
}
