/**
 * @fileoverview Сетевой слой конструктора ИИС-3: скринер/доска/поиск/детали МОЕХ
 * и курсы ЦБ. Все запросы — apiRequestJson (AbortController + таймаут 8 с).
 */

import { apiRequestJson } from "../api-client";
import type { CbrRatesResponse } from "@shared/types";
import type { BondBoardResponse } from "@shared/bond-board";
import type {
  BondDetailsResponse, BondIssDetails, BondSearchItem,
} from "@shared/bond-moex";
import type { ScreenerResponse } from "@shared/screener-types";
import { buildEqualLadderPreset, checkIis3Eligibility } from "@shared/advisor-iis3-compare";
import { classifyFloaterCouponModel, type FloaterFormula } from "@shared/floater-benchmark";
import {
  IIS3_GOLD_ETF_ALTERNATIVES,
  type Iis3Currency, type Iis3InstrumentInput, type Iis3Leg, type Iis3Portfolio,
} from "@shared/advisor-iis3-types";

export const IIS3_API_TIMEOUT_MS = 8000;

export interface Iis3BondCandidate {
  secid: string;
  shortName: string;
  yieldPercent: number | null;
  matDate: string | null;
}

export interface Iis3CurrencySpots {
  USD: number;
  CNY: number;
  EUR: number;
}

async function fetchScreenerGroup(
  group: "ofz" | "corp_bonds",
  horizonYears: number,
): Promise<Iis3BondCandidate[]> {
  const resp = await apiRequestJson<ScreenerResponse>(
    `/api/screener?group=${group}&horizon=${horizonYears}`,
    { timeoutMs: IIS3_API_TIMEOUT_MS },
  );
  return resp.items.map((item) => ({
    secid: item.secid,
    shortName: item.shortName,
    yieldPercent: item.yieldOrTerPercent,
    matDate: item.maturityDate,
  }));
}

async function fetchBoardFallback(): Promise<Iis3BondCandidate[]> {
  const resp = await apiRequestJson<BondBoardResponse>(
    "/api/bonds/board?risk=ofz_corp", { timeoutMs: IIS3_API_TIMEOUT_MS },
  );
  return resp.items.map((item) => ({
    secid: item.secid, shortName: item.shortName,
    yieldPercent: item.yieldPercent, matDate: item.matDate,
  }));
}

/** Кандидаты: скринер ofz + corp_bonds, при обоих сбоях — доска облигаций. */
export async function fetchBondCandidates(horizonYears: number): Promise<Iis3BondCandidate[]> {
  const [ofz, corp] = await Promise.allSettled([
    fetchScreenerGroup("ofz", horizonYears),
    fetchScreenerGroup("corp_bonds", horizonYears),
  ]);
  const collected: Iis3BondCandidate[] = [];
  if (ofz.status === "fulfilled") collected.push(...ofz.value);
  else console.warn("IIS-3 screener ofz failed:", ofz.reason);
  if (corp.status === "fulfilled") collected.push(...corp.value);
  else console.warn("IIS-3 screener corp_bonds failed:", corp.reason);
  if (collected.length === 0) collected.push(...await fetchBoardFallback());
  const seen = new Set<string>();
  return collected.filter((item) => (seen.has(item.secid) ? false : (seen.add(item.secid), true)));
}

/** Курсы ЦБ USD/CNY/EUR (пустые значения не перезаписывают текущие). */
export async function fetchCbrSpots(): Promise<Partial<Iis3CurrencySpots>> {
  const resp = await apiRequestJson<CbrRatesResponse>("/api/cbr-rates", { timeoutMs: IIS3_API_TIMEOUT_MS });
  const pick = (key: string): number | undefined => {
    const value = resp.rates[key];
    return typeof value === "number" && value > 0 ? value : undefined;
  };
  return { USD: pick("USD"), CNY: pick("CNY"), EUR: pick("EUR") };
}

export async function searchBondCandidates(query: string): Promise<Iis3BondCandidate[]> {
  const resp = await apiRequestJson<{ items: BondSearchItem[] }>(
    `/api/bonds/search?q=${encodeURIComponent(query)}`, { timeoutMs: IIS3_API_TIMEOUT_MS },
  );
  return resp.items.map((item) => ({
    secid: item.secid, shortName: item.shortName, yieldPercent: null, matDate: null,
  }));
}

export async function fetchBondDetails(secid: string): Promise<BondIssDetails> {
  const resp = await apiRequestJson<BondDetailsResponse>(
    `/api/bonds/${encodeURIComponent(secid)}`, { timeoutMs: IIS3_API_TIMEOUT_MS },
  );
  return resp.bond;
}

