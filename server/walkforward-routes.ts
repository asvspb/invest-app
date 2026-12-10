/**
 * @fileoverview TD-29 / §7.4: GET /api/portfolio/walkforward — walk-forward OOS
 * of a priori candidates over the aligned daily class history. Read-only.
 *
 * shortcut: кандидаты зафиксированы в коде (равные веса / ERC / HRP / план v2);
 * выбор параметров по in-sample Sharpe запрещён §7.4. UI-витрина не прикручена
 * — результат доступен по API → docs/tech-debt.md (запись TD-29).
 */

import type { Express, Request, Response } from "express";
import { readHistoryRows, type HistoryRow } from "./market-history";
import { assembleHistoryMatrix, mskToday } from "./history-matrix";
import { ASSET_ORDER, PLAN_V2_SHARES } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
import { solveErc, solveHrp, type Bounds } from "../src/shared/portfolio-optimizer";
import { WEIGHT_BOUNDS } from "../src/shared/portfolio-presets";
import type { Matrix } from "../src/shared/portfolio-matrix";
import {
  walkForwardOos,
  type WalkCandidate,
  type WalkForwardResult,
} from "../src/shared/portfolio-walkforward";

const WALKFORWARD_DAYS = 2500;

const equalWeights: WalkCandidate = {
  name: "equal",
  solve: () => {
    const weights = {} as Record<AssetClassId, number>;
    for (const id of ASSET_ORDER) weights[id] = 1 / ASSET_ORDER.length;
    return weights;
  },
};

// A priori bounds per methodology (WEIGHT_BOUNDS) — без них ERC/HRP стекают
// в угол на почти безвариантном RUSFAR (money_market).
const BOUNDS: Bounds = {
  low: ASSET_ORDER.map((id) => WEIGHT_BOUNDS[id].low),
  high: ASSET_ORDER.map((id) => WEIGHT_BOUNDS[id].high),
};

const ercCandidate: WalkCandidate = {
  name: "erc",
  solve: (_mu: number[], sigma: Matrix) => solveErc(sigma, undefined, BOUNDS),
};

const hrpCandidate: WalkCandidate = {
  name: "hrp",
  solve: (_mu: number[], sigma: Matrix) => solveHrp(sigma, BOUNDS),
};

const planCandidate: WalkCandidate = {
  name: "plan_v2",
  solve: () => {
    const weights = {} as Record<AssetClassId, number>;
    for (const id of ASSET_ORDER) weights[id] = (PLAN_V2_SHARES[id] ?? 0) / 100;
    return weights;
  },
};

const CANDIDATES: WalkCandidate[] = [
  equalWeights,
  ercCandidate,
  hrpCandidate,
  planCandidate,
];

/** Pure walk-forward builder over raw SQLite history rows (reuses common-date alignment). */
export function buildWalkforwardFromRows(
  rows: HistoryRow[],
  today = mskToday(),
): WalkForwardResult {
  const matrix = assembleHistoryMatrix(rows, null, { today, days: WALKFORWARD_DAYS });
  if (matrix.source !== "sqlite" || matrix.dates.length === 0) {
    return walkForwardOos({}, CANDIDATES);
  }
  return walkForwardOos(matrix.returns, CANDIDATES, {
    dates: matrix.dates,
    riskFreeSeries: matrix.returns.money_market,
  });
}

export function registerWalkforwardRoutes(app: Express): void {
  app.get("/api/portfolio/walkforward", (_req: Request, res: Response) => {
    try {
      res.json(buildWalkforwardFromRows(readHistoryRows(), mskToday()));
    } catch (error) {
      console.error("walkforward failed:", (error as Error).message);
      res.status(500).json({ error: "walkforward_failed" });
    }
  });
}
