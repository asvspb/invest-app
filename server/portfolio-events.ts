/**
 * @fileoverview Portfolio event feed (iteration 3b, §5). Informational only:
 * maturities, offers, roll-down, LDV window, key-rate drift and stale prices.
 * Nothing here executes a trade or changes a policy.
 */

import type { Express, Request, Response } from "express";
import { getDb } from "./db";
import { listLots, listPolicies } from "./portfolio-store";
import { getValuation } from "./portfolio-valuation";
import { getCachedKeyRate } from "./key-rate-state";
import { ASSET_PARAMS } from "../src/shared/portfolio-presets";
import { ASSET_ORDER } from "../src/shared/advisor-portfolio";
import type { AssetClassId } from "../src/shared/advisor-types";
import type { RiskProfileInput } from "../src/shared/portfolio-types";
import type { DrawdownTrigger } from "../src/shared/portfolio-nav";
import { currentNavTrigger } from "./portfolio-nav";

type Severity = "info" | "warning" | "critical";

export interface PortfolioEvent {
  type: "maturity" | "offer" | "roll_down" | "ldv" | "key_rate" | "stale" | "drawdown";
  severity: Severity;
  titleRu: string;
  detailRu: string;
  date: string;
  lotId?: number;
  secid?: string;
}

export interface EventLot {
  id: number;
  account_type: string;
  secid: string;
  title: string;
  maturity_date: string | null;
  offer_date: string | null;
  buy_date: string;
}

export interface EventPolicy {
  anchor_key_rate: number;
  weights: Partial<Record<AssetClassId, number>>;
  maxDurationYears: number;
}

export interface EventsInput {
  today: string;
  lots: EventLot[];
  durationYears: number | null;
  valuationStale: boolean;
  policy: EventPolicy | null;
  keyRate: number | null;
  keyRateDate: string;
  keyRateSource: "observations" | "cached";
  drawdown?: DrawdownTrigger | null;
}

const MS_PER_DAY = 86_400_000;
const MATURITY_WARN = 90;
const MATURITY_CRIT = 7;
const OFFER_WARN = 60;
const OFFER_CRIT = 14;
const LDV_WINDOW = 30;
const KEY_RATE_STEP = 2;
const ROLL_DOWN_GAP = 0.5;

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

function lotEvents(input: EventsInput): PortfolioEvent[] {
  const events: PortfolioEvent[] = [];
  for (const lot of input.lots) {
    const maturity = daysUntil(lot.maturity_date, input.today);
    if (maturity !== null && maturity >= 0 && maturity <= MATURITY_WARN) {
      events.push({
        type: "maturity", severity: severityFor(maturity, MATURITY_WARN, MATURITY_CRIT),
        titleRu: `Погашение ${lot.secid}`, detailRu: `Через ${maturity} дн. — ${lot.title}`,
        date: lot.maturity_date!, lotId: lot.id, secid: lot.secid,
      });
    }
    const offer = daysUntil(lot.offer_date, input.today);
    if (offer !== null && offer >= 0 && offer <= OFFER_WARN) {
      events.push({
        type: "offer", severity: severityFor(offer, OFFER_WARN, OFFER_CRIT),
        titleRu: `Оферта ${lot.secid}`, detailRu: `Через ${offer} дн. — ${lot.title}`,
        date: lot.offer_date!, lotId: lot.id, secid: lot.secid,
      });
    }
    // The 3-year LDV exemption exists only on a brokered account.
    if (lot.account_type !== "BROKER") continue;
    const ldvStart = new Date(`${lot.buy_date}T00:00:00Z`);
    if (!Number.isFinite(ldvStart.getTime())) continue;
    ldvStart.setUTCFullYear(ldvStart.getUTCFullYear() + 3);
    const ldvDate = ldvStart.toISOString().slice(0, 10);
    const ldvDays = daysUntil(ldvDate, input.today);
    if (ldvDays !== null && ldvDays >= 0 && ldvDays <= LDV_WINDOW) {
      events.push({
        type: "ldv", severity: "info",
        titleRu: `ЛДВ по ${lot.secid}`, detailRu: `3 года через ${ldvDays} дн. — ${lot.title}`,
        date: ldvDate, lotId: lot.id, secid: lot.secid,
      });
    }
  }
  return events;
}

