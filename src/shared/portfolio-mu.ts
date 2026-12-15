/**
 * @fileoverview Expected return μ(H) per methodology §6.1 (docs/portfolio-construction-methodology.md):
 * economic rules instead of historical sample means. One ruble scale, annual fractions.
 *  - ФДМ / короткие вклады: текущая ставка с поправкой на ожидаемую траекторию G-кривой ЦБ;
 *  - ОФЗ-ПД лестница: YTM доски MOEX (факт);
 *  - корпораты AAA–AA: YTM − E[CL], E[CL] = PD × LGD;
 *  - замещающие: YTM + E[ΔFX] − E[CL] − c_infra;
 *  - акции: r_f_avg + ERP_RU с нижним полом π + 2 п.п.;
 *  - золото: реальная доходность × (1 + π_USD) × (1 + E[ΔFX]) − TER.
 * Pure functions, no DOM. Единственный value-import — ASSET_ORDER (порядок вектора μ);
 * остальные связи — только типы, поэтому цикла с advisor-portfolio нет.
 */

import { ASSET_ORDER } from "./advisor-order";
import type { AdvisorReinvestConfig, AssetClassId } from "./advisor-types";
import {
  DEFAULT_ADVISOR_REINVEST,
  effectiveCorporateMu,
  effectiveOfzLadderMu,
  forwardAverage,
  forwardRateAt,
} from "./portfolio-bond-mu";

export { forwardAverage, forwardRateAt };

export type ProvenanceTag = "fact" | "model";
export interface MuModelInputs {
  /** Срез рыночных данных, YYYY-MM-DD. */
  asOfDate: string;
  /** Горизонт H из профиля, лет. */
  horizonYears: number;
  /** Ставка НДФЛ, доля (0.13). */
  taxRate: number;
  /** Спотовая ключевая ставка ЦБ [fact]. */
  spotKeyRate: number;
  /** Нейтральная номинальная ключевая ставка на конце горизонта [model]. */
  terminalKeyRate: number;
  /** Скорость сходимости спот → terminal, лет (период полураспада) [model]. */
  rateHalfLifeYears: number;
  /** Топ-APR вкладов на 1 год [model]. */
  depositApr1Y: number;
  /** YTM лестницы ОФЗ 2029–2031 [fact, MOEX TQOB]. */
  ytmOfzLadder: number;
  /** YTM корпоратов AAA–AA ≤3 лет [fact/срез]. */
  ytmCorpAa: number;
  /** Годовая вероятность дефолта AAA–AA [model]. */
  corpPdAnnual: number;
  /** Loss given default [model, §6.1]. */
  lgd: number;
  /** YTM замещающих USD-выпусков [fact/срез]. */
  ytmReplacementUsd: number;
  /** Годовая PD эмитентов ЗО [model]. */
  replacementPdAnnual: number;
  /** Премия за инфраструктурный/конвертационный риск ЗО [model]. */
  cInfra: number;
  /** Ожидаемая инфляция: РФ [model, не сверена с первоисточником] и США [model]. */
  piRub: number;
  piUsd: number;
  /** Премия за риск акций РФ поверх r_f_avg [model]. */
  erpRu: number;
  /** Реальная доходность золота 0…0.02 [model, §6.1] и TER+спред фонда [model]. */
  goldRealReturn: number;
  goldTer: number;
  /** Режим реинвестирования купонов и погашений облигаций [model]. */
  reinvest?: AdvisorReinvestConfig;
}

export interface ClassMuBreakdown {
  muGross: number;
  muNet: number;
  provenance: ProvenanceTag;
  formulaRu: string; // краткая расшифровка для UI/аудита
}

/** Breakdown по всем классам — единый объект для витрины, гейтов и налогового слоя. */
export type MuByClass = Record<AssetClassId, ClassMuBreakdown>;

