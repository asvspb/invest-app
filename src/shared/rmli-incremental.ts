/**
 * @fileoverview RMLI Этап R4: каталог 26 дополнительных кандидатов-факторов
 * (10 якорных рядов + 3 из rmli_iss_daily + 13 опциональных винтажей) и
 * строгий парный инкрементальный отбор: ΔLogLoss_OOS / ΔBrier / HAC
 * Diebold–Mariano (Newey–West) / BY-FDR. Чистый модуль: боевая модель
 * Core-10 не меняется — выводится вердикт ADMIT / REJECT.
 */

import { applyByFdr } from "./rmli-stats";
import { annotateCausal, evaluateMarketHorizonModel } from "./rmli-calibration";
import {
  RMLI_POST_2022_START,
  type RmliHorizonDays,
  type RmliTransformKind,
} from "./rmli-types";
import type { RmliFeatureColumn, RmliTxMarketId } from "./rmli-model-types";

/** Клип вероятности в бинарном лог-лоссе. */
const LOG_LOSS_CLIP_LO = 1e-4;
const LOG_LOSS_CLIP_HI = 1 - 1e-4;
/** Порог значимого улучшения среднего лог-лосса. */
const MIN_DELTA_LOG_LOSS = -0.005;
/** Минимум эффективного объёма парных точек для допуска. */
const MIN_NEFF_ADMIT = 6;
const FDR_ALPHA_DEFAULT = 0.10;

export type RmliDerivedId =
  | "cny_rub_vol21"
  | "imoex_vol21"
  | "breadth_sma50"
  | "breadth_sma200"
  | "erp_proxy"
  | "imoexf_basis"
  | "brent_rub";

export type RmliExtendedSource =
  | { kind: "candle"; ticker: string }
  | { kind: "history"; seriesId: string }
  | { kind: "vintage"; vintageId: string }
  | { kind: "iss"; issSeriesId: string }
  | { kind: "derived"; derivedId: RmliDerivedId };

export interface RmliExtendedSpec {
  id: string;
  labelRu: string;
  source: RmliExtendedSource;
  transform: RmliTransformKind;
}

/**
 * Каталог 26 дополнительных кандидатов (docs/plan-rmli.md §4.3): отсутствующие
 * в БД ряды сервер пропускает без ошибок (массив null → колонка неактивна).
 */