function policyEvents(input: EventsInput): PortfolioEvent[] {
  const policy = input.policy;
  if (!policy) return [];
  const events: PortfolioEvent[] = [];
  if (input.durationYears !== null) {
    const targetDuration = ASSET_ORDER.reduce(
      (sum, id) => sum + (policy.weights[id] ?? 0) * ASSET_PARAMS[id].durationYears,
      0,
    );
    if (input.durationYears > policy.maxDurationYears) {
      events.push({
        type: "roll_down", severity: "warning",
        titleRu: "Дюрация выше D_max",
        detailRu: `${input.durationYears.toFixed(2)} г > ${policy.maxDurationYears} г — роллирование коротких ступеней`,
        date: input.today,
      });
    } else if (input.durationYears < targetDuration - ROLL_DOWN_GAP) {
      events.push({
        type: "roll_down", severity: "info",
        titleRu: "Старение дюрации",
        detailRu: `${input.durationYears.toFixed(2)} г < цели ${targetDuration.toFixed(2)} г`,
        date: input.today,
      });
    }
  }
  if (input.keyRate !== null && Number.isFinite(input.keyRate)) {
    const delta = input.keyRate - policy.anchor_key_rate;
    if (Math.abs(delta) >= KEY_RATE_STEP) {
      events.push({
        type: "key_rate", severity: "warning",
        titleRu: "Сдвиг ключевой ставки",
        detailRu: `${delta > 0 ? "+" : ""}${delta.toFixed(2)} п.п. к якорю ${policy.anchor_key_rate} %`
          + (input.keyRateSource === "cached" ? " (живая ставка)" : ""),
        date: input.keyRateDate,
      });
    }
  }
  return events;
}

/** Pure event assembly; the route only adds DB/valuation data. */
export function buildEventsFromData(input: EventsInput): PortfolioEvent[] {
  const events = [...lotEvents(input), ...policyEvents(input)];
  if (input.drawdown?.active) {
    events.push({
      type: "drawdown",
      severity: input.drawdown.level === "L2" ? "critical" : "warning",
      titleRu: `Просадка ${input.drawdown.level}`,
      detailRu: input.drawdown.reasonRu,
      date: input.today,
    });
  }
  if (input.valuationStale) {
    events.push({
      type: "stale", severity: "warning",
      titleRu: "Устаревшие цены",
      detailRu: "Часть лотов оценена по цене покупки или данные старше 5 торговых дней",
      date: input.today,
    });
  }
  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  return events.sort((a, b) => rank[a.severity] - rank[b.severity] || a.date.localeCompare(b.date));
}

function todayMsk(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

export function registerPortfolioEventRoutes(app: Express): void {
  app.get("/api/portfolio/events", async (_req: Request, res: Response) => {
    try {
      const valuation = await getValuation(false);
      const today = todayMsk();
      const policy = listPolicies(getDb()).find((row) => row.is_active === 1);
      const profile = policy ? JSON.parse(policy.profile_json) as RiskProfileInput : null;
      const weights = policy ? JSON.parse(policy.weights_json) as Partial<Record<AssetClassId, number>> : {};
      const observation = getDb()
        .prepare("SELECT value, as_of_date FROM observations WHERE source = 'cbr' AND metric = 'key_rate' ORDER BY as_of_date DESC LIMIT 1")
        .get() as { value: number; as_of_date: string } | undefined;
      const keyRate = observation && Number.isFinite(observation.value)
        ? observation.value
        : getCachedKeyRate();
      const events = buildEventsFromData({
        today,
        lots: listLots(getDb(), "open"),
        durationYears: valuation.durationYears,
        valuationStale: valuation.stale,
        policy: policy && profile
          ? { anchor_key_rate: policy.anchor_key_rate, weights, maxDurationYears: profile.maxDurationYears }
          : null,
        keyRate,
        keyRateDate: observation?.as_of_date ?? today,
        keyRateSource: observation ? "observations" : "cached",
        drawdown: currentNavTrigger(getDb()),
      });
      res.json({ asOfDate: today, events });
    } catch (error) {
      console.error("portfolio events failed:", (error as Error).message);
      res.status(500).json({ error: "events_failed" });
    }
  });
}
