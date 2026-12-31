/**
 * @fileoverview GLI Этап G1B: локальная сборка датасета золота строго из SQLite
 * (0 HTTP на чтении, TD-49 = 0): мастер-ось OHLC xauusd из chart_candles_daily,
 * межрыночные свечи через projectDailyAsOf, винтажи FRED/CFTC через
 * projectVintageAsOf (Point-in-Time, 0 look-ahead) и 20 кандидатских признаков.
 * docs/ai/spec-gli-stage1.md §3.3.
 */

import type Database from "better-sqlite3";
import { readDailyCandles } from "./chart-store";
import { readVintageSeries } from "./rmli-schema";
import {
  projectDailyAsOf,
  projectVintageAsOf,
} from "../src/shared/rmli-transforms";
import {
  computeCausalDiff,
  computeCausalLogRet,
  computeCotCrowdingFromNetPctOi,
  computeGoldHarVolatility,
  computeNetFedLiquidity,
  computeOrthogonalFxResidual,
  computeRealYieldFeatures,
} from "../src/shared/gli-factors";
import {
  GLI_CANDIDATE_SPECS,
  GLI_POST_2022_START,
  GLI_SUBINDICES,
  type GliCandidateId,
  type GliSubindexId,
} from "../src/shared/gli-types";

const ALIGN_MAX_AGE_DAYS = 15;
const VOL_WINDOW = 20;
const ANNUALIZATION_SQRT = Math.sqrt(252);

export interface GliDatasetStatus {
  asOf: string;
  goldBarsCount: number;
  firstDate: string | null;
  lastDate: string | null;
  subindexCoverage: Record<GliSubindexId, { available: number; total: number }>;
  candidates: Array<{
    candidateId: string;
    subindex: GliSubindexId;
    available: boolean;
    obsCount: number;
    lastDate: string | null;
    missingPctPost2022: number;
  }>;
}

type Series = Array<number | null>;

/** Вспомогательные тикеры межрыночного контура GLI (входят в ключ кэша). */
const HELPER_TICKERS = ["dx.f", "xagusd", "hg.f", "cb.f", "btc.v"] as const;

/** Дешёвый ключ состояния датасета (ось xauusd + помощники + винтажи). */
export function gliDatasetStateKey(db: Database.Database): string {
  const v = db.prepare(
    "SELECT COUNT(*) AS n, MAX(available_at) AS m, ROUND(COALESCE(SUM(value), 0), 4) AS s FROM macro_vintage_obs",
  ).get() as { n: number; m: string | null; s: number };
  const g = db.prepare(
    "SELECT COUNT(*) AS n, MAX(trade_date) AS d, ROUND(COALESCE(SUM(close), 0), 2) AS s FROM chart_candles_daily WHERE ticker = 'xauusd'",
  ).get() as { n: number; d: string | null; s: number };
  const h = db.prepare(
    `SELECT COUNT(*) AS n, MAX(trade_date) AS d FROM chart_candles_daily WHERE ticker IN (${HELPER_TICKERS.map(() => "?").join(",")})`,
  ).get(...HELPER_TICKERS) as { n: number; d: string | null };
  return `${g.d ?? "empty"}:${g.n}:${g.s}:${h.d ?? "none"}:${h.n}:${v.n}:${v.m ?? "none"}:${v.s}`;
}

/** Сброс кэшей признаков и статуса (вызывается из clearGliForecastCache). */
export function clearGliDatasetCaches(db: Database.Database): void {
  featuresCache.delete(db);
  statusCache.delete(db);
}

/** P2 G3 (TD-сосед G2): TTL кэшей — ревизия значения без смены COUNT/MAX всё
 *  равно сбрасывает ключ через checksum, TTL страхует устаревание по времени. */
const DATASET_CACHE_TTL_MS = 5 * 60_000;

const featuresCache = new WeakMap<Database.Database, {
  key: string; generatedAt: number; features: Record<GliCandidateId, Array<number | null>>;
}>();

/** Признаки кандидатов с кэшем по состоянию БД (общий для status и forecast). */
export function buildGliCandidateFeaturesCached(
  db: Database.Database,
  axis: ReturnType<typeof readGoldAxis>,
): Record<GliCandidateId, Array<number | null>> {
  const key = gliDatasetStateKey(db);
  const cached = featuresCache.get(db);
  if (cached && cached.key === key && Date.now() - cached.generatedAt < DATASET_CACHE_TTL_MS) return cached.features;
  const features = buildGliCandidateFeatures(db, axis);
  featuresCache.set(db, { key, generatedAt: Date.now(), features });
  return features;
}

const statusCache = new WeakMap<Database.Database, { key: string; generatedAt: number; status: GliDatasetStatus }>();

