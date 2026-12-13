/**
 * @fileoverview Сборка payload светофора: строки секторов + Pro-сигналы (ТЗ sector-light-upgrade).
 */

import { getDb } from "./db";
import { SECTOR_WATCHLIST, computeRs6m, trafficLight } from "../src/shared/sector-rules";
import { IMOEX_TICKER, getSeries } from "./sector-data";
import { getSectorProSignal } from "./sector-candles";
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

function signalFor(row: SectorRow, coverageDays: number | null): SectorSignal {
  const prev = previousRow(row.sector, row.week);
  const sector = SECTOR_WATCHLIST.find((s) => s.key === row.sector);
  return trafficLight({
    row,
    previousColor: prev ? colorOf(prev) : null,
    inPortfolio: sector?.inPortfolio ?? false,
    coverageDays,
  });
}

/** Все секторы листа: строка + базовый светофор + Pro-сигнал. Сектора без строки в БД не теряются. */
export function buildTrafficLightPayload(week: string): SectorSnapshot[] {
  const rows = getDb()
    .prepare(
      `SELECT si.*,
              (SELECT e.id FROM sector_events e WHERE e.sector = si.sector
               ORDER BY e.id DESC LIMIT 1) AS event_id
       FROM sector_indicators si WHERE si.week = ? ORDER BY si.sector`,
    )
    .all(week) as SectorRow[];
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
        }),
        proSignal,
      };
    }
    return {
      sector: sector.key,
      ticker: sector.moexTicker,
      inPortfolio: sector.inPortfolio,
      row,
      coverageDays,
      signal: signalFor(row, coverageDays),
      proSignal,
    };
  });
}
