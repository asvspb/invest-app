/**
 * @fileoverview Формула купона рублёвого флоатера из MOEX ISS `description`
 * (COUPON_BENCHMARK + COUPON_BENCHMARK_SPREAD): парсинг, классификация модели,
 * эффективный сдвиг к КС, фильтр известных купонов и RU-метка. Pure functions.
 */

import { readTable } from "./bond-moex-raw";
import { FLOATER_RUONIA_BASIS_PP } from "./floater-model";

export type FloaterBenchmark = "KEY_RATE" | "RUONIA";

export interface FloaterFormula {
  benchmark: FloaterBenchmark;
  spreadPp: number;
}

export const FLOATER_SPREAD_MIN_PP = -10;
export const FLOATER_SPREAD_MAX_PP = 25;

const BENCHMARK_BY_ISS: Readonly<Record<string, FloaterBenchmark>> = {
  RREFKEYR: "KEY_RATE",
  RUONIA: "RUONIA",
  RUONIA3M: "RUONIA",
};

const PERCENT_SPREAD_EPSILON = 0.005;
const NUMBER_CLEAN_RE = /[,\s]/g;

/** Формула флоатера из таблицы description ISS (`/securities/{secid}.json?iss.only=description`).
 * Строки описания — «одна строка = одно поле»: ищем row[nameIdx] === имя поля.
 * null — бенчмарк не КС/RUONIA или спред не конечное число вне допустимого диапазона. */
export function parseIssFloaterFormula(descriptionRaw: unknown): FloaterFormula | null {
  const table = readTable(descriptionRaw, "description");
  if (!table) return null;
  const byName = descriptionFieldLookup(table);
  const benchmarkRaw = byName("COUPON_BENCHMARK").trim().toUpperCase();
  const benchmark = BENCHMARK_BY_ISS[benchmarkRaw];
  if (benchmark === undefined) return null;
  const spreadRaw = byName("COUPON_BENCHMARK_SPREAD").trim();
  if (spreadRaw === "") return null;
  const spread = Number(spreadRaw.replace(NUMBER_CLEAN_RE, "."));
  if (!Number.isFinite(spread) || spread < FLOATER_SPREAD_MIN_PP || spread > FLOATER_SPREAD_MAX_PP) return null;
  return { benchmark, spreadPp: spread };
}

function descriptionFieldLookup(table: { columns: string[]; rows: unknown[][] }): (name: string) => string {
  const nameIdx = table.columns.indexOf("name");
  const valueIdx = table.columns.indexOf("value");
  const map = new Map<string, string>();
  if (nameIdx >= 0 && valueIdx >= 0) {
    for (const row of table.rows) {
      const name = row[nameIdx];
      const value = row[valueIdx];
      if (typeof name === "string") {
        map.set(name, typeof value === "string" ? value : typeof value === "number" ? String(value) : "");
      }
    }
  }
  return (name) => map.get(name) ?? "";
}

/** Единый классификатор модели купона: fixed / floating (рублёвый неамортизируемый КС/RUONIA)
 * / floating_unsupported (CPI/OTHER, валютный выпуск или амортизация). */
export function classifyFloaterCouponModel(input: {
  bondType: string | null;
  currency: string;
  hasAmortization: boolean;
  formula: FloaterFormula | null;
}): "fixed" | "floating" | "floating_unsupported" {
  if (!isFloaterBondTypeRelaxed(input.bondType)) return "fixed";
  const currency = input.currency.toUpperCase();
  if ((currency === "RUB" || currency === "SUR") && !input.hasAmortization && input.formula !== null) {
    return "floating";
  }
  return "floating_unsupported";
}

function isFloaterBondTypeRelaxed(bondType: string | null): boolean {
  const bt = (bondType ?? "").toLowerCase();
  return bt.includes("плавающ") || bt.includes("переменн");
}

/** Эффективный сдвиг ставки купона к КС, п.п.: KEY_RATE → spread,
 * RUONIA (и null для обратной совместимости) → spread − базис RUONIA. */
export function floaterEffectiveOffsetPp(
  benchmark: FloaterBenchmark | null | undefined,
  spreadPp: number | null | undefined,
  ruoniaBasisPp: number = FLOATER_RUONIA_BASIS_PP,
): number {
  const spread = Number.isFinite(spreadPp) ? Number(spreadPp) : 0;
  return benchmark === "KEY_RATE" ? spread : spread - ruoniaBasisPp;
}

/** Будущие известные купоны с обрезкой фейковых заглушек ISS: строго до следующего купона
 * (SU29007–29010 отдают десятки одинаковых строк до 2034 г.), без nextCouponDate — не более 1. */
export function pickFixedFloaterKnownCoupons<T extends { date: string }>(
  coupons: readonly T[],
  asOfDate: string,
  nextCouponDate: string | null,
): T[] {
  const future = coupons
    .filter((c) => c.date > asOfDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (nextCouponDate !== null && nextCouponDate > asOfDate) {
    return future.filter((c) => c.date <= nextCouponDate);
  }
  return future.slice(0, 1);
}

/** RU-метка формулы: "КС + 2,80%", "RUONIA", "КС − 0,25%" (типографский минус, 2 знака). */
export function formatFloaterFormulaRu(benchmark: FloaterBenchmark, spreadPp: number): string {
  const base = benchmark === "KEY_RATE" ? "КС" : "RUONIA";
  if (Math.abs(spreadPp) < PERCENT_SPREAD_EPSILON) return base;
  const sign = spreadPp > 0 ? "+" : "−";
  const magnitude = Math.abs(spreadPp).toFixed(2).replace(".", ",");
  return `${base} ${sign} ${magnitude}%`;
}
