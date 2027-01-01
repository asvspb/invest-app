/**
 * @fileoverview Чистая модель компактной карточки «Ожидания КС (рынок vs макро)»
 * внутри панели RMLI. Переиспользует computeKsExpectHistogramDaily и SYN:KS_EXPECT_1Y
 * из ./ks-expect-indicator — без дублирования формул и без DOM.
 */

import type { Candle } from "./indicators";
import { computeKsExpectHistogramDaily, KS_EXPECT_TICKER } from "./ks-expect-indicator";

export { KS_EXPECT_TICKER };

/** Порог режима рынка по спреду RU01Y − КС, п.п. */
export const KS_EXPECT_REGIME_BAND_PP = 0.5;
/** Порог заметного перекоса макро-блоков C/F (z-score). */
export const KS_EXPECT_MACRO_Z_BAND = 0.3;

export type KsExpectRegime = "easing" | "neutral" | "tightening" | "unavailable";
export type KsMacroBias = "cool" | "mixed" | "pressure" | "unavailable";

export interface KsBlockTileInput {
  id: string;
  z: number | null;
}

export interface RmliKsExpectSummary {
  keyRate: number | null;
  spreadPp: number | null;
  impliedRate1y: number | null;
  histPp: number | null;
  asOf: string | null;
  regime: KsExpectRegime;
  macroBias: KsMacroBias;
}

export const RMLI_KS_UI_TEXT = {
  title: "Ожидания КС (рынок vs макро)",
  keyRateLabel: "Текущая КС",
  spreadLabel: "RU01Y − КС",
  impliedLabel: "Ориентир на 1 год",
  histLabel: "К MA200",
  macroLabel: "Макро-фон (C/F)",
  note: "Рыночный ориентир по кривой ОФЗ; не является прогнозом ЦБ.",
  loading: "Загрузка кривой КС…",
  unavailable: "Нет данных по SYN:KS_EXPECT_1Y",
  regimeLabels: {
    easing: "Закладывается снижение",
    neutral: "Пауза / нейтрально",
    tightening: "Закладывается повышение",
    unavailable: "Нет данных",
  } satisfies Record<KsExpectRegime, string>,
  macroLabels: {
    cool: "Охлаждение",
    mixed: "Смешанный",
    pressure: "Давление",
    unavailable: "Нет данных",
  } satisfies Record<KsMacroBias, string>,
} as const;

function classifyRegime(spreadPp: number | null): KsExpectRegime {
  if (spreadPp === null || !Number.isFinite(spreadPp)) return "unavailable";
  if (spreadPp < -KS_EXPECT_REGIME_BAND_PP) return "easing";
  if (spreadPp > KS_EXPECT_REGIME_BAND_PP) return "tightening";
  return "neutral";
}

function classifyMacroBias(blocks: readonly KsBlockTileInput[]): KsMacroBias {
  const zC = blocks.find((b) => b.id === "C")?.z ?? null;
  const zF = blocks.find((b) => b.id === "F")?.z ?? null;
  const vals = [zC, zF].filter((v): v is number => v !== null && Number.isFinite(v));
  if (vals.length === 0) return "unavailable";
  const avg = vals.reduce((sum, v) => sum + v, 0) / vals.length;
  if (avg <= -KS_EXPECT_MACRO_Z_BAND) return "pressure";
  if (avg >= KS_EXPECT_MACRO_Z_BAND) return "cool";
  return "mixed";
}

/** Сборка сводки «Ожидания КС» из КС ЦБ, ряда SYN:KS_EXPECT_1Y и блоков C/F RMLI. */
export function buildRmliKsExpectSummary(input: {
  keyRate: number | null;
  ksCandles: Candle[];
  blocks: readonly KsBlockTileInput[];
}): RmliKsExpectSummary {
  const histSeries = computeKsExpectHistogramDaily(input.ksCandles);
  const lastPoint = histSeries.length > 0 ? histSeries[histSeries.length - 1] ?? null : null;
  const spreadPp = lastPoint?.value ?? null;
  const validKeyRate = input.keyRate !== null && Number.isFinite(input.keyRate) ? input.keyRate : null;
  const impliedRate1y = validKeyRate !== null && spreadPp !== null ? validKeyRate + spreadPp : null;
  return {
    keyRate: validKeyRate,
    spreadPp,
    impliedRate1y,
    histPp: lastPoint?.hist ?? null,
    asOf: lastPoint?.date ?? null,
    regime: classifyRegime(spreadPp),
    macroBias: classifyMacroBias(input.blocks),
  };
}
