/**
 * @fileoverview Write access guard (TD-13, spec-portfolio-iter2 §1).
 * If DATA_TOKEN is set, write methods require a matching Bearer token (timing-safe);
 * otherwise writes are allowed only from loopback. Reads are never restricted.
 */

import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1"]);
const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

export interface WriteAccessInput {
  method: string;
  dataToken?: string;
  authorization?: string;
  remoteAddress?: string;
}

export interface WriteAccessDecision {
  allowed: boolean;
  status: 401 | 403 | null;
  reason: string;
}

function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
  return LOOPBACK_ADDRESSES.has(normalized);
}

export function decideWriteAccess(input: WriteAccessInput): WriteAccessDecision {
  if (READ_METHODS.has(input.method.toUpperCase())) {
    return { allowed: true, status: null, reason: "read_method" };
  }
  const expectedToken = input.dataToken?.trim();
  if (expectedToken) {
    const match = BEARER_PATTERN.exec((input.authorization ?? "").trim());
    const provided = Buffer.from(match?.[1] ?? "", "utf8");
    const expected = Buffer.from(expectedToken, "utf8");
    const matches = provided.length === expected.length
      && crypto.timingSafeEqual(provided, expected);
    return matches
      ? { allowed: true, status: null, reason: "bearer_token" }
      : { allowed: false, status: 401, reason: "missing or invalid bearer token" };
  }
  return isLoopback(input.remoteAddress)
    ? { allowed: true, status: null, reason: "loopback" }
    : { allowed: false, status: 403, reason: "writes allowed from loopback only" };
}

/** Express middleware: JSON 401/403, never logs headers or the token value. */
export function requireWriteAccess(req: Request, res: Response, next: NextFunction): void {
  const decision = decideWriteAccess({
    method: req.method,
    dataToken: process.env.DATA_TOKEN,
    authorization: req.headers.authorization,
    remoteAddress: req.socket.remoteAddress ?? undefined,
  });
  if (decision.allowed) {
    next();
    return;
  }
  res.status(decision.status ?? 403).json({ error: "write_forbidden", reason: decision.reason });
}
