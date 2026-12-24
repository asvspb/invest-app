/**
 * @fileoverview Меж-индикаторные правила «Графика»: контекст, 7 правил связок/конфликтов
 * и детерминированный сводный вердикт. Вынесено из chart-signal-guide.ts (бюджет строк).
 */

import { calculateSMA } from "./indicators";
import { isFlatMarket, lastDistAtr, type AxisState, type AxisTone, type SignalInputs } from "./chart-signal-guide";
import { effectiveRvol } from "./volume-rvol";

export type InsightKind = "confirm" | "opportunity" | "warning" | "conflict";

export type Verdict = "bullish" | "bearish" | "caution" | "neutral";

const RSI20_LOOKBACK = 20;
/** Перегрев входа: порог distAtr и RSI (floored effAtr, fix F-11/F13). */
const OVERHEAT_DIST_ATR = 2.0;
const OVERHEAT_RSI = 75;
/** Экстремальный перегрев: блокирует true_breakout в overallVerdict (fix A07/F-12). */
const EXTREME_DIST_ATR = 3.0;
const EXTREME_RSI = 80;
/** Диапазон здорового отката по distAtr (fix A08/F14). */
const PULLBACK_DIST_MIN = -1.0;
const PULLBACK_DIST_MAX = 0.8;
/** Симметричный порог rs_leadership (fix F9). */
const RS_LEADER_THRESHOLD = 2.0;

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
  /** distAtr по floored effAtr; null при отсутствии/нулевом effAtr. */
  distAtr: number | null;
  volRank: number | null;
  isFlat: boolean;
  hasVolume: boolean;
  volumeTone: AxisTone;
  /** Стационарный z-score потока OBV (не зависит от режима графика). */
  flowZScore: number | null;
  /** Эффективный RVOL: raw на закрытом баре, paceRvol вне guard, в guard только high. */
  rvol: number | null;
  /** Текущий бар неполный (pace-нормализация активна) — штраф за слабый RVOL запрещён. */
  volumeIncomplete: boolean;
  /** На текущем баре нет данных об объёме (hasVolume === false) — не штрафовать и не блокировать пробой. */
  volumeMissing?: boolean;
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
  const lastVol = volume.at(-1);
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
    distAtr: lastDistAtr(close, ema, atr.at(-1)),
    volRank: atr.at(-1)?.volRank ?? null,
    isFlat: isFlatMarket(ema20, calculateSMA(candles, 50), robustAtr, candles.length - 1),
    hasVolume: obv !== null,
    volumeTone: axes.find((a) => a.id === "volume")?.tone ?? "unavailable",
    flowZScore: obv?.points.at(-1)?.flowZScore ?? null,
    rvol: effectiveRvol(lastVol),
    volumeIncomplete: lastVol?.isIncomplete === true,
    volumeMissing: lastVol?.hasVolume === false,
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
  if (sma200v !== null && close > sma200v && !ctx.isFlat
    && (ctx.supertrend === null || ctx.supertrend.dir === 1)
    && ctx.distAtr !== null && ctx.distAtr >= PULLBACK_DIST_MIN && ctx.distAtr <= PULLBACK_DIST_MAX
    && rsi !== null && rsi >= 40 && rsi <= 54 && (!ctx.hasVolume || (ctx.flowZScore ?? 0) > -1.0))
    out.push({ id: "healthy_pullback", kind: "opportunity", title: "Здоровый откат в росте", detail: "Цена остыла к EMA 20 (до +0,8 ATR), RSI в бычьей зоне поддержки 40–54, Supertrend не против, деньги из бумаги не выходят." });
  if ((trendTone === "bullish" || (ema !== null && close > ema))
    && ((ctx.distAtr !== null && ctx.distAtr > OVERHEAT_DIST_ATR) || (rsi !== null && rsi >= OVERHEAT_RSI))) {
    const distText = ctx.distAtr !== null ? `Цена ушла на ${ctx.distAtr > 0 ? "+" : ""}${ctx.distAtr.toFixed(1)} ATR от EMA 20` : "RSI";
    out.push({ id: "overheated_chase", kind: "warning", title: "Перегретый вход", detail: `${distText} или RSI ≥ 75 — покупка вдогонку несёт высокий риск коррекции к средней.` });
  }
  if (close >= ctx.maxHigh20 * 0.99 && ema !== null && close > ema) {
    const conflict = (ctx.hasVolume && ctx.volumeTone === "bearish")
      || (ctx.hasVolume && !ctx.volumeIncomplete && ctx.rvol !== null && ctx.rvol < 0.65 && (ctx.rsiSlope ?? 0) < 0)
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
  if (ctx.donchian?.bullBreak === true && ctx.supertrend?.dir === 1
    && (!ctx.hasVolume || ctx.volumeMissing === true || (ctx.rvol !== null && ctx.rvol >= 1.3)))
    out.push({ id: "true_breakout", kind: "confirm", title: "Истинный пробой структуры", detail: "Закрытие выше 55-барного диапазона (+0,15 ATR, без артефакта drop-off) подтверждено Pro Supertrend и объёмом." });
  if (ctx.bb?.isSqueeze === true && (ctx.bb.bwRank === null || ctx.bb.bwRank <= 25))
    out.push({ id: "squeeze_setup", kind: "opportunity", title: "Сжатие волатильности (Squeeze)", detail: "Полосы Боллинджера зашли внутрь канала Кельтнера — пружина сжата, вероятен сильный направленный выход (следите за Clean OBV и пробоем границ)." });
  const trendBull = trendTone === "bullish";
  if (ctx.mansfieldPct !== null && trendBull && ctx.mansfieldPct > RS_LEADER_THRESHOLD)
    out.push({ id: "rs_leadership", kind: "confirm", title: "Лидер рынка", detail: `Актив системно обгоняет бенчмарк (Mansfield RS +${ctx.mansfieldPct.toFixed(1)} %).` });
  if (ctx.mansfieldPct !== null && trendBull && ctx.mansfieldPct < -RS_LEADER_THRESHOLD)
    out.push({ id: "rs_leadership", kind: "warning", title: "Отстающий рост", detail: `Бумага растёт, но слабее рынка (Mansfield RS ${ctx.mansfieldPct.toFixed(1)} %).` });
  return out.slice(0, MAX_INSIGHTS);
}

