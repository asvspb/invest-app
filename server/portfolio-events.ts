/**
 * @fileoverview Portfolio event feed (iteration 3b, §5). Informational only:
 * maturities, offers, roll-down, LDV window, key-rate drift and stale prices.
 * Nothing here executes a trade or changes a policy.
 */

import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { listLots, listPolicies } from "./portfolio-store";
import { getValuation } from "./portfolio-valuation";
import { ASSET_PARAMS } from "../src/shared/portfolio-presets";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { RiskProfileInput } from "../src/shared/portfolio-types";

type Severity = "info" | "warning" | "critical";

export interface PortfolioEvent {
  type: "maturity" | "offer" | "roll_down" | "ldv" | "key_rate" | "stale";
  severity: Severity;
  titleRu: string;
  detailRu: string;
  date: string;
  lotId?: number;
  secid?: string;
}

const MS_PER_DAY = 86_400_000;
const MATURITY_WARN = 90;
const MATURITY_CRIT = 7;
const OFFER_WARN = 60;
const OFFER_CRIT = 14;
const LDV_WINDOW = 30;
const KEY_RATE_STEP = 2;
const ROLL_DOWN_GAP = 0.5;

function todayMsk(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

function daysUntil(iso: string | null, today: string): number | null {
  if (!iso) return null;
  const target = Date.parse(`${iso}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(target) || !Number.isFinite(now)) return null;
  return Math.round((target - now) / MS_PER_DAY);
}

function severityFor(days: number, warn: number, critical: number): Severity {
  if (days <= critical) return "critical";
  if (days <= warn) return "warning";
  return "info";
}

function eventsForLots(today: string): PortfolioEvent[] {
  const events: PortfolioEvent[] = [];
  for (const lot of listLots(getDb(), "open")) {
    const maturity = daysUntil(lot.maturity_date, today);
    if (maturity !== null && maturity >= 0 && maturity <= MATURITY_WARN) {
      events.push({
        type: "maturity", severity: severityFor(maturity, MATURITY_WARN, MATURITY_CRIT),
        titleRu: `Погашение ${lot.secid}`, detailRu: `Через ${maturity} дн. — ${lot.title}`,
        date: lot.maturity_date!, lotId: lot.id, secid: lot.secid,
      });
    }
    const offer = daysUntil(lot.offer_date, today);
    if (offer !== null && offer >= 0 && offer <= OFFER_WARN) {
      events.push({
        type: "offer", severity: severityFor(offer, OFFER_WARN, OFFER_CRIT),
        titleRu: `Оферта ${lot.secid}`, detailRu: `Через ${offer} дн. — ${lot.title}`,
        date: lot.offer_date!, lotId: lot.id, secid: lot.secid,
      });
    }
    const ldvStart = new Date(`${lot.buy_date}T00:00:00Z`);
    if (Number.isFinite(ldvStart.getTime())) {
      ldvStart.setUTCFullYear(ldvStart.getUTCFullYear() + 3);
      const ldvDate = ldvStart.toISOString().slice(0, 10);
      const ldvDays = daysUntil(ldvDate, today);
      if (ldvDays !== null && ldvDays >= 0 && ldvDays <= LDV_WINDOW) {
        events.push({
          type: "ldv", severity: "info",
          titleRu: `ЛДВ по ${lot.secid}`, detailRu: `3 года через ${ldvDays} дн. — ${lot.title}`,
          date: ldvDate, lotId: lot.id, secid: lot.secid,
        });
      }
    }
  }
  return events;
}

function eventsForPolicy(valuationDuration: number | null, today: string): PortfolioEvent[] {
  const policy = listPolicies(getDb()).find((row) => row.is_active === 1);
  if (!policy) return [];
  const events: PortfolioEvent[] = [];
  const profile = JSON.parse(policy.profile_json) as RiskProfileInput;
  if (valuationDuration !== null) {
    const weights = JSON.parse(policy.weights_json) as Partial<Record<AssetClassId, number>>;
    const targetDuration = ASSET_ORDER.reduce(
      (sum, id) => sum + (weights[id] ?? 0) * ASSET_PARAMS[id].durationYears,
      0,
    );
    if (valuationDuration > profile.maxDurationYears) {
      events.push({
        type: "roll_down", severity: "warning",
        titleRu: "Дюрация выше D_max",
        detailRu: `${valuationDuration.toFixed(2)} г > ${profile.maxDurationYears} г — роллирование коротких ступеней`,
        date: today,
      });
    } else if (valuationDuration < targetDuration - ROLL_DOWN_GAP) {
      events.push({
        type: "roll_down", severity: "info",
        titleRu: "Старение дюрации",
        detailRu: `${valuationDuration.toFixed(2)} г < цели ${targetDuration.toFixed(2)} г`,
        date: today,
      });
    }
  }
  const observation = getDb()
    .prepare("SELECT value, as_of_date FROM observations WHERE source = 'cbr' AND metric = 'key_rate' ORDER BY as_of_date DESC LIMIT 1")
    .get() as { value: number; as_of_date: string } | undefined;
  if (observation && Number.isFinite(observation.value)) {
    const delta = observation.value - policy.anchor_key_rate;
    if (Math.abs(delta) >= KEY_RATE_STEP) {
      events.push({
        type: "key_rate", severity: "warning",
        titleRu: "Сдвиг ключевой ставки",
        detailRu: `${delta > 0 ? "+" : ""}${delta.toFixed(2)} п.п. к якорю ${policy.anchor_key_rate} %`,
        date: observation.as_of_date,
      });
    }
  }
  return events;
}

export function buildEvents(
  durationYears: number | null,
  valuationStale: boolean,
  today = todayMsk(),
): PortfolioEvent[] {
  const events = [...eventsForLots(today), ...eventsForPolicy(durationYears, today)];
  if (valuationStale) {
    events.push({
      type: "stale", severity: "warning",
      titleRu: "Устаревшие цены",
      detailRu: "Часть лотов оценена по цене покупки или данные старше 5 торговых дней",
      date: today,
    });
  }
  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  return events.sort((a, b) => rank[a.severity] - rank[b.severity] || a.date.localeCompare(b.date));
}

export function registerPortfolioEventRoutes(app: Express): void {
  app.get("/api/portfolio/events", async (_req: Request, res: Response) => {
    try {
      const valuation = await getValuation(false);
      res.json({
        asOfDate: todayMsk(),
        events: buildEvents(valuation.durationYears, valuation.stale),
      });
    } catch (error) {
      console.error("portfolio events failed:", (error as Error).message);
      res.status(500).json({ error: "events_failed" });
    }
  });
}