export const RMLI_EXTENDED_SPECS: readonly RmliExtendedSpec[] = [
  { id: "key_rate", labelRu: "Ключевая ставка ЦБ", source: { kind: "candle", ticker: "KEYRATE" }, transform: "level" },
  { id: "ofz_5y", labelRu: "Доходность ОФЗ 5Y", source: { kind: "candle", ticker: "RU05Y" }, transform: "level" },
  { id: "ofz_in_real_yield", labelRu: "Инфляционные ожидания рынка (breakeven 5Y, винтаж)", source: { kind: "vintage", vintageId: "breakeven_5y" }, transform: "level" },
  { id: "cny_rub_vol21", labelRu: "21-д волатильность CNY/RUB", source: { kind: "derived", derivedId: "cny_rub_vol21" }, transform: "level" },
  { id: "brent_rub", labelRu: "Brent в рублях (cb.f × USD/RUB ЦБ)", source: { kind: "derived", derivedId: "brent_rub" }, transform: "log_ret_21d" },
  { id: "breadth_sma50", labelRu: "Ширина IMOEX > SMA50", source: { kind: "derived", derivedId: "breadth_sma50" }, transform: "level" },
  { id: "breadth_sma200", labelRu: "Ширина IMOEX > SMA200", source: { kind: "derived", derivedId: "breadth_sma200" }, transform: "level" },
  { id: "imoex_vol21", labelRu: "21-д волатильность IMOEX", source: { kind: "derived", derivedId: "imoex_vol21" }, transform: "level" },
  { id: "erp_proxy", labelRu: "ERP-прокси (TR/IMOEX 1Y − ОФЗ 5Y)", source: { kind: "derived", derivedId: "erp_proxy" }, transform: "level" },
  { id: "gold_mom", labelRu: "Моментум золота ЦБ (лаг +1 д.)", source: { kind: "history", seriesId: "cbr:gold" }, transform: "log_ret_21d" },
  { id: "rvi_level", labelRu: "Индекс волатильности RVI (ISS)", source: { kind: "iss", issSeriesId: "RVI" }, transform: "level" },
  { id: "imoexf_basis", labelRu: "Базис фьючерса IMOEXF (ISS)", source: { kind: "derived", derivedId: "imoexf_basis" }, transform: "level" },
  { id: "rusfar_cny_level", labelRu: "Ставка юаневого репо RUSFARCNY (ISS)", source: { kind: "iss", issSeriesId: "RUSFARCNY" }, transform: "level" },
  { id: "cpi_weekly", labelRu: "Недельная инфляция (винтаж)", source: { kind: "vintage", vintageId: "cpi_weekly" }, transform: "level" },
  { id: "cpi_saar", labelRu: "Инфляция SAAR (винтаж)", source: { kind: "vintage", vintageId: "cpi_saar" }, transform: "level" },
  { id: "corp_price_exp", labelRu: "Ценовые ожидания бизнеса (винтаж)", source: { kind: "vintage", vintageId: "corp_price_exp" }, transform: "level" },
  { id: "cbr_bci", labelRu: "Базовый индекс ЦБ (винтаж)", source: { kind: "vintage", vintageId: "cbr_bci" }, transform: "level" },
  { id: "minfin_fx_ops", labelRu: "Операции Минфина на FX (винтаж)", source: { kind: "vintage", vintageId: "minfin_fx_ops" }, transform: "level" },
  { id: "oil_gas_rev", labelRu: "Нефтегазовые доходы бюджета (винтаж)", source: { kind: "vintage", vintageId: "oil_gas_rev" }, transform: "level" },
  { id: "budget_deficit", labelRu: "Дефицит бюджета (винтаж)", source: { kind: "vintage", vintageId: "budget_deficit" }, transform: "level" },
  { id: "ofz_auctions", labelRu: "Аукционы ОФЗ (винтаж)", source: { kind: "vintage", vintageId: "ofz_auctions" }, transform: "level" },
  { id: "credit_impulse_corp", labelRu: "Кредитный импульс корпоратов (винтаж)", source: { kind: "vintage", vintageId: "credit_impulse_corp" }, transform: "level" },
  { id: "credit_impulse_ret", labelRu: "Кредитный импульс ритейла (винтаж)", source: { kind: "vintage", vintageId: "credit_impulse_ret" }, transform: "level" },
  { id: "bank_liquidity", labelRu: "Ликвидность банковского сектора (винтаж)", source: { kind: "vintage", vintageId: "bank_liquidity" }, transform: "level" },
  { id: "dep_top10_cbr", labelRu: "Депозиты топ-10 банков ЦБ (винтаж)", source: { kind: "vintage", vintageId: "dep_top10_cbr" }, transform: "level" },
  { id: "npl_share", labelRu: "Доля NPL (винтаж)", source: { kind: "vintage", vintageId: "npl_share" }, transform: "level" },
];

export interface IncrementalCandidateParams {
  featureCols: readonly RmliFeatureColumn[];
  candidateCol: RmliFeatureColumn;
  y: ReadonlyArray<number | null>;
  axisDates: readonly string[];
  horizonDays: RmliHorizonDays;
  market: RmliTxMarketId;
}

export interface IncrementalCandidateVerdict {
  market: RmliTxMarketId;
  candidateId: string;
  nPaired: number;
  nEff: number;
  deltaLogLoss: number;
  deltaBrier: number;
  dmT: number;
  pOneSided: number;
  byQ: number | null;
  admitted: boolean;
}

function clipP(p: number): number {
  return Math.min(LOG_LOSS_CLIP_HI, Math.max(LOG_LOSS_CLIP_LO, p));
}

function binaryLogLoss(p: number, outcome: 0 | 1): number {
  const pc = clipP(p);
  return -(outcome * Math.log(pc) + (1 - outcome) * Math.log(1 - pc));
}

/** Одностороннее p для H_1: E[d] < 0 (нормальное приближение, как в rmli-stats). */
export function normalCdf(z: number): number {
  const t = Math.abs(z) / Math.SQRT2;
  const poly = 1 + 0.196854 * t + 0.115194 * t * t + 0.000344 * t ** 3 + 0.019527 * t ** 4;
  const erfc = 1 / poly ** 4;
  return z >= 0 ? 1 - erfc / 2 : erfc / 2;
}

function lagAutocorr(xs: readonly number[], mx: number, lag: number): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i += 1) {
    const dx = xs[i]! - mx;
    if (i >= lag) num += dx * (xs[i - lag]! - mx);
    den += dx * dx;
  }
  return den <= 1e-12 ? 0 : num / den;
}

