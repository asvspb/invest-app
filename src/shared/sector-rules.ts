/**
 * @fileoverview Sector monitor rules — pure functions (RS vs IMOEX, traffic light).
 * Пороги подтверждены владельцем 02.12.2026 (TD-9); светофор срабатывает раньше стопа портфеля.
 */

import type { SectorSeriesPoint, SectorSignal, SectorRow, TrafficLight } from "./types";

export const SECTOR_WATCHLIST = [
  { key: "energy", moexTicker: "MOEXEU", inPortfolio: true },
  { key: "it", moexTicker: "MOEXIT", inPortfolio: true },
  { key: "oilgas", moexTicker: "MOEXOG", inPortfolio: true },
  { key: "metals", moexTicker: "MOEXMM", inPortfolio: true },
  // MOEXTL не обновляется с 19.03.2026 (проверено 02.12.2026) — кандидат заменён на потребсектор.
  { key: "consumer", moexTicker: "MOEXCN", inPortfolio: false },
  { key: "finance", moexTicker: "MOEXFN", inPortfolio: false },
] as const;

export type SectorKey = (typeof SECTOR_WATCHLIST)[number]["key"];

export const RS_WINDOW_DAYS = 183;
export const MIN_COVERAGE_DAYS = 180;
export const RS_6M_RED = -10;
export const RS_6M_YELLOW = -5;
export const MARGIN_STREAK_RED = 2;

const PERCENT = 100;
const MS_PER_DAY = 86_400_000;

export interface RsResult {
  rsPercent: number | null;
  from: string;
  to: string;
  coverageDays: number;
}

const days = (a: string, b: string): number =>
  Math.round((Date.parse(b) - Date.parse(a)) / MS_PER_DAY);

/** Value on the last common trading date of both series. */
function lastCommon(
  sector: SectorSeriesPoint[],
  imoex: SectorSeriesPoint[],
): { date: string; sector: number; imoex: number } | null {
  const map = new Map(imoex.map((p) => [p.date, p.value]));
  for (let i = sector.length - 1; i >= 0; i -= 1) {
    const point = sector[i];
    if (!point) continue;
    const other = map.get(point.date);
    if (other !== undefined) return { date: point.date, sector: point.value, imoex: other };
  }
  return null;
}

/** Nearest point to the target date (absolute distance). */
function nearest(series: SectorSeriesPoint[], targetIso: string): SectorSeriesPoint | null {
  let best: SectorSeriesPoint | null = null;
  let bestGap = Infinity;
  for (const point of series) {
    const gap = Math.abs(days(point.date, targetIso));
    if (gap < bestGap) {
      best = point;
      bestGap = gap;
    }
  }
  return best;
}

/** RS = sector return − IMOEX return over ~6 months, percentage points. */
export function computeRs6m(
  sectorSeries: SectorSeriesPoint[],
  imoexSeries: SectorSeriesPoint[],
): RsResult {
  const last = lastCommon(sectorSeries, imoexSeries);
  if (!last) return { rsPercent: null, from: "", to: "", coverageDays: 0 };

  const target = new Date(Date.parse(last.date) - RS_WINDOW_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  const sectorBase = nearest(sectorSeries, target);
  const imoexBase = nearest(imoexSeries, target);
  if (!sectorBase || !imoexBase) {
    return { rsPercent: null, from: "", to: last.date, coverageDays: 0 };
  }

  const coverage = Math.abs(days(sectorBase.date, last.date));
  if (coverage < MIN_COVERAGE_DAYS) {
    return { rsPercent: null, from: sectorBase.date, to: last.date, coverageDays: coverage };
  }

  const sectorReturn = (last.sector / sectorBase.value - 1) * PERCENT;
  const imoexReturn = (last.imoex / imoexBase.value - 1) * PERCENT;
  return {
    rsPercent: Number((sectorReturn - imoexReturn).toFixed(2)),
    from: sectorBase.date,
    to: last.date,
    coverageDays: coverage,
  };
}

export interface TrafficLightInput {
  row: Pick<SectorRow, "rs_6m" | "margin_streak" | "regulatory_flag">;
  previousColor: TrafficLight | null;
  inPortfolio?: boolean;
}

const REMINDER =
  "red по портфельному сектору — записать решение в прогнозную книгу (source='sector-monitor') до следующего пересмотра портфеля";

/** Traffic light colour + reasons; provisional while the colour is new (anti-sawtooth). */
export function trafficLight(input: TrafficLightInput): SectorSignal {
  const { row, previousColor } = input;
  const reasons: string[] = [];
  let color: TrafficLight;

  const rs = row.rs_6m;
  const streak = row.margin_streak ?? 0;
  const regulated = row.regulatory_flag === 1;

  if (regulated) {
    color = "red";
    reasons.push("регуляторное событие (флаг установлен вручную)");
  } else if (rs === null) {
    color = "yellow";
    reasons.push("мало данных: истории меньше 6 месяцев");
  } else if (rs <= RS_6M_RED && streak >= MARGIN_STREAK_RED) {
    color = "red";
    reasons.push(`RS ${rs}% ≤ ${RS_6M_RED}% к IMOEX за 6 мес`);
    reasons.push(`маржа падает ${streak} кв. подряд`);
  } else if (rs <= RS_6M_RED) {
    color = "yellow";
    reasons.push(`RS ${rs}% ≤ ${RS_6M_RED}% к IMOEX за 6 мес`);
  } else if (streak >= MARGIN_STREAK_RED) {
    color = "yellow";
    reasons.push(`маржа падает ${streak} кв. подряд`);
  } else if (rs <= RS_6M_YELLOW) {
    color = "yellow";
    reasons.push(`RS ${rs}% в жёлтой зоне (≤ ${RS_6M_YELLOW}%)`);
  } else {
    color = "green";
    reasons.push(`RS ${rs}% к IMOEX за 6 мес в норме`);
  }

  const provisional = !regulated && color !== previousColor;
  const reminder = color === "red" && input.inPortfolio !== false ? REMINDER : "";

  return { color, provisional, reasons, reminder };
}
