/**
 * @fileoverview GLI Этап G3: чистая view-model панели мониторинга золота —
 * форматирование (`$`, `%`), детектор согласованности/конфликта 3 контуров
 * и генератор драфта для Книги прогнозов (`source="gli_v1"`), точно
 * согласованный с `scoreForecast` (server/score.ts). Без DOM/HTTP.
 * docs/ai/spec-gli-stage3.md §2.2. Форматтеры переиспользуются из rmli-view-model.
 */

import { addDaysIso } from "./sandbox-instrument-flows";
import {
  bipolarPosition,
  computeRangeBarGeometry,
  formatExcessPct,
  formatPctValue,
  formatProbPct,
  logReturnToPct,
} from "./rmli-view-model";
import type { GliHorizonDays } from "./gli-types";
import {
  GLI_STATUS_LABELS_RU,
  GLI_VOL_REGIME_LABELS_RU,
  type GliForecastPayload,
} from "./gli-model-types";
import { GLI_HURDLE_CHANNEL_NAMES_RU } from "./gli-rub-bridge";

export { GLI_STATUS_LABELS_RU, GLI_VOL_REGIME_LABELS_RU };

export {
  bipolarPosition,
  computeRangeBarGeometry,
  formatExcessPct,
  formatPctValue,
  formatProbPct,
  logReturnToPct,
};

const ROUND_2 = 100;
const ROUND_4 = 10_000;
const NOTES_MAX_LEN = 200;

