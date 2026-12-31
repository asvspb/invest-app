/**
 * @fileoverview GLI Этап G4: мост XAU/USD → XAU/RUB — чистый расчёт без DOM и I/O.
 * Рублёвый прогноз = строго производная величина (XAU/USD × FX-режим), без
 * отдельной рублёвой модели (сохранение режима post_2022). Каналы драгметаллов
 * — long-only: отрицательный ход никогда не получает статус «покрывает».
 * docs/ai/spec-gli-stage4.md §2.1.
 */

import { compareMetalsChannels, METALS_CHANNEL_DEFAULTS } from "./metals-channels";

export const TROY_OUNCE_GRAMS = 31.1034768;
export const Z_90 = 1.28155;
export const TRADING_DAYS_PER_YEAR = 252;
export const BRIDGE_REF_AMOUNT_RUB = 100_000;
export const MIN_FX_VOL_RETURNS = 20;

export type GliRubFxMode =
  | "short_horizon_neutral"
  | "rmli_cny_rub_proxy"
  | "rmli_cold_neutral"
  | "rmli_abstain_neutral";

export type GliChannelHurdleStatus = "covers" | "below_hurdle" | "downside" | "missing";

export interface GliChannelHurdleInput {
  id: string;
  name: string;
  breakEvenPct: number;
}

export interface GliChannelHurdleEval {
  id: string;
  name: string;
  breakEvenPct: number;
  /** Ожидаемый ход минус порог, п.п.; null при missing. */
  marginPct: number | null;
  coversLong: boolean;
  coversAbs: boolean;
  status: GliChannelHurdleStatus;
}

/** Названия каналов для bridge/hurdles (входят в тон-аудит через view-model). */
export const GLI_HURDLE_CHANNEL_NAMES_RU: Record<string, string> = {
  exchange: "Биржа",
  fund: "БПИФ",
  oms: "ОМС",
  bars: "Слитки",
};

/** Каналы по умолчанию из SSOT compareMetalsChannels + METALS_CHANNEL_DEFAULTS (Au). */
export function defaultChannelHurdles(basePriceRubPerGram: number): GliChannelHurdleInput[] {
  return compareMetalsChannels({
    amount: BRIDGE_REF_AMOUNT_RUB, basePrice: basePriceRubPerGram, metal: "Au",
    ...METALS_CHANNEL_DEFAULTS,
  }).channels.map((c) => ({
    id: c.channel, name: GLI_HURDLE_CHANNEL_NAMES_RU[c.channel] ?? c.channel,
    breakEvenPct: c.breakEvenGrowthPercent,
  }));
}

export function computeFxAnnualVol(sortedDailySpots: readonly number[], window = 60): number | null {
  const spots = sortedDailySpots.filter((s) => Number.isFinite(s) && s > 0).slice(-(window + 1));
  if (spots.length < MIN_FX_VOL_RETURNS + 1) return null;
  const returns: number[] = [];
  for (let i = 1; i < spots.length; i += 1) returns.push(Math.log(spots[i]! / spots[i - 1]!));
  const mean = returns.reduce((acc, r) => acc + r, 0) / returns.length;
  const variance = returns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance) * Math.sqrt(TRADING_DAYS_PER_YEAR);
}

/** Long-only барьеры каналов: отрицательный ход не «покрывает» (GL-T27). */
export function evaluateChannelHurdles(
  expectedReturnPct: number | null,
  channels: ReadonlyArray<GliChannelHurdleInput>,
): GliChannelHurdleEval[] {
  if (expectedReturnPct === null || !Number.isFinite(expectedReturnPct)) {
    return channels.map((c) => ({
      id: c.id, name: c.name, breakEvenPct: c.breakEvenPct,
      marginPct: null, coversLong: false, coversAbs: false, status: "missing" as const,
    }));
  }
  return channels.map((c) => {
    const marginPct = expectedReturnPct - c.breakEvenPct;
    const coversAbs = Math.abs(expectedReturnPct) >= c.breakEvenPct;
    if (expectedReturnPct < 0) {
      return { id: c.id, name: c.name, breakEvenPct: c.breakEvenPct,
        marginPct, coversLong: false, coversAbs, status: "downside" as const };
    }
    const coversLong = expectedReturnPct >= c.breakEvenPct;
    return { id: c.id, name: c.name, breakEvenPct: c.breakEvenPct,
      marginPct, coversLong, coversAbs, status: coversLong ? "covers" as const : "below_hurdle" as const };
  });
}

export interface GliRubHorizonBridge {
  horizonDays: number;
  status: string;
  goldUsdPointLog: number | null;
  fxLog: number;
  fxMode: GliRubFxMode;
  xauRubPointLog: number | null;
  xauRubReturnPct: number | null;
  p10RubLog: number | null;
  p90RubLog: number | null;
  projectedRubPerGram: number | null;
  p10RubPerGram: number | null;
  p90RubPerGram: number | null;
  hurdles: GliChannelHurdleEval[];
}

export interface GliRubBridgePayload {
  asOf: string | null;
  lastCloseUsd: number | null;
  usdRubSpot: number | null;
  usdRubAsOf: string | null;
  cbrGoldRubPerGram: number | null;
  spotXauRubPerGram: number | null;
  spotRubBase: number | null;
  fxAnnualVol60d: number | null;
  rmliFxAvailable: boolean;
  rmliAsOf: string | null;
  horizons: GliRubHorizonBridge[];
}

