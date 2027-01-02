/**
 * @fileoverview Контракты слоя «Календарь событий (контур РФ)» (ТЗ-2 §3.2).
 * Межслойные данные описаны здесь: чистое ядро, серверные адаптеры и Vue
 * работают с одними и теми же CalendarEvent / CalendarQuery / CalendarResponse.
 */

import type { SectorKey } from "./sector-rules";
import type { LegalRuleKey } from "./legislation-types";

export type CalendarCategory =
  | "dkp" | "bonds" | "dividends" | "legislation" | "moex" | "corporate";

export type CalendarImportance = "high" | "med" | "low";
export type CalendarStatus = "planned" | "done" | "moved" | "cancelled";

export type CalendarSourceKind =
  | "cbr" | "moex_iss" | "dohod" | "legislation" | "tax_rule" | "portfolio" | "manual";

export type CalendarEventType =
  | "cbr_rate" | "cbr_publication" | "cbr_survey" | "rosstat_cpi"
  | "bond_coupon" | "bond_maturity" | "bond_offer" | "bond_amortization"
  | "dividend_ex" | "dividend_record" | "dividend_board"
  | "legislation" | "tax_deadline" | "ldv_date"
  | "moex_holiday" | "moex_expiration" | "moex_index_review"
  | "earnings" | "agm";

/** Привязка к позициям владельца: только счётчики, НИКАКИХ сумм и PROFILE_* (ТЗ-2 §3.2). */
export interface CalendarPortfolioMatch {
  lotCount: number;
  /** Уникальные типы счетов ('IIS3' | 'BROKER' | 'DEPOSIT' …). */
  accounts: string[];
  /** Совпавшие SECID портфеля. */
  secids: string[];
}

export interface CalendarEvent {
  /** Детерминированный ключ дедупа (например `cbr:rate:2027-02-12`). */
  id: string;
  /** YYYY-MM-DD (Europe/Moscow). */
  date: string;
  /** '13:30' или null. */
  timeMsk: string | null;
  timezone: "Europe/Moscow";
  type: CalendarEventType;
  category: CalendarCategory;
  importance: CalendarImportance;
  status: CalendarStatus;
  unconfirmed: boolean;
  movedFromDate: string | null;
  title: string;
  details: string | null;
  tickers: string[];
  sectors: SectorKey[];
  impactRules: LegalRuleKey[];
  sourceKind: CalendarSourceKind;
  sourceName: string;
  /** Только http(s):// или null (валидация на границе ввода). */
  sourceUrl: string | null;
  forecast: string | null;
  actual: string | null;
  previous: string | null;
  /** Дата фиксации купона (bondization.recorddate). */
  recordDate?: string | null;
  /** Вычисляется относительно todayMsk (отрицательное = прошло). */
  daysUntil?: number;
  portfolioMatch?: CalendarPortfolioMatch | null;
  /** id строки в calendar_manual_events (для редактирования/удаления). */
  manualId?: number | null;
}

export interface CalendarQuery {
  /** YYYY-MM-DD включительно. */
  from?: string;
  /** YYYY-MM-DD включительно. */
  to?: string;
  /** 7 | 30 | 90 | 365 — от todayMsk (если from/to не заданы). */
  windowDays?: number;
  categories?: CalendarCategory[];
  types?: CalendarEventType[];
  ticker?: string;
  sector?: SectorKey | string;
  onlyPortfolio?: boolean;
  includePast?: boolean;
  includeCancelled?: boolean;
  /** Точка отсчёта windowDays/daysUntil; сервер и тесты передают MSK-дату. */
  todayMsk?: string;
}

export interface CalendarSourceHealth {
  key: string;
  updatedAt: string | null;
  stale: boolean;
  error: string | null;
}

export interface CalendarResponse {
  todayMsk: string;
  events: CalendarEvent[];
  sources: CalendarSourceHealth[];
  /** true — ответ частично/полностью собран из протухшего кеша. */
  stale: boolean;
  /** true — SWR-обновление уже идёт в фоне. */
  revalidating: boolean;
  /** true — привязка к портфелю запрошена, но доступ к приватному профилю закрыт. */
  portfolioLocked?: boolean;
}