/**
 * HAC Diebold–Mariano t-статистика по ряду разностей потерь d_t:
 * Newey–West дисперсия с лагом L = horizon − 1, бартлеттовские веса.
 */
export function dieboldMarianoT(d: readonly number[], horizonDays: number): { t: number; nEff: number } {
  const n = d.length;
  const mx = d.reduce((acc, v) => acc + v, 0) / n;
  let sNw = 0;
  for (const v of d) sNw += (v - mx) ** 2;
  const bigL = Math.max(1, horizonDays - 1);
  for (let ell = 1; ell <= bigL; ell += 1) {
    let cov = 0;
    for (let k = ell; k < n; k += 1) cov += (d[k]! - mx) * (d[k - ell]! - mx);
    sNw += 2 * (1 - ell / (bigL + 1)) * cov;
  }
  const variance = Math.max(sNw / n ** 2, 1e-18);
  let rhoSum = 0;
  for (let ell = 1; ell <= bigL; ell += 1) rhoSum += (1 - ell / n) * lagAutocorr(d, mx, ell);
  const nEff = Math.min(n, Math.max(MIN_NEFF_ADMIT - 1, n / (1 + 2 * rhoSum)));
  return { t: mx / Math.sqrt(variance), nEff };
}

/**
 * Парный OOS-тест «Core-10 + candidate» против «Core-10»: общее пересечение
 * post-2022 точек обеих моделей (одни и те же даты), HAC DM, BY-FDR снаружи.
 */
export function evaluateIncrementalCandidate(params: IncrementalCandidateParams): Omit<IncrementalCandidateVerdict, "byQ" | "admitted"> {
  const core = annotateCausal(
    evaluateMarketHorizonModel({ ...params, featureCols: params.featureCols }).points,
    params.horizonDays,
  );
  const ext = annotateCausal(
    evaluateMarketHorizonModel({
      ...params,
      featureCols: [...params.featureCols, params.candidateCol],
    }).points,
    params.horizonDays,
  );
  const post = (points: ReturnType<typeof annotateCausal>): Map<number, number> => {
    const map = new Map<number, number>();
    for (const p of points) {
      if (params.axisDates[p.t]! < RMLI_POST_2022_START) continue;
      if (p.pCal === undefined || !Number.isFinite(p.pCal) || p.y === null) continue;
      map.set(p.t, p.pCal);
    }
    return map;
  };
  const coreMap = post(core);
  const extMap = post(ext);
  const dLoss: number[] = [];
  const dBrier: number[] = [];
  for (const [t, pCore] of coreMap) {
    const pExt = extMap.get(t);
    if (pExt === undefined) continue;
    const outcome = (params.y[t]! > 0 ? 1 : 0) as 0 | 1;
    dLoss.push(binaryLogLoss(pExt, outcome) - binaryLogLoss(pCore, outcome));
    dBrier.push((pExt - outcome) ** 2 - (pCore - outcome) ** 2);
  }
  const mean = (arr: readonly number[]): number => arr.reduce((acc, v) => acc + v, 0) / arr.length;
  if (dLoss.length === 0) {
    return { market: params.market, candidateId: params.candidateCol.id, nPaired: 0, nEff: 0, deltaLogLoss: 0, deltaBrier: 0, dmT: 0, pOneSided: 1 };
  }
  const { t, nEff } = dieboldMarianoT(dLoss, params.horizonDays);
  return {
    market: params.market,
    candidateId: params.candidateCol.id,
    nPaired: dLoss.length,
    nEff,
    deltaLogLoss: mean(dLoss),
    deltaBrier: mean(dBrier),
    dmT: t,
    pOneSided: normalCdf(t),
  };
}

/**
 * Групповой допуск: applyByFdr по p-значениям кандидатов, затем строгая
 * формула допуска (значимое улучшение лог-лосса и Brier, BY q, N_eff).
 */
export function applyIncrementalAdmission(
  rows: Array<Omit<IncrementalCandidateVerdict, "byQ" | "admitted">>,
  fdrAlpha = FDR_ALPHA_DEFAULT,
): IncrementalCandidateVerdict[] {
  const byQ = applyByFdr(rows.map((r) => (r.nPaired > 0 ? r.pOneSided : null)));
  return rows.map((row, i) => {
    const q = byQ[i] ?? null;
    return {
      ...row,
      byQ: q,
      admitted: row.deltaLogLoss < MIN_DELTA_LOG_LOSS
        && row.deltaBrier < 0
        && q !== null && q <= fdrAlpha
        && row.nEff >= MIN_NEFF_ADMIT,
    };
  });
}
