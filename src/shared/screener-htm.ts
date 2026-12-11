/**
 * @fileoverview Правила режима «Держу до погашения (HtM)» для облигационных сегментов скринера.
 * Чистые функции: гейты Knock-Out и веса скоринга по ТЗ docs/ai/spec-screener-htm-mode.md.
 */

import { clamp01 } from "./screener-registry";
import type {
  RawBondCandidate,
  ScoreBreakdownItem,
  ScreenerEvalContext,
} from "./screener-types";

export const HTM_MIN_VOLUME_RUB = 1_000_000;
export const HTM_MIN_DAYS_TO_MATURITY = 180;
export const HTM_MAX_TRADE_GAP_DAYS = 5;
/** Мягкость, г. — зона «в пределах горизонта ± допуск» без штрафа по сроку. */
export const HTM_TERM_TOLERANCE_YEARS = 0.5;
const HTM_TERM_SLOPE_YEARS = 1.5;
const HTM_DISCOUNT_SCALE_PCT = 25;
const MS_PER_DAY = 86_400_000;

export function isHtm(ctx: ScreenerEvalContext): boolean {
  return ctx.strategyMode === "htm";
}

/** Число будних дней в интервале (from, to]. Приближение «торговых дней». */
export function tradingDaysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return 0;
  let count = 0;
  for (let t = from + MS_PER_DAY; t <= to; t += MS_PER_DAY) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) count += 1;
  }
  return count;
}

/** Эффективная дата погашения в HtM: пут-оферта раньше matDate заменяет matDate. */
export function htmEffectiveMaturity(row: RawBondCandidate): string | null {
  if (row.putOfferDate !== null && row.putOfferDate !== undefined) {
    if (row.matDate === null || row.putOfferDate < row.matDate) return row.putOfferDate;
  }
  return row.matDate;
}

/** HtM-гейты, общие для ОФЗ / корпоратов / замещающих. */
export function htmGateReasons(row: RawBondCandidate, ctx: ScreenerEvalContext): string[] {
  const reasons: string[] = [];
  if (!row.marketClosed && row.dailyVolumeRub < HTM_MIN_VOLUME_RUB) {
    reasons.push("Низкий дневной оборот (< 1 млн ₽)");
  }
  const stale = row.lastTradeDate !== null && row.lastTradeDate !== undefined
    && tradingDaysBetween(row.lastTradeDate, ctx.asOfDate) > HTM_MAX_TRADE_GAP_DAYS;
  const noQuote = row.bid === null || row.ask === null;
  if (stale && noQuote) {
    reasons.push("Котировка устарела (> 5 торг. дней без сделок)");
  }
  if (row.callOfferDate !== null && row.callOfferDate !== undefined) {
    reasons.push("Есть call-оферта — эмитент может досрочно погасить выпуск");
  }
  const effMat = htmEffectiveMaturity(row);
  const dtm = effMat === null ? null : Math.round((Date.parse(effMat) - Date.parse(ctx.asOfDate)) / MS_PER_DAY);
  if (dtm === null || dtm < HTM_MIN_DAYS_TO_MATURITY) {
    reasons.push("До эффективного погашения менее 180 дней");
  }
  return reasons;
}

/** HtM-вес 25 %: близость эффективного срока T_eff к горизонту H. */
function termItem(row: RawBondCandidate, ctx: ScreenerEvalContext, maxPoints: number): ScoreBreakdownItem {
  const effMat = htmEffectiveMaturity(row);
  const ms = effMat === null ? NaN : Date.parse(effMat) - Date.parse(ctx.asOfDate);
  const years = Number.isFinite(ms) ? ms / (365.25 * MS_PER_DAY) : 0;
  const gap = Math.abs(years - ctx.horizonYears);
  const late = years > ctx.horizonYears + HTM_TERM_TOLERANCE_YEARS;
  const pts = clamp01(1 - Math.max(0, gap - HTM_TERM_TOLERANCE_YEARS) / HTM_TERM_SLOPE_YEARS) * maxPoints;
  const lateNote = late ? " · Погашение позже горизонта H" : "";
  return {
    key: "term_h",
    labelRu: "Срок до эффективного погашения к горизонту H",
    points: pts,
    maxPoints,
    actualRu: `T_eff = ${years.toFixed(2)} г. к H = ${ctx.horizonYears} г.${lateNote}`,
    provenance: "model",
  };
}

