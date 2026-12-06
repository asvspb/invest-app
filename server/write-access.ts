/**
 * @fileoverview Write access guard (TD-13, spec-portfolio-iter2 §1; session extension per
 * spec-write-session.md). If DATA_TOKEN is set: Bearer token (scripts) or valid session
 * cookie + CSRF (browser). Otherwise writes are allowed only from loopback.
 */

import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import {
  SESSION_COOKIE_NAME,
  isSecureRequest,
  parseCookieHeader,
  sessionStore,
  validateCookieCsrf,
} from "./write-session";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1"]);
const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

export interface WriteAccessInput {
  method: string;
  dataToken?: string;
  authorization?: string;
  remoteAddress?: string;
  sessionValid?: boolean;
  csrfValid?: boolean;
  csrfReason?: string;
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

function bearerMatches(provided: string | undefined, expectedToken: string): boolean {
  const match = BEARER_PATTERN.exec((provided ?? "").trim());
  const providedBuf = Buffer.from(match?.[1] ?? "", "utf8");
  const expectedBuf = Buffer.from(expectedToken, "utf8");
  return providedBuf.length === expectedBuf.length
    && crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function decideWriteAccess(input: WriteAccessInput): WriteAccessDecision {
  if (READ_METHODS.has(input.method.toUpperCase())) {
    return { allowed: true, status: null, reason: "read_method" };
  }
  const expectedToken = input.dataToken?.trim();
  if (expectedToken) {
    // Step A: Bearer takes priority (browsers never send it automatically → no CSRF needed).
    if (input.authorization !== undefined && input.authorization.trim() !== "") {
      return bearerMatches(input.authorization, expectedToken)
        ? { allowed: true, status: null, reason: "bearer_token" }
        : { allowed: false, status: 401, reason: "missing or invalid bearer token" };
    }
    // Step B: browser session cookie + mandatory CSRF.
    if (input.sessionValid === true) {
      if (input.csrfValid !== true) {
        return { allowed: false, status: 403, reason: input.csrfReason ?? "csrf_forbidden" };
      }
      return { allowed: true, status: null, reason: "session_cookie" };
    }
    // Step C: neither Bearer nor valid session.
    return { allowed: false, status: 401, reason: "missing or invalid bearer token" };
  }
  return isLoopback(input.remoteAddress)
    ? { allowed: true, status: null, reason: "loopback" }
    : { allowed: false, status: 403, reason: "writes allowed from loopback only" };
}

/** Express middleware: JSON 401/403, never logs headers, cookie, sid or the token value. */
export function requireWriteAccess(req: Request, res: Response, next: NextFunction): void {
  const sid = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
  const csrf = validateCookieCsrf({
    origin: typeof req.headers.origin === "string" ? req.headers.origin : undefined,
    referer: typeof req.headers.referer === "string" ? req.headers.referer : undefined,
    host: typeof req.headers.host === "string" ? req.headers.host : undefined,
    xForwardedHost: typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"]
      : undefined,
    xForwardedProto: typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"]
      : undefined,
    protocol: req.protocol,
    xRequestedWith: typeof req.headers["x-requested-with"] === "string"
      ? req.headers["x-requested-with"]
      : undefined,
  });
  const decision = decideWriteAccess({
    method: req.method,
    dataToken: process.env.DATA_TOKEN,
    authorization: req.headers.authorization,
    remoteAddress: req.socket.remoteAddress ?? undefined,
    sessionValid: sessionStore.verify(sid),
    csrfValid: csrf.ok,
    csrfReason: csrf.reason,
  });
  if (decision.allowed) {
    next();
    return;
  }
  res.status(decision.status ?? 403).json({ error: "write_forbidden", reason: decision.reason });
}

export { isSecureRequest };
