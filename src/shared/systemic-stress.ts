/**
 * @fileoverview «Радар системного стресса» — 5 объективных осей рынка РФ
 * (docs/plan-default-probability.md, Этап 2, Контур A). Чистое ядро без
 * DOM/Express: вход — числа или null, выход — статус оси и нейтральные
 * подписи; без торговых рекомендаций и «% дефолта» (regex-замок A7).
 */

export type StressLevel = "calm" | "elevated" | "high" | "critical" | "na";

export type StressAxisId = "zcyc_curve" | "ks_policy" | "money_liquidity" | "export_fiscal" | "flight_to_safety";

export interface StressAxis {
  id: StressAxisId;
  labelRu: string;
  chartTicker: string;
  status: StressLevel;
  actualRu: string;
  detailRu: string;
}

export interface MarketStressSnapshot {
  asOf: string;
  overallLevel: StressLevel;
  overallLabelRu: string;
  disclaimer: string;
  axes: StressAxis[];
}

export const SYSTEMIC_STRESS_DISCLAIMER_RU =
  "Сводный индикатор рыночного напряжения по кривой ОФЗ, ставкам ЦБ и макро-рацио. " +
  "Не является оценкой вероятности суверенного дефолта или инвестиционной рекомендацией.";

const OVERALL_LABELS: Record<StressLevel, string> = {
  calm: "Спокойно",
  elevated: "Повышенное напряжение",
  high: "Высокое напряжение",
  critical: "Критическое напряжение",
  na: "Недостаточно данных",
};

const PCT_SIGN = "%";
const PP_UNIT = "п.п.";
const MIN_ACTIVE_AXES = 3;
const DELTA_WINDOW = 20;
const DELTA_MIN_POINTS = DELTA_WINDOW + 1;
const MEDIAN_WINDOW = 3;

/** Δ20д: last − points[len−21] строго при len ≥ 21, иначе null (урок короткой истории). */
export function delta20dClose(points: ReadonlyArray<{ close: number }>): number | null {
  const last = points[points.length - 1];
  const prev = points[points.length - 1 - DELTA_WINDOW];
  if (points.length < DELTA_MIN_POINTS || !last || !prev) return null;
  return Number((last.close - prev.close).toFixed(2));
}