/** Карта close по датам для тикера chart_candles_daily. */
function closeMap(db: Database.Database, ticker: string): Map<string, number> {
  return new Map(readDailyCandles(db, ticker).map((c) => [c.date, c.close]));
}

/** Мастер-ось: отсортированные свечи xauusd (дата + OHLC). */
export function readGoldAxis(db: Database.Database): Array<{
  date: string; open: number; high: number; low: number; close: number;
}> {
  return [...readDailyCandles(db, "xauusd")].sort((a, b) => a.date.localeCompare(b.date));
}

/** Винтажный ряд, спроецированный Point-in-Time на ось золота по паспорту кандидата. */
function projectVintageForCandidate(
  db: Database.Database,
  seriesId: string,
  cutoffMode: "close_same_day" | "strictly_prior_day",
  maxValidAgeDays: number,
  axisDates: readonly string[],
): Series {
  return projectVintageAsOf(
    readVintageSeries(db, seriesId),
    axisDates,
    maxValidAgeDays,
    cutoffMode,
  );
}

/** 20-днёвая реализованная волатильность уровня как прокси облигационной вол. */
function rollingVol20(values: Series): Series {
  const diffs = computeCausalDiff(values, 1);
  return diffs.map((_, t) => {
    const window: number[] = [];
    for (let s = Math.max(0, t - VOL_WINDOW + 1); s <= t; s += 1) {
      const v = diffs[s];
      if (v !== null && v !== undefined && Number.isFinite(v)) window.push(v);
    }
    if (window.length < VOL_WINDOW) return null;
    const m = window.reduce((acc, v) => acc + v, 0) / window.length;
    const varSum = window.reduce((acc, v) => acc + (v - m) ** 2, 0);
    return Math.sqrt(varSum / (window.length - 1)) * ANNUALIZATION_SQRT;
  });
}

/** Сборка всех 20 кандидатских признаков на оси золота (чистая, без HTTP). */
export function buildGliCandidateFeatures(
  db: Database.Database,
  axis: ReturnType<typeof readGoldAxis>,
): Record<GliCandidateId, Series> {
  const axisDates = axis.map((c) => c.date);
  const goldClose: Series = axis.map((c) => c.close);
  const dxy = projectDailyAsOf(closeMap(db, "dx.f"), axisDates, "close_same_day", ALIGN_MAX_AGE_DAYS);
  const silver = projectDailyAsOf(closeMap(db, "xagusd"), axisDates, "close_same_day", ALIGN_MAX_AGE_DAYS);
  const copper = projectDailyAsOf(closeMap(db, "hg.f"), axisDates, "close_same_day", ALIGN_MAX_AGE_DAYS);
  const oil = projectDailyAsOf(closeMap(db, "cb.f"), axisDates, "close_same_day", ALIGN_MAX_AGE_DAYS);
  const btc = projectDailyAsOf(closeMap(db, "btc.v"), axisDates, "close_same_day", ALIGN_MAX_AGE_DAYS);
  const cotNet = projectVintageForCandidate(db, "cftc_gold_mm_net", "close_same_day", 21, axisDates);
  const cotOi = projectVintageForCandidate(db, "cftc_gold_oi", "close_same_day", 21, axisDates);
  const v = (seriesId: string, mode: "close_same_day" | "strictly_prior_day" = "strictly_prior_day", age = ALIGN_MAX_AGE_DAYS): Series =>
    projectVintageForCandidate(db, seriesId, mode, age, axisDates);
  const dxyMom = computeCausalLogRet(dxy, 20);
  const goldMom = computeCausalLogRet(goldClose, 20);
  const tips = v("fred_dfii10");
  const realYield = computeRealYieldFeatures({ tipsLevel: tips, goldClose, dxyClose: dxy });
  const netLiq = computeNetFedLiquidity(v("fred_walcl", "close_same_day", 21), v("fred_wtregen", "close_same_day", 21), v("fred_rrpontsyd", "close_same_day", 21));
  const dgs10 = v("fred_dgs10");
  const dgs2 = v("fred_dgs2");
  const breakeven = v("fred_t10yie");
  const sofr = v("fred_sofr");
  const har = computeGoldHarVolatility(axis);
  const harRatio: Series = har.v5.map((x, t) => {
    const d = har.v20[t];
    return x !== null && x !== undefined && d !== null && d !== undefined && d > 0 ? x / d : null;
  });
  const netPctOi: Series = cotNet.map((net, t) => {
    const oi = cotOi[t];
    return net !== null && oi !== null && oi !== undefined && oi > 0 ? net / oi : null;
  });
  // P2-G1-3: ядро COT переиспользуется из gli-factors (дедупликация).
  const cot = computeCotCrowdingFromNetPctOi(netPctOi);
  const cotIdx = cot.cotIndex;
  return {
    dxy_mom_20d: dxyMom,
    cnh_ortho_20d: computeOrthogonalFxResidual(computeCausalLogRet(v("fred_dexchus"), 20), dxyMom),
    jpy_ortho_20d: computeOrthogonalFxResidual(computeCausalLogRet(v("fred_dexjpus"), 20), dxyMom),
    tips10_easing_20d: realYield.easingImpulse,
    tips10_tightening_20d: realYield.tighteningDrag,
    breakeven10_diff_20d: computeCausalDiff(breakeven, 20),
    ust_slope_10y2y: dgs10.map((x, t) => {
      const y = dgs2[t];
      return x !== null && y !== null && y !== undefined ? x - y : null;
    }),
    fed_net_liq_20d: netLiq.pulse20dLog,
    sofr_real_gap: computeCausalDiff(sofr.map((x, t) => {
      const be = breakeven[t];
      return x !== null && be !== null && be !== undefined ? x - be : null;
    }), 20),
    vix_level: v("fred_vixcls"),
    ust10_vol20_move_proxy: rollingVol20(dgs10), // shortcut: TD-76 → docs/tech-debt.md
    gold_har_vol_ratio: harRatio,
    btc_gold_div_20d: computeCausalLogRet(btc, 20).map((x, t) => {
      const g = goldMom[t];
      return x !== null && g !== null && g !== undefined ? x - g : null;
    }),
    sovereign_prem_z: realYield.sovereignDivergenceZ,
    cu_au_mom_20d: computeCausalLogRet(copper, 20).map((x, t) => {
      const g = goldMom[t];
      return x !== null && g !== null && g !== undefined ? x - g : null;
    }),
    ag_au_mom_20d: computeCausalLogRet(silver, 20).map((x, t) => {
      const g = goldMom[t];
      return x !== null && g !== null && g !== undefined ? x - g : null;
    }),
    oil_au_mom_20d: computeCausalLogRet(oil, 20).map((x, t) => {
      const g = goldMom[t];
      return x !== null && g !== null && g !== undefined ? x - g : null;
    }),
    cot_mm_index: cotIdx,
    cot_crowded_long: cot.crowdedLong,
    cot_washed_short: cot.washedShort,
  };
}

