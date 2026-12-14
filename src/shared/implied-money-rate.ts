/**
 * @fileoverview Implied money-market rate из кривой ОФЗ (КБД ЦБ): гипотеза
 * ожиданий минус оценка премии за срок.
 *
 *   implied(N) = YTM(RU0N) − termPremium(N)
 *
 * Смысл: доходность N-летней ОФЗ — это средняя ожидаемая ставка денежного
 * рынка на N лет плюс компенсация за риск длинной бумаги. Вычитая премию,
 * получаем рыночную оценку средней короткой ставки на горизонт.
 * Премия — константная оценка (не наблюдается): короткий конец ~0,1–0,3 п.п.,
 * 3–5 лет ~0,5–1,0 п.п. Это не прогноз, а зеркало кривой.
 */

/** Горизонты КБД (лет) — совпадают с тикерами RU01Y…RU10Y. */
export const IMPLIED_TENORS: readonly number[] = [1, 2, 3, 5, 10];

/** Оценка премии за срок по горизонту, п.п. (только для отображения/расчёта). */
export const TERM_PREMIUM_PP: Readonly<Record<number, number>> = {
  1: 0.2,
  2: 0.4,
  3: 0.75,
  5: 0.75,
  10: 1.0,
};

export interface ImpliedMoneyRateRow {
  /** Горизонт в годах. */
  tenorYears: number;
  /** Доходность ОФЗ (КБД), % годовых; null — нет данных. */
  ytmPercent: number | null;
  /** Оценка премии за срок, п.п. */
  premiumPp: number;
  /** Implied-ставка денежного рынка, % годовых; null — нет данных. */
  impliedPercent: number | null;
}

/** Ответ GET /api/money-market/implied. */
export interface MoneyMarketPayload {
  asOf: string | null;
  items: ImpliedMoneyRateRow[];
}

/** Собирает строки implied-ставки по горизонтам; округление до 0,01 п.п. */
export function computeImpliedMoneyRates(
  ytmByTenor: Readonly<Record<number, number | null | undefined>>,
): ImpliedMoneyRateRow[] {
  return IMPLIED_TENORS.map((tenorYears) => {
    const ytmRaw = ytmByTenor[tenorYears];
    const premiumPp = TERM_PREMIUM_PP[tenorYears] ?? 0;
    const ytmPercent = typeof ytmRaw === "number" && Number.isFinite(ytmRaw) ? ytmRaw : null;
    const impliedPercent =
      ytmPercent === null ? null : Number((ytmPercent - premiumPp).toFixed(2));
    return { tenorYears, ytmPercent, premiumPp, impliedPercent };
  });
}
