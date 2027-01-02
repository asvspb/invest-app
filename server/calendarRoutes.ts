/**
 * @fileoverview REST «Календаря событий» (ТЗ-2 §3.3): публичный GET events/ticker,
 * защищённые POST sync / POST|PATCH|DELETE events (мутации — requireWriteAccess,
 * ставится в server.ts до роутера). Приватность: лоты и ЛДВ только при
 * canReadPrivateProfile; суммы и PROFILE_* никогда не читаются.
 */

import type { Express, Request, Response } from "express";
import {
  filterCalendarEvents, moscowTodayIso,
} from "../src/shared/calendar-core";
import { relevantEventsForTicker, CALENDAR_LEGAL_RULE_KEYS } from "../src/shared/calendar-binding";
import type { CalendarCategory, CalendarEvent, CalendarEventType } from "../src/shared/calendar-types";
import { SECTOR_KEYS } from "../src/shared/legislation-rules";
import { isValidIsoDate } from "../src/shared/legislation-types";
import { canReadPrivateProfile } from "./profile-routes";
import type Database from "better-sqlite3";
import {
  buildCalendarResponse, ensureSyncGroup, isBondLotAssetClass, warmStaleSources, SYNC_GROUPS,
  type CalendarSyncGroup,
} from "./calendar-service";
import {
  createManualEvent, deleteManualEvent, getManualEvent, updateManualEvent,
  type ManualEventInput, type ManualEventRow,
} from "./calendar-store";

const SYNC_COOLDOWN_MS = 60_000;
const MAX_BOND_SECIDS = 30;
const BOND_SECID_PATTERN = /^[A-Z0-9_-]{3,20}$/;
const URL_PATTERN = /^https?:\/\/\S+$/;
const TICKER_PATTERN = /^[A-Z0-9._-]{1,20}$/i;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
const IMPORTANCE = new Set(["high", "med", "low"]);
const STATUSES = new Set(["planned", "done", "moved", "cancelled"]);
const MANUAL_TYPES: readonly CalendarEventType[] = [
  "cbr_survey", "rosstat_cpi", "earnings", "agm", "dividend_board", "tax_deadline",
  "legislation", "bond_offer", "bond_maturity", "dividend_ex", "ldv_date",
  "cbr_rate", "cbr_publication", "moex_holiday", "moex_expiration", "moex_index_review",
  "bond_coupon", "bond_amortization", "dividend_record",
];
let lastManualSyncAt = 0;

const csvList = (raw: string | undefined): string[] =>
  raw === undefined ? [] : raw.split(",").map((s) => s.trim()).filter((s) => s !== "");

/** bondSecids: ≤ MAX_BOND_SECIDS, regex `^[A-Z0-9_-]{3,20}$`; null при невалидном вводе. */
function parseBondSecids(raw: string | undefined): string[] | null {
  const items = csvList(raw);
  if (items.length > MAX_BOND_SECIDS) return null;
  return items.every((s) => BOND_SECID_PATTERN.test(s)) ? items : null;
}

interface ManualEventRequest {
  overrideEventId?: unknown;
  event_date?: unknown;
  time_msk?: unknown;
  event_type?: unknown;
  importance?: unknown;
  status?: unknown;
  unconfirmed?: unknown;
  moved_from_date?: unknown;
  title?: unknown;
  details?: unknown;
  tickers?: unknown;
  sectors?: unknown;
  impact_rules?: unknown;
  source_name?: unknown;
  source_url?: unknown;
  forecast?: unknown;
  actual?: unknown;
  previous?: unknown;
}

