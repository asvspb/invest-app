/**
 * @fileoverview TD-29 / §7.4: GET /api/portfolio/walkforward — walk-forward OOS
 * of a priori candidates over the 5-year daily class history. Read-only.
 *
 * shortcut: кандидаты зафиксированы в коде (равные веса / ERC / HRP / план v2);
 * выбор параметров по in-sample Sharpe запрещён §7.4. UI-витрина не прикручена
 * — результат доступен по API → docs/tech-debt.md (запись TD-29).
 */

import type { Express, Request, Response } from "express";
import { readHistoryRows } from "./market-history";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
import { solveErc, solveHrp, type Bounds } from "../src/shared/portfolio-optimizer";
import { WEIGHT_BOUNDS } from "../src/shared/portfolio-presets";
import { PLAN_V2_SHARES } from "../src/shared/advisor-portfolio";
import type { Matrix } from "../src/shared/portfolio-matrix";
import { walkForwardOos, type WalkCandidate } from "../src/shared/portfolio-walkforward";

function dailyReturnsFromHistory(): Partial<Record<AssetClassId, number[]>> {
  const rows = readHistoryRows()
    .slice()
    .sort((a, b) => (a.trade_date < b.trade_date ? -1 : 1));
  const byId = new Map<string, number[]>();
  const lastClose = new Map<string, number>();
  for (const row of rows) {
    const list = byId.get(row.series_id) ?? [];
    const prev = lastClose.get(row.series_id);
    if (prev !== undefined && prev > 0) list.push(row.close / prev - 1);
    byId.set(row.series_id, list);
    lastClose.set(row.series_id, row.close);
  }
  const series: Partial<Record<AssetClassId, number[]>> = {};
  for (const id of ASSET_ORDER) {
    const list = byId.get(id);
    if (list && list.length > 0) series[id] = list;
  }
  return series;
}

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

export function registerWalkforwardRoutes(app: Express): void {
  app.get("/api/portfolio/walkforward", (_req: Request, res: Response) => {
    try {
      const result = walkForwardOos(dailyReturnsFromHistory(), [
        equalWeights,
        ercCandidate,
        hrpCandidate,
        planCandidate,
      ]);
      res.json(result);
    } catch (error) {
      console.error("walkforward failed:", (error as Error).message);
      res.status(500).json({ error: "walkforward_failed" });
    }
  });
}
