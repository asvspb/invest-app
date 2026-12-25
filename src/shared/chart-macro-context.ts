/**
 * @fileoverview 6-я справочная ось «Макро-фон» для ChartSignalPanel (Этап M4):
 * чистый агрегатор MarketStressSnapshot + MarketBreadthSnapshot → компактный
 * ChartMacroContext. Нейтральный тон, 0 рекомендаций; не влияет на 5-осный
 * вердикт «Сигналов» (chart-signal-guide/chart-signal-axes не трогаются).
 */

import { BREADTH_STATUS_LABELS, type MarketBreadthSnapshot } from "./market-breadth";
import { type MarketStressSnapshot, type StressAxis, type StressLevel } from "./systemic-stress";

export interface ChartMacroContext {
  /** Спокойно / повышенное / напряжённо / данные недоступны. */
  tone: "calm" | "elevated" | "stress" | "na";
  headline: string;
  tags: string[];
  guideText: string;
  /** false — оба источника недоступны; true — доступна хотя бы часть. */
  available: boolean;
}

export const CHART_MACRO_GUIDE_TEXT =
  "Справочная ось: сводный радар напряжения по кривой ОФЗ, ставкам ЦБ и ширине рынка " +
  "(25 бумаг MOEX). Это описание фона, а не сигнал: 5-осный вердикт панели «Сигналы» " +
  "не учитывает эту строку. Проверяйте связки на истории в Тестере стратегий.";

export const CHART_MACRO_UNAVAILABLE_TEXT = "Макро-фон временно недоступен";

const AXES_SHOWN = 2;
const TONE_BY_LEVEL: Record<StressLevel, ChartMacroContext["tone"]> = {
  calm: "calm", elevated: "elevated", high: "stress", critical: "stress", na: "na",
};

const OVERALL_STRESS_LABELS: Readonly<Record<StressLevel, string>> = {
  calm: "Фон: спокойно",
  elevated: "Фон: повышенное напряжение",
  high: "Фон: высокое напряжение",
  critical: "Фон: критическое напряжение",
  na: "Фон: недостаточно данных",
};

function stressHeadline(stress: MarketStressSnapshot): string {
  return OVERALL_STRESS_LABELS[stress.overallLevel] ?? CHART_MACRO_UNAVAILABLE_TEXT;
}

function breadthHeadline(breadth: MarketBreadthSnapshot): string {
  const latest = breadth.latest;
  if (!latest || latest.pctAboveSma50 === null) return "Ширина: недостаточно данных";
  const label = BREADTH_STATUS_LABELS[latest.status] ?? "";
  return `Ширина (${label}): ${latest.pctAboveSma50} % над SMA 50`;
}

function axesTags(axes: readonly StressAxis[]): string[] {
  return axes.slice(0, AXES_SHOWN).map((axis) => `${axis.labelRu}: ${axis.status === "na" ? "нет данных" : axis.actualRu}`);
}

function breadthTags(breadth: MarketBreadthSnapshot): string[] {
  const latest = breadth.latest;
  if (!latest) return [];
  const tags: string[] = [];
  if (latest.pctAboveSma200 !== null) tags.push(`> SMA 200: ${latest.pctAboveSma200} %`);
  if (latest.newHighs52w !== null && latest.hlEligible > 0) tags.push(`52W H/L: ${latest.newHighs52w}/${latest.newLows52w}`);
  return tags;
}

/** Сборка контекста «Макро-фон»: graceful degradation по каждому источнику. */
export function buildChartMacroContext(
  stress: MarketStressSnapshot | null, breadth: MarketBreadthSnapshot | null,
): ChartMacroContext {
  if (!stress && !breadth) {
    return { tone: "na", headline: CHART_MACRO_UNAVAILABLE_TEXT, tags: [], guideText: CHART_MACRO_GUIDE_TEXT, available: false };
  }
  const tags: string[] = [];
  let headline = "";
  if (stress) headline = stressHeadline(stress);
  if (breadth) {
    const breadthLine = breadthHeadline(breadth);
    headline = headline === "" ? breadthLine : `${headline} · ${breadthLine}`;
    tags.push(...breadthTags(breadth));
  }
  if (stress) tags.push(...axesTags(stress.axes));
  const tone = stress ? TONE_BY_LEVEL[stress.overallLevel] : "na";
  return { tone, headline, tags, guideText: CHART_MACRO_GUIDE_TEXT, available: true };
}
