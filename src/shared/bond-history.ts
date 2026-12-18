/**
 * @fileoverview Чистое ядро «Динамика тела облигации с момента выпуска»:
 * типы контракта, подписи UI и парсинг страницы MOEX ISS /history/.
 * Серии/сводка — в bond-history-series.ts (ре-экспорт ниже для одного импорта).
 */

import { parseIsoDate } from "./bond-dates";
import {
  DEFAULT_FACE_UNIT,
  DEFAULT_FACE_VALUE,
  isValidYtm,
  normalizeFaceUnit,
  TRADING_SESSION_MAIN,
} from "./bond-history-series";

export type BondHistoryUnit = "pct" | "currency" | "rub";
export type BondHistoryChartType = "candles" | "line";
export type BondHistoryRange = "all" | "3y" | "1y" | "6m";

export interface BondHistoryPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  faceValue: number;
  faceUnit: string;
  ytm: number | null;
  volume: number | null;
  valueRub: number | null;
  /** Курс ЦБ валюты номинала к рублю на дату (только для валютных бумаг). */
  fxRate?: number | null;
}

export interface BondHistoryResponse {
  secid: string;
  boardId: string;
  faceUnit: string;
  points: BondHistoryPoint[];
  cached: boolean;
  stale: boolean;
  truncated?: boolean;
}

export interface BondHistorySummary {
  firstDate: string;
  lastDate: string;
  tradingDays: number;
  startPrice: number;
  lastPrice: number;
  changeAbs: number;
  changePct: number;
  minPrice: number;
  minDate: string;
  maxPrice: number;
  maxDate: string;
  distanceFromParPp: number;
  firstFaceValue: number;
  lastFaceValue: number;
  faceValueChanged: boolean;
  lastYtm: number | null;
  hasYtm: boolean;
  ytmCoveragePct: number;
  currencyLabel: string;
  isFx: boolean;
  hasRubFx: boolean;
  lastFxRate: number | null;
}

export const BOND_HISTORY_UI_TEXT = {
  TITLE: "Динамика тела с выпуска",
  CHART_CANDLES: "Свечи",
  CHART_LINE: "Линия",
  UNIT_PCT: "% от номинала",
  UNIT_CURRENCY: "в валюте номинала",
  UNIT_RUB: "₽ (ЦБ)",
  UNIT_RUB_DISABLED_TITLE: "Нет курсов ЦБ за период",
  LEGEND_CBR: "ЦБ",
  LEGEND_NOMINAL: "Номинал",
  YTM: "YTM",
  YTM_DISABLED: "Нет данных YTM за период",
  RANGE_ALL: "С выпуска",
  RANGE_3Y: "3Г",
  RANGE_1Y: "1Г",
  RANGE_6M: "6М",
  REFRESH: "Обновить",
  COLLAPSE: "Свернуть",
  EXPAND: "Развернуть",
  KPI_START: "С выпуска",
  KPI_MIN: "Минимум",
  KPI_MAX: "Максимум",
  KPI_PAR: "К номиналу",
  KPI_PAR_RANGE: "Номинал",
  KPI_YTM: "YTM (EOD)",
  PAR_LINE: "100 % номинала",
  EMPTY: "Нет истории торгов по этой бумаге",
  LOADING: "Загрузка истории…",
  STALE: "Данные из кеша (MOEX недоступен)",
  CACHED: "Кеш",
  FACE_UNIT_PREFIX: "Валюта номинала:",
  ROWS: "дней",
} as const;

/** Серии и сводка — единая точка входа для потребителей контракта. */
export {
  PERCENT_PAR, DEFAULT_FACE_VALUE, DEFAULT_FACE_UNIT, FACE_CHANGE_EPS,
  formatFaceUnit, normalizeFaceUnit, isValidYtm,
  toBondPriceSeries, toBondYtmSeries, toBondParSeries,
  computeBondHistorySummary, computeRangeFromDate,
  type BondPriceCandle, type BondLinePoint, type BondWhitespacePoint, type BondPriceLinePoint, type BondYtmPoint,
} from "./bond-history-series";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const positive = (v: unknown): number | null => {
  const n = numOrNull(v);
  return n !== null && n > 0 ? n : null;
};

