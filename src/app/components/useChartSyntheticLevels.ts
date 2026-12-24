/**
 * @fileoverview Референсные уровни SYN:* на «Графике»: 0 (только спреды) и
 * 5Y-квантили P10/P50/P90 как IPriceLine прямо на основной серии. Композабл
 * не касается useChartRender.ts: линии вешаются на api.value.series, снятие —
 * строго при ownerSeries === currentSeries (пересоздание серии убивает свои линии).
 */

import { onUnmounted, watch, type Ref } from "vue";
import { LineStyle, type CreatePriceLineOptions, type IPriceLine } from "lightweight-charts";
import { buildSyntheticRefLines, type SyntheticRefLine } from "@shared/synthetic-quantiles";
import { isSyntheticNegativeAllowed, type SyntheticStatsPayload } from "@shared/synthetic-series";
import type { ChartRenderApi } from "./useChartRender";
import { readToken } from "./chart-theme";

const LINE_WIDTH = 1;
const TOKEN_MUTED = "--color-text-muted";
const TOKEN_BAND = "--color-warning";

function refLineOptions(refLine: SyntheticRefLine): CreatePriceLineOptions {
  return {
    price: refLine.price,
    color: readToken(refLine.role === "band" ? TOKEN_BAND : TOKEN_MUTED),
    lineWidth: LINE_WIDTH,
    lineStyle: refLine.role === "zero" ? LineStyle.Dashed
      : refLine.role === "median" ? LineStyle.LargeDashed
      : LineStyle.Dotted,
    axisLabelVisible: refLine.axisLabel,
    title: refLine.title,
  };
}

export function useChartSyntheticLevels(
  api: Ref<ChartRenderApi | null>,
  synthetic: Ref<SyntheticStatsPayload | null>,
  themeTick: Ref<number>,
): void {
  let ownerSeries: ChartRenderApi["series"] | null = null;
  let lines: IPriceLine[] = [];

  function removeLines(): void {
    const current = api.value?.series ?? null;
    if (ownerSeries !== null && ownerSeries === current) {
      for (const line of lines) ownerSeries.removePriceLine(line);
    }
    lines = [];
    ownerSeries = null;
  }

  function apply(): void {
    removeLines();
    const series = api.value?.series;
    const syn = synthetic.value;
    if (!series || !syn) return;
    const refLines = buildSyntheticRefLines(syn, isSyntheticNegativeAllowed(syn.ticker));
    if (refLines.length === 0) return;
    ownerSeries = series;
    lines = refLines.map((refLine) => series.createPriceLine(refLineOptions(refLine)));
  }

  watch([api, synthetic, themeTick], apply);
  onUnmounted(removeLines);
}
