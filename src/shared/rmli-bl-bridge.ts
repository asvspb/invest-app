/**
 * @fileoverview RMLI Этап R4B: справочный Black–Litterman мост «Советник → RMLI».
 * Чисто информационный модуль: считает справочную μ_BL, но НЕ меняет целевые
 * доли портфеля и гейты G1–G8 (жёсткий инвариант). Regex-замок RM-T7/T29
 * применяется к RMLI_BL_UI_STRINGS_FOR_AUDIT: 0 торговых глаголов.
 */

import type { AssetClassId } from "./advisor-types";
import type { MuByClass } from "./portfolio-mu";
import type { RmliForecastPayload, RmliMarketForecast } from "./rmli-model-types";
import type { RmliHorizonDays } from "./rmli-types";
import type { RmliTxMarketId } from "./rmli-model-types";

/** Горизонт по умолчанию: 6 мес. — ближайший к стратегическому горизонту Советника. */
export const BL_DEFAULT_HORIZON: RmliHorizonDays = 126;
/** Консервативное сжатие к базовой модели μ (portfolio-mu.ts). */
export const BL_TAU = 0.25;
/** Жёсткий кап справочного сдвига: ±3.0 п.п./год. */
export const MAX_BL_SHIFT_ANNUAL = 0.03;
export const TRADING_DAYS_YEAR = 252;

const SHIFT_SIGNIFICANT = 1e-9;

/**
 * Карта классов активов Советника → рынки RMLI. null — якорный класс
 * (сдвиг строго 0). corporate_bonds → спред корп. долга к ОФЗ;
 * replacement_bonds → валютный контур CNY/RUB.
 */
export const BL_CLASS_MARKET_MAP: Readonly<Record<AssetClassId, RmliTxMarketId | null>> = {
  index_equities: "imoex_tr",
  ofz_pd_ladder: "ofz_tr",
  corporate_bonds: "corp_credit",
  replacement_bonds: "cny_rub",
  gold: "xau_rub",
  money_market: null,
  bank_deposits: null,
};

export interface BlBridgeRow {
  assetClassId: AssetClassId;
  market: RmliTxMarketId | null;
  muGross: number;
  deltaMuAnnual: number;
  muAdjustedGross: number;
  applied: boolean;
  capped: boolean;
  probAboveCash: number | null;
  status: RmliMarketForecast["status"] | null;
  reasonRu: string;
}

