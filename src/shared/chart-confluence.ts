/**
 * @fileoverview Меж-индикаторные правила «Графика»: контекст, 7 правил связок/конфликтов
 * и детерминированный сводный вердикт. Вынесено из chart-signal-guide.ts (бюджет строк).
 */

import { calculateSMA } from "./indicators";
import { isFlatMarket, type AxisState, type AxisTone, type SignalInputs } from "./chart-signal-guide";

export type InsightKind = "confirm" | "opportunity" | "warning" | "conflict";

export type Verdict = "bullish" | "bearish" | "caution" | "neutral";

const RSI20_LOOKBACK = 20;
const DIST_ATR_STRETCH = 2.0;

export interface ConfluenceInsight {
  id: string;
  kind: InsightKind;
  title: string;
  detail: string;
}


export interface ConfluenceContext {
  axes: AxisState[];
  close: number;
  ema: number | null;
  sma200v: number | null;
  rsi: number | null;
  rsiSlope: number | null;
  rsi20Ago: number | null;
  close20Ago: number | null;
  maxHigh20: number;
  minLow20: number;
  distAtr: number;
  volRank: number | null;
  isFlat: boolean;
  hasVolume: boolean;
  volumeTone: AxisTone;
  obvZScore: number | null;
  rvol: number | null;
  /** Pro Supertrend: последняя точка (для стопа и направления). */
  supertrend: { value: number; dir: 1 | -1 } | null;
  /** Pro Donchian: последний бар (bullBreak / posPct). */
  donchian: { bullBreak: boolean; posPct: number | null } | null;
  /** Pro BB + Squeeze: сжатие и ранг полосы. */
  bb: { isSqueeze: boolean; bwRank: number | null } | null;
  /** Pro Mansfield RS: % относительно SMA соотношения. */
  mansfieldPct: number | null;
}

/** Контекст правил из входов (отдельная функция — держит evaluateConfluence читаемой). */

export function buildConfluenceContext(inputs: SignalInputs, axes: AxisState[]): ConfluenceContext {
  const { candles, ema20, sma200, rsi, atr, volume, obv } = inputs;
  const close = candles.length > 0 ? candles.at(-1)!.close : 0;
  const maxHigh20 = Math.max(...candles.slice(-20).map((c) => c.high));
  const minLow20 = Math.min(...candles.slice(-20).map((c) => c.low));
  const robustAtr = atr.at(-1)?.robustAtr ?? null;
  const ema = ema20.at(-1)?.value ?? null;
  const rsiNow = rsi.at(-1)?.value ?? null;
  const rsi20 = rsi.at(-1 - RSI20_LOOKBACK)?.value ?? null;
  return {
    axes,
    close,
    ema,
    sma200v: sma200.at(-1)?.value ?? null,
    rsi: rsiNow,
    rsiSlope: rsi.at(-1)?.slope ?? null,
    rsi20Ago: rsi20,
    close20Ago: candles.at(-1 - RSI20_LOOKBACK)?.close ?? null,
    maxHigh20,
    minLow20,
    distAtr: ema !== null && robustAtr !== null && robustAtr > 0 ? (close - ema) / robustAtr : 0,
    volRank: atr.at(-1)?.volRank ?? null,
    isFlat: isFlatMarket(ema20, calculateSMA(candles, 50), robustAtr, candles.length - 1),
    hasVolume: obv !== null,
    volumeTone: axes.find((a) => a.id === "volume")?.tone ?? "unavailable",
    obvZScore: obv?.points.at(-1)?.zScore ?? null,
    rvol: volume.at(-1)?.rvol ?? null,
    supertrend: (() => {
      const st = inputs.supertrend?.at(-1);
      return st && st.value !== null ? { value: st.value, dir: st.dir } : null;
    })(),
    donchian: (() => {
      const dc = inputs.donchian?.at(-1);
      return dc ? { bullBreak: dc.bullBreak, posPct: dc.posPct } : null;
    })(),
    bb: (() => {
      const bb = inputs.bb?.at(-1);
      return bb ? { isSqueeze: bb.isSqueeze, bwRank: bb.bwRank } : null;
    })(),
    mansfieldPct: inputs.mansfieldRs?.at(-1)?.mansfieldPct ?? null,
  };
}


