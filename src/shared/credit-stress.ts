/**
 * @fileoverview Кредитный стресс облигации (Контур B плана default-probability):
 * G-spread над рублёвой КБД, риск-нейтральные PD 1г/кум. из спреда, отсечение
 * спецтипов и обогащение ответа скринера. Чистые функции, без DOM.
 */

import { isFloaterBondType } from "./floater-model";
import { buildCreditStressFlags, severityOfFlags } from "./credit-stress-flags";
import type { CreditStressFlag, CreditStressLevel } from "./credit-stress-flags";
import type { RawBondCandidate, ScreenerItem, ScreenerResponse } from "./screener-types";

/** Дефолтный уровень восстановления при дефолте. */
export const DEFAULT_RECOVERY_RATE = 0.4;
/** Пресеты recovery для UI-переключателя. */
export const RECOVERY_PRESETS: readonly number[] = [0.2, 0.4, 0.6];
export const RECOVERY_MIN_RATE = 0;
export const RECOVERY_MAX_RATE = 0.95;
/** Пороги G-спреда (б.п.). */
export const GSPREAD_WARN_BPS = 600;
export const GSPREAD_HIGH_BPS = 1000;
/** Дюрационная защита ценовых флагов (дисконт длинных бондов — не кредитный сигнал). */
export const PRICE_HIGH_PCT = 70;
export const PRICE_HIGH_MAX_TENOR_YEARS = 3.0;
export const PRICE_WARN_PCT = 85;
export const PRICE_WARN_MAX_TENOR_YEARS = 2.5;
/** Ликвидность. */
export const LOW_VOLUME_RUB = 1_000_000;
export const WIDE_BOOK_SPREAD_BPS = 100;
export const STALE_TRADE_DAYS = 7;
export const MAX_HORIZON_YEARS = 30;
/** База перевода дней в годы (план default-probability). */
export const DAYS_PER_YEAR = 365.25;
/** Границы допустимости рублёвой КБД по номиналу. */
export const RUB_FACE_UNITS: ReadonlySet<string> = new Set(["RUB", "SUR"]);
const MS_PER_DAY = 86_400_000;

export const CREDIT_STRESS_DISCLAIMER_RU =
  "Риск-нейтральная оценка рынка из кредитного спреда над ОФЗ: включает премии за ликвидность "
  + "и риск, не является истинной вероятностью дефолта.";

/** Точка КБД: горизонт (лет) и доходность (% годовых). */
export interface ZcycPoint { tenorYears: number; ytmPercent: number; }
/** Результат интерполяции КБД. */
export interface ZcycInterpolation { ytmPercent: number; clamped: boolean; }
export type CreditFlagSeverity = CreditStressFlag["severity"];

/** Оценка кредитного стресса одной бумаги (в ScreenerItem и на «Облигациях»). */
export interface BondCreditStress {
  applicable: boolean;
  severity: CreditStressLevel | "na";
  gSpreadBps: number | null;
  zcycTenorYears: number | null;
  zcycYtmPercent: number | null;
  zcycClamped: boolean;
  zcycAsOf: string | null;
  horizonYears: number | null;
  impliedAnnualPd: number | null;
  impliedCumulativePd: number | null;
  flags: CreditStressFlag[];
  notApplicableReasonRu: string | null;
}

/** Вход оценки: паспорт + рыночные факты ISS. */
export interface CreditStressInput {
  secid: string;
  kind: "corp" | "ofz" | "replacement" | "fx";
  faceUnit: string;
  bondType: string | null;
  yieldPercent: number | null;
  pricePercent: number | null;
  durationYears: number | null;
  maturityDate: string | null;
  offerDate: string | null;
  hasAmortization: boolean;
  dailyVolumeRub: number;
  spreadBps: number | null;
  lastTradeDate: string | null;
  marketClosed: boolean;
}

const round2 = (v: number): number => Number(v.toFixed(2));
const round4 = (v: number): number => Number(v.toFixed(4));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function parseIso(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  return y === undefined || m === undefined || d === undefined ? null : Date.UTC(y, m - 1, d);
}

/** Разница дат в календарных днях (later − earlier); null при невалидном ISO. */
export function diffIsoDays(later: string | null, earlier: string): number | null {
  if (later === null) return null;
  const a = parseIso(later);
  const b = parseIso(earlier);
  return a === null || b === null ? null : Math.round((a - b) / MS_PER_DAY);
}

/**
 * Линейная интерполяция КБД по горизонту. Нечисловые/неположительные точки
 * отбрасываются; на краях кривой — плоский кламп с clamped: true.
 */
