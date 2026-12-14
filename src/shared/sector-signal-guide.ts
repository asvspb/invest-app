/** Чистая сборка текстов подсказки светофора секторов: ветки здесь, .vue только рендерит. */

import type { SectorSnapshot, TrafficLight } from "./types";
import {
  MIN_COVERAGE_DAYS, MARGIN_STREAK_RED, RS_6M_RED, RS_6M_YELLOW,
  SECTOR_LABELS_RU, type SectorKey,
} from "./sector-rules";

export type SignalLevel = 1 | 2 | 3;

export const SIGNAL_LEVEL_LABELS: Record<TrafficLight, string> = {
  green: "Норма", yellow: "Внимание", red: "Тревога",
};

export function signalLevelOf(color: TrafficLight): SignalLevel {
  return color === "green" ? 3 : color === "yellow" ? 2 : 1;
}

export interface SectorSignalLegendItem {
  color: TrafficLight; level: SignalLevel; title: string;
  condition: string; shortAction: string;
}

/** Пороги из констант sector-rules.ts — расхождение текста с математикой невозможно. */
export const SECTOR_SIGNAL_LEGEND: SectorSignalLegendItem[] = [
  {
    color: "green", level: 3, title: "Норма (3/3)",
    condition: `RS 6м > ${RS_6M_YELLOW} % и маржа не падает ${MARGIN_STREAK_RED}+ кв. подряд`, shortAction: "Плановые доли без изменений.",
  },
  {
    color: "yellow", level: 2, title: "Внимание (2/3)",
    condition: `RS 6м ≤ ${RS_6M_YELLOW} % или маржа падает ${MARGIN_STREAK_RED}+ кв. подряд`, shortAction: "Новые докупки на паузу, контроль маржи.",
  },
  {
    color: "red", level: 1, title: "Тревога (1/3)",
    condition: `RS 6м ≤ ${RS_6M_RED} % и маржа падает ${MARGIN_STREAK_RED}+ кв. подряд (или регуляторный флаг)`,
    shortAction: "Новые покупки запрещены, решение фиксируется.",
  },
];

export interface SectorSignalGuide {
  sector: string; sectorName: string; ticker: string;
  inPortfolio: boolean; roleLabel: string;
  color: TrafficLight; level: SignalLevel; provisional: boolean; isShortHistory: boolean;
  title: string; summary: string;
  reasons: string[]; facts: string[];
  provisionalNote: string | null; reminder: string; actions: string[];
}

/** Матрица действий: уровень × роль (+ технический жёлтый и регуляторный флаг). */
const ACTION_MATRIX: Record<TrafficLight, { portfolio: string[]; candidate: string[] }> = {
  green: {
    portfolio: ["Держать долю по плану; плановые докупки при ребалансировке разрешены."],
    candidate: ["Сектор в норме — допустим к рассмотрению на вход.", "Точку входа проверить по «Графику» и «Рейтингу»."],
  },
  yellow: {
    portfolio: ["Без панических продаж; новые докупки — на паузу.", "Проверить квартальные отчёты и обновить маржу сектора."],
    candidate: [`Не входить: ждать возврата RS 6м > ${RS_6M_YELLOW} % и стабилизации маржи.`],
  },
  red: {
    portfolio: [
      "Новые покупки запрещены.",
      "Зафиксировать решение в Прогнозной книге (source='sector-monitor') до следующего пересмотра портфеля.",
      "Оценить перекладку доли в зелёный сектор или защитный класс (ОФЗ / LQDT).",
    ],
    candidate: ["Исключить из кандидатов на покупку до снятия причины и возврата в зелёный."],
  },
};

const SHORT_HISTORY_ACTIONS = [
  `Технический жёлтый: идёт накопление истории до ${MIN_COVERAGE_DAYS} дн. — не трактовать как слабость сектора.`,
  "Ориентироваться на фундаментал и «График», а не на этот сигнал.",
];