/**
 * Defaults. Срез рынка — 2026-12-03 (последнее закрытие; КС ЦБ — 04.12.2026).
 * Источники рыночных полей (см. docs/investment-plan-v2.md §8):
 *  spotKeyRate 14,00 % — cbr.ru/hd_base/KeyRate;
 *  ytmOfzLadder 15,605 % — MOEX ISS TQOB, SU26242RMFS6 15,20 + SU26239RMFS2 16,01 (50/50);
 *  ytmCorpAa 15,96 % — TQCB, медиана 6 ликвидных фикс-купонных РЖД 1,5–3,5 г.
 *    (оборот ≥ 5 млн ₽; ЗО/линкеры/амортизационные выпуски исключены);
 *  ytmReplacementUsd 9,02 % — TQCB, YIELDCLOSE ГазКап3P13 (USD-номинал, 2028-05-02);
 *  depositApr1Y 13,325 % — cbr.ru/statistics/avgprocstav, топ-10 банков, все сроки,
 *    III декада XI.2026 (1Y-разбивки на странице нет);
 *  piRub 4,4 % — макроопрос ЦБ, медианы ИПЦ дек-к-дек 2027 5,0 / 2028 4,2 / 2029 4,0
 *    (2030 не покрыт опросом, продлён 2029).
 * Структурные [model]-параметры НЕ менялись вместе со срезом:
 * terminalKeyRate 8 % — нейтральная номинальная при цели 4 % и реальной 2–3 %;
 * rateHalfLifeYears 2 — цикл смягчения ЦБ 18–24 мес.; corpPdAnnual 0.5 % — средняя
 * годовая PD AAA–AA РФ без ВДО; replacementPdAnnual 1 % — эмитенты ЗО (инфраструктурный
 * риск); cInfra 0.5 % — конвертация/расчёты; erpRu 4 % — премия поверх r_f; goldRealReturn
 * 0.5 % — низ диапазона §6.1; goldTer 1 % — TER+спред фонда.
 */
export const DEFAULT_MU_INPUTS: MuModelInputs = {
  asOfDate: "2026-12-03",
  horizonYears: 4,
  taxRate: 0.13,
  spotKeyRate: 0.14,
  terminalKeyRate: 0.08,
  rateHalfLifeYears: 2,
  depositApr1Y: 0.13325,
  ytmOfzLadder: 0.15605,
  ytmCorpAa: 0.1596,
  corpPdAnnual: 0.005,
  lgd: 0.6,
  ytmReplacementUsd: 0.0902,
  replacementPdAnnual: 0.01,
  cInfra: 0.005,
  piRub: 0.044,
  piUsd: 0.025,
  erpRu: 0.04,
  goldRealReturn: 0.005,
  goldTer: 0.01,
  reinvest: DEFAULT_ADVISOR_REINVEST,
};

const MIN_FLOOR_REAL_SPREAD = 0.02;

/** r_f_avg(H) = среднее на [0, H]; предел H → 0 равен spot, H → ∞ стремится к terminal. */
export function averageShortRate(inputs: MuModelInputs): number {
  return forwardAverage(
    inputs.spotKeyRate, inputs.terminalKeyRate, inputs.rateHalfLifeYears, 0, inputs.horizonYears,
  );
}

/** Средняя форвардная чистая ставка на оставшемся горизонте [1, H] для calcRiskCapacity. */
export function riskFreeForwardNet(inputs: MuModelInputs): number {
  const fwdGross = forwardAverage(
    inputs.spotKeyRate,
    inputs.terminalKeyRate,
    inputs.rateHalfLifeYears,
    1,
    Math.max(1, inputs.horizonYears),
  );
  return fwdGross * (1 - inputs.taxRate);
}

function depositGross(inputs: MuModelInputs): number {
  const horizon = inputs.horizonYears;
  if (horizon <= 1) return inputs.depositApr1Y;
  const reinvested = forwardAverage(
    inputs.spotKeyRate, inputs.terminalKeyRate, inputs.rateHalfLifeYears, 1, horizon,
  );
  return (inputs.depositApr1Y + (horizon - 1) * reinvested) / horizon;
}

function fxDrift(inputs: MuModelInputs): number {
  return (1 + inputs.piRub) / (1 + inputs.piUsd) - 1;
}

function build(
  inputs: MuModelInputs,
  muGross: number,
  provenance: ProvenanceTag,
  formulaRu: string,
): ClassMuBreakdown {
  return { muGross, muNet: muGross * (1 - inputs.taxRate), provenance, formulaRu };
}

function reinvestLabelRu(reinvest: AdvisorReinvestConfig): string {
  const shiftNote = reinvest.mode !== "none" && reinvest.yieldShiftPp !== 0
    ? ` (${reinvest.yieldShiftPp > 0 ? "+" : ""}${reinvest.yieldShiftPp} п.п.)`
    : "";
  if (reinvest.mode === "fdm_curve") return `реинвест ФДМ r(t)${shiftNote}`;
  if (reinvest.mode === "target_roll") return `ролловер КС+спред${shiftNote}`;
  return "без реинвеста 0%";
}