/** Детали MOEX → вход конструктора; НКД в рублях при CURRENCYID=SUR (иначе × курс). */
export function bondToInstrument(bond: BondIssDetails, spots: Iis3CurrencySpots): Iis3InstrumentInput {
  const unit = (bond.faceUnit ?? "SUR").toUpperCase();
  const currency: Iis3Currency = unit === "CNY" ? "CNY" : unit === "USD" ? "USD" : unit === "EUR" ? "EUR" : "RUB";
  const nkdInFx = currency !== "RUB" && (bond.currencyId ?? "").toUpperCase() === unit;
  const rate = currency === "RUB" ? 1 : spots[currency];
  // Формула из ISS description (сервер отдаёт floaterBenchmark/floaterSpreadPp для флоатеров).
  const formula: FloaterFormula | null = bond.floaterBenchmark != null && bond.floaterSpreadPp != null
    ? { benchmark: bond.floaterBenchmark, spreadPp: bond.floaterSpreadPp }
    : null;
  const couponModel = classifyFloaterCouponModel({
    bondType: bond.bondType, currency, hasAmortization: bond.hasAmortization, formula,
  });
  return {
    id: bond.secid,
    name: bond.shortName,
    kind: currency === "RUB" ? "rub_bond" : "fx_bond",
    currency,
    faceValue: bond.faceValue,
    pricePercent: bond.pricePercent ?? 100,
    accruedIntRub: nkdInFx ? bond.accruedInt * rate : bond.accruedInt,
    couponPercent: bond.couponPercent,
    couponPeriodDays: bond.couponPeriodDays,
    matDate: bond.matDate,
    offerDate: bond.offerDate,
    currentYtmPercent: bond.yieldPercent,
    coupons: bond.coupons,
    hasAmortization: bond.hasAmortization,
    hasUnknownCoupons: bond.hasUnknownCoupons,
    // Флоатер с формулой КС/RUONIA из ISS: купон моделируется по кривой, YTM ISS не используется.
    // CPI/OTHER, валютные и амортизируемые флоатеры не моделируются — предупреждение в UI.
    couponModel,
    nextCouponDate: bond.nextCouponDate ?? null,
    couponDates: bond.couponDates,
    floaterBenchmark: formula?.benchmark ?? null,
    floaterSpreadPp: formula?.spreadPp ?? null,
  };
}

export const IIS3_FLOATER_TEXT = {
  badge: "флоатер",
  note: "Флоатер с привязкой к КС/RUONIA (формула ISS): купон = бенчмарк + спред (оценка по кривой КС). "
    + "Экспозиция к КС, а не к выходной YTM — колонка «выход» на этой позиции не влияет; "
    + "в стрессе «Кривая не следует» учтено расширение маржи +2 п.п.",
  unsupported: "Флоатер не моделируется (бенчмарк не КС/RUONIA, валютный выпуск или амортизация) — "
    + "учтены только известные купоны ISS.",
};

/** До 5 бумаг разных сроков (шаг ≥ 180 дн.) для пресета «Лестница ОФЗ». */
export function pickLadderSecids(candidates: Iis3BondCandidate[]): string[] {
  const ofz = candidates.filter((item) => /^SU26/i.test(item.secid) || /офз/i.test(item.shortName));
  const pool = ofz.length >= 2 ? ofz : candidates;
  const sorted = [...pool].sort((a, b) => (a.matDate ?? "").localeCompare(b.matDate ?? ""));
  const picked: string[] = [];
  let lastMs = -Infinity;
  for (const item of sorted) {
    if (!item.matDate) continue;
    const ms = Date.parse(item.matDate);
    if (!Number.isFinite(ms)) continue;
    if (lastMs !== -Infinity && (ms - lastMs) / 86_400_000 < 180) continue;
    picked.push(item.secid);
    lastMs = ms;
    if (picked.length >= 5) break;
  }
  return picked;
}

export async function fetchLadderInstruments(
  secids: string[],
  spots: Iis3CurrencySpots,
): Promise<Iis3InstrumentInput[]> {
  const results = await Promise.allSettled(secids.map((secid) => fetchBondDetails(secid)));
  const instruments: Iis3InstrumentInput[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") instruments.push(bondToInstrument(result.value, spots));
    else console.warn("IIS-3 ladder details failed:", result.reason);
  }
  return instruments;
}

/** Купонный БПИФ золота (GOLD/TGLD/SBGD/AKGD) как позиция конструктора. */
export function buildGoldLeg(secid: string): Iis3Leg | null {
  const alt = IIS3_GOLD_ETF_ALTERNATIVES.find((item) => item.secid === secid) ?? IIS3_GOLD_ETF_ALTERNATIVES[0];
  if (!alt) return null;
  return {
    id: alt.secid, name: alt.nameRu, kind: "gold_etf", currency: "RUB",
    faceValue: 0, pricePercent: 0, accruedIntRub: 0, couponPercent: null,
    couponPeriodDays: null, matDate: null, terPercent: alt.terPercent, amountRub: 0,
  };
}

/** Золото спот (GLDRUB_TOM): на ИИС-3 запрещено, нужен для предупреждения/замены. */
export function buildGoldSpotLeg(): Iis3Leg {
  return {
    id: "GLDRUB_TOM", name: "Золото спот (GLDRUB_TOM)", kind: "gold_spot", currency: "RUB",
    faceValue: 0, pricePercent: 0, accruedIntRub: 0, couponPercent: null,
    couponPeriodDays: null, matDate: null, amountRub: 0,
  };
}

/** Позиция-замена по предупреждению допустимости (например GLDRUB_TOM → GOLD). */
export function buildReplacementLeg(target: Iis3Leg): Iis3Leg | null {
  const replacement = checkIis3Eligibility([target]).errors
    .find((issue) => issue.suggestedReplacement)?.suggestedReplacement;
  if (!replacement) return null;
  return {
    id: replacement.secid, name: replacement.nameRu, kind: replacement.kind, currency: replacement.currency,
    faceValue: 0, pricePercent: 0, accruedIntRub: 0, couponPercent: null, couponPeriodDays: null,
    matDate: null, terPercent: replacement.terPercent, amountRub: target.amountRub,
  };
}

/** Пресет «Лестница ОФЗ»: подгрузка деталей выбранных бумаг и равные доли. */
export async function loadLadderPreset(
  candidates: Iis3BondCandidate[],
  capitalRub: number,
  horizonYears: number,
  spots: Iis3CurrencySpots,
  buyDate: string,
): Promise<Iis3Portfolio | null> {
  const secids = pickLadderSecids(candidates);
  if (secids.length === 0) return null;
  const instruments = await fetchLadderInstruments(secids, spots);
  const preset = buildEqualLadderPreset(instruments, capitalRub, horizonYears, buyDate);
  return preset.legs.length >= 2 ? preset : null;
}
