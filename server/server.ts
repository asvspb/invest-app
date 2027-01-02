/**
 * @fileoverview Server setup for the Investment Calculator application.
 * Serves built static files (dist/) and proxies CBR endpoints.
 *
 * Logic (endpoints, caches, AbortController, parsers) ported 1:1 from server.js —
 * only TS types added. Verified in prior architecture reviews (tasks №1–№4).
 */

import express, { type NextFunction, type Request, type Response } from "express";
import path from "node:path";
import { fetchWithTimeout } from "./http";
import { parseCbrKeyRateHtml, parseCbrMetallXml, parseCbrXml } from "./cbr-parse";
import { registerMoexRoutes } from "./moex";
import { registerBondRoutes } from "./bonds";
import { getDb, initDb } from "./db";
import { registerForecastRoutes } from "./forecastRoutes";
import { startSnapshots } from "./snapshots";
import { initSectorMonitor, registerSectorRoutes } from "./sectorRoutes";
import { registerChartRoutes } from "./chartRoutes";
import { registerMoneyMarketRoutes } from "./money-market";
import { scheduleRuoniaWarmup } from "./ruonia";
import { registerQuoteRoutes } from "./quoteRoutes";
import { registerChartDrawingRoutes } from "./chart-drawings";
import { registerMoexGoldRoute } from "./moex-gold";
import { requireWriteAccess } from "./write-access";
import { registerWriteSessionRoutes } from "./write-session";
import { registerProfileRoutes } from "./profile-routes";
import { registerPortfolioHistoryRoutes } from "./history-matrix";
import { registerPortfolioRoutes } from "./portfolio-routes";
import { registerPortfolioValuationRoutes } from "./portfolio-valuation";
import { registerPortfolioRebalanceRoutes } from "./portfolio-rebalance";
import { registerPortfolioEventRoutes } from "./portfolio-events";
import { registerPortfolioNavRoutes, startPortfolioNav } from "./portfolio-nav";
import { startMarketHistory } from "./market-history";
import { startChartExternalRefresh } from "./chart-scheduler";
import { startQuoteScheduler } from "./quote-scheduler";
import { startAutoBackups } from "./backups";
import { registerWalkforwardRoutes } from "./walkforward-routes";
import { registerScreenerRoutes } from "./screener-routes";
import { registerSandboxRoutes } from "./sandbox-routes";
import { registerLegislationRoutes } from "./legislationRoutes";
import { registerCalendarRoutes } from "./calendarRoutes";
import { getCachedKeyRate, setCachedKeyRate } from "./key-rate-state";

// Load .env from the project root (Node 22 built-in, no dotenv dependency).
// Missing file is fine — everything falls back to defaults.
try {
  process.loadEnvFile();
} catch {
  // no .env — running on shell env / platform secrets only
}