/** Статус датасета GLI: покрытие оси, субиндексов и каждого из 20 кандидатов
 *  (кэш по состоянию БД — холодный расчёт ~0.5 с, повторные вызовы < 5 мс). */
export function buildGliDatasetStatus(db: Database.Database): GliDatasetStatus {
  const key = gliDatasetStateKey(db);
  const cached = statusCache.get(db);
  if (cached && cached.key === key && Date.now() - cached.generatedAt < DATASET_CACHE_TTL_MS) return cached.status;
  const status = buildGliDatasetStatusUncached(db);
  statusCache.set(db, { key, generatedAt: Date.now(), status });
  return status;
}

function buildGliDatasetStatusUncached(db: Database.Database): GliDatasetStatus {
  const axis = readGoldAxis(db);
  const axisDates = axis.map((c) => c.date);
  const features = buildGliCandidateFeatures(db, axis);
  const postDates = axisDates.filter((d) => d >= GLI_POST_2022_START);
  const dateIndex = new Map(axisDates.map((d, i) => [d, i]));
  const candidates = GLI_CANDIDATE_SPECS.map((spec) => {
    const col = features[spec.id] ?? [];
    const obsCount = col.filter((x) => x !== null && x !== undefined && Number.isFinite(x)).length;
    let lastDate: string | null = null;
    for (let t = col.length - 1; t >= 0; t -= 1) {
      if (col[t] !== null && col[t] !== undefined) { lastDate = axisDates[t] ?? null; break; }
    }
    const missingPost = postDates.filter((d) => {
      const t = dateIndex.get(d);
      return t === undefined || col[t] === null || col[t] === undefined;
    }).length;
    return {
      candidateId: spec.id,
      subindex: spec.subindex,
      available: obsCount > 0,
      obsCount,
      lastDate,
      missingPctPost2022: postDates.length > 0 ? (100 * missingPost) / postDates.length : 0,
    };
  });
  const subindexCoverage = Object.fromEntries(
    GLI_SUBINDICES.map((s) => [
      s,
      {
        available: candidates.filter((c) => c.subindex === s && c.available).length,
        total: candidates.filter((c) => c.subindex === s).length,
      },
    ]),
  ) as Record<GliSubindexId, { available: number; total: number }>;
  return {
    asOf: new Date().toISOString(),
    goldBarsCount: axis.length,
    firstDate: axisDates[0] ?? null,
    lastDate: axisDates[axisDates.length - 1] ?? null,
    subindexCoverage,
    candidates,
  };
}