/** Цена закрытия XAU/USD: "—" при null, иначе "3 596.7 $" (или целый "$"). */
export function formatUsdPrice(usd: number | null): string {
  if (usd === null || !Number.isFinite(usd)) return "—";
  const rounded = Math.round(usd * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${text.replace(/\B(?=(\d{3})+(?!\d))/g, " ")} $`;
}

const HORIZON_LABELS: Record<GliHorizonDays, string> = {
  1: "1 дн.",
  5: "5 дн. (1 нед.)",
  20: "20 дн. (1 мес.)",
  63: "63 дн. (1 кв.)",
};

export function formatGliHorizonLabel(h: GliHorizonDays): string {
  return HORIZON_LABELS[h];
}

export type GliContourAlignmentKind = "conflict" | "aligned" | "single" | "abstain";

export interface GliContourAlignment { kind: GliContourAlignmentKind; textRu: string }

/** Детектор согласованности/конфликта 3 контуров (§2.2.2). */
export function describeGliContourAlignment(contours: {
  market_short: { status: string };
  intermarket_mid: { status: string };
  macro_long: { status: string };
}): GliContourAlignment {
  const statuses = [contours.market_short.status, contours.intermarket_mid.status, contours.macro_long.status];
  const active = statuses.filter((s) => s !== "neutral_abstain");
  if (active.length === 0) {
    return { kind: "abstain", textRu: GLI_ALIGNMENT_TEXTS_RU[3]! };
  }
  const up = active.filter((s) => s === "above_baseline").length;
  const down = active.filter((s) => s === "below_baseline").length;
  if (up > 0 && down > 0) {
    return { kind: "conflict", textRu: GLI_ALIGNMENT_TEXTS_RU[0]! };
  }
  if (active.length >= 2) {
    return { kind: "aligned", textRu: GLI_ALIGNMENT_TEXTS_RU[1]! };
  }
  return { kind: "single", textRu: GLI_ALIGNMENT_TEXTS_RU[2]! };
}

export const GLI_ABSTAIN_REASON_LABELS_RU: Record<string, string> = {
  no_admitted_exogenous: "Нет допущенных факторов",
  insufficient_features: "Недостаточно признаков",
  insufficient_oos: "Мало OOS-наблюдений",
  oos_gate_failed: "Не пройден OOS-гейт",
  prob_band: "Нейтральная полоса вероятности",
  below_cost_hurdle: "Ход не окупает издержки",
};

export const GLI_CHANNEL_LABELS_RU: Record<string, string> = {
  exchange: "Биржа 0.1%",
  fund: "БПИФ 1.0%",
  oms: "ОМС 1.5%",
  bars: "Слитки 6.0%",
};

export const GLI_UI_TEXT = {
  panelTitle: "Мониторинг золота GLI (XAU/USD)",
  refresh: "Обновить",
  snapshot: "Зафиксировать в Книгу",
  snapshotBusy: "Фиксация…",
  disclaimer: "Статистическая витрина связей рядов: описывает исторические зависимости без оценок активов и без прогноза цены конкретного инструмента.",
  notSynced: "Винтажи FRED/CFTC не синхронизированы: часть факторов недоступна, статусы консервативны.",
  oosTitle: "OOS-аудит post-2022",
  bookTitle: "Аудит в Книге прогнозов: GLI v1 vs Polymarket / WGC",
  groupLabel: "Режим раздела драгметаллов",
  horizonGroupLabel: "Горизонт прогноза",
  contoursTitle: "Индекс GLI и контуры",
  sovereignTitle: "Суверенная премия золота",
  horizonTitlePrefix: "Горизонт",
  driversEmpty: "Драйверы недоступны",
  channelYes: "покрывает",
  channelNo: "нет",
  bipolarMin: "−100", bipolarMid: "0", bipolarMax: "+100",
  loading: "Загрузка…",
  snapshotOk: "Прогноз зафиксирован в Книге прогнозов",
  snapshotNoop: "На этой неделе прогноз уже зафиксирован",
  snapshotAuth: "Требуется вход для записи (токен/сессия отсутствуют)",
  statusAbove: "Выше базы",
  statusBelow: "Ниже базы",
  statusNeutral: "Нейтрально",
  bookEmpty: "Записей о золоте в Книге пока нет",
  metalsCalcSegment: "Калькулятор и каналы",
  metalsGliSegment: "Мониторинг GLI (XAU/USD)",
} as const;

/** Заголовки таблицы контуров (SSOT, tone-аудит GL-T29). */
export const GLI_CONTOUR_TABLE_HEADERS_RU: readonly string[] = ["Контур", "Статус", "Факторы", "DM t", "BSS", "Гейт"];

/** Названия 6 субиндексов (SSOT). */
export const GLI_SUBINDEX_TITLES_RU: Record<string, string> = {
  dollar_pressure: "Доллар", real_yield_pressure: "Реальные ставки", liquidity_pulse: "Ликвидность",
  risk_vol_regime: "Риск/вол.", physical_sovereign: "Физспрос", positioning_cot: "COT",
};

/** Тексты моста XAU/USD → XAU/RUB и полосы барьеров (Этап G4). */
export const GLI_RUB_BRIDGE_TEXT = {
  title: "Мост XAU/USD → XAU/RUB (производная от FX)",
  spotLabel: "Спот XAU/RUB", spotXauLabel: "Паритет XAU/USD × USD/RUB", spotCbrLabel: "Ориентир ЦБ",
  moveLabel: "Ожидаемый ход в рублях", projectedLabel: "Проекция ₽/г",
  rangeLabel: "Интервал P10…P90, ₽/г", fxModeLabel: "Режим FX",
  fxMode: {
    short_horizon_neutral: "Короткий горизонт: FX без вклада", rmli_cny_rub_proxy: "RMLI CNY/RUB (прокси)",
    rmli_cold_neutral: "RMLI холодный кэш: FX без вклада", rmli_abstain_neutral: "RMLI воздержался: FX без вклада",
  } as Record<string, string>,
  rmliButton: "Подтянуть FX из RMLI", rmliBusy: "Загрузка FX из RMLI…",
  hurdleColChannel: "Канал", hurdleColBreakEven: "Безубыток", hurdleColMargin: "Запас", hurdleColStatus: "Статус",
  hurdleStatus: {
    covers: "Покрывает", below_hurdle: "Ниже порога", downside: "Ожидается снижение", missing: "Нет данных",
  } as Record<string, string>,
  noData: "—", error: "Мост XAU/RUB недоступен", openGli: "Открыть GLI",
  disclaimer: "Рублёвая оценка — производная от XAU/USD и валютного курса; статистическая витрина без оценок активов.",
  hurdleBarLoading: "Полоса барьеров GLI: загрузка…", hurdleBarFallback: "Полоса барьеров GLI недоступна",
  hurdleBarCovers: "каналов покрывают ход", hurdleBarDownside: "ожидается снижение — каналы работают только на росте",
  hurdleBarAbstain: "воздержание — барьеры не оценены",
} as const;

/** Тексты компактного бейджа GLI в панели «Сигналы» «Графика» (Этап G4). */
export const GLI_CHART_BADGE_TEXT = {
  title: "GLI (XAU/USD)", loading: "Загрузка GLI…", unavailable: "GLI недоступен",
  open: "Открыть GLI", median20: "медиана 20 дн.", scoreLabel: "GLI_t",
  mode: {
    aligned: "Контуры согласованы", conflict: "Контуры разнонаправлены",
    single: "Осторожный режим (1 контур)", abstain: "Все контуры в нейтральной зоне",
  } as Record<string, string>,
} as const;

const GLI_ALIGNMENT_TEXTS_RU: ReadonlyArray<string> = [
  "Расхождение контуров: долгосрочный и краткосрочный горизонты направлены разнонаправленно",
  "Согласованный режим активных контуров",
  "Активен 1 из 3 контуров; остальные контуры в нейтральном режиме («Не знаю»)",
  "Все 3 контура в нейтральном режиме («Не знаю»)",
];

/** Рекурсивный сбор строк из словаря/объекта для tone-аудита. */
function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") { out.push(value); return; }
  if (value !== null && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) collectStrings(v, out);
  }
}

/** Плоский массив строк витрины G3/G4 для regex-аудита тона (GL-T21, GL-T29). */
export const GLI_G3_UI_STRINGS_FOR_AUDIT: readonly string[] = (() => {
  const out: string[] = [];
  collectStrings([
    GLI_ABSTAIN_REASON_LABELS_RU, GLI_CHANNEL_LABELS_RU, GLI_STATUS_LABELS_RU,
    GLI_VOL_REGIME_LABELS_RU, GLI_SUBINDEX_TITLES_RU, GLI_CONTOUR_TABLE_HEADERS_RU,
    GLI_UI_TEXT, GLI_ALIGNMENT_TEXTS_RU, GLI_RUB_BRIDGE_TEXT, GLI_CHART_BADGE_TEXT,
    GLI_HURDLE_CHANNEL_NAMES_RU,
  ], out);
  return out;
})();

export interface GliSnapshotNote { kind: "ok" | "info" | "err"; text: string }

export interface GliSnapshotResult {
  asOf: string | null;
  horizonDays: number;
  observationsUpserted: number;
  created: boolean;
  targetDate: string | null;
  reason?: string;
}

export interface GliBookAuditPayload {
  asOf: string;
  summaries: Array<{ source: string; totalCount: number; evaluatedCount: number; mae: number | null;
    meanBias: number | null; directionHitPct: number | null; directionSample: number;
    avgBrier: number | null; brierSample: number }>;
  polymarketGold: Array<{ author: string; targetDate: string; probability: number | null; notes: string | null }>;
  gliRecent: Array<{ author: string; targetDate: string; predictedValue: number; direction: string | null; probability: number | null }>;
}

export interface GliDraftForecast {
  metric: "xauusd";
  source: "gli_v1";
  author: string;
  targetDate: string;
  predictedValue: number;
  direction: "up" | "down" | null;
  probability: number | null;
  madeAtIso: string;
  horizonDays: GliHorizonDays;
  notes: string;
}

const HORIZON_CAL_DAYS: Record<GliHorizonDays, number> = { 1: 1, 5: 7, 20: 28, 63: 91 };

const round = (v: number, factor: number): number => Math.round(v * factor) / factor;

/**
 * Драфт прогноза золота для Книги: полярность Brier согласована со
 * scoreForecast — при below_baseline в probability пишется 1 − probUp
 * (вероятность предсказанного направления down), иначе Brier штрафовал бы
 * верный прогноз снижения. neutral_abstain → direction/probability null.
 */
export function buildGliForecastDraft(params: {
  payload: GliForecastPayload;
  horizon?: GliHorizonDays;
  madeAtIso?: string;
}): GliDraftForecast | null {
  const horizon = params.horizon ?? 20;
  const { payload } = params;
  const hz = payload.horizons[horizon];
  if (payload.asOf === null || payload.lastCloseUsd === null || !(payload.lastCloseUsd > 0) || hz === undefined) {
    return null;
  }
  if (hz.pointLog === null) return null;
  const madeAtIso = params.madeAtIso ?? new Date().toISOString();
  const targetDate = addDaysIso(payload.asOf, HORIZON_CAL_DAYS[horizon]);
  const direction: "up" | "down" | null =
    hz.status === "above_baseline" ? "up" : hz.status === "below_baseline" ? "down" : null;
  const probability = direction === null || hz.probUp === null || !Number.isFinite(hz.probUp)
    ? null
    : direction === "up" ? round(hz.probUp, ROUND_4) : round(1 - hz.probUp, ROUND_4);
  const notesBase =
    `GLI=${payload.ensemble.gliScore ?? "null"}; status=${hz.status}; ` +
    `vol=${Math.round(hz.volatility.annualVolForecast * 100)}%; gate=${hz.oosPost2022.gatePassed ? "pass" : "hold"}`;
  return {
    metric: "xauusd",
    source: "gli_v1",
    author: `gli:h${horizon}`,
    targetDate,
    predictedValue: round(payload.lastCloseUsd * Math.exp(hz.pointLog), ROUND_2),
    direction,
    probability,
    madeAtIso,
    horizonDays: horizon,
    notes: notesBase.slice(0, NOTES_MAX_LEN),
  };
}
