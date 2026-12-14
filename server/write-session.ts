/**
 * @fileoverview In-memory write-session store (spec-write-session.md, closes TD-13 blocker).
 * DATA_TOKEN exchange → HttpOnly cookie; CSRF check (same-origin + X-Requested-With).
 * Routes /api/auth/session are NOT covered by requireWriteAccess.
 */

import crypto from "node:crypto";
import type { Request, Response } from "express";
import { createAuthRateLimiter } from "./auth-rate-limit";

export const SESSION_COOKIE_NAME = "invest_wsid";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 h
export const MAX_ACTIVE_SESSIONS = 32;
export const CSRF_HEADER_NAME = "x-requested-with";
const CSRF_HEADER_VALUE = "fetch";

export interface SessionStore {
  issue: () => string;
  verify: (sid: string | null) => boolean;
  revoke: (sid: string | null) => void;
  clear: () => void;
}

export function createSessionStore(nowFn: () => number = Date.now): SessionStore {
  const sessions = new Map<string, { expiresAt: number }>();
  const pruneExpired = (): void => {
    const now = nowFn();
    for (const [sid, record] of sessions) {
      if (record.expiresAt <= now) sessions.delete(sid);
    }
  };
  return {
    issue(): string {
      pruneExpired();
      while (sessions.size >= MAX_ACTIVE_SESSIONS) {
        const oldest = sessions.keys().next().value;
        if (oldest === undefined) break;
        sessions.delete(oldest);
      }
      const sid = crypto.randomBytes(32).toString("base64url");
      sessions.set(sid, { expiresAt: nowFn() + SESSION_TTL_MS });
      return sid;
    },
    verify(sid: string | null): boolean {
      if (sid === null) return false;
      const record = sessions.get(sid);
      if (!record) return false;
      if (record.expiresAt <= nowFn()) {
        sessions.delete(sid);
        return false;
      }
      return true;
    },
    revoke(sid: string | null): void {
      if (sid !== null) sessions.delete(sid);
    },
    clear(): void {
      sessions.clear();
    },
  };
}