export function interpolateZcyc(points: readonly ZcycPoint[], tenorYears: number): ZcycInterpolation | null {
  if (!Number.isFinite(tenorYears) || tenorYears <= 0 || points.length === 0) return null;
  const valid = points
    .filter((p) => Number.isFinite(p.tenorYears) && p.tenorYears > 0 && Number.isFinite(p.ytmPercent) && p.ytmPercent > 0)
    .slice()
    .sort((a, b) => a.tenorYears - b.tenorYears);
  if (valid.length === 0) return null;
  const min = valid[0]!;
  const max = valid[valid.length - 1]!;
  if (tenorYears <= min.tenorYears) return { ytmPercent: round2(min.ytmPercent), clamped: tenorYears < min.tenorYears };
  if (tenorYears >= max.tenorYears) return { ytmPercent: round2(max.ytmPercent), clamped: tenorYears > max.tenorYears };
  for (let i = 1; i < valid.length; i += 1) {
    const prev = valid[i - 1]!;
    const next = valid[i]!;
    if (tenorYears <= next.tenorYears) {
      const w = (tenorYears - prev.tenorYears) / (next.tenorYears - prev.tenorYears);
      return { ytmPercent: round2(prev.ytmPercent + w * (next.ytmPercent - prev.ytmPercent)), clamped: false };
    }
  }
  return { ytmPercent: round2(max.ytmPercent), clamped: false };
}

/** Риск-нейтральная годовая PD из кредитного спреда, без округления: s / (1 − R), кап 1. */
export function impliedAnnualPdRaw(spreadPct: number | null, recoveryRate: number = DEFAULT_RECOVERY_RATE): number | null {
  if (spreadPct === null || !Number.isFinite(spreadPct)) return null;
  if (spreadPct <= 0) return 0;
  const r = clamp(Number.isFinite(recoveryRate) ? recoveryRate : DEFAULT_RECOVERY_RATE, RECOVERY_MIN_RATE, RECOVERY_MAX_RATE);
  return clamp((spreadPct / 100) / (1 - r), 0, 1);
}

/** Риск-нейтральная годовая PD из кредитного спреда: s / (1 − R), кап 1, round4. */
export function impliedAnnualPdFromSpread(spreadPct: number | null, recoveryRate: number = DEFAULT_RECOVERY_RATE): number | null {
  const raw = impliedAnnualPdRaw(spreadPct, recoveryRate);
  return raw === null ? null : round4(raw);
}

/** Кумулятивная PD за горизонт: 1 − (1 − p)^T; T ≤ 30, некорректные входы → null. */
export function impliedCumulativePd(annualPd: number | null, horizonYears: number | null): number | null {
  if (annualPd === null || !Number.isFinite(annualPd)) return null;
  if (horizonYears === null || !Number.isFinite(horizonYears) || horizonYears <= 0) return null;
  const t = Math.min(horizonYears, MAX_HORIZON_YEARS);
  const p = clamp(annualPd, 0, 1);
  return round4(clamp(1 - Math.pow(1 - p, t), 0, 1));
}

export function notApplicableStress(reasonRu: string, zcycAsOf: string | null = null): BondCreditStress {
  return {
    applicable: false, severity: "na", gSpreadBps: null, zcycTenorYears: null, zcycYtmPercent: null,
    zcycClamped: false, zcycAsOf, horizonYears: null, impliedAnnualPd: null, impliedCumulativePd: null,
    flags: [], notApplicableReasonRu: reasonRu,
  };
}

const NA_OFZ_RU = "ОФЗ — суверенный бенчмарк КБД";
const NA_FX_RU = "Валютная / замещающая: рублёвая КБД неприменима";
const NA_FLOATER_RU = "Флоатер: YTM MOEX условна";
const NA_LINKER_RU = "Линкер: реальная доходность несопоставима с номинальной КБД";
const NA_NO_YTM_RU = "Нет рыночной YTM";

/** Отсечение спецтипов ДО вычитания КБД: причина неприменимости или null. */
export function specialTypeReasonRu(input: CreditStressInput): string | null {
  if (input.kind === "ofz") return NA_OFZ_RU;
  if (!RUB_FACE_UNITS.has(input.faceUnit) || input.kind === "fx") return NA_FX_RU;
  if (isFloaterBondType(input.bondType)) return NA_FLOATER_RU;
  if ((input.bondType ?? "").includes("индексируем")) return NA_LINKER_RU;
  if (input.yieldPercent === null || input.yieldPercent <= 0) return NA_NO_YTM_RU;
  return null;
}

/**
 * Полная оценка кредитного стресса рублёвого бонда против КБД ЦБ.
 * Спецтипы (ОФЗ/FX/флоатер/линкер/без YTM) отсекаются до вычитания КБД.
 */
