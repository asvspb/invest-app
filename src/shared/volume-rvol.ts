/**
 * @fileoverview RVOL-апгрейд: адаптивные периоды базы по ТФ и display-only
 * live-оверлей объёма (без правок quote-merge и сервера). Чистые функции.
 */

import { bucketKey, type ChartTimeframe } from "./candles-aggregate";
import { RVOL_HIGH, RVOL_LOW, type VolumeProPoint } from "./indicators-pro";

/** Периоды Lag-1 базы RVOL по таймфреймам (D — обратная совместимость EOD-тестов). */
export const RVOL_PERIOD_BY_TF: Record<ChartTimeframe, number> = { D: 20, W: 13, M: 12, Y: 5 };

export function getRvolPeriodForTf(tf: ChartTimeframe): number {
  return RVOL_PERIOD_BY_TF[tf] ?? RVOL_PERIOD_BY_TF.D;
}

/** Live-котировка для display-only обновления последнего бара (не пишется в историю). */
export interface LiveVolumeOverride {
  /** Дата дневного живого бара "YYYY-MM-DD". */
  date: string;
  /** Дневной накопленный объём живого бара (если провайдер его отдал). */
  volume?: number;
  /** Направление бара для цвета столбца. */
  isUp: boolean;
}

function tierOf(rvol: number | null): VolumeProPoint["tier"] {
  if (rvol === null) return "normal";
  if (rvol >= RVOL_HIGH) return "high";
  if (rvol <= RVOL_LOW) return "low";
  return "normal";
}

function replaceLast(points: VolumeProPoint[], next: VolumeProPoint): VolumeProPoint[] {
  return [...points.slice(0, -1), next];
}

/**
 * Display-only оверлей живого бара на точки volumePro.
 * D: liveVolume пересчитывает rvol/tier на той же Lag-1 base; без liveVolume —
 * только цвет isUp; пустой новый бар (volume=0) не добавляется.
 * W/M/Y: дневной liveVolume не подменяет агрегат периода — только isUp.
 */
export function applyLiveVolumeOverride(
  points: VolumeProPoint[],
  override: LiveVolumeOverride | null,
  tf: ChartTimeframe,
): VolumeProPoint[] {
  if (!override || points.length === 0) return points;
  const last = points[points.length - 1]!;
  if (tf === "D") {
    if (override.date !== last.date) return points;
    const lv = override.volume;
    if (lv === undefined || !Number.isFinite(lv) || lv <= 0) {
      if (last.volume <= 0) return points.slice(0, -1);
      if (last.isUp === override.isUp) return points;
      return replaceLast(points, { ...last, isUp: override.isUp });
    }
    const rvol = last.base !== null && last.base > 0 ? lv / last.base : null;
    if (last.volume === lv && last.rvol === rvol && last.isUp === override.isUp) return points;
    return replaceLast(points, { ...last, volume: lv, rvol, tier: tierOf(rvol), isUp: override.isUp });
  }
  const key = bucketKey(override.date, tf);
  if (key !== last.date || last.isUp === override.isUp) return points;
  return replaceLast(points, { ...last, isUp: override.isUp });
}
