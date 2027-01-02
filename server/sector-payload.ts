/**
 * @fileoverview Сборка payload светофора: строки секторов + Pro-сигналы (ТЗ sector-light-upgrade)
 * + горизонт законопроектов и legislative pre-red (ТЗ spec-legislative-watch §4).
 */

import { getDb } from "./db";
import { SECTOR_WATCHLIST, computeRs6m, trafficLight } from "../src/shared/sector-rules";
import { IMOEX_TICKER, getSeries } from "./sector-data";
import { getSectorProSignal } from "./sector-candles";
import { activeLegislationRows } from "./legislation-store";
import { mapLegislationToImpact } from "../src/shared/legislation-rules";
import type { LegislativeHorizonItem, LegislativeRow } from "../src/shared/legislation-types";
import type { SectorRow, SectorSignal, SectorSnapshot } from "../src/shared/types";

export const latest = (sector: string): SectorRow | undefined =>
  getDb()
    .prepare(
      `SELECT si.*,
              (SELECT e.id FROM sector_events e WHERE e.sector = si.sector
               ORDER BY e.id DESC LIMIT 1) AS event_id
       FROM sector_indicators si WHERE si.sector = ? ORDER BY si.week DESC LIMIT 1`,
    )
    .get(sector) as SectorRow | undefined;

function previousRow(sector: string, week: string): SectorRow | undefined {
  return getDb()
    .prepare("SELECT * FROM sector_indicators WHERE sector = ? AND week < ? ORDER BY week DESC LIMIT 1")
    .get(sector, week) as SectorRow | undefined;
}

function colorOf(row: SectorRow): SectorSignal["color"] {
  return trafficLight({ row, previousColor: null }).color;
}

/** Накопленная история сектора в днях (для провизорной причины «мало данных»). */
export function coverageFor(ticker: string): number | null {
  const rs = computeRs6m(getSeries(ticker), getSeries(IMOEX_TICKER));
  return rs.coverageDays > 0 ? rs.coverageDays : null;
}

/** Компактная карточка горизонта для UI светофора (ТЗ §4.2). */
const horizonItem = (row: LegislativeRow): LegislativeHorizonItem => ({
  id: row.id,
  code: row.code,
  title: row.title,
  stage: row.stage,
  probability: row.probability,
  effective_date: row.effective_date,
  date_unconfirmed: row.date_unconfirmed,
  source_url: row.source_url,
});

type PreRedMap = Map<string, { title: string; stage: string }>;

/** Pre-red флаг для каждого сектора (P1-1: перебираем ВСЕ sectorFlags строки —
 * при impact_sectors="metals,finance" оба сектора получают флаг). */
export function legislationPreRedMap(db = getDb()): PreRedMap {
  const map: PreRedMap = new Map();
  for (const row of activeLegislationRows(db)) {
    for (const flag of mapLegislationToImpact(row).sectorFlags) {
      if (!map.has(flag.sector)) {
        map.set(flag.sector, { title: row.title, stage: row.stage });
      }
    }
  }
  return map;
}

/** Горизонт по секторам: секторы без записей получают [] (пустая таблица не роняет payload). */
export function legislationHorizonMap(db = getDb()): Map<string, LegislativeHorizonItem[]> {
  const map = new Map<string, LegislativeHorizonItem[]>();
  for (const sector of SECTOR_WATCHLIST) map.set(sector.key, []);
  for (const row of activeLegislationRows(db)) {
    const sectors = row.impact_sectors?.split(",").map((s) => s.trim()) ?? [];
    for (const sector of sectors) {
      const list = map.get(sector);
      if (list) list.push(horizonItem(row));
    }
  }
  return map;
}

function signalFor(
  row: SectorRow,
  coverageDays: number | null,
  preRed: PreRedMap,
): SectorSignal {
  const prev = previousRow(row.sector, row.week);
  const sector = SECTOR_WATCHLIST.find((s) => s.key === row.sector);
  return trafficLight({
    row,
    previousColor: prev ? colorOf(prev) : null,
    inPortfolio: sector?.inPortfolio ?? false,
    coverageDays,
    legislativePreRed: preRed.get(row.sector) ?? null,
  });
}

/** Все секторы листа: строка + базовый светофор + Pro-сигнал + горизонт законов. */
export function buildTrafficLightPayload(week: string): SectorSnapshot[] {
  const rows = getDb()
    .prepare(
      `SELECT si.*,
              (SELECT e.id FROM sector_events e WHERE e.sector = si.sector
               ORDER BY e.id DESC LIMIT 1) AS event_id
       FROM sector_indicators si WHERE si.week = ? ORDER BY si.sector`,
    )
    .all(week) as SectorRow[];
  const horizon = legislationHorizonMap();
  const preRed = legislationPreRedMap();
  return SECTOR_WATCHLIST.map((sector) => {
    const row = rows.find((r) => r.sector === sector.key) ?? latest(sector.key);
    const coverageDays = coverageFor(sector.moexTicker);
    const proSignal = getSectorProSignal(sector.moexTicker);
    if (!row) {
      return {
        sector: sector.key,
        ticker: sector.moexTicker,
        inPortfolio: sector.inPortfolio,
        row: null,
        coverageDays,
        signal: trafficLight({
          row: { rs_6m: null, margin_streak: 0, regulatory_flag: 0 },
          previousColor: null,
          inPortfolio: sector.inPortfolio,
          coverageDays,
          legislativePreRed: preRed.get(sector.key) ?? null,
        }),
        proSignal,
        legislativeHorizon: horizon.get(sector.key) ?? [],
      };
    }
    return {
      sector: sector.key,
      ticker: sector.moexTicker,
      inPortfolio: sector.inPortfolio,
      row,
      coverageDays,
      signal: signalFor(row, coverageDays, preRed),
      proSignal,
      legislativeHorizon: horizon.get(sector.key) ?? [],
    };
  });
}