export function evaluateBondCreditStress(
  input: CreditStressInput,
  zcycPoints: readonly ZcycPoint[],
  asOfDate: string,
  zcycAsOf: string | null = null,
): BondCreditStress {
  const special = specialTypeReasonRu(input);
  if (special !== null) return notApplicableStress(special, zcycAsOf);

  // Пут-оферта сокращает горизонт только когда она ещё впереди: offer > asOf
  // и (раньше погашения или погашение неизвестно); прошедшая оферта игнорируется.
  const offerEffective = input.offerDate !== null && parseIso(input.offerDate) !== null
    && input.offerDate! > asOfDate
    && (input.maturityDate === null || input.offerDate! < input.maturityDate);
  const effDate = offerEffective ? input.offerDate! : input.maturityDate;
  const effDays = diffIsoDays(effDate, asOfDate);
  const horizonYears = effDays === null ? null : Math.max(0, effDays / DAYS_PER_YEAR);
  const zcycTenor = input.durationYears !== null && input.durationYears > 0 ? input.durationYears : horizonYears;
  if (zcycTenor === null || zcycTenor <= 0) return notApplicableStress("Нет горизонта для привязки к КБД", zcycAsOf);
  const zcyc = interpolateZcyc(zcycPoints, zcycTenor);
  if (zcyc === null || horizonYears === null) return notApplicableStress("Нет данных кривой КБД", zcycAsOf);

  const gSpreadPp = round2(input.yieldPercent! - zcyc.ytmPercent);
  const gSpreadBps = Math.round((input.yieldPercent! - zcyc.ytmPercent) * 100);
  const pd1yRaw = impliedAnnualPdRaw(gSpreadPp);
  const pd1y = pd1yRaw === null ? null : round4(pd1yRaw);
  const pdCum = impliedCumulativePd(pd1yRaw, horizonYears);
  const flags = buildCreditStressFlags({ ...input, asOfDate }, gSpreadBps, horizonYears);
  if (offerEffective) flags.push({ id: "offer_horizon", severity: "info", labelRu: "Горизонт до пут-оферты, не до погашения" });

  return {
    applicable: true, severity: severityOfFlags(flags), gSpreadBps,
    zcycTenorYears: zcycTenor, zcycYtmPercent: zcyc.ytmPercent, zcycClamped: zcyc.clamped,
    zcycAsOf, horizonYears, impliedAnnualPd: pd1y, impliedCumulativePd: pdCum,
    flags, notApplicableReasonRu: null,
  };
}

/** Компактная неприменимость для ОФЗ/замещающих в скринере. */
function compactNotApplicable(group: "ofz" | "replacement"): BondCreditStress {
  return notApplicableStress(group === "ofz" ? NA_OFZ_RU : NA_FX_RU);
}

function toStressInput(row: RawBondCandidate, spreadBps: number | null): CreditStressInput {
  return {
    secid: row.secid, kind: "corp", faceUnit: row.faceUnit, bondType: row.bondType,
    yieldPercent: row.yieldPercent, pricePercent: row.pricePercent, durationYears: row.durationYears,
    maturityDate: row.matDate, offerDate: row.offerDate,
    hasAmortization: (row.bondType ?? "").toLowerCase().includes("амортизир"),
    dailyVolumeRub: row.dailyVolumeRub, spreadBps,
    lastTradeDate: row.lastTradeDate ?? null, marketClosed: row.marketClosed ?? false,
  };
}

/**
 * Обогащение ответа скринера кредитным стрессом по secid: corp_bonds — полная
 * оценка (включая REJECT), ofz/replacement — компактная неприменимость.
 * Грейды/баллы/counts не изменяются.
 */
export function enrichScreenerBondsCreditStress(
  response: ScreenerResponse,
  rawRows: readonly RawBondCandidate[],
  zcycPoints: readonly ZcycPoint[],
  zcycAsOf: string | null,
): ScreenerResponse {
  if (response.group !== "corp_bonds" && response.group !== "ofz" && response.group !== "replacement") {
    return response;
  }
  const rawBySecid = new Map(rawRows.map((r) => [r.secid, r]));
  const items = response.items.map((item: ScreenerItem): ScreenerItem => {
    if (response.group === "ofz" || response.group === "replacement") {
      return { ...item, creditStress: compactNotApplicable(response.group) };
    }
    const row = rawBySecid.get(item.secid);
    if (!row) return item;
    return {
      ...item,
      creditStress: evaluateBondCreditStress(toStressInput(row, item.spreadBps ?? null), zcycPoints, response.asOf, zcycAsOf),
    };
  });
  return { ...response, items };
}
