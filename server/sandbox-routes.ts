/**
 * @fileoverview REST routes for the Model Portfolio Sandbox (/api/sandbox/*).
 */

import type { Express, Request, Response } from "express";
import { resolveSandboxSpecs, searchSandboxSecurities } from "./sandbox-iss";

const SECID_PATTERN = /^[A-Z0-9_-]{1,20}$/i;
const MAX_SECIDS = 25;

function parseSecids(raw: unknown): string[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const parts = raw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_SECIDS) return null;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const id of parts) {
    if (!SECID_PATTERN.test(id)) return null;
    if (!seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return unique;
}

export function registerSandboxRoutes(app: Express): void {
  app.get("/api/sandbox/search", async (req: Request, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length < 2 || q.length > 60) {
      res.status(400).json({ error: "Query length must be 2..60 characters" });
      return;
    }
    try {
      const out = await searchSandboxSecurities(q);
      res.json({ items: out.data, stale: out.stale });
    } catch (err) {
      console.error("Sandbox search error:", (err as Error).message);
      res.status(503).json({ error: "MOEX ISS временно недоступен" });
    }
  });

  app.get("/api/sandbox/resolve", async (req: Request, res: Response) => {
    const secids = parseSecids(req.query.secids);
    if (!secids) {
      res.status(400).json({ error: "Invalid secids: expected 1..25 comma-separated MOEX tickers" });
      return;
    }
    const refresh = req.query.refresh === "1" || req.query.refresh === "true";
    try {
      const payload = await resolveSandboxSpecs(secids, refresh);
      res.json(payload);
    } catch (err) {
      console.error("Sandbox resolve error:", (err as Error).message);
      res.status(503).json({ error: "MOEX ISS временно недоступен" });
    }
  });
}
