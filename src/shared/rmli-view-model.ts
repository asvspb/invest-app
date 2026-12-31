/**
 * @fileoverview RMLI Этап R3: чистая презентационная логика UI-панели
 * (форматирование, геометрия интервальной полосы, нейтральные словари,
 * RM-T7/RM-T19 аудит-строки) и построитель драфтов для Книги прогнозов.
 * Без DOM/Vue/SQLite: typecheck покрывает всё, что .vue проверить не может.
 */

import { addDaysIso } from "./sandbox-instrument-flows";
import {
  RMLI_BLOCKS,
  RMLI_GATE_REASONS_RU,
  type RmliBlockId,
  type RmliMacroState,
  type RmliMarketForecast,
  type RmliSignalStatus,
  type RmliTxMarketId,
} from "./rmli-model-types";
import { RMLI_DISCLAIMER_RU, type RmliHorizonDays } from "./rmli-types";

/** Метрики Книги прогнозов для RMLI (FORECAST_METRICS, src/shared/types.ts). */
export type RmliForecastMetric =
  | "rmli_imoex_tr"
  | "rmli_ofz_tr"
  | "rmli_cny_rub"
  | "rmli_xau_rub"
  | "rmli_corp_credit"
  | "rmli_export_domestic";

/** Regex-замок нейтрального тона (RM-T7/RM-T19): 0 торговых глаголов и призывов. */
export const RMLI_TONE_BANNED_RE =
  /(куп|прода|продаж|покуп|шорт|лонг|пози|сделк|инвест|рекоменд|торгуй)/i;

/** Лог-доходность → проценты; null/не-конечное → null. */
export function logReturnToPct(logVal: number | null): number | null {
  return logVal === null || !Number.isFinite(logVal) ? null : (Math.exp(logVal) - 1) * 100;
}

const MINUS_SIGN = "−";
const PCT_DIGITS = 1;
const BIPOLAR_SPAN = 100;

/** Избыточная доходность в % со знаком; "—" при null. */
export function formatExcessPct(logVal: number | null, digits = PCT_DIGITS): string {
  const pct = logReturnToPct(logVal);
  if (pct === null) return "—";
  const zeroTol = 0.5 * Math.pow(10, -digits);
  if (Math.abs(pct) < zeroTol) return `${(0).toFixed(digits)}%`;
  return `${pct > 0 ? "+" : MINUS_SIGN}${Math.abs(pct).toFixed(digits)}%`;
}

/** Вероятность → целые проценты; "—" при null. */
export function formatProbPct(p: number | null): string {
  return p === null || !Number.isFinite(p) ? "—" : `${Math.round(p * 100)}%`;
}


/** Доля для биполярной шкалы [-100..+100] в процентах [0..100]; null при null. */
export function bipolarPosition(score: number | null): number | null {
  return score === null || !Number.isFinite(score) ? null : ((score + 100) * BIPOLAR_SPAN) / (2 * BIPOLAR_SPAN);
}

