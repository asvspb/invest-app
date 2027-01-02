/**
 * @fileoverview Чистые генераторы дат календаря без HTTP (ТЗ-2 §3.3 п.1, §2 P2/P3):
 * налоговые дедлайны НК РФ, квартальные ориентиры пересмотра индексов MOEX,
 * даты 3-летнего ЛДВ по открытым лотам.
 */

import type { CalendarEvent, CalendarImportance, CalendarStatus } from "./calendar-types";

const MS_PER_DAY = 86_400_000;

/** Даты считаются для Europe/Moscow; пересчёт года — по UTC-ISO календарю. */
function isoOf(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

interface EventSeed {
  id: string;
  date: string;
  type: import("./calendar-types").CalendarEventType;
  title: string;
  details?: string;
  importance?: CalendarImportance;
  tickers?: string[];
  impactRules?: import("./calendar-types").CalendarEvent["impactRules"];
}

function toEvent(seed: EventSeed, todayMsk: string): CalendarEvent {
  const status: CalendarStatus = seed.date < todayMsk ? "done" : "planned";
  return {
    id: seed.id,
    date: seed.date,
    timeMsk: null,
    timezone: "Europe/Moscow",
    type: seed.type,
    category: "legislation",
    importance: seed.importance ?? "high",
    status,
    unconfirmed: false,
    movedFromDate: null,
    title: seed.title,
    details: seed.details ?? null,
    tickers: seed.tickers ?? [],
    sectors: [],
    impactRules: seed.impactRules ?? [],
    sourceKind: "tax_rule",
    sourceName: "НК РФ / ИИС-3",
    sourceUrl: null,
    forecast: null,
    actual: null,
    previous: null,
    recordDate: null,
    daysUntil: Math.round((Date.parse(`${seed.date}T00:00:00Z`) - Date.parse(`${todayMsk}T00:00:00Z`)) / MS_PER_DAY),
    portfolioMatch: null,
  };
}

/**
 * Годовые налоговые дедлайны РФ (кейс C10):
 * 30.04 — декларация 3-НДФЛ; 15.07 — уплата НДФЛ по декларации;
 * 01.12 — налоговое уведомление ФНС (вклады, 363-ФЗ); 31.12 — предельный взнос ИИС-3.
 */
export function buildRuTaxDeadlines(year: number, todayMsk: string): CalendarEvent[] {
  const seeds: EventSeed[] = [
    {
      id: `tax:ndfl:${year}-04-30`,
      date: isoOf(year, 4, 30),
      type: "tax_deadline",
      title: "Декларация 3-НДФЛ за год",
      details: "Крайний срок подачи декларации по НДФЛ за предыдущий год (ст. 229 НК РФ)",
      impactRules: ["ndfl_rate", "ndfl_scale_2027"],
    },
    {
      id: `tax:ndfl:${year}-07-15`,
      date: isoOf(year, 7, 15),
      type: "tax_deadline",
      title: "Уплата НДФЛ по декларации",
      details: "Крайний срок уплаты НДФЛ, задекларированного за предыдущий год (ст. 228 НК РФ)",
      impactRules: ["ndfl_rate", "ndfl_scale_2027"],
    },
    {
      id: `tax:notify:${year}-12-01`,
      date: isoOf(year, 12, 1),
      type: "tax_deadline",
      title: "Уплата по уведомлению ФНС (вклады, 363-ФЗ)",
      details: "НДФЛ с процентов по вкладам и облигациям по налоговому уведомлению (363-ФЗ)",
      impactRules: ["deposit_tax"],
    },
    {
      id: `tax:iis3:${year}-12-31`,
      date: isoOf(year, 12, 31),
      type: "tax_deadline",
      title: "Предельный взнос ИИС-3",
      details: "Последний день внесения на ИИС-3 для вычета текущего года (ст. 25.9 НК РФ)",
      impactRules: ["iis3"],
    },
  ];
  return seeds.map((seed) => toEvent(seed, todayMsk));
}

/** 3-я пятница месяца (регламент пересмотра составов индексов MOEX). */
function thirdFriday(year: number, month: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const day = first.getUTCDay();
  const offset = (5 - day + 7) % 7;
  first.setUTCDate(first.getUTCDate() + offset + 14);
  return first.toISOString().slice(0, 10);
}

/**
 * Ориентиры пересмотра индексов MOEX (P1-3): 3-я пятница марта/июня/сентября/декабря,
 * категория `moex` (не «Законы»), `unconfirmed: true`, статус всегда `planned` —
 * ориентир по регламенту никогда не «состоялся» (§3.3 п.1).
 */
export function buildMoexIndexReviewDates(year: number, _todayMsk: string): CalendarEvent[] {
  const months = [3, 6, 9, 12];
  return months.map((month) => {
    const date = thirdFriday(year, month);
    return {
      id: `moex:idx-review:${date}`,
      date,
      timeMsk: null,
      timezone: "Europe/Moscow",
      type: "moex_index_review",
      category: "moex",
      importance: "low",
      status: "planned",
      unconfirmed: true,
      movedFromDate: null,
      title: `Ориентир пересмотра индексов MOEX (${month})`,
      details: "3-я пятница месяца по регламенту MOEX; дата не подтверждена (unconfirmed)",
      tickers: ["IMOEX"],
      sectors: [],
      impactRules: [],
      sourceKind: "moex_iss",
      sourceName: "Регламент MOEX",
      sourceUrl: null,
      forecast: null,
      actual: null,
      previous: null,
      recordDate: null,
      portfolioMatch: null,
    };
  });
}

export interface CalendarLotRef {
  secid: string;
  account_type: string;
  buy_date: string;
}

/**
 * Даты 3-летнего ЛДВ по BROKER-лотам (§2 P2): `buy_date + 3y`, только будущие.
 * Суммы/количества лотов не читаются — только secid/счёт/дата (приватность).
 */
export function buildLdvEventsForLots(
  lots: readonly CalendarLotRef[],
  todayMsk: string,
): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const lot of lots) {
    if (lot.account_type !== "BROKER") continue;
    const start = new Date(`${lot.buy_date}T00:00:00Z`);
    if (!Number.isFinite(start.getTime())) continue;
    start.setUTCFullYear(start.getUTCFullYear() + 3);
    const date = start.toISOString().slice(0, 10);
    if (date < todayMsk) continue;
    out.push(toEvent(
      {
        id: `ldv:${lot.secid}:${date}`,
        date,
        type: "ldv_date",
        title: `ЛДВ по ${lot.secid}: 3 года владения`,
        details: `Лот куплен ${lot.buy_date}; минимальный период владения для ЛДВ исполняется ${date}`,
        importance: "med",
        tickers: [lot.secid],
        impactRules: ["ldv_min_period"],
      },
      todayMsk,
    ));
  }
  return out.map((event) => ({ ...event, sourceKind: "portfolio" as const, sourceName: "Портфель (лоты)" }));
}
