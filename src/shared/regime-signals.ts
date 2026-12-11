/**
 * @fileoverview Pure 4-indicator capital rotation radar (FDM -> Bonds -> Equities).
 * No fetch, no DOM, no Date.now().
 */

import { FIXED_COUPON } from "./screener-bonds";
import { daysToMaturity } from "./screener-registry";
import type {
  EquitySeriesPoint,
  RawBondCandidate,
  RotationIndicator,
  RotationSignalsResult,
  RotationSignalStatus,
  RotationVerdict,
} from "./screener-types";

const DAYS_PER_YEAR_EXACT = 365.25;
const MIN_OFZ_YEARS = 3.0;
const MAX_OFZ_YEARS = 5.0;
const MIN_OFZ_VOLUME_RUB = 20_000_000;
const MAX_OFZ_YTM = 35;

const MIN_SMA_POINTS = 180;
const SMA_WINDOW = 200;
const MIN_MOMENTUM_POINTS = 120;
const DAYS_6M = 126;
const TRADING_DAYS_YEAR = 252;

export interface RotationSignalInputs {
  keyRatePercent: number;
  rusfarAnnualPct: number;
  rusfarFallbackUsed?: boolean;
  ytmOfz3to5y: number | null;
  ofzSampleCount?: number;
  imoexSeries: EquitySeriesPoint[];
  mcftrSeries: EquitySeriesPoint[];
}

export function computeOfz3to5yYtm(
  rows: RawBondCandidate[],
  asOfDate: string,
): { ytmPercent: number | null; sampleCount: number } {
  const base = rows.filter((r) => {
    if (r.bondType !== FIXED_COUPON) return false;
    if (r.offerDate !== null && r.offerDate > asOfDate) return false;
    const days = daysToMaturity(r.matDate, asOfDate);
    if (days === null) return false;
    const yrs = days / DAYS_PER_YEAR_EXACT;
    if (yrs < MIN_OFZ_YEARS || yrs > MAX_OFZ_YEARS) return false;
    return Number.isFinite(r.yieldPercent) && r.yieldPercent > 0 && r.yieldPercent <= MAX_OFZ_YTM;
  });
  if (base.length === 0) return { ytmPercent: null, sampleCount: 0 };

  const allClosed = base.every((r) => r.marketClosed === true);
  const liquid = allClosed ? base : base.filter((r) => r.dailyVolumeRub >= MIN_OFZ_VOLUME_RUB);
  const sample = liquid.length > 0 ? liquid : base;
  const sorted = sample.map((r) => r.yieldPercent).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return { ytmPercent: Number(median.toFixed(2)), sampleCount: sample.length };
}

function cleanCloses(series: EquitySeriesPoint[]): number[] {
  const byDate = new Map<string, number>();
  for (const p of series) {
    if (p.date && Number.isFinite(p.close) && p.close > 0) byDate.set(p.date, p.close);
  }
  return Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, close]) => close);
}

function evalKeyRate(kr: number): RotationIndicator {
  const valid = Number.isFinite(kr) && kr > 0;
  const status: RotationSignalStatus = !valid
    ? "unknown"
    : kr >= 14.0 ? "red" : kr >= 11.5 ? "yellow" : "green";
  return {
    id: "key_rate",
    labelRu: "Уровень КС ЦБ",
    status,
    value: valid ? Number(kr.toFixed(2)) : null,
    actualRu: valid ? `КС ЦБ: ${kr.toFixed(2)} %` : "Нет данных КС ЦБ",
    ruleRu: "Красный ≥ 14,0 % · Жёлтый 11,5–14,0 % · Зелёный < 11,5 %",
  };
}

function evalYieldCurve(ytm: number | null, rusfar: number): RotationIndicator {
  if (ytm === null || !Number.isFinite(ytm) || !Number.isFinite(rusfar) || rusfar <= 0) {
    return {
      id: "yield_curve",
      labelRu: "Кривая ставок (ОФЗ 3–5 л. − RUSFAR)",
      status: "unknown",
      value: null,
      actualRu: "Нет данных ОФЗ 3–5 л. / RUSFAR",
      ruleRu: "Красный ≤ −0,5 п.п. · Жёлтый −0,5..+0,5 · Зелёный ≥ +0,5 п.п.",
    };
  }
  const spread = Number((ytm - rusfar).toFixed(2));
  const status: RotationSignalStatus = spread <= -0.5 ? "red" : spread >= 0.5 ? "green" : "yellow";
  return {
    id: "yield_curve",
    labelRu: "Кривая ставок (ОФЗ 3–5 л. − RUSFAR)",
    status,
    value: spread,
    actualRu: `ОФЗ ${ytm.toFixed(2)} % − RUSFAR ${rusfar.toFixed(2)} % = ${spread >= 0 ? "+" : ""}${spread.toFixed(2)} п.п.`,
    ruleRu: "Красный ≤ −0,5 п.п. · Жёлтый −0,5..+0,5 · Зелёный ≥ +0,5 п.п.",
  };
}

