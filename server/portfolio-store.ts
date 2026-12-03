/**
 * @fileoverview Portfolio ledger storage (spec-portfolio-iter2 §6): policies, lots and
 * transactions. All money/dates are stored as REAL/ISO strings; no ORM, parameterized SQL.
 */

import type Database from "better-sqlite3";

export const ACCOUNT_TYPES = ["IIS3", "BROKER", "DEPOSIT"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const TRANSACTION_KINDS = [
  "buy", "sell", "coupon", "maturity", "deposit_in", "withdraw", "rebalance",
] as const;
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];

export class StoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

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
  taxRub?: number;
  feeRub?: number;
  policyVersionId?: number | null;
  reason?: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function requireText(value: string | undefined | null, field: string): string {
  const text = (value ?? "").trim();
  if (!text) throw new StoreError(400, `${field} is required`);
  return text;
}

function requireFinite(value: number | undefined, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new StoreError(400, `${field} must be a finite number`);
  }
  return value;
}

function requireIsoDate(value: string | undefined | null, field: string): string {
  if (!ISO_DATE.test(value ?? "")) throw new StoreError(400, `${field} must be YYYY-MM-DD`);
  return value!;
}

function requireObject(value: unknown, field: string): string {
  if (typeof value !== "object" || value === null) {
    throw new StoreError(400, `${field} must be an object`);
  }
  return JSON.stringify(value);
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
      profileJson, weightsJson, gatesJson, input.notes ?? null,
    );
    return db.prepare("SELECT * FROM policy_versions WHERE id = ?")
      .get(info.lastInsertRowid) as PolicyRow;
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
  if (!(ACCOUNT_TYPES as readonly string[]).includes(input.accountType)) {
    throw new StoreError(400, `account_type must be one of: ${ACCOUNT_TYPES.join(", ")}`);
  }
  const secid = requireText(input.secid, "secid");
  const title = requireText(input.title, "title");
  const assetClass = requireText(input.assetClass, "asset_class");
  const buyDate = requireIsoDate(input.buyDate, "buy_date");
  const quantity = requireFinite(input.quantity, "quantity");
  if (quantity <= 0) throw new StoreError(400, "quantity must be positive");
  const avgBuyPrice = requireFinite(input.avgBuyPrice, "avg_buy_price");
  if (avgBuyPrice < 0) throw new StoreError(400, "avg_buy_price must be non-negative");

  const info = db.prepare(
    "INSERT INTO portfolio_lots (account_type, asset_class, secid, title, quantity,"
    + " avg_buy_price, face_value, buy_date, maturity_date, offer_date, issuer, status, notes)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)",
  ).run(
    input.accountType, assetClass, secid, title, quantity, avgBuyPrice,
    input.faceValue ?? null, buyDate, input.maturityDate ?? null, input.offerDate ?? null,
    input.issuer ?? null, input.notes ?? null,
  );
  return rowById(db, Number(info.lastInsertRowid));
}

export function updateLot(
  db: Database.Database,
  lotId: number,
  patch: { notes?: string | null; maturityDate?: string | null; offerDate?: string | null; status?: "open" | "closed" },
): LotRow {
  const lot = rowById(db, lotId);
  const status = patch.status ?? lot.status;
  if (status !== "open" && status !== "closed") throw new StoreError(400, "invalid status");
  db.prepare(
    "UPDATE portfolio_lots SET notes = ?, maturity_date = ?, offer_date = ?, status = ? WHERE id = ?",
  ).run(
    patch.notes !== undefined ? patch.notes : lot.notes,
    patch.maturityDate !== undefined ? patch.maturityDate : lot.maturity_date,
    patch.offerDate !== undefined ? patch.offerDate : lot.offer_date,
    status,
    lotId,
  );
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
  if (!(ACCOUNT_TYPES as readonly string[]).includes(input.accountType)) {
    throw new StoreError(400, `account_type must be one of: ${ACCOUNT_TYPES.join(", ")}`);
  }
  const secid = requireText(input.secid, "secid");
  const quantity = requireFinite(input.quantity, "quantity");
  const amountRub = requireFinite(input.amountRub, "amount_rub");
  const info = db.prepare(
    "INSERT INTO portfolio_transactions (lot_id, ts, kind, account_type, secid, quantity,"
    + " amount_rub, tax_rub, fee_rub, policy_version_id, reason)"
    + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    input.lotId ?? null, new Date().toISOString(), input.kind, input.accountType, secid,
    quantity, amountRub, input.taxRub ?? 0, input.feeRub ?? 0, input.policyVersionId ?? null,
    input.reason ?? null,
  );
  return db.prepare("SELECT * FROM portfolio_transactions WHERE id = ?")
    .get(info.lastInsertRowid) as TransactionRow;
}