/** Валидация ручного события/оверрайда: enum-поля, даты, URL, тикеры/секторы/правила. */
export function validateManualEventInput(body: ManualEventRequest): { ok: true; value: ManualEventInput } | { ok: false; error: string } {
  const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
  if (typeof body.event_date !== "string" || !isValidIsoDate(body.event_date)) return fail("invalid event_date");
  if (typeof body.event_type !== "string" || !MANUAL_TYPES.includes(body.event_type as CalendarEventType)) {
    return fail(`invalid event_type; allowed: ${MANUAL_TYPES.join(",")}`);
  }
  if (typeof body.title !== "string" || body.title.trim() === "" || body.title.length > 200) return fail("invalid title");
  const importance = typeof body.importance === "string" && IMPORTANCE.has(body.importance) ? body.importance : "med";
  const status = typeof body.status === "string" && STATUSES.has(body.status) ? body.status : "planned";
  const movedFrom = typeof body.moved_from_date === "string" && isValidIsoDate(body.moved_from_date) ? body.moved_from_date : null;
  if (status === "moved" && movedFrom === null) return fail("status=moved requires moved_from_date");
  if (body.source_url !== undefined && body.source_url !== null
    && (typeof body.source_url !== "string" || !URL_PATTERN.test(body.source_url))) {
    return fail("source_url must be http(s)");
  }
  const timeMsk = typeof body.time_msk === "string" && TIME_PATTERN.test(body.time_msk) ? body.time_msk : null;
  const csv = (raw: unknown, allowed: ReadonlySet<string> | null): string[] | null => {
    if (raw === undefined || raw === null) return [];
    if (typeof raw !== "string") return null;
    const items = csvList(raw);
    if (allowed === null) return items.every((t) => TICKER_PATTERN.test(t)) ? items : null;
    return items.every((item) => allowed.has(item)) ? items : null;
  };
  const tickers = csv(body.tickers, null);
  const sectors = csv(body.sectors, new Set<string>(SECTOR_KEYS));
  const rules = csv(body.impact_rules, new Set<string>(CALENDAR_LEGAL_RULE_KEYS));
  if (tickers === null) return fail("invalid tickers");
  if (sectors === null) return fail(`invalid sectors; allowed: ${SECTOR_KEYS.join(",")}`);
  if (rules === null) return fail(`invalid impact_rules; allowed: ${CALENDAR_LEGAL_RULE_KEYS.join(",")}`);
  const str = (raw: unknown, max: number): string | null => {
    if (raw === undefined || raw === null) return null;
    return typeof raw === "string" ? raw.slice(0, max) : null;
  };
  return {
    ok: true,
    value: {
      overrideEventId: typeof body.overrideEventId === "string" && body.overrideEventId !== "" ? body.overrideEventId : null,
      eventDate: body.event_date as string,
      timeMsk,
      eventType: body.event_type as string,
      importance,
      status,
      unconfirmed: body.unconfirmed === true,
      movedFromDate: movedFrom,
      title: (body.title as string).trim(),
      details: str(body.details, 500),
      tickers,
      sectors,
      impactRules: rules,
      sourceName: str(body.source_name, 80) ?? "Вручную",
      sourceUrl: typeof body.source_url === "string" ? body.source_url : null,
      forecast: str(body.forecast, 80),
      actual: str(body.actual, 80),
      previous: str(body.previous, 80),
    },
  };
}

function registerEventsRoute(app: Express, db: Database.Database): void {
  app.get("/api/calendar/events", (req: Request, res: Response) => {
    const bondSecids = parseBondSecids(typeof req.query.bondSecids === "string" ? req.query.bondSecids : undefined);
    if (bondSecids === null) {
      res.status(400).json({ error: `bondSecids: max ${MAX_BOND_SECIDS}, pattern ${BOND_SECID_PATTERN}` });
      return;
    }
    const todayMsk = moscowTodayIso();
    const canRead = canReadPrivateProfile(req);
    const onlyPortfolio = req.query.onlyPortfolio === "true";
    if (onlyPortfolio && !canRead) {
      res.json({ todayMsk, events: [], sources: [], stale: false, revalidating: false, portfolioLocked: true });
      return;
    }
    warmStaleSources(db, canRead, todayMsk, bondSecids);
    const built = buildCalendarResponse({
      db: db, canReadPrivateProfile: canRead, onlyPortfolio, extraBondSecids: bondSecids, todayMsk,
    });
    const events = filterCalendarEvents(built.events, {
      from: typeof req.query.from === "string" ? req.query.from : undefined,
      to: typeof req.query.to === "string" ? req.query.to : undefined,
      windowDays: typeof req.query.windowDays === "string" ? Number(req.query.windowDays) : undefined,
      categories: csvList(req.query.category as string | undefined) as CalendarCategory[],
      ticker: typeof req.query.ticker === "string" ? req.query.ticker : undefined,
      sector: typeof req.query.sector === "string" ? req.query.sector : undefined,
      onlyPortfolio,
      // Явный диапазон from/to означает «показать включая прошедшие» (кейс C7).
      includePast: req.query.includePast === "true"
        || (typeof req.query.from === "string" && typeof req.query.to === "string"),
      includeCancelled: req.query.includeCancelled === "true",
    }, todayMsk);
    res.json({ ...built, events });
  });
}

/** Ответ лёгкого эндпоинта «Графика» (GET /api/calendar/ticker/:ticker). */
export interface TickerCalendarResponse {
  todayMsk: string;
  ticker: string;
  events: CalendarEvent[];
}