const app = express();
app.use(express.json());
// API отдаёт только динамические данные — запрет эвристического кеширования
// браузером (иначе GET /api/portfolio/* после мутаций отдаёт устаревший снимок).
app.use("/api", (_req: Request, res: Response, next: NextFunction): void => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
const DEFAULT_PORT = 7777;
const port = Number(process.env.PORT) || DEFAULT_PORT;

// Runtime root: server runs from project root (node dist/server.js),
// so process.cwd() resolves to the app root both in dev and prod.
const APP_ROOT = process.cwd();

// --- Named constants (AGENTS.md §6.4) ---

interface RateData {
  date: string;
  rates: Record<string, number>;
}
interface MetalData {
  date: string;
  metals: Record<string, number>;
}
let ratesCache: { data: RateData | null; ts: number } = { data: null, ts: 0 };
let metalsCache: { data: MetalData | null; ts: number } = { data: null, ts: 0 };
const RATES_TTL_MS = 60 * 60 * 1000;
const METALS_TTL_MS = 60 * 60 * 1000;
const METALS_LOOKBACK_DAYS = 14;

// --- Helpers: today's date as dd.mm.yyyy and dd/mm/yyyy ---
function todayParts(): { dd: string; mm: string; yyyy: string } {
  const today = new Date();
  const dd = String(today.getDate()).padStart(2, "0");
  const mm = String(today.getMonth() + 1).padStart(2, "0");
  const yyyy = String(today.getFullYear());
  return { dd, mm, yyyy };
}

/** Fetch with AbortController timeout — see server/http.ts (shared with moex.ts). */

// --- Background loader for CBR key rate ---

async function loadCbrKeyRate(): Promise<void> {
  try {
    const cbrRes = await fetchWithTimeout("https://www.cbr.ru/hd_base/KeyRate/");
    if (!cbrRes.ok) return;
    const html = await cbrRes.text();
    const rate = parseCbrKeyRateHtml(html);
    if (rate !== null) {
      setCachedKeyRate(rate);
      console.log(`CBR key rate loaded: ${getCachedKeyRate()}%`);
    }
  } catch (err) {
    console.error("Failed to load CBR key rate:", (err as Error).message);
  }
}

// --- Middleware & endpoints ---

app.get("/api/cbr-key-rate", async (req: Request, res: Response) => {
  try {
    if (req.query.refresh === "true") {
      await loadCbrKeyRate();
    }
    res.json({ rate: getCachedKeyRate() });
  } catch (err) {
    console.error("CBR key-rate endpoint error:", (err as Error).message);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.get("/api/cbr-rates", async (req: Request, res: Response) => {
  try {
    if (req.query.refresh === "true" || Date.now() - ratesCache.ts >= RATES_TTL_MS) {
      const { dd, mm, yyyy } = todayParts();
      const url = `https://www.cbr.ru/scripts/XML_daily.asp?date_req=${dd}/${mm}/${yyyy}`;

      const cbrRes = await fetchWithTimeout(url);
      if (!cbrRes.ok) throw new Error(`HTTP ${cbrRes.status}`);
      const xml = await cbrRes.text();
      const result = parseCbrXml(xml, `${dd}.${mm}.${yyyy}`);
      if (Object.keys(result.rates).length === 0) throw new Error("Empty rates response");
      ratesCache = { data: result, ts: Date.now() };
      return res.json({ ...result, cached: false });
    }

    if (ratesCache.data) {
      res.json({ ...ratesCache.data, cached: true });
    } else {
      res.status(502).json({ error: "CBR rates unavailable" });
    }
  } catch (err) {
    console.error("CBR rates proxy error:", (err as Error).message);
    if (ratesCache.data) {
      res.json({ ...ratesCache.data, cached: true, stale: true });
    } else {
      res.status(502).json({ error: "CBR rates unavailable" });
    }
  }
});

app.get("/api/cbr-metals", async (req: Request, res: Response) => {
  try {
    if (req.query.refresh === "true" || Date.now() - metalsCache.ts >= METALS_TTL_MS) {
      const today = new Date();
      const from = new Date(today);
      from.setDate(from.getDate() - METALS_LOOKBACK_DAYS);
      const fmt = (d: Date) => ({
        dd: String(d.getDate()).padStart(2, "0"),
        mm: String(d.getMonth() + 1).padStart(2, "0"),
        yyyy: String(d.getFullYear()),
      });
      const { dd, mm, yyyy } = fmt(today);
      const f = fmt(from);
      // Окно за METALS_LOOKBACK_DAYS: ЦБ не публикует учётные цены по выходным/праздникам,
      // запрос только «сегодня» возвращал пустой XML; парсер выбирает самую свежую дату.
      const url = `https://www.cbr.ru/scripts/XML_metall.asp?date_req1=${f.dd}.${f.mm}.${f.yyyy}&date_req2=${dd}.${mm}.${yyyy}`;

      const cbrRes = await fetchWithTimeout(url);
      if (!cbrRes.ok) throw new Error(`HTTP ${cbrRes.status}`);
      const xml = await cbrRes.text();
      const result = parseCbrMetallXml(xml);
      if (!result.date || Object.keys(result.metals).length === 0) {
        throw new Error("Empty metals response");
      }
      // result.date is non-null here (checked above), narrow the type for the cache
      const metalData: MetalData = { date: result.date, metals: result.metals };
      metalsCache = { data: metalData, ts: Date.now() };
      return res.json({ ...metalData, cached: false });
    }

    if (metalsCache.data) {
      res.json({ ...metalsCache.data, cached: true });
    } else {
      // 503, а не 502: внешний прокси подменяет тело 502 на HTML-страницу,
      // ломая JSON-парсинг на клиенте (синхронно с фиксами AI Studio-копии)
      res.status(503).json({ error: "CBR metals unavailable" });
    }
  } catch (err) {
    console.error("CBR metals proxy error:", (err as Error).message);
    if (metalsCache.data) {
      res.json({ ...metalsCache.data, cached: true, stale: true });
    } else {
      res.status(503).json({ error: "CBR metals unavailable" });
    }
  }
});

registerMoexRoutes(app);
registerBondRoutes(app);
registerMoexGoldRoute(app);
initDb();

// Write protection (TD-13): reads stay open; POST/PATCH/DELETE need a bearer token or loopback.
app.use("/api/portfolio", requireWriteAccess);
app.use("/api/fc", requireWriteAccess);
app.use("/api/sector", requireWriteAccess);
app.use("/api/legislation", requireWriteAccess);
// Календарь ТЗ-2: GET /api/calendar/events|ticker открыты; мутации (sync/события) под guard.
app.use("/api/calendar", requireWriteAccess);

// Session exchange (spec-write-session): /api/auth/* are open routes, before the /api 404.
registerWriteSessionRoutes(app);

// Private owner profile (spec-privacy-profile-env): open route with its own access gate,
// before the /api 404 and outside requireWriteAccess.
registerProfileRoutes(app);

registerForecastRoutes(app);
registerSectorRoutes(app);
registerChartRoutes(app);
registerMoneyMarketRoutes(app, getDb());
registerQuoteRoutes(app, getDb());
registerChartDrawingRoutes(app);
registerPortfolioHistoryRoutes(app);
registerPortfolioRoutes(app);
registerPortfolioValuationRoutes(app);
registerPortfolioRebalanceRoutes(app);
registerPortfolioEventRoutes(app);
registerPortfolioNavRoutes(app);
registerWalkforwardRoutes(app);
registerScreenerRoutes(app);
registerSandboxRoutes(app);
registerLegislationRoutes(app);
registerCalendarRoutes(app, getDb());

/**
 * Unknown /api/* must be JSON 404, not the SPA index.html.
 * Registered before static and the SPA fallback.
 */
app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({ error: "API route not found" });
});

// Скомпилированный бэк в dist/ не должен раздаваться как публичная статика.
app.use(["/server", "/src", "/scripts"], (_req: Request, res: Response) => {
  res.status(404).end();
});

/**
 * Serve built static files from dist/ (production). In dev, Vite serves the client.
 * index.html — no-cache: хэши чанков меняются на каждой сборке, устаревший
 * index.html из кэша браузера ссылается на несуществующие файлы (404 чанков).
 */
app.use(
  express.static(path.join(APP_ROOT, "dist"), {
    setHeaders(res, filePath) {
      if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-cache");
    },
  }),
);

// --- SPA fallback: serve index.html for non-/api, non-static routes ---
app.get("/", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(APP_ROOT, "dist", "index.html"));
});

app.listen(port, () => {
  // fire-and-forget: do not block startup on CBR availability (AGENTS.md §8.1 fix)
  loadCbrKeyRate();
  startSnapshots();
  startMarketHistory();
  startAutoBackups(APP_ROOT);
  startPortfolioNav();
  // Фоновое обновление внешних котировок: квота провайдеров не выжигается.
  startChartExternalRefresh(getDb());
  scheduleRuoniaWarmup(getDb());
  // Минутный контур котировок: fast lane 60 с, slow lane 600 с (бесплатные источники).
  startQuoteScheduler();
  void initSectorMonitor().catch((e) => console.error("Sector monitor init failed:", e));
  console.log(`Investment calculator running at http://localhost:${port}`);
});
