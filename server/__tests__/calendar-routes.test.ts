/**
 * @fileoverview Интеграционные тесты /api/calendar/* на in-memory SQLite
 * (кейсы C7–C9 ТЗ-2 §7, cooldown sync, bondSecids, CRUD ручных событий).
 * Сеть не дергается: все внешние кеши посеяны свежими значениями до запросов.
 */

import Database from "better-sqlite3";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyCalendarSchema } from "../calendar-schema";
import { requireWriteAccess } from "../write-access";
import { registerCalendarRoutes } from "../calendarRoutes";
import { saveSyncCache } from "../calendar-store";
import { moscowTodayIso, upsertLegislation } from "../legislation-store";
import { validateLegislationInput } from "../../src/shared/legislation-validate";
import { WATCHLIST_TICKER_SECTOR } from "../../src/shared/calendar-binding";
import type { CalendarEvent, CalendarResponse } from "../../src/shared/calendar-types";
import type { TickerCalendarResponse } from "../calendarRoutes";

const TOKEN = "test-data-token";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

const PORTFOLIO_LOTS_DDL = `CREATE TABLE IF NOT EXISTS portfolio_lots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_type TEXT NOT NULL, asset_class TEXT NOT NULL,
  secid TEXT NOT NULL, title TEXT NOT NULL, quantity REAL NOT NULL, avg_buy_price REAL NOT NULL,
  face_value REAL, buy_date TEXT NOT NULL, maturity_date TEXT, offer_date TEXT,
  issuer TEXT, status TEXT NOT NULL DEFAULT 'open', notes TEXT)`;
const LEGISLATION_DDL = `CREATE TABLE IF NOT EXISTS legislative_watch (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, title TEXT NOT NULL, source_name TEXT,
  source_url TEXT NOT NULL, stage TEXT NOT NULL, stage_date TEXT NOT NULL, probability REAL,
  effective_date TEXT, date_unconfirmed INTEGER NOT NULL DEFAULT 0, importance TEXT NOT NULL DEFAULT 'high',
  impact_sectors TEXT, impact_tickers TEXT, impact_rules TEXT, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS legislative_stage_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, legislation_id INTEGER NOT NULL, from_stage TEXT,
  to_stage TEXT NOT NULL, stage_date TEXT NOT NULL, changed_at TEXT NOT NULL, note TEXT)`;

function event(patch: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "seed:event", date: "2027-06-01", timeMsk: null, timezone: "Europe/Moscow",
    type: "cbr_rate", category: "dkp", importance: "high", status: "planned", unconfirmed: false,
    movedFromDate: null, title: "Заседание КС", details: null, tickers: [], sectors: [],
    impactRules: [], sourceKind: "cbr", sourceName: "ЦБ РФ", sourceUrl: null,
    forecast: null, actual: null, previous: null, recordDate: null, ...patch,
  };
}

function coupon(secid: string, date: string): CalendarEvent {
  return event({
    id: `bond:${secid}:coupon:${date}`, date, type: "bond_coupon", category: "bonds",
    tickers: [secid], title: `Купон ${secid}`, forecast: "62.28 RUB",
    recordDate: date, sourceKind: "moex_iss",
  });
}