function registerTickerRoute(app: Express, db: Database.Database): void {
  app.get("/api/calendar/ticker/:ticker", (req: Request, res: Response) => {
    const ticker = String(req.params.ticker ?? "").toUpperCase();
    const todayMsk = moscowTodayIso();
    warmStaleSources(db, false, todayMsk);
    const built = buildCalendarResponse({ db: db, canReadPrivateProfile: false, todayMsk });
    const from = typeof req.query.from === "string" ? req.query.from : "";
    const to = typeof req.query.to === "string" ? req.query.to : "9999-12-31";
    const relevant = relevantEventsForTicker(built.events, ticker)
      .filter((event) => event.date >= from && event.date <= to);
    res.json({ todayMsk, ticker, events: relevant });
  });
}

function registerSyncRoute(app: Express, db: Database.Database): void {
  app.post("/api/calendar/sync", (req: Request, res: Response) => {
    const nowMs = Date.now();
    if (nowMs - lastManualSyncAt < SYNC_COOLDOWN_MS) {
      res.status(429).json({ error: "sync_cooldown", retryAfterMs: SYNC_COOLDOWN_MS - (nowMs - lastManualSyncAt) });
      return;
    }
    lastManualSyncAt = nowMs;
    const requested = Array.isArray((req.body as { sources?: unknown })?.sources)
      ? (req.body as { sources: unknown[] }).sources.filter((s): s is CalendarSyncGroup =>
        typeof s === "string" && SYNC_GROUPS.includes(s as CalendarSyncGroup))
      : [...SYNC_GROUPS];
    const groups = requested.length === 0 ? [...SYNC_GROUPS] : [...new Set(requested)];
    const bondSecids = groups.includes("bonds")
      ? [...new Set((db.prepare(
          "SELECT secid, asset_class FROM portfolio_lots WHERE status = 'open'",
        ).all() as Array<{ secid: string; asset_class: string }>)
        .filter((row) => isBondLotAssetClass(row.asset_class))
        .map((row) => row.secid))]
      : [];
    void Promise.all(groups.map((group) => ensureSyncGroup(db, group, bondSecids)));
    res.json({ synced: groups, errors: [], health: groups.map((group) => ({ key: group, started: true })) });
  });
}

/** P2: частичный PATCH — отсутствующие поля берутся из существующей строки. */
function mergePatchBody(existing: ManualEventRow, body: ManualEventRequest): ManualEventRequest {
  return {
    overrideEventId: body.overrideEventId ?? existing.override_event_id ?? undefined,
    event_date: body.event_date ?? existing.event_date,
    time_msk: body.time_msk ?? existing.time_msk ?? undefined,
    event_type: body.event_type ?? existing.event_type,
    importance: body.importance ?? existing.importance,
    status: body.status ?? existing.status,
    unconfirmed: body.unconfirmed ?? existing.unconfirmed === 1,
    moved_from_date: body.moved_from_date ?? existing.moved_from_date ?? undefined,
    title: body.title ?? existing.title,
    details: body.details ?? existing.details ?? undefined,
    tickers: body.tickers ?? existing.tickers ?? undefined,
    sectors: body.sectors ?? existing.sectors ?? undefined,
    impact_rules: body.impact_rules ?? existing.impact_rules ?? undefined,
    source_name: body.source_name ?? existing.source_name,
    source_url: body.source_url ?? existing.source_url ?? undefined,
    forecast: body.forecast ?? existing.forecast ?? undefined,
    actual: body.actual ?? existing.actual ?? undefined,
    previous: body.previous ?? existing.previous ?? undefined,
  };
}

function registerManualRoutes(app: Express, db: Database.Database): void {
  app.post("/api/calendar/events", (req: Request, res: Response) => {
    const validated = validateManualEventInput(req.body as ManualEventRequest);
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    res.status(201).json(createManualEvent(db, validated.value));
  });
  app.patch("/api/calendar/events/:id", (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || getManualEvent(db, id) === undefined) {
      res.status(404).json({ error: "manual event not found" });
      return;
    }
    const existing = getManualEvent(db, id);
    if (existing === undefined) {
      res.status(404).json({ error: "manual event not found" });
      return;
    }
    const validated = validateManualEventInput(mergePatchBody(existing, req.body as ManualEventRequest));
    if (!validated.ok) {
      res.status(400).json({ error: validated.error });
      return;
    }
    const updated = updateManualEvent(db, id, validated.value);
    res.status(updated === null ? 404 : 200).json(updated ?? { error: "manual event not found" });
  });
  app.delete("/api/calendar/events/:id", (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(404).json({ error: "manual event not found" });
      return;
    }
    res.status(deleteManualEvent(db, id) ? 204 : 404).end();
  });
}

/** Регистрация всех маршрутов календаря. Мутации уже защищены requireWriteAccess (server.ts). */
export function registerCalendarRoutes(app: Express, db: Database.Database): void {
  registerEventsRoute(app, db);
  registerTickerRoute(app, db);
  registerSyncRoute(app, db);
  registerManualRoutes(app, db);
}
