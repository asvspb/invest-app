/**
 * @fileoverview Общие детерминированные фикстуры тестов «Цикла КС» (без Math.random).
 * Не тест-файл: в прогон vitest не попадает (include = *.test.ts).
 */

import {
  type KsCycleDailyBar, type KsCycleInputs, type KsCyclePoint, type KsCycleStageKey, type KsCycleStageState,
} from "../ks-cycle-types";

export const MS_DAY = 86_400_000;

export type CloseFn = (i: number) => number;

/** ISO-даты подряд (weekdaysOnly — только пн–пт) от start. */
export function isoDates(start: string, count: number, weekdaysOnly = false): string[] {
  const out: string[] = [];
  let cursor = Date.parse(`${start}T00:00:00Z`);
  while (out.length < count) {
    const day = new Date(cursor).getUTCDay();
    if (!weekdaysOnly || (day >= 1 && day <= 5)) out.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += MS_DAY;
  }
  return out;
}

/** Три (или четыре с keyRate) дневных ряда из функций close(i). */
export function buildInputs(
  dates: string[],
  z: CloseFn,
  ru01y: CloseFn,
  rgbi: CloseFn,
  keyRate?: CloseFn,
): KsCycleInputs {
  const mk = (fn: CloseFn): KsCycleDailyBar[] => dates.map((date, i) => ({ date, close: fn(i) }));
  return {
    zcyc: mk(z), ru01y: mk(ru01y), rgbi: mk(rgbi),
    ...(keyRate ? { keyRate: mk(keyRate) } : {}),
  };
}

/** Полное состояние стадии-заглушки (confirmed_trend, vote +1). */
export function emptyKsStage(key: KsCycleStageKey, date: string): KsCycleStageState {
  return {
    key, order: 1, obsDate: date, lagDays: 0, rawValue: 1, ma200: 1, levelDev: 0, levelEasing: 0,
    levelDir: 1, slope20: 1, thresholdEnter: 1, confirmedDir: 1, vote: 1, stageScore: 1,
    phase: "confirmed_trend", isTurn: false, isEarlyBeforeMa200: false, decelerating: false,
  };
}

/** Точка каскада-заглушка (easing_confirmed 2/3, сила 50) с якорем без вето. */
export function mkKsPoint(date: string, phase: KsCyclePoint["phase"]): KsCyclePoint {
  return {
    date, phase, direction: "easing", score: 0.5, strength: 50, confirmCount: 2,
    availableStages: 3, inOrder: true, warmupMa200: false, isLiveBar: false,
    divergences: [], ksSpreadPp: null, anchorVeto: false,
    stages: {
      zcyc: emptyKsStage("zcyc", date), ksExpect: emptyKsStage("ksExpect", date), rgbi: emptyKsStage("rgbi", date),
    },
  };
}

/** Regex-замок нейтрального тона (KC10/V2-9): торговые глаголы запрещены. */
export const KS_TONE_BANNED = /покупа|продава|фиксиру|сокраща|докуп|рекоменду|совету|держит|входи|выходи|шорти|лонгу/i;

/** Рекурсивный сбор всех строковых листьев значения (KC9/V2-9). */
export function collectStrings(value: unknown, acc: string[] = []): string[] {
  if (typeof value === "string") acc.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, acc));
  else if (value !== null && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, acc));
  return acc;
}