export interface GliRubBridgeInput {
  gli: {
    asOf: string | null;
    lastCloseUsd: number | null;
    horizons: ReadonlyArray<{
      horizonDays: number; status: string; pointLog: number | null;
      p10Log: number | null; p90Log: number | null;
    }>;
  };
  rmli: {
    asOf: string;
    horizons: ReadonlyArray<{ horizonDays: number; market: string; status: string; pointExcessLog: number | null }>;
  } | null;
  usdRubSpot: number | null;
  usdRubAsOf: string | null;
  cbrGoldRubPerGram: number | null;
  fxAnnualVol60d: number | null;
  channels?: ReadonlyArray<GliChannelHurdleInput>;
}

/** CNY/RUB-прогноз RMLI для rmliH (21 или 63) — прокси валютного хвоста. */
function rmliCnyForecast(rmli: GliRubBridgeInput["rmli"], rmliH: number) {
  return rmli?.horizons.find((f) => f.horizonDays === rmliH && f.market === "cny_rub") ?? null;
}

/** FX-режим и лог-вклад для горизонта (§2.1 псевдокод). */
function resolveFxMode(
  h: GliRubBridgeInput["gli"]["horizons"][number],
  rmli: GliRubBridgeInput["rmli"],
): { fxMode: GliRubFxMode; fxLog: number } {
  if (h.horizonDays < 20) return { fxMode: "short_horizon_neutral", fxLog: 0 };
  const rmliH = h.horizonDays === 20 ? 21 : 63;
  if (rmli === null) return { fxMode: "rmli_cold_neutral", fxLog: 0 };
  const cny = rmliCnyForecast(rmli, rmliH);
  if (cny === null || cny.status === "abstain" || cny.pointExcessLog === null) {
    return { fxMode: "rmli_abstain_neutral", fxLog: 0 };
  }
  return { fxMode: "rmli_cny_rub_proxy", fxLog: cny.pointExcessLog * (h.horizonDays / rmliH) };
}

export function buildGliRubBridge(input: GliRubBridgeInput): GliRubBridgePayload {
  const spotXauRubPerGram = input.gli.lastCloseUsd !== null && input.gli.lastCloseUsd > 0
    && input.usdRubSpot !== null && input.usdRubSpot > 0
    ? (input.gli.lastCloseUsd * input.usdRubSpot) / TROY_OUNCE_GRAMS
    : null;
  const spotRubBase = input.cbrGoldRubPerGram !== null && input.cbrGoldRubPerGram > 0
    ? input.cbrGoldRubPerGram
    : spotXauRubPerGram;
  // Каналы по умолчанию — из SSOT (барьеры безубытка не зависят от наличия спота):
  // при null-споте hurdles всё равно считаются (§4 ТЗ), с положительной базой-заглушкой.
  const channels = input.channels
    ?? defaultChannelHurdles(spotRubBase !== null && spotRubBase > 0 ? spotRubBase : BRIDGE_REF_AMOUNT_RUB);

  const horizons = input.gli.horizons.map((h) => {
    const { fxMode, fxLog } = resolveFxMode(h, input.rmli);
    const abstained = h.status === "neutral_abstain" || h.pointLog === null;
    let xauRubPointLog: number | null = null;
    let xauRubReturnPct: number | null = null;
    let p10RubLog: number | null = null;
    let p90RubLog: number | null = null;
    let projectedRubPerGram: number | null = null;
    let p10RubPerGram: number | null = null;
    let p90RubPerGram: number | null = null;
    if (!abstained) {
      xauRubPointLog = h.pointLog! + fxLog;
      xauRubReturnPct = Math.expm1(xauRubPointLog) * 100;
      const usdHalf = h.p10Log !== null && h.p90Log !== null ? (h.p90Log - h.p10Log) / 2 : null;
      const fxHalf = input.fxAnnualVol60d !== null && input.fxAnnualVol60d > 0
        ? Z_90 * input.fxAnnualVol60d * Math.sqrt(h.horizonDays / TRADING_DAYS_PER_YEAR)
        : 0;
      if (usdHalf !== null) {
        const rubHalf = Math.hypot(usdHalf, fxHalf);
        p10RubLog = xauRubPointLog - rubHalf;
        p90RubLog = xauRubPointLog + rubHalf;
      }
      if (spotRubBase !== null && spotRubBase > 0) {
        projectedRubPerGram = spotRubBase * Math.exp(xauRubPointLog);
        p10RubPerGram = p10RubLog !== null ? spotRubBase * Math.exp(p10RubLog) : null;
        p90RubPerGram = p90RubLog !== null ? spotRubBase * Math.exp(p90RubLog) : null;
      }
    }
    return {
      horizonDays: h.horizonDays, status: h.status, goldUsdPointLog: h.pointLog,
      fxLog, fxMode, xauRubPointLog, xauRubReturnPct, p10RubLog, p90RubLog,
      projectedRubPerGram, p10RubPerGram, p90RubPerGram,
      hurdles: evaluateChannelHurdles(xauRubReturnPct, channels),
    };
  });

  return {
    asOf: input.gli.asOf,
    lastCloseUsd: input.gli.lastCloseUsd,
    usdRubSpot: input.usdRubSpot,
    usdRubAsOf: input.usdRubAsOf,
    cbrGoldRubPerGram: input.cbrGoldRubPerGram,
    spotXauRubPerGram,
    spotRubBase,
    fxAnnualVol60d: input.fxAnnualVol60d,
    rmliFxAvailable: input.rmli !== null,
    rmliAsOf: input.rmli?.asOf ?? null,
    horizons,
  };
}
