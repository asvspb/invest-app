/**
 * @fileoverview Сессии SVP, срезы баров по дат и границы бакетов Volume Profile.
 * Вынесено из volume-profile.ts ради бюджета < 300 строк.
 */

import { computeVolumeProfile } from "./volume-profile";
import type {
  VpCandle, VpConfig, VpSessionPeriod, VpSessionRange, VpSessionResult, VpTimezone,
} from "./volume-profile-types";

const MSK_TZ = "Europe/Moscow";


function isoDateInTz(timeSeconds: number, timezone: VpTimezone): { date: string; hour: number; minute: number } {
  const ms = timeSeconds * 1000;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const parts = fmt.formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: Number(get("minute")) };
}

/** Ключ сессии SVP: месяц/квартал/год для дневных баров; день/смена — для intraday. */
export function getSessionKey(candle: VpCandle, period: VpSessionPeriod, timezone: VpTimezone = MSK_TZ): string {
  const date = candle.time !== undefined ? isoDateInTz(candle.time, timezone).date : candle.date;
  const year = date.slice(0, 4);
  const month = Number(date.slice(5, 7));
  if (period === "month") return `${year}-${date.slice(5, 7)}`;
  if (period === "quarter") return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
  if (period === "year") return year;
  if (period === "day") return date;
  if (candle.time === undefined) return date;
  const { hour } = isoDateInTz(candle.time, timezone);
  const main = hour >= 10 && hour < 19;
  const key = period === "moex_main" ? "main" : "evening";
  const prefix = period === "moex_main" ? main : !main;
  return prefix ? `${date} ${key}` : `${date} ${period === "moex_main" ? "evening" : "main"}`;
}

/** Группирует бары по сессиям (порядок сессий сохраняется). */
export function splitSessionRanges(
  candles: readonly VpCandle[], period: VpSessionPeriod, timezone: VpTimezone = MSK_TZ,
): VpSessionRange[] {
  const map = new Map<string, VpSessionRange>();
  for (const c of candles) {
    const key = getSessionKey(c, period, timezone);
    let range = map.get(key);
    if (!range) { range = { sessionKey: key, fromDate: c.date, toDate: c.date, candles: [] }; map.set(key, range); }
    range.toDate = c.date;
    range.candles.push(c);
  }
  return [...map.values()];
}

/** Независимый профиль для каждой сессии периода. */
export function computeSessionProfiles(
  candles: readonly VpCandle[], config: VpConfig, period: VpSessionPeriod, timezone: VpTimezone = MSK_TZ,
): VpSessionResult[] {
  return splitSessionRanges(candles, period, timezone).map((range) => ({
    sessionKey: range.sessionKey, fromDate: range.fromDate, toDate: range.toDate,
    profile: computeVolumeProfile(range.candles, config),
  }));
}

/** Бинарный срез баров по диапазону дат [fromDate, toDate] включительно. */
export function sliceCandlesByDateRange<T extends { date: string }>(
  candles: readonly T[], fromDate: string | null, toDate: string | null,
): T[] {
  if (candles.length === 0) return [];
  let lo = 0;
  let hi = candles.length;
  if (fromDate) {
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid]!.date < fromDate) lo = mid + 1; else hi = mid;
    }
  }
  let end = candles.length;
  if (toDate) {
    let a = lo;
    let b = candles.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (candles[mid]!.date <= toDate) a = mid + 1; else b = mid;
    }
    end = a;
  }
  return candles.slice(lo, end);
}

/** Дата конца бакета таймфрейма (для sub-bar среза дневных свечей на W/M/Y). */
export function vpBucketEndDate(date: string, tf: "D" | "W" | "M" | "Y"): string {
  if (tf === "D" || tf === "Y" && date.length < 10) return date;
  if (tf === "Y") return `${date.slice(0, 4)}-12-31`;
  if (tf === "M") {
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(5, 7));
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${date.slice(0, 7)}-${String(lastDay).padStart(2, "0")}`;
  }
  // W: бакет датирован понедельником — конец воскресенье.
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Date(parsed.getTime() + 6 * 86_400_000).toISOString().slice(0, 10);
}
