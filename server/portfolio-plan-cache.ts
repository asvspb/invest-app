/**
 * @fileoverview In-memory snapshot of a generated rebalance plan (Batch 1 §2.4).
 * GET /rebalance-plan stores the server plan; POST /confirm writes only the snapshot
 * after re-checking TTL, policy/lots state and exact order equality.
 */

import crypto from "node:crypto";
import { StoreError } from "./portfolio-errors";
import type { RebalanceOrder } from "../src/shared/portfolio-rebalance";

export const PLAN_TTL_MS = 15 * 60_000;
export const MAX_PLAN_SNAPSHOTS = 50;
const MONEY_TOL = 0.01;

export interface PlanSnapshot {
  planId: string; createdAt: number; policyVersionId: number; lotsHash: string;
  orders: RebalanceOrder[]; gatesAfterStatus: string; feasible: boolean;
}

export interface LotsHashRow { id: number; quantity: number; status: string; avg_buy_price: number; }

const snapshots = new Map<string, PlanSnapshot>();

export function newPlanId(): string {
  return crypto.randomUUID();
}

export function computeLotsHash(rows: LotsHashRow[], policyId: number): string {
  const parts = rows.slice().sort((a, b) => a.id - b.id)
    .map((row) => [row.id, row.quantity, row.status, row.avg_buy_price]);
  return crypto.createHash("sha256").update(`${policyId}:${JSON.stringify(parts)}`).digest("hex");
}

function pruneExpired(now: number): void {
  for (const [planId, snapshot] of snapshots) {
    if (now - snapshot.createdAt > PLAN_TTL_MS) snapshots.delete(planId);
  }
  while (snapshots.size >= MAX_PLAN_SNAPSHOTS) {
    const oldest = snapshots.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    snapshots.delete(oldest);
  }
}

export function savePlanSnapshot(snapshot: PlanSnapshot, now = Date.now()): void {
  pruneExpired(now);
  snapshots.set(snapshot.planId, snapshot);
}

export function getPlanSnapshot(planId: string, now = Date.now()): PlanSnapshot | null {
  const snapshot = snapshots.get(planId);
  if (!snapshot) return null;
  if (now - snapshot.createdAt > PLAN_TTL_MS) {
    snapshots.delete(planId);
    return null;
  }
  return snapshot;
}

export function deletePlanSnapshot(planId: string): void {
  snapshots.delete(planId);
}

/** Test helper: drops all cached snapshots. */
export function clearPlanSnapshots(): void {
  snapshots.clear();
}

const sameMoney = (left: number, right: number): boolean =>
  Math.abs(left - right) <= MONEY_TOL + 1e-9;

function orderMatches(client: RebalanceOrder, server: RebalanceOrder): boolean {
  return client.side === server.side
    && (client.lotId ?? null) === (server.lotId ?? null)
    && client.assetClass === server.assetClass
    && client.accountType === server.accountType
    && Math.abs(client.quantity - server.quantity) <= 1e-9
    && sameMoney(client.amountRub, server.amountRub)
    && sameMoney(client.estimatedTaxRub, server.estimatedTaxRub)
    && sameMoney(client.feeRub, server.feeRub);
}

export interface ConfirmCheckInput {
  planId: string; policyVersionId: number; clientOrders?: RebalanceOrder[];
  activePolicyVersionId: number | null; lotsHash: string;
}

/** Resolves and verifies a plan snapshot; returns the server orders to execute. */
export function verifyPlanForConfirm(input: ConfirmCheckInput): RebalanceOrder[] {
  const snapshot = getPlanSnapshot(input.planId);
  if (!snapshot) throw new StoreError(409, "plan_expired_or_unknown");
  if (input.activePolicyVersionId !== snapshot.policyVersionId
    || input.policyVersionId !== snapshot.policyVersionId
    || input.lotsHash !== snapshot.lotsHash) {
    throw new StoreError(409, "portfolio_state_changed");
  }
  if (!snapshot.feasible || snapshot.gatesAfterStatus === "FAIL") {
    throw new StoreError(422, "plan_gates_failed");
  }
  if (input.clientOrders) {
    if (input.clientOrders.length !== snapshot.orders.length
      || input.clientOrders.some((order, index) => !orderMatches(order, snapshot.orders[index]!))) {
      throw new StoreError(409, "orders_mismatch");
    }
  }
  return snapshot.orders;
}
