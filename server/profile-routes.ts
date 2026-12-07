/**
 * @fileoverview GET /api/profile — private owner profile from env PROFILE_* (spec-privacy-profile-env.md).
 * Values never leave the server unless: DATA_TOKEN set → Bearer or invest_wsid session;
 * DATA_TOKEN unset → loopback only. Otherwise HTTP 200 with neutral fallbacks + locked: true
 * (never 401, so the Advisor tab opens cleanly). Values are NEVER logged.
 */

import crypto from "node:crypto";
import type { Request, Response } from "express";
import { SESSION_COOKIE_NAME, parseCookieHeader, sessionStore } from "./write-session";

const MAX_RUB_AMOUNT = 1_000_000_000_000; // 1e12
const MIN_HORIZON_YEARS = 1;
const MAX_HORIZON_YEARS = 20;
const MAX_STOP_PERCENT = 100;
const MAX_NOTE_LENGTH = 160;
const ALLOWED_PRESERVE_MODES = new Set(["real", "nominal", "target"]);
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1"]);
const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

export interface ProfileValues {
  capitalRub: number;
  externalCushionRub: number;
  iisRub: number;
  horizonYears: number;
  stopPercent: number;
  annualNetWithdrawalRub: number;
  targetCapitalRub: number;
  preserveMode: "real" | "nominal" | "target";
  externalCushionNote: string;
}

export type ProfileSource = "env" | "partial" | "fallback";
export interface ProfileResponse { source: ProfileSource; locked: boolean; profile: ProfileValues; }

const FALLBACK_PROFILE: ProfileValues = {
  capitalRub: 1_000_000,
  externalCushionRub: 0,
  iisRub: 0,
  horizonYears: 4,
  stopPercent: 15,
  annualNetWithdrawalRub: 0,
  targetCapitalRub: 2_000_000,
  preserveMode: "real",
  externalCushionNote: "",
};

const RUB_KEYS = [
  ["PROFILE_CAPITAL_RUB", "capitalRub", 0],
  ["PROFILE_CUSHION_RUB", "externalCushionRub", 0],
  ["PROFILE_IIS_RUB", "iisRub", 0],
  ["PROFILE_WITHDRAWAL_RUB", "annualNetWithdrawalRub", 0],
  ["PROFILE_TARGET_CAPITAL_RUB", "targetCapitalRub", 0],
] as const;

/** Pure parser for a process.env-like dict. Warns only variable names, never values. */
export function parseProfileEnv(env: NodeJS.ProcessEnv): { source: ProfileSource; profile: ProfileValues } {
  const profile: ProfileValues = { ...FALLBACK_PROFILE };
  let configuredCount = 0;
  for (const [key, field, min] of RUB_KEYS) {
    const raw = env[key];
    if (raw === undefined || raw.trim() === "") continue;
    const n = Number(raw.replace(/[\s_]+/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < min || n > MAX_RUB_AMOUNT) {
      console.warn(`[profile] invalid env ${key}, using fallback`);
      continue;
    }
    (profile as unknown as Record<string, number>)[field] = n;
    configuredCount += 1;
  }
  const horizonRaw = env.PROFILE_HORIZON_YEARS;
  if (horizonRaw !== undefined && horizonRaw.trim() !== "") {
    const n = Number(horizonRaw.trim());
    if (Number.isInteger(n) && n >= MIN_HORIZON_YEARS && n <= MAX_HORIZON_YEARS) {
      profile.horizonYears = n;
      configuredCount += 1;
    } else {
      console.warn("[profile] invalid env PROFILE_HORIZON_YEARS, using fallback");
    }
  }
  const stopRaw = env.PROFILE_STOP_PERCENT;
  if (stopRaw !== undefined && stopRaw.trim() !== "") {
    const n = Number(stopRaw.replace(",", "."));
    if (Number.isFinite(n) && n > 0 && n <= MAX_STOP_PERCENT) {
      profile.stopPercent = n;
      configuredCount += 1;
    } else {
      console.warn("[profile] invalid env PROFILE_STOP_PERCENT, using fallback");
    }
  }
  const modeRaw = env.PROFILE_PRESERVE_MODE;
  if (modeRaw !== undefined && modeRaw.trim() !== "") {
    const mode = modeRaw.trim().toLowerCase();
    if (ALLOWED_PRESERVE_MODES.has(mode)) {
      profile.preserveMode = mode as ProfileValues["preserveMode"];
      configuredCount += 1;
    } else {
      console.warn("[profile] invalid env PROFILE_PRESERVE_MODE, using fallback");
    }
  }
  const noteRaw = env.PROFILE_CUSHION_NOTE;
  if (noteRaw !== undefined && noteRaw.trim() !== "") {
    const note = noteRaw.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, MAX_NOTE_LENGTH);
    if (note !== "") {
      profile.externalCushionNote = note;
      configuredCount += 1;
    }
  }
  const coreConfigured = ["PROFILE_CAPITAL_RUB", "PROFILE_CUSHION_RUB", "PROFILE_IIS_RUB", "PROFILE_HORIZON_YEARS"]
    .filter((key) => env[key] !== undefined && env[key]!.trim() !== "").length;
  const source: ProfileSource = coreConfigured === 4 ? "env" : configuredCount > 0 ? "partial" : "fallback";
  return { source, profile };
}

/** Bearer (DATA_TOKEN) or invest_wsid session; loopback-only when DATA_TOKEN is unset. */
export function canReadPrivateProfile(req: Request): boolean {
  const expectedToken = process.env.DATA_TOKEN?.trim();
  if (expectedToken) {
    const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
    const match = BEARER_PATTERN.exec(authHeader.trim());
    const providedBuf = Buffer.from(match?.[1] ?? "", "utf8");
    const expectedBuf = Buffer.from(expectedToken, "utf8");
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) return true;
    const sid = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    return sessionStore.verify(sid);
  }
  const address = req.socket.remoteAddress ?? "";
  const normalized = address.startsWith("::ffff:") ? address.slice("::ffff:".length) : address;
  return LOOPBACK_ADDRESSES.has(normalized);
}

/** Register GET /api/profile. Must run before the /api 404 fallback, outside requireWriteAccess. */
export function registerProfileRoutes(app: import("express").Express): void {
  app.get("/api/profile", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      if (!canReadPrivateProfile(req)) {
        res.status(200).json({ source: "fallback", locked: true, profile: { ...FALLBACK_PROFILE } });
        return;
      }
      const { source, profile } = parseProfileEnv(process.env);
      res.status(200).json({ source, locked: false, profile });
    } catch (err) {
      console.error("[profile] failed to resolve profile:", (err as Error).message);
      res.status(200).json({ source: "fallback", locked: false, profile: { ...FALLBACK_PROFILE } });
    }
  });
}