export interface RmliBlBridgeResult {
  horizon: RmliHorizonDays;
  rows: Record<AssetClassId, BlBridgeRow>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function forecastOf(
  payload: RmliForecastPayload,
  market: RmliTxMarketId,
  horizon: RmliHorizonDays,
): RmliMarketForecast | null {
  return payload.horizons[horizon]?.find((f) => f.market === market) ?? null;
}

function skipRow(assetClassId: AssetClassId, muGross: number, market: RmliTxMarketId | null, reasonRu: string): BlBridgeRow {
  return {
    assetClassId, market, muGross, deltaMuAnnual: 0, muAdjustedGross: muGross,
    applied: false, capped: false, probAboveCash: null, status: null, reasonRu,
  };
}

/** Справочный сдвиг одной строки: BL-сжатие с капом; abstain/!gatePassed → 0. */
function computeRowShift(
  forecast: RmliMarketForecast | null,
): { deltaMuAnnual: number; applied: boolean; capped: boolean; probAboveCash: number | null; reasonRu: string } {
  if (forecast === null) {
    return { deltaMuAnnual: 0, applied: false, capped: false, probAboveCash: null, reasonRu: RMLI_BL_TEXT.reasonNoForecast };
  }
  if (forecast.status === "abstain") {
    return { deltaMuAnnual: 0, applied: false, capped: false, probAboveCash: forecast.probAboveCash, reasonRu: RMLI_BL_TEXT.reasonAbstain };
  }
  if (!forecast.oosPost2022.gatePassed) {
    return { deltaMuAnnual: 0, applied: false, capped: false, probAboveCash: forecast.probAboveCash, reasonRu: RMLI_BL_TEXT.reasonGateFailed };
  }
  const p = forecast.probAboveCash;
  const point = forecast.pointExcessLog;
  if (p === null || !Number.isFinite(p) || point === null || !Number.isFinite(point)) {
    return { deltaMuAnnual: 0, applied: false, capped: false, probAboveCash: p, reasonRu: RMLI_BL_TEXT.reasonNoSignal };
  }
  const confidence = clamp((Math.max(p, 1 - p) - 0.5) * 2, 0, 1);
  const viewAnnual = (Math.exp(point) - 1) * (TRADING_DAYS_YEAR / forecast.horizonDays);
  const shrinkWeight = (BL_TAU * confidence) / (1 + BL_TAU * confidence);
  const rawShift = shrinkWeight * viewAnnual;
  const deltaMuAnnual = clamp(rawShift, -MAX_BL_SHIFT_ANNUAL, MAX_BL_SHIFT_ANNUAL);
  const capped = Math.abs(rawShift) > MAX_BL_SHIFT_ANNUAL;
  return {
    deltaMuAnnual,
    applied: Math.abs(deltaMuAnnual) > SHIFT_SIGNIFICANT,
    capped,
    probAboveCash: p,
    reasonRu: capped ? RMLI_BL_TEXT.reasonCapped : RMLI_BL_TEXT.reasonApplied,
  };
}

/**
 * Справочный BL-сдвиг μ по всем классам активов Советника. Якорные классы
 * (ФДМ, вклады) не сдвигаются; результат — только витрина, доли не меняются.
 */
export function computeRmliBlBridge(
  mu: MuByClass,
  payload: RmliForecastPayload,
  horizon: RmliHorizonDays = BL_DEFAULT_HORIZON,
): RmliBlBridgeResult {
  const rows = {} as Record<AssetClassId, BlBridgeRow>;
  for (const assetClassId of Object.keys(BL_CLASS_MARKET_MAP) as AssetClassId[]) {
    const market = BL_CLASS_MARKET_MAP[assetClassId];
    const muGross = mu[assetClassId]?.muGross ?? 0;
    if (market === null) {
      rows[assetClassId] = skipRow(assetClassId, muGross, null, RMLI_BL_TEXT.reasonAnchor);
      continue;
    }
    const forecast = forecastOf(payload, market, horizon);
    const shift = computeRowShift(forecast);
    rows[assetClassId] = {
      assetClassId, market, muGross,
      deltaMuAnnual: shift.deltaMuAnnual,
      muAdjustedGross: muGross + shift.deltaMuAnnual,
      applied: shift.applied, capped: shift.capped,
      probAboveCash: shift.probAboveCash,
      status: forecast?.status ?? null,
      reasonRu: shift.reasonRu,
    };
  }
  return { horizon, rows };
}

/** Единый объект UI-теков карточки моста (AGENTS §6.6), нейтральный тон. */
export const RMLI_BL_TEXT = {
  detailsTitle: "Справочный макро-сдвиг RMLI (Black–Litterman)",
  colClass: "Класс",
  colBaseMu: "Базовая μ",
  colShift: "Сдвиг BL (п.п.)",
  colAdjustedMu: "Справочная μ_BL",
  colStatus: "Статус RMLI",
  footnote:
    "Справочный расчёт (τ = 0.25, кап ±3.0 п.п./год). Целевые доли портфеля и гейты G1–G8 автоматически не изменяются.",
  vintageNote: "Винтажные макроряды не загружены — часть рынков в статусе «Нет сигнала».",
  loadError: "Не удалось загрузить прогноз RMLI — проверьте связь с сервером",
  loading: "Загрузка расчёта…",
  reasonAnchor: "Якорный класс (без сдвига)",
  reasonAbstain: "Нет сигнала (Не знаю)",
  reasonGateFailed: "OOS-гейт 2023+ не пройден",
  reasonNoSignal: "Нет сигнала",
  reasonNoForecast: "Нет данных по рынку",
  reasonApplied: "Справочный сдвиг применён к витрине μ",
  reasonCapped: "Сдвиг ограничен капом ±3.0 п.п./год",
} as const;

/** Плоский список строк для regex-замка RM-T29 (0 торговых глаголов). */
export const RMLI_BL_UI_STRINGS_FOR_AUDIT: readonly string[] = Object.values(RMLI_BL_TEXT);