/** Значение-доля (BSS, Net Ann) → "x.y%"; "—" при null. */
export function formatPctValue(v: number | null): string {
  return v === null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`;
}

/** Эффективный объём выборки → одна десятичная; "—" при null. */
export function formatEffectiveN(v: number | null): string {
  return v === null || !Number.isFinite(v) ? "—" : v.toFixed(1);
}

/** Горизонт в человекочитаемой форме: 21 → "1 мес. (21 дн.)". */
export function formatHorizonLabel(h: RmliHorizonDays): string {
  const labels: Record<RmliHorizonDays, string> = {
    21: "1 мес. (21 дн.)",
    63: "3 мес. (63 дн.)",
    126: "6 мес. (126 дн.)",
  };
  return labels[h];
}

export const RMLI_MARKET_LABELS: Readonly<Record<RmliTxMarketId, string>> = {
  imoex_tr: "Акции (MCFTR / ФДМ)",
  ofz_tr: "Гособлигации (RGBITR / ФДМ)",
  cny_rub: "Юань (CNY/RUB / ФДМ)",
  xau_rub: "Золото (XAU/RUB / ФДМ)",
  corp_credit: "Корпоративный долг к ОФЗ",
  money_market: "Денежный рынок (ФДМ)",
  export_vs_domestic: "Экспортёры vs Внутренний спрос",
};

/** Метки блоков 1-к-1 с составом RMLI_CORE10_SPECS (rmli-types.ts — канон). */
export const RMLI_BLOCK_LABELS: Readonly<Record<RmliBlockId, string>> = {
  A: "Кривая ОФЗ", // ofz_10y, ofz_slope_10y2y
  B: "Ставка и ликвидность", // rate_expect_1y, ruonia_spread
  C: "Инфляционные ожидания", // infl_expect
  D: "Валютный импульс", // cny_rub_mom
  E: "Экспорт и нефть", // fx_exporter_sales, urals_rub
  F: "Деньги и кредит", // m2x_yoy, corp_gspread
};

export const RMLI_STATUS_LABELS: Readonly<Record<RmliSignalStatus, string>> = {
  above_cash: "Выше ФДМ",
  below_cash: "Ниже ФДМ",
  abstain: "Нет сигнала (Не знаю)",
};

/** Пояснения причин «Не знаю» — единый источник с RMLI_GATE_REASONS_RU. */
export const RMLI_ABSTAIN_REASON_LABELS: Readonly<Record<string, string>> = {
  insufficient_factors: RMLI_GATE_REASONS_RU.insufficient_factors,
  insufficient_oos: RMLI_GATE_REASONS_RU.insufficient_oos,
  oos_gate_failed: RMLI_GATE_REASONS_RU.oos_gate_failed,
  prob_band: RMLI_GATE_REASONS_RU.prob_band,
  below_cost_hurdle: RMLI_GATE_REASONS_RU.below_cost_hurdle,
};

/** Все статические строки панели (AGENTS §6.6). Дисклеймер переиспользуется. */
export const RMLI_UI_TEXT = {
  overview: "Обзор рынка",
  panelTitle: "Прогноз RMLI (1–6М)",
  groupLabel: "Режим раздела рынка",
  asOfLabel: "Данные на",
  refresh: "Обновить",
  capture: "Зафиксировать в Книгу",
  repeat: "Повторить",
  loading: "Загрузка расчёта…",
  level1Title: "Макрофинансовое состояние RMLI_t",
  level2Title: "Прогнозы рынков к денежному эталону",
  diagnosticTitle: "Диагностический спред (относительный фактор)",
  coverageFormat: (a: number, b: number, c: number, d: number): string =>
    `Факторов: ${a} / ${b} · Блоков: ${c} / ${d}`,
  vintageBanner:
    "Винтажные макроряды (M2X, инФОМ, потоки экспортёров, Urals) пока не загружены — расчёт опирается " +
    "на ежедневные рыночные факторы, часть моделей переходит в статус «Нет сигнала».",
  snapshotOk: (n: number, h: string): string => `Зафиксировано прогнозов в Книгу: ${n} (горизонт ${h})`,
  snapshotAlready: "На этой неделе снимок уже зафиксирован в Книге прогнозов",
  snapshotForbidden: "Запись доступна только локально или с токеном доступа (DATA_TOKEN)",
  snapshotError: "Не удалось зафиксировать снимок — проверьте связь с сервером",
  loadError: "Не удалось загрузить прогноз — проверьте связь с сервером",
  diagnosticsBadge: "Диагностика",
  excessLabel: "Ожидаемая избыточная доходность к ФДМ",
  probLabel: "P(выше ФДМ)",
  driversLabel: "Ключевые факторы",
  oosGatePass: "OOS 2023+: пройден",
  oosGateHold: "OOS 2023+: на проверке",
  disclaimer: RMLI_DISCLAIMER_RU,
} as const;

/**
 * Плоский список строк для RM-T19. Дисклеймер исключён осознанно: его смысл —
 * прямо назвать отсутствие рекомендаций, юридическая формула, не сигнал;
 * сам дисклеймер заблокирован RM-T7 в rmli-model-types.
 */
const { disclaimer: _rmliDisclaimer, ...RMLI_UI_TEXT_AUDITED } = RMLI_UI_TEXT;

export const RMLI_UI_STRINGS_FOR_AUDIT: readonly string[] = [
  ...Object.values(RMLI_MARKET_LABELS),
  ...Object.values(RMLI_BLOCK_LABELS),
  ...Object.values(RMLI_STATUS_LABELS),
  ...Object.values(RMLI_ABSTAIN_REASON_LABELS),
  ...Object.values(RMLI_UI_TEXT_AUDITED).filter((v): v is string => typeof v === "string"),
];

const SCALE_DEFAULT_PCT = 20;
const SCALE_STEP_PCT = 5;
const HALF_SPAN = 2;

export interface RangeBarGeometry {
  leftPct: number; widthPct: number; pointPct: number; zeroPct: number;
  clippedLow: boolean; clippedHigh: boolean;
}

/** Симметричная шкала [-bound, +bound]: позиции для CSS в [0..100]. */
export function computeRangeBarGeometry(
  p10Log: number | null, pointLog: number | null, p90Log: number | null, scalePct = SCALE_DEFAULT_PCT,
): RangeBarGeometry | null {
  const p10 = logReturnToPct(p10Log);
  const point = logReturnToPct(pointLog);
  const p90 = logReturnToPct(p90Log);
  if (p10 === null || point === null || p90 === null) return null;
  const maxAbs = Math.max(Math.abs(p10), Math.abs(point), Math.abs(p90));
  const bound = Math.max(scalePct, Math.ceil(maxAbs / SCALE_STEP_PCT) * SCALE_STEP_PCT);
  const toPos = (v: number): number => ((v + bound) * 100) / (HALF_SPAN * bound);
  return {
    leftPct: toPos(p10),
    widthPct: toPos(p90) - toPos(p10),
    pointPct: toPos(point),
    zeroPct: 50,
    clippedLow: p10 < -bound,
    clippedHigh: p90 > bound,
  };
}

/** Календарный сдвиг target_date: торговый горизонт → +N календарных дней. */
const HORIZON_CAL_DAYS: Record<RmliHorizonDays, number> = { 21: 30, 63: 91, 126: 182 };

const NOTES_MAX_LEN = 200;
const ROUND_4DP = 10_000;
const NOTES_FMT_DIGITS = 2;

function marketToMetric(market: RmliTxMarketId): RmliForecastMetric {
  return (market === "export_vs_domestic" ? "rmli_export_domestic" : `rmli_${market}`) as RmliForecastMetric;
}

function round4(v: number): number {
  return Math.round(v * ROUND_4DP) / ROUND_4DP;
}

function fmtNotes(v: number | null): string {
  return v === null ? "—" : (logReturnToPct(v) ?? 0).toFixed(NOTES_FMT_DIGITS) + "%";
}

/** status → (direction, probability): below_cash инвертирует вероятность для Brier. */
function directionOf(forecast: RmliMarketForecast): { direction: "up" | "down" | null; probability: number | null } {
  if (forecast.status === "above_cash" && forecast.probAboveCash !== null) {
    return { direction: "up", probability: round4(forecast.probAboveCash) };
  }
  if (forecast.status === "below_cash" && forecast.probAboveCash !== null) {
    return { direction: "down", probability: round4(1 - forecast.probAboveCash) };
  }
  return { direction: null, probability: null };
}

function buildNotes(forecast: RmliMarketForecast, gate: string): string {
  const notes = `RMLI модель=${forecast.market}; status=${forecast.status}; `
    + `P10=${fmtNotes(forecast.p10ExcessLog)}; P90=${fmtNotes(forecast.p90ExcessLog)}; gate=${gate}`;
  return notes.slice(0, NOTES_MAX_LEN);
}

export interface RmliDraftContext {
  /** Срез payload прогноза: дата среза и готовые прогнозы по горизонтам. */
  payload: { asOf: string; horizons: Record<RmliHorizonDays, RmliMarketForecast[]> };
  horizon: RmliHorizonDays;
  /** Уровни относительного богатства R_m(asOf); ключи — идентификаторы рынков. */
  baselines: Partial<Record<RmliTxMarketId, number>>;
  madeAtIso: string;
}

export interface RmliForecastDraft {
  metric: RmliForecastMetric;
  source: "rmli_v1";
  author: string;
  target_date: string;
  predicted_value: number;
  direction: "up" | "down" | null;
  probability: number | null;
  made_at: string;
  horizon_days: number;
  notes: string;
}

/**
 * Драфты по одному горизонту. Инвариант знака: actual > baseline ⇔ y > 0,
 * т.к. predicted_value = baseline · exp(pointExcessLog); money_market и рынки
 * без baseline/точки пропускаются; abstain пишется с direction/probability = null.
 */
export function buildRmliForecastDrafts(ctx: RmliDraftContext): RmliForecastDraft[] {
  const forecasts = ctx.payload.horizons[ctx.horizon] ?? [];
  const drafts: RmliForecastDraft[] = [];
  for (const forecast of forecasts) {
    if (forecast.market === "money_market") continue;
    const baseline = ctx.baselines[forecast.market];
    if (forecast.pointExcessLog === null || baseline === undefined
      || !Number.isFinite(baseline) || baseline <= 0) continue;
    const { direction, probability } = directionOf(forecast);
    drafts.push({
      metric: marketToMetric(forecast.market),
      source: "rmli_v1",
      author: `rmli:h${ctx.horizon}`,
      target_date: addDaysIso(ctx.payload.asOf, HORIZON_CAL_DAYS[ctx.horizon]),
      predicted_value: round4(baseline * Math.exp(forecast.pointExcessLog)),
      direction,
      probability,
      made_at: ctx.madeAtIso,
      horizon_days: ctx.horizon,
      notes: buildNotes(forecast, forecast.oosPost2022.gatePassed ? "pass" : "hold"),
    });
  }
  return drafts;
}

/** Для UI: плоский список блоков A–F с метками и z-оценками. */
export function blockTiles(macroState: RmliMacroState): Array<{ id: RmliBlockId; label: string; z: number | null }> {
  return RMLI_BLOCKS.map((id) => ({ id, label: RMLI_BLOCK_LABELS[id], z: macroState.blocks[id] ?? null }));
}