/** Экстремальный перегрев: distAtr > 3.0 или RSI ≥ 80 — душит true_breakout (fix A07). */
export function isExtremeOverheat(ctx: ConfluenceContext): boolean {
  return (ctx.distAtr !== null && ctx.distAtr > EXTREME_DIST_ATR) || (ctx.rsi !== null && ctx.rsi >= EXTREME_RSI);
}

/** Сводный вердикт — детерминированная таблица. */

export function overallVerdict(axes: AxisState[], insights: ConfluenceInsight[], isExtreme = false): { verdict: Verdict; verdictText: string; availableAxes: number } {
  const counted = axes.filter((a) => a.tone !== "unavailable");
  // Бычий объём (10%, фильтр) не отменяет медвежий вердикт — считаем только primary-оси.
  const primaryBullish = axes.filter((a) => a.role === "primary" && a.tone === "bullish").length;
  const bearish = counted.filter((a) => a.tone === "bearish").length;
  const trendTone = axes.find((a) => a.id === "trend")?.tone ?? "unavailable";
  const ids = insights.map((i) => i.id);
  if (ids.includes("falling_knife_conflict") || (trendTone === "bearish" && bearish >= 2 && primaryBullish === 0))
    return { verdict: "bearish", verdictText: "Подтверждённое снижение", availableAxes: counted.length };
  // Подтверждённый пробой — приоритет 2: перекрывает мягкий перегрев, но не экстремальный (fix A07/F-12).
  if (ids.includes("true_breakout") && !isExtreme)
    return { verdict: "bullish", verdictText: "Подтверждённый пробой", availableAxes: counted.length };
  if (ids.includes("weak_rally_conflict") || ids.includes("overheated_chase"))
    return { verdict: "caution", verdictText: "Перегрев или конфликт сигналов", availableAxes: counted.length };
  if (ids.includes("healthy_pullback")) return { verdict: "bullish", verdictText: "Откат в растущем тренде", availableAxes: counted.length };
  if (ids.includes("confirmed_uptrend")) return { verdict: "bullish", verdictText: "Подтверждённый рост", availableAxes: counted.length };
  return { verdict: "neutral", verdictText: "Смешанные сигналы / ожидание", availableAxes: counted.length };
}