interface HistoryTable { columns: string[]; data: unknown[][] }

function readHistoryTable(raw: unknown): HistoryTable | null {
  if (!isRecord(raw) || !isRecord(raw.history)) return null;
  const table = raw.history;
  if (!Array.isArray(table.columns) || !Array.isArray(table.data)) return null;
  const columns = table.columns.filter((c): c is string => typeof c === "string");
  const data: unknown[][] = [];
  for (const row of table.data) if (Array.isArray(row)) data.push(row);
  return { columns, data };
}

function cols(row: unknown[], columns: string[], key: string): unknown {
  const idx = columns.indexOf(key);
  return idx >= 0 && idx < row.length ? row[idx] : null;
}

function pickPrice(row: unknown[], columns: string[]): number | null {
  for (const key of ["CLOSE", "LEGALCLOSEPRICE", "WAPRICE"]) {
    const value = positive(cols(row, columns, key));
    if (value !== null) return value;
  }
  return null;
}

/** Пропуск пре-маркетинговых сессий (TRADINGSESSION задан и не 3). */
function isMainSession(row: unknown[], columns: string[]): boolean {
  const idx = columns.indexOf("TRADINGSESSION");
  if (idx < 0) return true;
  const value = numOrNull(row[idx]);
  return value === null || value === TRADING_SESSION_MAIN;
}

/**
 * Разбор одной страницы /history/. `rawRowCount` — исходное число строк
 * (сервер останавливает пагинацию по нему, < 100 = конец).
 */
export function parseBondHistoryPage(
  raw: unknown,
  carryFaceValue = DEFAULT_FACE_VALUE,
  carryFaceUnit = DEFAULT_FACE_UNIT,
): { points: BondHistoryPoint[]; rawRowCount: number } {
  const table = readHistoryTable(raw);
  if (!table) return { points: [], rawRowCount: 0 };
  const points: BondHistoryPoint[] = [];
  let prevFaceValue = carryFaceValue;
  let prevFaceUnit = normalizeFaceUnit(carryFaceUnit);
  for (const row of table.data) {
    if (!isMainSession(row, table.columns)) continue;
    const date = cols(row, table.columns, "TRADEDATE");
    if (typeof date !== "string" || parseIsoDate(date) === null) continue;
    const close = pickPrice(row, table.columns);
    if (close === null) continue;
    const openRaw = positive(cols(row, table.columns, "OPEN"));
    const highRaw = positive(cols(row, table.columns, "HIGH"));
    const lowRaw = positive(cols(row, table.columns, "LOW"));
    const flat = openRaw === null || highRaw === null || lowRaw === null;
    const open = flat ? close : openRaw;
    const high = flat ? close : Math.max(highRaw, lowRaw, open, close);
    const low = flat ? close : Math.min(highRaw, lowRaw, open, close);
    const faceValue = positive(cols(row, table.columns, "FACEVALUE")) ?? prevFaceValue;
    const faceUnitRaw = cols(row, table.columns, "FACEUNIT");
    const faceUnit = typeof faceUnitRaw === "string" && faceUnitRaw.trim() !== ""
      ? normalizeFaceUnit(faceUnitRaw) : prevFaceUnit;
    prevFaceValue = faceValue;
    prevFaceUnit = faceUnit;
    const volume = numOrNull(cols(row, table.columns, "VOLUME"));
    points.push({
      date, open, high, low, close, faceValue, faceUnit,
      ytm: isValidYtm(cols(row, table.columns, "YIELDCLOSE")),
      volume: volume !== null && volume >= 0 ? Math.round(volume) : null,
      valueRub: positive(cols(row, table.columns, "VALUE")),
    });
  }
  return { points, rawRowCount: table.data.length };
}