function evalEquityTrend(series: EquitySeriesPoint[]): RotationIndicator {
  const closes = cleanCloses(series);
  if (closes.length < MIN_SMA_POINTS) {
    return {
      id: "equity_trend",
      labelRu: "Тренд акций (IMOEX / SMA-200)",
      status: "unknown",
      value: null,
      actualRu: `Недостаточно истории (${closes.length} < ${MIN_SMA_POINTS} дн.)`,
      ruleRu: "Красный < 0,97 · Жёлтый 0,97–1,02 · Зелёный > 1,02",
    };
  }
  const tail = closes.slice(-SMA_WINDOW);
  const sma = tail.reduce((s, v) => s + v, 0) / tail.length;
  const last = closes[closes.length - 1]!;
  const ratio = Number((last / sma).toFixed(3));
  const status: RotationSignalStatus = ratio < 0.97 ? "red" : ratio > 1.02 ? "green" : "yellow";
  return {
    id: "equity_trend",
    labelRu: "Тренд акций (IMOEX / SMA-200)",
    status,
    value: ratio,
    actualRu: `IMOEX / SMA-200 = ×${ratio.toFixed(2)}`,
    ruleRu: "Красный < 0,97 · Жёлтый 0,97–1,02 · Зелёный > 1,02",
  };
}

function evalEquityVsCash(series: EquitySeriesPoint[], rusfar: number): RotationIndicator {
  const closes = cleanCloses(series);
  if (closes.length < MIN_MOMENTUM_POINTS || !Number.isFinite(rusfar) || rusfar <= 0) {
    return {
      id: "equity_vs_cash",
      labelRu: "Импульс 6M к кэшу (MCFTR − кэш 6M)",
      status: "unknown",
      value: null,
      actualRu: `Недостаточно истории (${closes.length} < ${MIN_MOMENTUM_POINTS} дн.)`,
      ruleRu: "Красный < −2,0 п.п. · Жёлтый −2,0..+2,0 · Зелёный > +2,0 п.п.",
    };
  }
  const span = Math.min(DAYS_6M, closes.length - 1);
  const base = closes[closes.length - 1 - span]!;
  const last = closes[closes.length - 1]!;
  const eq6m = (last / base - 1) * 100;
  const cash6m = rusfar * (span / TRADING_DAYS_YEAR);
  const spread = Number((eq6m - cash6m).toFixed(2));
  const status: RotationSignalStatus = spread < -2.0 ? "red" : spread > 2.0 ? "green" : "yellow";
  return {
    id: "equity_vs_cash",
    labelRu: "Импульс 6M к кэшу (MCFTR − кэш 6M)",
    status,
    value: spread,
    actualRu: `MCFTR 6M: ${eq6m >= 0 ? "+" : ""}${eq6m.toFixed(1)} % vs кэш 6M: +${cash6m.toFixed(1)} % (${spread >= 0 ? "+" : ""}${spread.toFixed(2)} п.п.)`,
    ruleRu: "Красный < −2,0 п.п. · Жёлтый −2,0..+2,0 · Зелёный > +2,0 п.п.",
  };
}

export function evaluateRotationSignals(input: RotationSignalInputs): RotationSignalsResult {
  const i1 = evalKeyRate(input.keyRatePercent);
  const i2 = evalYieldCurve(input.ytmOfz3to5y, input.rusfarAnnualPct);
  const i3 = evalEquityTrend(input.imoexSeries);
  const i4 = evalEquityVsCash(input.mcftrSeries, input.rusfarAnnualPct);

  let verdict: RotationVerdict;
  let verdictLabelRu: string;
  let fdmTargetRangeRu: string;
  let equityTargetRangeRu: string;
  let summaryRu: string;
  let dCapReminderRu: string | null = null;

  if (i1.status === "red" || i1.status === "unknown") {
    verdict = "HOLD_CASH";
    verdictLabelRu = "Держать ядро в ФДМ (50–60 %)";
    fdmTargetRangeRu = "50–60 %";
    equityTargetRangeRu = "0 %";
    summaryRu = i2.status === "green"
      ? "ОФЗ уже платят премию к кэшу — допустимы точечные покупки в рамках квоты Плана, массовый вывод из ФДМ после снижения КС ниже 14 %."
      : "Высокая ключевая ставка делает денежный рынок максимально эффективным без процентного риска.";
  } else if (i3.status === "green" && i4.status === "green") {
    verdict = "ROTATE_TO_EQUITIES";
    verdictLabelRu = "Окно для акций (10–15 %), ФДМ 20–25 %";
    fdmTargetRangeRu = "20–25 %";
    equityTargetRangeRu = "10–15 %";
    summaryRu = "Ставка ниже 14 %, а индекс акций в устойчивом восходящем тренде и обгоняет денежный рынок.";
    dCapReminderRu = "Перед увеличением доли акций проверьте запас D_cap и стоп-связку в «Советнике».";
  } else if (i1.status === "green" || i2.status === "green" || (input.keyRatePercent < 13.0 && i2.status !== "red")) {
    verdict = "ROTATE_TO_BONDS";
    verdictLabelRu = "Перекладка ФДМ → ОФЗ/корпораты (ФДМ 30–40 %)";
    fdmTargetRangeRu = "30–40 %";
    equityTargetRangeRu = "0 %";
    summaryRu = "Ключевая ставка ниже пика и/или ОФЗ дают премию к кэшу — время фиксировать доходность в облигациях.";
  } else {
    verdict = "HOLD_CASH";
    verdictLabelRu = "Держать ядро в ФДМ (50–60 %)";
    fdmTargetRangeRu = "50–60 %";
    equityTargetRangeRu = "0 %";
    summaryRu = "Переходная зона КС, но премия облигаций и тренд акций ещё не подтверждены — сохранять защитное ядро ФДМ.";
  }

  return {
    verdict,
    verdictLabelRu,
    fdmTargetRangeRu,
    equityTargetRangeRu,
    summaryRu,
    dCapReminderRu,
    rusfarFallbackUsed: Boolean(input.rusfarFallbackUsed),
    ofzSampleCount: input.ofzSampleCount ?? 0,
    indicators: [i1, i2, i3, i4],
  };
}
