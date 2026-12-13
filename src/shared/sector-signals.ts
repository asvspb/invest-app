/**
 * @fileoverview Pro-сигналы секторов: тонкий фасад над ядром «Графика» (ТЗ spec-sector-light-upgrade).
 * Секторные индексы MOEX не имеют рыночных объёмов → ось объёма недоступна, веса ренормализуются.
 */

import { calculateEMA, calculateSMA, relativeStrength, type Candle } from "./indicators";
import { atrPro, rsiPro } from "./indicators-pro";
import { buildSignalReport } from "./chart-signal-guide";
import { bollingerSqueezePro, donchianPro, mansfieldRs, supertrendPro } from "./chart-trend-indicators";

const MIN_PRO_BARS = 20;
const EXH_RUNUP_BARS = 20;
const EXH_MIN_RUNUP = 0.05;
const EXH_DIST_ATR = 1.8;
const EXH_RSI_HIGH = 70;
const EXH_DIV_PRICE_MULT = 1.02;
const EXH_DIV_RSI_DROP = 4;


export interface SectorSupertrendInfo { dir: 1 | -1; level: number; distPct: number }
export interface SectorSqueezeInfo { active: boolean; bwRank: number | null }
export interface SectorExhaustionLite { active: boolean; reasons: string[] }
export interface SectorProSignal {
  verdict: "bullish" | "bearish" | "caution" | "neutral";
  verdictText: string;
  balancePct: number;
  availableAxes: number;
  supertrend: SectorSupertrendInfo | null;
  squeeze: SectorSqueezeInfo;
  exhaustion: SectorExhaustionLite;
  topInsights: string[];
  lastDate: string;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** «Выдыхание»-лайт без объёма: рост + разгон + перегрев + затухание импульса. */
export function computeExhaustionLite(
  candles: Candle[],
  emaLast: number | null,
  robustAtrLast: number | null,
  rsiLast: number | null,
  rsiSlopeLast: number | null,
  rsi20Ago: number | null,
  stDir: 1 | -1 | 0,
): SectorExhaustionLite {
  const n = candles.length;
  const last = candles[n - 1];
  const close20 = candles[n - 1 - EXH_RUNUP_BARS];
  if (!last || !close20 || emaLast === null || robustAtrLast === null || robustAtrLast <= 0 || rsiLast === null) {
    return { active: false, reasons: [] };
  }
  const isUptrend = stDir === 1 || last.close > emaLast;
  const runup = (last.close - close20.close) / close20.close;
  const distAtr = (last.close - emaLast) / robustAtrLast;
  const overheat = distAtr >= EXH_DIST_ATR || rsiLast >= EXH_RSI_HIGH;
  const slopeFading = rsiSlopeLast !== null && rsiSlopeLast < 0;
  const rsiDiv = rsi20Ago !== null && last.close > close20.close * EXH_DIV_PRICE_MULT && rsiLast < rsi20Ago - EXH_DIV_RSI_DROP;
  if (!(isUptrend && runup >= EXH_MIN_RUNUP && overheat && (slopeFading || rsiDiv))) {
    return { active: false, reasons: [] };
  }
  const reasons = [`разгон +${(runup * 100).toFixed(1)}% за ${EXH_RUNUP_BARS} дн.`];
  if (distAtr >= EXH_DIST_ATR) reasons.push(`+${distAtr.toFixed(1)} ATR от EMA 20`);
  if (rsiLast >= EXH_RSI_HIGH) reasons.push(`RSI ${rsiLast.toFixed(0)}`);
  reasons.push(rsiDiv ? "дивергенция RSI" : "импульс затухает");
  return { active: true, reasons };
}

/** Про-сигнал сектора: вердикт, баланс, Supertrend, сжатие, выдыхание-лайт. */
export function computeSectorProSignal(sectorCandles: Candle[], imoexCandles: Candle[]): SectorProSignal | null {
  if (sectorCandles.length < MIN_PRO_BARS) return null;
  const ema20 = calculateEMA(sectorCandles, 20);
  const sma50 = calculateSMA(sectorCandles, 50);
  const sma200 = calculateSMA(sectorCandles, 200);
  const rsi = rsiPro(sectorCandles);
  const atr = atrPro(sectorCandles);
  const robustAtr = atr.map((a) => a.robustAtr);
  const supertrend = supertrendPro(sectorCandles, {}, robustAtr);
  const donchian = donchianPro(sectorCandles, 55, 20, robustAtr);
  const bb = bollingerSqueezePro(sectorCandles, 20, 2.0, 1.5, 120, robustAtr);
  const hasBench = imoexCandles.length > 0;
  const rs = hasBench ? relativeStrength(sectorCandles, imoexCandles) : [];
  const mansfield = hasBench ? mansfieldRs(sectorCandles, imoexCandles, 50) : [];

  const report = buildSignalReport({
    candles: sectorCandles, ema20, sma50, sma200, rsi, atr,
    volume: [], obv: null, rs, supertrend, donchian, bb, mansfieldRs: mansfield,
  });

  const last = sectorCandles[sectorCandles.length - 1]!;
  const stLast = supertrend[supertrend.length - 1] ?? null;
  const stopLevel = report.stopLevel;
  const stInfo: SectorSupertrendInfo | null = stopLevel && last.close > 0
    ? { dir: stopLevel.dir, level: round2(stopLevel.price), distPct: round2(((stopLevel.price - last.close) / last.close) * 100) }
    : stLast && stLast.value !== null && last.close > 0
      ? { dir: stLast.dir, level: round2(stLast.value), distPct: round2(((stLast.value - last.close) / last.close) * 100) }
      : null;

  const bbLast = bb[bb.length - 1] ?? null;
  const squeeze: SectorSqueezeInfo = { active: Boolean(bbLast?.isSqueeze), bwRank: bbLast?.bwRank != null ? Math.round(bbLast.bwRank) : null };

  const n = sectorCandles.length;
  const exhaustion = computeExhaustionLite(sectorCandles,
    ema20[n - 1]?.value ?? null, atr[n - 1]?.robustAtr ?? null, rsi[n - 1]?.value ?? null,
    rsi[n - 1]?.slope ?? null, rsi[n - 1 - EXH_RUNUP_BARS]?.value ?? null, stLast?.dir ?? 0);

  const topInsights = report.insights.slice(0, 2).map((i) => `${i.title}: ${i.detail}`);
  return {
    verdict: report.verdict, verdictText: report.verdictText,
    balancePct: report.weightedScorePct, availableAxes: report.availableAxes,
    supertrend: stInfo, squeeze, exhaustion, topInsights, lastDate: last.date,
  };
}
