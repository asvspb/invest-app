/**
 * @fileoverview Контракты секторного светофора (вынесены из types.ts — потолок 300 строк).
 */

import type { SectorProSignal } from "./sector-signals";
import type { LegislativeHorizonItem } from "./legislation-types";

export interface SectorSeriesPoint {
  date: string;
  value: number;
}

export interface SectorRow {
  id: number;
  sector: string;
  week: string;
  index_value: number;
  imoex_value: number;
  rs_6m: number | null;
  margin_trend: "up" | "down" | "flat" | null;
  margin_streak: number | null;
  regulatory_flag: number;
  regulatory_note: string | null;
  /** id последнего события сектора (только в ответе traffic-light). */
  event_id?: number | null;
}

export type TrafficLight = "red" | "yellow" | "green";

export interface SectorSignal {
  color: TrafficLight;
  provisional: boolean;
  reasons: string[];
  reminder: string;
}

/** Одна строка ответа GET /api/sector/traffic-light. */
export interface SectorSnapshot {
  sector: string;
  ticker: string;
  inPortfolio: boolean;
  /** null = сектор ещё не попал в SQLite (короткая история/сбой ISS). */
  row: SectorRow | null;
  signal: SectorSignal;
  /** Накопленная история сектора в днях (для провизорной причины). */
  coverageDays?: number | null;
  /** Pro-слой «Графика» (вердикт, баланс, Supertrend) — null при < 20 барах. */
  proSignal?: SectorProSignal | null;
  /** Горизонт законопроектов сектора (ТЗ spec-legislative-watch) — [] при пустой таблице. */
  legislativeHorizon?: LegislativeHorizonItem[];
}

export type { SectorProSignal };
