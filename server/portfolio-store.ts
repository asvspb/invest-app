/**
 * @fileoverview Portfolio ledger storage (spec-portfolio-iter2 §6): policies, lots and
 * transactions. All money/dates are stored as REAL/ISO strings; no ORM, parameterized SQL.
 */

import type Database from "better-sqlite3";
import { StoreError } from "./portfolio-errors";
import {
  optionalFinite,
  optionalIsoDate,
  optionalText,
  requireAssetClass,
  requireFinite,
  requireIsoDate,
  requireObject,
  requireText,
} from "./portfolio-validate";

export { StoreError } from "./portfolio-errors";

export const ACCOUNT_TYPES = ["IIS3", "BROKER", "DEPOSIT"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const TRANSACTION_KINDS = [
  "buy", "sell", "coupon", "maturity", "deposit_in", "withdraw", "rebalance",
] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export interface PolicyRow {
  id: number;
  version_label: string;
  approved_at: string;
  as_of_date: string;
  anchor_key_rate: number;
  d_stop: number;
  d_buffer: number;
  profile_json: string;
  weights_json: string;
  gates_json: string;
  notes: string | null;
  is_active: number;
  macro_passport_json: string | null;
}

export interface LotRow {
  id: number;
  account_type: string;
  asset_class: string;
  secid: string;
  title: string;
  quantity: number;
  avg_buy_price: number;
  face_value: number | null;
  buy_date: string;
  maturity_date: string | null;
  offer_date: string | null;
  issuer: string | null;
  status: string;
  notes: string | null;
}

export interface TransactionRow {
  id: number;
  lot_id: number | null;
  ts: string;
  kind: string;
  account_type: string;
  secid: string;
  quantity: number;
  amount_rub: number;
  tax_rub: number;
  fee_rub: number;
  policy_version_id: number | null;
  reason: string | null;
}

export interface PolicyInput {
  versionLabel: string;
  asOfDate: string;
  anchorKeyRate: number;
  dStop: number;
  dBuffer: number;
  profile: unknown;
  weights: unknown;
  gates: unknown;
  notes?: string | null;
}

export interface LotInput {
  accountType: string;
  assetClass: string;
  secid: string;
  title: string;
  quantity: number;
  avgBuyPrice: number;
  faceValue?: number | null;
  buyDate: string;
  maturityDate?: string | null;
  offerDate?: string | null;
  issuer?: string | null;
  notes?: string | null;
}

export interface TransactionInput {
  lotId?: number | null;
  kind: string;
  accountType: string;
  secid: string;
  quantity: number;
  amountRub: number;
  taxRub?: number | null;
  feeRub?: number | null;
  policyVersionId?: number | null;
  reason?: string | null;
}

export interface LotPatch {
  notes?: string | null;
  maturityDate?: string | null;
  offerDate?: string | null;
  /** Only closing is allowed; reopening a closed lot is rejected. */
  status?: "closed";
}

function requireAccount(value: string): void {
  if (!(ACCOUNT_TYPES as readonly string[]).includes(value)) {
    throw new StoreError(400, `account_type must be one of: ${ACCOUNT_TYPES.join(", ")}`);
  }
}

function rowById(db: Database.Database, lotId: number): LotRow {
  const row = db.prepare("SELECT * FROM portfolio_lots WHERE id = ?").get(lotId) as LotRow | undefined;
  if (!row) throw new StoreError(404, "lot not found");
  return row;
}

export function listPolicies(db: Database.Database): PolicyRow[] {
  return db.prepare("SELECT * FROM policy_versions ORDER BY approved_at DESC, id DESC").all() as PolicyRow[];
}

/** Activates exactly one policy version in a single transaction. */
export function approvePolicy(db: Database.Database, input: PolicyInput): PolicyRow {
  const versionLabel = requireText(input.versionLabel, "version_label");
  const asOfDate = requireIsoDate(input.asOfDate, "as_of_date");
  const anchorKeyRate = requireFinite(input.anchorKeyRate, "anchor_key_rate");
  const dStop = requireFinite(input.dStop, "d_stop");
  const dBuffer = requireFinite(input.dBuffer, "d_buffer");
  const profileJson = requireObject(input.profile, "profile");
  const weightsJson = requireObject(input.weights, "weights");
  const gatesJson = requireObject(input.gates, "gates");
  const approvedAt = new Date().toISOString();

  const write = db.transaction((): PolicyRow => {
    const duplicate = db.prepare("SELECT id FROM policy_versions WHERE version_label = ?")
      .get(versionLabel);
    if (duplicate) throw new StoreError(409, "version_label already exists");
    db.prepare("UPDATE policy_versions SET is_active = 0 WHERE is_active = 1").run();
    const info = db.prepare(
      "INSERT INTO policy_versions (version_label, approved_at, as_of_date, anchor_key_rate,"
      + " d_stop, d_buffer, profile_json, weights_json, gates_json, notes, is_active)"
      + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
    ).run(
      versionLabel, approvedAt, asOfDate, anchorKeyRate, dStop, dBuffer,
      profileJson, weightsJson, gatesJson, optionalText(input.notes),
    );
    return db.prepare("SELECT * FROM policy_versions WHERE id = ?")
      .get(info.lastInsertRowid) as PolicyRow;
  });
  return write();
}

export interface ActivatePolicyResult {
  policy: PolicyRow;
  changed: boolean;
}

/**
 * Switches the active policy version in a single transaction. Idempotent:
 * activating the already-active policy is a no-op returning changed = false.
 */
export function activatePolicy(db: Database.Database, policyId: number): ActivatePolicyResult {
  if (!Number.isInteger(policyId) || policyId <= 0) {
    throw new StoreError(400, "invalid policy id");
  }
  const write = db.transaction((): ActivatePolicyResult => {
    const target = db.prepare("SELECT * FROM policy_versions WHERE id = ?")
      .get(policyId) as PolicyRow | undefined;
    if (!target) throw new StoreError(404, "policy not found");
    if (target.is_active === 1) return { policy: target, changed: false };
    db.prepare("UPDATE policy_versions SET is_active = 0 WHERE is_active = 1").run();
    db.prepare("UPDATE policy_versions SET is_active = 1 WHERE id = ?").run(policyId);
    const updated = db.prepare("SELECT * FROM policy_versions WHERE id = ?")
      .get(policyId) as PolicyRow;
    return { policy: updated, changed: true };
  });
  return write();
}

export function listLots(db: Database.Database, status?: string): LotRow[] {
  if (status) {
    return db.prepare("SELECT * FROM portfolio_lots WHERE status = ? ORDER BY id DESC")
      .all(status) as LotRow[];
  }
  return db.prepare("SELECT * FROM portfolio_lots ORDER BY id DESC").all() as LotRow[];
}

export function createLot(db: Database.Database, input: LotInput): LotRow {
  requireAccount(input.accountType);
  const assetClass = requireAssetClass(input.assetClass);
  const secid = requireText(input.secid, "secid");
  const title = requireText(input.title, "title");
  const buyDate = requireIsoDate(input.buyDate, "buy_date");
  const quantity = requireFinite(input.quantity, "quantity");
  if (quantity <= 0) throw new StoreError(400, "quantity must be positive");
  const avgBuyPrice = requireFinite(input.avgBuyPrice, "avg_buy_price");
  if (avgBuyPrice < 0) throw new StoreError(400, "avg_buy_price must be non-negative");
  const maturityDate = optionalIsoDate(input.maturityDate, "maturity_date");
  const offerDate = optionalIsoDate(input.offerDate, "offer_date");
  const faceValue = optionalFinite(input.faceValue, "face_value");

  const info = db.prepare(
    "INSERT INTO portfolio_lots (account_type, asset_class, secid, title, quantity,"
    + " avg_buy_price, face_value, buy_date, maturity_date, offer_date, issuer, status, notes)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)",
  ).run(
    input.accountType, assetClass, secid, title, quantity, avgBuyPrice,
    faceValue, buyDate, maturityDate, offerDate,
    optionalText(input.issuer), optionalText(input.notes),
  );
  return rowById(db, Number(info.lastInsertRowid));
}

export function updateLot(db: Database.Database, lotId: number, patch: LotPatch): LotRow {
  const lot = rowById(db, lotId);
  if (patch.status === "closed" && lot.status !== "open") {
    throw new StoreError(409, "lot is already closed");
  }
  const notes = patch.notes !== undefined ? optionalText(patch.notes) : lot.notes;
  const maturityDate = patch.maturityDate !== undefined
    ? optionalIsoDate(patch.maturityDate, "maturity_date")
    : lot.maturity_date;
  const offerDate = patch.offerDate !== undefined
    ? optionalIsoDate(patch.offerDate, "offer_date")
    : lot.offer_date;
  const status = patch.status === "closed" ? "closed" : lot.status;
  db.prepare(
    "UPDATE portfolio_lots SET notes = ?, maturity_date = ?, offer_date = ?, status = ? WHERE id = ?",
  ).run(notes, maturityDate, offerDate, status, lotId);
  return rowById(db, lotId);
}

/** Soft close: the lot stays in history, a transaction records the reason. */
export function closeLot(db: Database.Database, lotId: number, reason?: string | null): LotRow {
  const write = db.transaction((): LotRow => {
    const lot = rowById(db, lotId);
    if (lot.status !== "open") throw new StoreError(409, "lot is already closed");
    db.prepare("UPDATE portfolio_lots SET status = 'closed' WHERE id = ?").run(lotId);
    db.prepare(
      "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
      + " amount_rub, tax_rub, fee_rub, reason) VALUES (?, ?, 'sell', ?, ?, ?, 0, 0, 0, ?)",
    ).run(lotId, new Date().toISOString(), lot.account_type, lot.secid, lot.quantity,
      reason?.trim() || "lot closed via DELETE");
    return rowById(db, lotId);
  });
  return write();
}

export function listTransactions(db: Database.Database, limit = 200): TransactionRow[] {
  const safeLimit = Math.max(1, Math.min(1000, Math.round(limit)));
  return db.prepare("SELECT * FROM portfolio_transactions ORDER BY ts DESC, id DESC LIMIT ?")
    .all(safeLimit) as TransactionRow[];
}

export function createTransaction(db: Database.Database, input: TransactionInput): TransactionRow {
  if (!(TRANSACTION_KINDS as readonly string[]).includes(input.kind)) {
    throw new StoreError(400, `kind must be one of: ${TRANSACTION_KINDS.join(", ")}`);
  }
  requireAccount(input.accountType);
  const secid = requireText(input.secid, "secid");
  const quantity = requireFinite(input.quantity, "quantity");
  const amountRub = requireFinite(input.amountRub, "amount_rub");
  const taxRub = optionalFinite(input.taxRub, "tax_rub") ?? 0;
  const feeRub = optionalFinite(input.feeRub, "fee_rub") ?? 0;
  const info = db.prepare(
    "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
    + " amount_rub, tax_rub, fee_rub, policy_version_id, reason)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    input.lotId ?? null, new Date().toISOString(), input.kind, input.accountType, secid,
    quantity, amountRub, taxRub, feeRub, input.policyVersionId ?? null,
    optionalText(input.reason),
  );
  return db.prepare("SELECT * FROM portfolio_transactions WHERE id = ?")
    .get(info.lastInsertRowid) as TransactionRow;
}