/** Блок «дисконт + кредитный тир» (до 20 %): ОФЗ — весь вес в дисконт. */
function discCreditItems(
  pricePercent: number,
  creditTier: "AAA" | "AA" | null,
): ScoreBreakdownItem[] {
  const discPts = clamp01((100 - pricePercent) / HTM_DISCOUNT_SCALE_PCT) * (creditTier === null ? 20 : 12);
  const items: ScoreBreakdownItem[] = [{
    key: "disc_htm",
    labelRu: "Дисконт к номиналу (pull-to-par / ЛДВ)",
    points: discPts,
    maxPoints: creditTier === null ? 20 : 12,
    actualRu: `Цена ${pricePercent.toFixed(1)} % номинала`,
    provenance: "fact_iss",
  }];
  if (creditTier !== null) {
    items.push({
      key: "credit_htm",
      labelRu: "Кредитный тир эмитента",
      points: creditTier === "AAA" ? 8 : 5,
      maxPoints: 8,
      actualRu: creditTier,
      provenance: "passport",
    });
  }
  return items;
}

/** Блок «мягкая ликвидность» (до 10 %): узкий спред + оборот от 1 млн ₽. */
function softLiqItem(
  dailyVolumeRub: number,
  marketClosed: boolean,
  spreadBps: number | null,
  maxSpreadBps: number,
): ScoreBreakdownItem {
  const volPts = marketClosed ? 2.5 : clamp01(Math.log10(dailyVolumeRub / HTM_MIN_VOLUME_RUB) / Math.log10(25)) * 5;
  const spPts = spreadBps === null ? 2 : clamp01((maxSpreadBps - spreadBps) / maxSpreadBps) * 5;
  return {
    key: "liq_htm",
    labelRu: "Мягкая ликвидность (спред + оборот)",
    points: volPts + spPts,
    maxPoints: 10,
    actualRu: `${Math.round(dailyVolumeRub / 1e6)} млн ₽/д · спред ${spreadBps !== null ? `${spreadBps} б.п.` : "стакан закрыт"}`,
    provenance: "fact_iss",
  };
}

/** Скоринг ОФЗ в HtM: 45 YTM / 25 срок / 20 дисконт / 10 ликвидность. */
export function htmOfzBreakdown(
  row: RawBondCandidate, ctx: ScreenerEvalContext, spreadBps: number | null,
): ScoreBreakdownItem[] {
  const ytmPts = clamp01((row.yieldPercent - (ctx.keyRatePercent - 3)) / 5) * 45;
  return [
    { key: "ytm_htm", labelRu: "Премия YTM к КС ЦБ", points: ytmPts, maxPoints: 45, actualRu: `YTM ${row.yieldPercent.toFixed(2)} % (КС ${ctx.keyRatePercent.toFixed(1)} %)`, provenance: "fact_iss" },
    termItem(row, ctx, 25),
    ...discCreditItems(row.pricePercent, null),
    softLiqItem(row.dailyVolumeRub, row.marketClosed ?? false, spreadBps, 25),
  ];
}

/** Скоринг корпоратов / замещающих в HtM (тот же расклад весов, YTM-формула своя). */
export function htmCreditBreakdown(
  row: RawBondCandidate, ctx: ScreenerEvalContext, spreadBps: number | null,
  creditTier: "AAA" | "AA", ytmLowPct: number, ytmScalePp: number, maxSpreadBps: number,
): ScoreBreakdownItem[] {
  const ytmPts = clamp01((row.yieldPercent - ytmLowPct) / ytmScalePp) * 45;
  return [
    { key: "ytm_htm", labelRu: "YTM как главный источник прибыли HtM", points: ytmPts, maxPoints: 45, actualRu: `YTM ${row.yieldPercent.toFixed(2)} %`, provenance: "fact_iss" },
    termItem(row, ctx, 25),
    ...discCreditItems(row.pricePercent, creditTier),
    softLiqItem(row.dailyVolumeRub, row.marketClosed ?? false, spreadBps, maxSpreadBps),
  ];
}