/** Медиана последних N сессий (защита от однодневного пика: A3). */
export function medianLast(values: ReadonlyArray<number>): number | null {
  const sorted = [...values].slice(-MEDIAN_WINDOW).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid];
  const lo = sorted[mid - 1];
  if (hi === undefined) return null;
  const v = sorted.length % 2 === 1 ? hi : lo === undefined ? hi : (lo + hi) / 2;
  return Number(v.toFixed(2));
}
function fmtNum(v: number): string {
  return v.toFixed(2).replace(".", ",");
}
function fmtPct(v: number | null): string {
  return v === null ? "—" : `${fmtNum(v)} ${PCT_SIGN}`;
}
function fmtPp(v: number | null): string {
  if (v === null) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${fmtNum(Math.abs(v))} ${PP_UNIT}`;
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

export interface ZcycCurveInput {
  ru02yPct: number | null;
  ru10yPct: number | null;
  slope10y2yPp: number | null;
  delta20dMaxPp: number | null;
}

/** Ось 1 — стресс кривой КБД (SYN:ZCYC_10Y2Y). */
export function evaluateZcycCurveAxis(input: ZcycCurveInput): StressAxis {
  const max = maxNullable(input.ru02yPct, input.ru10yPct);
  const { slope10y2yPp: slope, delta20dMaxPp: delta } = input;
  let status: StressLevel = "na";
  if (max !== null || slope !== null || delta !== null) {
    status = "calm";
    if ((max !== null && max >= 20) || (delta !== null && delta >= 2.5) || (slope !== null && slope <= -3.5)) {
      status = "critical";
    } else if ((max !== null && max >= 17) || (delta !== null && delta >= 1.5) || (slope !== null && slope <= -2)) {
      status = "high";
    } else if ((max !== null && max >= 14.5) || (delta !== null && delta >= 0.8) || (slope !== null && slope < 0)) {
      status = "elevated";
    }
  }
  return {
    id: "zcyc_curve",
    labelRu: "Кривая ОФЗ (уровень и Δ20д)",
    chartTicker: "SYN:ZCYC_10Y2Y",
    status,
    actualRu: `макс. 2Y/10Y ${fmtPct(max)} · наклон 10Y−2Y ${fmtPp(slope)} · Δ20д ${fmtPp(delta)}`,
    detailRu: `Пороги: макс ≥14,5 ${PCT_SIGN} / Δ20д ≥0,8 ${PP_UNIT} / инверсия <0 ${PP_UNIT}.`,
  };
}

export interface KsPolicyInput {
  ksExpect1yPp: number | null;
  keyRatePct: number | null;
  deltaKeyRate20dPp: number | null;
  deltaRu10y20dPp: number | null;
}

/** Ось 2 — ожидания по КС и эффективность ДКП (SYN:KS_EXPECT_1Y). */
export function evaluateKsPolicyAxis(input: KsPolicyInput): StressAxis {
  const { ksExpect1yPp: ks, keyRatePct: kr, deltaKeyRate20dPp: dKr, deltaRu10y20dPp: d10 } = input;
  let status: StressLevel = "na";
  if (ks !== null || kr !== null || dKr !== null || d10 !== null) {
    status = "calm";
    if (ks !== null && ks > 2.5) status = "critical";
    else if (dKr !== null && dKr >= 1.0 && d10 !== null && d10 >= 1.0) status = "critical";
    else if (ks !== null && ks > 1.5) status = "high";
    else if (kr !== null && kr >= 18) status = "high";
    else if (ks !== null && ks > 0.8) status = "elevated";
    else if (kr !== null && kr >= 15) status = "elevated";
  }
  return {
    id: "ks_policy",
    labelRu: "Ожидания по КС и ДКП",
    chartTicker: "SYN:KS_EXPECT_1Y",
    status,
    actualRu: `1Y−КС ${fmtPp(ks)} · КС ${fmtPct(kr)} · Δ20д КС ${fmtPp(dKr)} · Δ20д 10Y ${fmtPp(d10)}`,
    detailRu: `Пороги: ожидание КС >0,8 ${PP_UNIT} / КС ≥15 ${PCT_SIGN}; парный рост КС и 10Y ≥1,0 ${PP_UNIT} — critical.`,
  };
}

/** Ось 3 — ликвидность межбанка: медиана 3 сессий SYN:LIQ_SPREAD. */
export function evaluateMoneyLiquidityAxis(medianSpreadPp: number | null): StressAxis {
  let status: StressLevel = "na";
  if (medianSpreadPp !== null) {
    status = "calm";
    if (medianSpreadPp > 0.8) status = "critical";
    else if (medianSpreadPp > 0.35) status = "high";
    else if (medianSpreadPp > 0.15) status = "elevated";
  }
  return {
    id: "money_liquidity",
    labelRu: "Ликвидность межбанка (RUSFAR − КС)",
    chartTicker: "SYN:LIQ_SPREAD",
    status,
    actualRu: `медиана 3 сессий ${fmtPp(medianSpreadPp)}`,
    detailRu: `Пороги: >0,15 elevated / >0,35 high / >0,80 ${PP_UNIT} critical; медиана сглаживает 1-дневные пики.`,
  };
}

/** Ось 4 — экспортно-бюджетный запас: перцентиль SYN:BRENT_RUB (5 лет). */
export function evaluateExportFiscalAxis(brentRubPercentile: number | null): StressAxis {
  let status: StressLevel = "na";
  if (brentRubPercentile !== null) {
    status = "calm";
    if (brentRubPercentile < 5) status = "critical";
    else if (brentRubPercentile < 10) status = "high";
    else if (brentRubPercentile < 25) status = "elevated";
  }
  return {
    id: "export_fiscal",
    labelRu: "Экспортно-бюджетный запас (Brent в ₽)",
    chartTicker: "SYN:BRENT_RUB",
    status,
    actualRu:
      brentRubPercentile === null
        ? "перцентиль —"
        : `перцентиль P${Math.round(brentRubPercentile)} (окно 5 лет)`,
    detailRu: "Пороги: ниже P25 elevated / ниже P10 high / ниже P5 critical.",
  };
}

/** Ось 5 — бегство в защиту: перцентили SYN:XAU_BRENT и SYN:IMOEX_GOLD. */
export function evaluateFlightToSafetyAxis(
  xauBrentPercentile: number | null,
  imoexGoldPercentile: number | null,
): StressAxis {
  let status: StressLevel = "na";
  if (xauBrentPercentile !== null || imoexGoldPercentile !== null) {
    status = "calm";
    if (xauBrentPercentile !== null && xauBrentPercentile > 95 && imoexGoldPercentile !== null && imoexGoldPercentile < 5) {
      status = "critical";
    } else if ((xauBrentPercentile !== null && xauBrentPercentile > 90) || (imoexGoldPercentile !== null && imoexGoldPercentile < 10)) {
      status = "high";
    } else if ((xauBrentPercentile !== null && xauBrentPercentile > 75) || (imoexGoldPercentile !== null && imoexGoldPercentile < 25)) {
      status = "elevated";
    }
  }
  return {
    id: "flight_to_safety",
    labelRu: "Бегство в защиту (золото vs нефть и акции)",
    chartTicker: "SYN:XAU_BRENT",
    status,
    actualRu:
      `XAU/Brent ${xauBrentPercentile === null ? "—" : `P${Math.round(xauBrentPercentile)}`}` +
      ` · IMOEX в г Au ${imoexGoldPercentile === null ? "—" : `P${Math.round(imoexGoldPercentile)}`}`,
    detailRu: "Пороги: XAU/Brent выше P75 или IMOEX в золоте ниже P25 — elevated.",
  };
}

/** Агрегация: <3 живых осей → na; ≥1 critical или ≥3 high → critical; ≥1 high или ≥3 elevated → high; ≥1 elevated → elevated; иначе calm. */
export function aggregateOverallLevel(statuses: ReadonlyArray<StressLevel>): StressLevel {
  const live = statuses.filter((s) => s !== "na");
  if (live.length < MIN_ACTIVE_AXES) return "na";
  const count = (lvl: StressLevel): number => live.filter((s) => s === lvl).length;
  if (count("critical") >= 1 || count("high") >= 3) return "critical";
  if (count("high") >= 1 || count("elevated") >= 3) return "high";
  if (count("elevated") >= 1) return "elevated";
  return "calm";
}

export function assembleSystemicStress(asOf: string, axes: ReadonlyArray<StressAxis>): MarketStressSnapshot {
  const overallLevel = aggregateOverallLevel(axes.map((a) => a.status));
  return {
    asOf,
    overallLevel,
    overallLabelRu: OVERALL_LABELS[overallLevel],
    disclaimer: SYSTEMIC_STRESS_DISCLAIMER_RU,
    axes: [...axes],
  };
}