/** Вектор ожидаемых доходностей по §6.1 для заданного горизонта и инфляции. */
export function buildExpectedReturns(
  inputs: MuModelInputs,
): Record<AssetClassId, ClassMuBreakdown> {
  const reinvest = inputs.reinvest ?? DEFAULT_ADVISOR_REINVEST;
  const curve = {
    spot: inputs.spotKeyRate,
    terminal: inputs.terminalKeyRate,
    halfLifeYears: inputs.rateHalfLifeYears,
  };
  const modeNote = reinvestLabelRu(reinvest);
  const rf = averageShortRate(inputs);
  const equityFloor = inputs.piRub + MIN_FLOOR_REAL_SPREAD;
  const equity = Math.max(rf + inputs.erpRu, equityFloor);
  return {
    money_market: build(inputs, rf, "model", "r_f_avg(H) по G-кривой ЦБ"),
    ofz_pd_ladder: build(
      inputs,
      effectiveOfzLadderMu(inputs.ytmOfzLadder, inputs.horizonYears, curve, reinvest),
      "model",
      `YTM ${(inputs.ytmOfzLadder * 100).toFixed(2)}% (MOEX TQOB) → ${modeNote}`,
    ),
    corporate_bonds: build(
      inputs,
      effectiveCorporateMu(inputs.ytmCorpAa, inputs.corpPdAnnual * inputs.lgd, inputs.horizonYears, curve, reinvest),
      "model",
      `YTM_corp − PD·LGD → ${modeNote}`,
    ),
    replacement_bonds: build(
      inputs,
      inputs.ytmReplacementUsd + fxDrift(inputs)
        - inputs.replacementPdAnnual * inputs.lgd - inputs.cInfra,
      "model",
      "YTM_usd + E[ΔFX] − PD·LGD − c_infra (ролловер ЗО28 внутри USD-класса)",
    ),
    gold: build(
      inputs,
      (1 + inputs.goldRealReturn) * (1 + inputs.piUsd) * (1 + fxDrift(inputs)) - 1 - inputs.goldTer,
      "model",
      "(1+r_real)·(1+π_usd)·(1+E[ΔFX]) − 1 − TER",
    ),
    index_equities: build(
      inputs,
      equity,
      "model",
      "max(r_f_avg + ERP_RU, π_RU + 2 п.п.)",
    ),
    bank_deposits: build(inputs, depositGross(inputs), "model", "APR 1 г → реинвест по G-кривой"),
  };
}

/** Контекст, который приходит из профиля «Советника»: горизонт, инфляция, спот КС. */
export interface MuContext {
  horizonYears: number;
  piRub: number;
  /** Спотовая ключевая ставка, % годовых (request.keyRatePercent / UI). */
  keyRatePercent: number;
  reinvest?: AdvisorReinvestConfig;
}

/**
 * Один вход μ на весь экран. Переопределяем только то, что задаёт профиль; остальные
 * входы — срез DEFAULT_MU_INPUTS. depositApr1Y не выводится из КС: это отдельный
 * рыночный вход (топ-APR), связка «КС → вклады» — предмет отдельной сверки.
 */
export function muInputsFor(ctx: MuContext): MuModelInputs {
  return {
    ...DEFAULT_MU_INPUTS,
    horizonYears: ctx.horizonYears,
    piRub: ctx.piRub,
    spotKeyRate: ctx.keyRatePercent / 100,
    reinvest: ctx.reinvest ?? DEFAULT_ADVISOR_REINVEST,
  };
}

/** μ_net в порядке ASSET_ORDER — для гейтов, CVaR и аудита. */
export function muNetVector(mu: MuByClass): number[] {
  return ASSET_ORDER.map((id) => mu[id].muNet);
}

export const MU_SNAPSHOT_AS_OF = "2026-12-03";
export const MU_SNAPSHOT_MAX_AGE_DAYS = 30;
const MS_PER_DAY = 86_400_000;

function mskToday(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
}

/** Calendar age of the manual μ/YTM snapshot in days (Infinity if unparseable). */
export function muSnapshotAgeDays(asOfDate: string, today = mskToday()): number {
  const asOf = Date.parse(`${asOfDate}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(asOf) || !Number.isFinite(now)) return Number.POSITIVE_INFINITY;
  return Math.floor((now - asOf) / MS_PER_DAY);
}

export function isMuSnapshotStale(asOfDate: string, today = mskToday()): boolean {
  return muSnapshotAgeDays(asOfDate, today) > MU_SNAPSHOT_MAX_AGE_DAYS;
}