/** Parse `k=v; k2=v2` cookie header for `name`; no regex on attacker-controlled input. */
export function parseCookieHeader(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export interface SameOriginInput {
  origin?: string;
  referer?: string;
  host?: string;
  xForwardedHost?: string;
  xForwardedProto?: string;
  protocol?: string;
}

/** Fail-closed: no Origin and no Referer → false (hard requirement for cookie mutations). */
export function isSameOriginRequest(input: SameOriginInput): boolean {
  const forwardedHost = input.xForwardedHost?.trim().toLowerCase();
  const host = (forwardedHost || input.host)?.trim().toLowerCase();
  if (!host) return false;
  const origin = input.origin?.trim();
  const referer = input.referer?.trim();
  if (origin !== undefined && origin !== "") {
    if (origin.toLowerCase() === "null") return false;
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  if (referer !== undefined && referer !== "") {
    try {
      return new URL(referer).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return false;
}

export interface CsrfCheckInput extends SameOriginInput {
  xRequestedWith?: string;
}

export function validateCookieCsrf(input: CsrfCheckInput): { ok: boolean; reason: string } {
  const headerValue = input.xRequestedWith?.trim().toLowerCase();
  if (headerValue !== CSRF_HEADER_VALUE) {
    return { ok: false, reason: "csrf_header_missing" };
  }
  if (!isSameOriginRequest(input)) {
    return { ok: false, reason: "csrf_origin_mismatch" };
  }
  return { ok: true, reason: "csrf_ok" };
}

/** `HttpOnly; Path=/api` + `Secure; SameSite=None` (HTTPS/iframe) or `SameSite=Lax` (local HTTP). */
export function buildSessionCookie(
  sid: string,
  options: { secure: boolean; maxAgeSeconds: number },
): string {
  const base = `${SESSION_COOKIE_NAME}=${sid}; HttpOnly; Path=/api; Max-Age=${options.maxAgeSeconds}`;
  return options.secure ? `${base}; Secure; SameSite=None` : `${base}; SameSite=Lax`;
}

export function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  return String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim() === "https";
}

interface SessionRequestBody {
  token?: unknown;
}

function extractToken(body: unknown): string | null {
  if (body === null || typeof body !== "object") return null;
  const token = (body as SessionRequestBody).token;
  if (typeof token !== "string" || token.trim() === "") return null;
  return token;
}

function clientKey(req: Request): string {
  return req.ip ?? req.socket?.remoteAddress ?? "unknown";
}

function dataToken(): string | null {
  const value = process.env.DATA_TOKEN?.trim();
  return value === undefined || value === "" ? null : value;
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function csrfFromReq(req: Request): { ok: boolean; reason: string } {
  const headers = req.headers;
  return validateCookieCsrf({
    origin: typeof headers.origin === "string" ? headers.origin : undefined,
    referer: typeof headers.referer === "string" ? headers.referer : undefined,
    host: typeof headers.host === "string" ? headers.host : undefined,
    xForwardedHost: typeof headers["x-forwarded-host"] === "string"
      ? headers["x-forwarded-host"]
      : undefined,
    xForwardedProto: typeof headers["x-forwarded-proto"] === "string"
      ? headers["x-forwarded-proto"]
      : undefined,
    protocol: req.protocol,
    xRequestedWith: typeof headers[CSRF_HEADER_NAME] === "string"
      ? headers[CSRF_HEADER_NAME]
      : undefined,
  });
}

const sessionStore = createSessionStore();
/** TD-31: 5 неудачных попыток входа за 15 минут на IP → 429 с Retry-After. */
const authRateLimiter = createAuthRateLimiter();

/** Register /api/auth/session routes. Must run before the /api 404 fallback. */
export function registerWriteSessionRoutes(app: import("express").Express): void {
  app.get("/api/auth/session", (req: Request, res: Response) => {
    const required = dataToken() !== null;
    if (!required) {
      res.json({ required: false, authenticated: true, mode: "loopback" });
      return;
    }
    const sid = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    res.json({ required: true, authenticated: sessionStore.verify(sid), mode: "token" });
  });

  app.post("/api/auth/session", (req: Request, res: Response) => {
    const token = dataToken();
    if (token === null) {
      res.json({ required: false, authenticated: true, mode: "loopback" });
      return;
    }
    const csrf = csrfFromReq(req);
    if (!csrf.ok) {
      res.status(403).json({ error: "csrf_forbidden", reason: csrf.reason });
      return;
    }
    const key = clientKey(req);
    const decision = authRateLimiter.check(key);
    if (!decision.allowed) {
      res.setHeader("Retry-After", String(decision.retryAfterSec));
      res.status(429).json({ error: "rate_limited", retryAfterSec: decision.retryAfterSec });
      return;
    }
    const provided = extractToken(req.body);
    if (provided === null) {
      res.status(400).json({ error: "token_required" });
      return;
    }
    if (!timingSafeMatch(provided.trim(), token)) {
      authRateLimiter.recordFailure(key);
      res.status(401).json({ error: "invalid_token" });
      return;
    }
    authRateLimiter.reset(key);
    const sid = sessionStore.issue();
    res.setHeader("Set-Cookie", buildSessionCookie(sid, { secure: isSecureRequest(req), maxAgeSeconds: SESSION_TTL_MS / 1000 }));
    res.json({ required: true, authenticated: true, mode: "token" });
  });

  app.delete("/api/auth/session", (req: Request, res: Response) => {
    const csrf = csrfFromReq(req);
    if (!csrf.ok) {
      res.status(403).json({ error: "csrf_forbidden", reason: csrf.reason });
      return;
    }
    const sid = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    sessionStore.revoke(sid);
    res.setHeader("Set-Cookie", buildSessionCookie("", { secure: isSecureRequest(req), maxAgeSeconds: 0 }));
    res.json({ required: dataToken() !== null, authenticated: false });
  });
}

export { sessionStore, authRateLimiter };