describe("/api/calendar/* (C7–C9)", () => {
  let db: Database.Database;
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    process.env.DATA_TOKEN = TOKEN;
    db = new Database(":memory:");
    db.exec(LEGISLATION_DDL);
    db.exec(PORTFOLIO_LOTS_DDL);
    applyCalendarSchema(db);
    // Свежие кеши всех внешних источников — warmStaleSources не стартует сеть.
    saveSyncCache(db, "cbr:cal_mp", [event({ id: "cbr:rate:2027-03-19", date: "2027-03-19" })]);
    saveSyncCache(db, "moex:holidays", [event({ id: "moex:holiday:2027-01-04", date: "2027-01-04", type: "moex_holiday", category: "moex", title: "Нерабочий день MOEX" })]);
    saveSyncCache(db, "moex:forts", [event({ id: "moex:exp:2027-03-18", date: "2027-03-18", type: "moex_expiration", category: "moex", tickers: ["IMOEX"] })]);
    for (const secid of Object.keys(WATCHLIST_TICKER_SECTOR)) {
      saveSyncCache(db, `div:${secid}`, [event({
        id: `div:${secid}:ex:2027-07-19`, date: "2027-07-19", type: "dividend_ex",
        category: "dividends", tickers: [secid], title: `Дивиденд ${secid}`, sourceKind: "dohod",
        recordDate: "2027-07-20", forecast: "45.2 RUB", unconfirmed: true,
      })]);
    }
    const app = express();
    app.use(express.json());
    // Зеркало server.ts: глобальный no-store на /api.
    app.use("/api", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
    // server.ts 1:1 — настоящий guard до роутера, GET открыты (P2 ревью ТЗ-2).
    app.use("/api/calendar", requireWriteAccess);
    registerCalendarRoutes(app, db);
    server = app.listen(0);
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(() => {
    delete process.env.DATA_TOKEN;
    server.close();
    db.close();
  });

  const get = async (path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: CalendarResponse & TickerCalendarResponse }> => {
    const res = await fetch(`${baseUrl}${path}`, { headers });
    return { status: res.status, body: (await res.json()) as CalendarResponse & TickerCalendarResponse };
  };

  it("GET /api/calendar/events: публичный доступ, seeded события + налоговые даты; no-store", async () => {
    const res = await fetch(`${baseUrl}/api/calendar/events?from=2027-01-01&to=2027-12-31`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as CalendarResponse;
    expect(res.status).toBe(200);
    expect(body.portfolioLocked).toBe(true);
    const ids = body.events.map((e) => e.id);
    expect(ids).toContain("cbr:rate:2027-03-19");
    expect(ids).toContain("div:SBER:ex:2027-07-19");
    expect(ids.some((id) => id.startsWith("tax:ndfl:"))).toBe(true); // C10 через API
    expect(body.events.every((e) => !e.portfolioMatch)).toBe(true);
  });

  it("C7: legislative_watch LW-001 → leg:1:effective (done) в events и на SBER.TQBR", async () => {
    const v = validateLegislationInput({
      title: "363-ФЗ о НДФЛ с вкладов", source_url: "https://pravo.gov.ru/lw001",
      stage: "in_force", stage_date: "2026-12-20", effective_date: "2027-01-01",
      date_unconfirmed: 0, importance: "high", impact_sectors: "finance", impact_rules: "deposit_tax",
    });
    expect(v.ok).toBe(true);
    if (v.ok) upsertLegislation(db, v.value);
    const events = await get("/api/calendar/events?from=2027-01-01&to=2027-12-31");
    const leg = events.body.events.find((e) => e.id === "leg:1:effective");
    expect(leg).toBeDefined();
    expect(leg?.category).toBe("legislation");
    expect(leg?.sectors).toEqual(["finance"]);
    expect(leg?.status).toBe("done");
    expect(leg?.unconfirmed).toBe(false);
    const ticker = await get("/api/calendar/ticker/SBER.TQBR");
    expect(ticker.body.events.map((e) => e.id)).toContain("leg:1:effective");
  });

  it("C8: ручной перенос cbr:rate:2027-03-19 → единственное событие на 2027-03-26", async () => {
    const created = await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({
        overrideEventId: "cbr:rate:2027-03-19", event_date: "2027-03-26", status: "moved",
        moved_from_date: "2027-03-19", event_type: "cbr_rate", title: "Перенос заседания КС",
      }),
    });
    expect(created.status).toBe(201);
    const body = await get("/api/calendar/events?from=2027-01-01&to=2027-12-31");
    const rateEvents = body.body.events.filter((e) => e.id === "cbr:rate:2027-03-19");
    expect(rateEvents).toHaveLength(1);
    expect(rateEvents[0]?.date).toBe("2027-03-26");
    expect(rateEvents[0]?.status).toBe("moved");
    expect(rateEvents[0]?.movedFromDate).toBe("2027-03-19");
    expect(rateEvents[0]?.manualId).toBe(1);
  });

  it("C9: анонимно — только публичные события; Bearer — купоны лота + portfolioMatch без сумм", async () => {
    db.prepare(
      `INSERT INTO portfolio_lots (account_type, asset_class, secid, title, quantity, avg_buy_price, buy_date, status)
       VALUES ('BROKER', 'bonds', 'RU000A107RZ0', 'Лот RU000A107RZ0', 10, 950, '2024-05-01', 'open')`,
    ).run();
    saveSyncCache(db, "bond:RU000A107RZ0", [coupon("RU000A107RZ0", "2027-08-05")]);
    // Прогрев лотов не нужен: bond-кеш свежий; Anonymous
    const anon = await get("/api/calendar/events?from=2027-01-01&to=2027-12-31");
    expect(anon.body.events.some((e) => e.tickers.includes("RU000A107RZ0"))).toBe(false);
    expect(anon.body.events.every((e) => !e.portfolioMatch)).toBe(true);
    // Авторизованный
    const priv = await get("/api/calendar/events?from=2027-01-01&to=2027-12-31", AUTH);
    expect(priv.body.portfolioLocked).toBe(false);
    const couponEvent = priv.body.events.find((e) => e.id === "bond:RU000A107RZ0:coupon:2027-08-05");
    expect(couponEvent).toBeDefined();
    expect(couponEvent?.portfolioMatch).toEqual({ lotCount: 1, accounts: ["BROKER"], secids: ["RU000A107RZ0"] });
    // ЛДВ: buy_date 2024-05-01 + 3y = 2027-05-01
    expect(priv.body.events.some((e) => e.id === "ldv:RU000A107RZ0:2027-05-01")).toBe(true);
    // Без сумм и без секрета
    const serialized = JSON.stringify(priv.body);
    expect(serialized).not.toContain("950");
    expect(serialized).not.toContain("quantity");
  });

  it("C9-onlyPortfolio: анонимно → 200 {events: [], portfolioLocked: true}", async () => {
    const anon = await get("/api/calendar/events?onlyPortfolio=true");
    expect(anon.status).toBe(200);
    expect(anon.body.events).toEqual([]);
    expect(anon.body.portfolioLocked).toBe(true);
    const auth = await get("/api/calendar/events?onlyPortfolio=true", AUTH);
    expect(auth.body.portfolioLocked).toBe(false);
  });

  it("bondSecids: >30 шт или невалидный secid → 400; валидные — события лестницы", async () => {
    const bad = await get(`/api/calendar/events?bondSecids=${"SU26238RMFS4,".repeat(30)}X`);
    expect(bad.status).toBe(400);
    const badChar = await get("/api/calendar/events?bondSecids=SU26238R;bad");
    expect(badChar.status).toBe(400);
    saveSyncCache(db, "bond:SU26238RMFS4", [coupon("SU26238RMFS4", "2027-05-19")]);
    const good = await get("/api/calendar/events?from=2027-01-01&to=2027-12-31&bondSecids=SU26238RMFS4");
    expect(good.status).toBe(200);
    expect(good.body.events.some((e) => e.id === "bond:SU26238RMFS4:coupon:2027-05-19")).toBe(true);
  });

  it("POST /api/calendar/events без Bearer → 401; валидация URL/статусов → 400", async () => {
    const noAuth = await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event_date: "2027-04-01", event_type: "earnings", title: "Отчёт" }),
    });
    expect(noAuth.status).toBe(401);
    const badUrl = await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ event_date: "2027-04-01", event_type: "earnings", title: "Отчёт", source_url: "javascript:alert(1)" }),
    });
    expect(badUrl.status).toBe(400);
    const movedWithoutFrom = await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ event_date: "2027-04-01", event_type: "earnings", title: "Отчёт", status: "moved" }),
    });
    expect(movedWithoutFrom.status).toBe(400);
  });

  it("P1-4в: повторный POST с тем же overrideEventId — upsert (200/201), ровно 1 строка", async () => {
    const payload = {
      overrideEventId: "cbr:rate:2027-03-19", event_date: "2027-03-26", status: "moved",
      moved_from_date: "2027-03-19", event_type: "cbr_rate", title: "Перенос заседания КС",
    };
    const first = await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify(payload),
    });
    const second = await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ ...payload, title: "Перенос (уточнён)" }),
    });
    expect(first.status).toBe(201);
    expect([200, 201]).toContain(second.status);
    const rows = db.prepare(
      "SELECT COUNT(*) AS n FROM calendar_manual_events WHERE override_event_id = ?",
    ).get("cbr:rate:2027-03-19") as { n: number };
    expect(rows.n).toBe(1);
  });

  it("P2: частичный PATCH {status, actual} мерджится с существующей строкой", async () => {
    const created = (await (await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ event_date: moscowTodayIso(), event_type: "cbr_survey", title: "Опрос ЦБ", forecast: "6,5 %" }),
    })).json()) as CalendarEvent;
    const patched = (await (await fetch(`${baseUrl}/api/calendar/events/${created.manualId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ status: "done", actual: "6,25 %" }),
    })).json()) as CalendarEvent;
    expect(patched.status).toBe("done");
    expect(patched.actual).toBe("6,25 %");
    expect(patched.forecast).toBe("6,5 %"); // не затёрт частичным PATCH
    expect(patched.title).toBe("Опрос ЦБ");
  });

  it("PATCH + DELETE ручного события: 200 / 204 / 404", async () => {
    const created = (await (await fetch(`${baseUrl}/api/calendar/events`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ event_date: moscowTodayIso(), event_type: "rosstat_cpi", title: "Инфляция Росстата", status: "done", actual: "4,3 %" }),
    })).json()) as CalendarEvent;
    const patched = (await (await fetch(`${baseUrl}/api/calendar/events/${created.manualId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ event_date: moscowTodayIso(), event_type: "rosstat_cpi", title: "Инфляция Росстата (уточнение)", actual: "4,3 %" }),
    })).json()) as CalendarEvent;
    expect(patched.title).toBe("Инфляция Росстата (уточнение)");
    const del = await fetch(`${baseUrl}/api/calendar/events/${created.manualId}`, { method: "DELETE", headers: AUTH });
    expect(del.status).toBe(204);
    const delAgain = await fetch(`${baseUrl}/api/calendar/events/${created.manualId}`, { method: "DELETE", headers: AUTH });
    expect(delAgain.status).toBe(404);
    expect((await fetch(`${baseUrl}/api/calendar/events/9999`, { method: "PATCH", headers: AUTH })).status).toBe(404);
  });

  it("POST /api/calendar/sync: Bearer обязателен; cooldown 60 c → 429; bonds без лотов — без сети", async () => {
    const noAuth = await fetch(`${baseUrl}/api/calendar/sync`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sources: ["bonds"] }),
    });
    expect(noAuth.status).toBe(401);
    const first = await fetch(`${baseUrl}/api/calendar/sync`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ sources: ["bonds"] }),
    });
    expect(first.status).toBe(200);
    const second = await fetch(`${baseUrl}/api/calendar/sync`, {
      method: "POST", headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ sources: ["bonds"] }),
    });
    expect(second.status).toBe(429);
    expect(((await second.json()) as { error: string }).error).toBe("sync_cooldown");
  });
});
