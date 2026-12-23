/**
 * @fileoverview Флаги кредитного стресса (Контур B): спред, цена с дюрационной
 * защитой, ликвидность и свежесть котировки. Чистые функции, без DOM.
 */

import {
  diffIsoDays,
  type CreditStressInput,
  GSPREAD_HIGH_BPS,
  GSPREAD_WARN_BPS,
  LOW_VOLUME_RUB,
  PRICE_HIGH_MAX_TENOR_YEARS,
  PRICE_HIGH_PCT,
  PRICE_WARN_MAX_TENOR_YEARS,
  PRICE_WARN_PCT,
  STALE_TRADE_DAYS,
  WIDE_BOOK_SPREAD_BPS,
} from "./credit-stress";

export type CreditStressLevel = "calm" | "elevated" | "high";
export type CreditFlagSeverity = "high" | "warn" | "info";
export interface CreditStressFlag {
  id: string;
  severity: CreditFlagSeverity;
  labelRu: string;
}

/** Флаги спреда и цены (с дюрационной защитой длинных бондов). */
function spreadAndPriceFlags(
  input: CreditStressInput,
  gSpreadBps: number,
  horizonYears: number,
): CreditStressFlag[] {
  const flags: CreditStressFlag[] = [];
  if (gSpreadBps > GSPREAD_HIGH_BPS) {
    flags.push({ id: "extreme_spread", severity: "high", labelRu: "Экстремальный кредитный спред (> 1000 б.п.)" });
  } else if (gSpreadBps > GSPREAD_WARN_BPS) {
    flags.push({ id: "wide_spread", severity: "warn", labelRu: "Широкий кредитный спред (> 600 б.п.)" });
  }
  const price = input.pricePercent;
  if (price !== null && price > 0 && price < PRICE_HIGH_PCT && horizonYears <= PRICE_HIGH_MAX_TENOR_YEARS) {
    flags.push({ id: "deep_discount", severity: "high", labelRu: "Глубокий дисконт к номиналу (< 70 %, короткий срок)" });
  } else if (price !== null && price > 0 && price < PRICE_WARN_PCT && horizonYears <= PRICE_WARN_MAX_TENOR_YEARS) {
    flags.push({ id: "moderate_discount", severity: "warn", labelRu: "Заметный дисконт к номиналу (< 85 %, короткий срок)" });
  }
  return flags;
}

/** Флаги ликвидности и свежести (обороты, стакан, давность сделки). */
function liquidityFlags(input: CreditStressInput & { asOfDate: string }): CreditStressFlag[] {
  const flags: CreditStressFlag[] = [];
  if (!input.marketClosed && input.dailyVolumeRub < LOW_VOLUME_RUB) {
    flags.push({ id: "low_liquidity", severity: "warn", labelRu: "Низкий дневной оборот (< 1 млн ₽)" });
  }
  if (input.spreadBps !== null && input.spreadBps > WIDE_BOOK_SPREAD_BPS) {
    flags.push({ id: "wide_orderbook", severity: "warn", labelRu: "Широкий спред стакана (> 100 б.п.)" });
  }
  if (input.lastTradeDate !== null && (diffIsoDays(input.asOfDate, input.lastTradeDate) ?? 0) > STALE_TRADE_DAYS) {
    flags.push({ id: "stale_quote", severity: "warn", labelRu: `Котировка старше ${STALE_TRADE_DAYS} кал. дней` });
  }
  return flags;
}

/** Полный список флагов стресса applicable-оценки. */
export function buildCreditStressFlags(
  input: CreditStressInput & { asOfDate: string },
  gSpreadBps: number,
  horizonYears: number,
): CreditStressFlag[] {
  const flags = [
    ...spreadAndPriceFlags(input, gSpreadBps, horizonYears),
    ...liquidityFlags(input),
  ];
  if (input.hasAmortization) {
    flags.push({ id: "amortization_note", severity: "info", labelRu: "Амортизация номинала: дюрация ниже паспортной" });
  }
  return flags;
}

/** Уровень стресса по худшему флагу. */
export function severityOfFlags(flags: readonly CreditStressFlag[]): CreditStressLevel {
  if (flags.some((f) => f.severity === "high")) return "high";
  if (flags.some((f) => f.severity === "warn")) return "elevated";
  return "calm";
}