const MAX_INSIGHTS = 3;


export function evaluateConfluence(ctx: ConfluenceContext): ConfluenceInsight[] {
  const out: ConfluenceInsight[] = [];
  const { close, ema, sma200v, rsi } = ctx;
  const trendTone = ctx.axes.find((a) => a.id === "trend")?.tone ?? "unavailable";
  if (trendTone === "bullish" && rsi !== null && rsi >= 50 && rsi < 75 && (!ctx.hasVolume || ctx.volumeTone !== "bearish")) {
    const detail = ctx.hasVolume && ctx.volumeTone === "bullish"
      ? "Тренд, импульс и приток объёма согласованы."
      : "Тренд и импульс согласованы, явного оттока объёма нет.";
    out.push({ id: "confirmed_uptrend", kind: "confirm", title: "Подтверждённый рост", detail });
  }
  if (sma200v !== null && close > sma200v && ema !== null && (close <= ema || Math.abs(ctx.distAtr) <= 1.0)
    && rsi !== null && rsi >= 40 && rsi <= 54 && (!ctx.hasVolume || (ctx.obvZScore ?? 0) > -1.0))
    out.push({ id: "healthy_pullback", kind: "opportunity", title: "Здоровый откат в росте", detail: "Цена остыла к EMA 20, RSI в бычьей зоне поддержки 40–54, деньги из бумаги не выходят." });
  if ((trendTone === "bullish" || (ema !== null && close > ema)) && (ctx.distAtr > DIST_ATR_STRETCH || (rsi !== null && rsi >= 75)))
    out.push({ id: "overheated_chase", kind: "warning", title: "Перегретый вход", detail: `Цена ушла на ${ctx.distAtr > 0 ? "+" : ""}${ctx.distAtr.toFixed(1)} ATR от EMA 20 или RSI ≥ 75 — покупка вдогонку несёт высокий риск коррекции к средней.` });
  if (close >= ctx.maxHigh20 * 0.99 && ema !== null && close > ema) {
    const conflict = (ctx.hasVolume && ctx.volumeTone === "bearish")
      || (ctx.hasVolume && ctx.rvol !== null && ctx.rvol < 0.65 && (ctx.rsiSlope ?? 0) < 0)
      || (rsi !== null && ctx.rsi20Ago !== null && rsi < ctx.rsi20Ago - 4 && ctx.close20Ago !== null && close > ctx.close20Ago * 1.02);
    if (conflict) out.push({ id: "weak_rally_conflict", kind: "conflict", title: "Конфликт цены и потока", detail: "Признаки выдыхания у максимумов: цена наверху, но объём (RVOL / Clean OBV) или импульс ослабевают — рост хуже подтверждён деньгами." });
  }
  const rsiHealing = rsi !== null && ctx.rsi20Ago !== null && rsi > ctx.rsi20Ago + 4
    && ctx.close20Ago !== null && close < ctx.close20Ago * 0.98;
  const volPlusMomentum = ctx.hasVolume && ctx.volumeTone === "bullish"
    && ((ctx.rsiSlope ?? 0) > 0 || (rsi !== null && ctx.rsi20Ago !== null && rsi > ctx.rsi20Ago + 2));
  if (close <= ctx.minLow20 * 1.02 && ema !== null && close < ema
    && (volPlusMomentum || (rsiHealing && (!ctx.hasVolume || ctx.volumeTone !== "bearish"))))
    out.push({ id: "hidden_accumulation", kind: "opportunity", title: "Замедление продаж у минимумов", detail: "Импульс выравнивается без оттока объёма — давление продавцов слабеет (дождитесь подтверждения по тренду)." });
  if (rsi !== null && rsi <= 30 && trendTone === "bearish" && (!ctx.hasVolume || ctx.volumeTone !== "bullish"))
    out.push({ id: "falling_knife_conflict", kind: "conflict", title: "Конфликт «падающий нож»", detail: "RSI перепродан, но в нисходящем тренде (медвежий режим 20–60) без притока объёма перепроданность часто длится долго." });
  if (ctx.isFlat && rsi !== null && rsi >= 40 && rsi <= 60 && (ctx.volRank === null || ctx.volRank < 60))
    out.push({ id: "choppy_flat", kind: "warning", title: "Боковик («пила»)", detail: "Средние сплелись (< 0,6 ATR), импульс нейтрален — пересечения средних сейчас часто ложные; ждите выхода из сжатия на объёме (RVOL ≥ 1,8×)." });
  if (ctx.donchian?.bullBreak === true && ctx.supertrend?.dir === 1 && (!ctx.hasVolume || (ctx.rvol !== null && ctx.rvol >= 1.3)))
    out.push({ id: "true_breakout", kind: "confirm", title: "Истинный пробой структуры", detail: "Закрытие выше 55-барного диапазона (+0,15 ATR, без артефакта drop-off) подтверждено Pro Supertrend и объёмом." });
  if (ctx.bb?.isSqueeze === true && (ctx.bb.bwRank === null || ctx.bb.bwRank <= 25))
    out.push({ id: "squeeze_setup", kind: "opportunity", title: "Сжатие волатильности (Squeeze)", detail: "Полосы Боллинджера зашли внутрь канала Кельтнера — пружина сжата, вероятен сильный направленный выход (следите за Clean OBV и пробоем границ)." });
  const trendBull = trendTone === "bullish";
  if (ctx.mansfieldPct !== null && trendBull && ctx.mansfieldPct > 2.0)
    out.push({ id: "rs_leadership", kind: "confirm", title: "Лидер рынка", detail: `Актив системно обгоняет бенчмарк (Mansfield RS +${ctx.mansfieldPct.toFixed(1)} %).` });
  if (ctx.mansfieldPct !== null && trendBull && ctx.mansfieldPct < -3.0)
    out.push({ id: "rs_leadership", kind: "warning", title: "Отстающий рост", detail: `Бумага растёт, но слабее рынка (Mansfield RS ${ctx.mansfieldPct.toFixed(1)} %).` });
  return out.slice(0, MAX_INSIGHTS);
}