const REGULATED_ACTION = "Регуляторный флаг переводит сектор в подтверждённый красный сразу, без ожидания недели.";

const MARGIN_TREND_LABELS: Record<string, string> = { down: "падает", flat: "ровно", up: "растёт" };

function actionsOf(color: TrafficLight, inPortfolio: boolean, short: boolean, regulated: boolean): string[] {
  if (color === "yellow" && short) return SHORT_HISTORY_ACTIONS;
  const base = inPortfolio ? ACTION_MATRIX[color].portfolio : ACTION_MATRIX[color].candidate;
  return color === "red" && inPortfolio && regulated ? [...base, REGULATED_ACTION] : base;
}

function factsOf(item: SectorSnapshot): string[] {
  const row = item.row;
  if (!row) return ["Данных за неделю ещё нет — сектор ожидает первой загрузки."];
  const rs = row.rs_6m === null ? "—" : `${row.rs_6m > 0 ? "+" : ""}${row.rs_6m} %`;
  const trend = row.margin_trend ? MARGIN_TREND_LABELS[row.margin_trend] ?? row.margin_trend : null;
  const streak = row.margin_streak ?? 0;
  const margin = trend ? (streak > 0 ? `${trend} ×${streak} кв.` : trend) : "—";
  const facts = [`RS 6м: ${rs}`, `Маржа: ${margin}`, row.regulatory_flag === 1 ? "Флаг: есть" : "Флаг: нет"];
  if (row.regulatory_flag === 1 && row.regulatory_note) facts.push(`Примечание регулятора: ${row.regulatory_note}`);
  return facts;
}

/** Полная сборка подсказки для одной строки светофора. */
export function buildSectorSignalGuide(item: SectorSnapshot): SectorSignalGuide {
  const label = SIGNAL_LEVEL_LABELS[item.signal.color];
  const level = signalLevelOf(item.signal.color);
  const isShortHistory = (item.row?.rs_6m ?? null) === null;
  const regulated = item.row?.regulatory_flag === 1;
  const provisionalNote = item.signal.provisional
    ? `Значение предварительное — защита от «пилы»: переход новый или история сектора меньше ${MIN_COVERAGE_DAYS} дн. ` +
      "Не дёргать портфель в тот же день: дождаться подтверждения на следующей неделе."
    : null;
  const summary = `Сектор ${item.inPortfolio ? "в портфеле" : "в списке кандидатов"}: уровень сигнала ${level} из 3.`;
  return {
    sector: item.sector,
    sectorName: SECTOR_LABELS_RU[item.sector as SectorKey] ?? item.sector,
    ticker: item.ticker,
    inPortfolio: item.inPortfolio,
    roleLabel: item.inPortfolio ? "В портфеле" : "Кандидат",
    color: item.signal.color,
    level,
    provisional: item.signal.provisional,
    isShortHistory,
    title: `${label} · ${level}/3`,
    summary,
    reasons: [...item.signal.reasons],
    facts: factsOf(item),
    provisionalNote,
    // Reminder значим только для red-сектора портфеля (кандидату напоминание не адресовано).
    reminder: item.signal.color === "red" && item.inPortfolio ? item.signal.reminder : "",
    actions: actionsOf(item.signal.color, item.inPortfolio, isShortHistory, regulated),
  };
}

/** aria-label для интерактивного индикатора в таблице. */
export function sectorSignalAriaLabel(sectorName: string, color: TrafficLight, provisional: boolean): string {
  const level = signalLevelOf(color);
  const prov = provisional ? ", предварительно" : "";
  return `Сектор ${sectorName}: сигнал ${level} из 3 (${SIGNAL_LEVEL_LABELS[color]}${prov}). Открыть подсказку`;
}

/** Нативный тултип индикатора. */
export function sectorSignalTitle(color: TrafficLight): string {
  const level = signalLevelOf(color);
  return `${SIGNAL_LEVEL_LABELS[color]} (${level}/3) — нажмите для подсказки действий`;
}