/** Сводный вердикт — детерминированная таблица. */

export function overallVerdict(axes: AxisState[], insights: ConfluenceInsight[]): { verdict: Verdict; verdictText: string; availableAxes: number } {
  const counted = axes.filter((a) => a.tone !== "unavailable");
  // Бычий объём (10%, фильтр) не отменяет медвежий вердикт — считаем только primary-оси.
  const primaryBullish = axes.filter((a) => a.role === "primary" && a.tone === "bullish").length;
  const bearish = counted.filter((a) => a.tone === "bearish").length;
  const trendTone = axes.find((a) => a.id === "trend")?.tone ?? "unavailable";
  const ids = insights.map((i) => i.id);
  if (ids.includes("falling_knife_conflict") || (trendTone === "bearish" && bearish >= 2 && primaryBullish === 0))
    return { verdict: "bearish", verdictText: "Подтверждённое снижение", availableAxes: counted.length };
  if (ids.includes("weak_rally_conflict") || ids.includes("overheated_chase"))
    return { verdict: "caution", verdictText: "Перегрев или конфликт сигналов", availableAxes: counted.length };
  if (ids.includes("healthy_pullback")) return { verdict: "bullish", verdictText: "Откат в растущем тренде", availableAxes: counted.length };
  if (ids.includes("confirmed_uptrend")) return { verdict: "bullish", verdictText: "Подтверждённый рост", availableAxes: counted.length };
  return { verdict: "neutral", verdictText: "Смешанные сигналы / ожидание", availableAxes: counted.length };
}

