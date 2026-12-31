/**
 * @fileoverview Макро-паспорт политики/среза (Этап M5.1): контракт v1 и нейтральный
 * форматер. Чистый модуль без DOM/SQLite; блоки опциональны (graceful degradation).
 * Нейтральный тон: 0 торговых глаголов (regex-замок в тестах).
 */

import type { StressLevel } from "./systemic-stress";
import type { RotationVerdict } from "./screener-types";
import type { ErpRegime } from "./equity-risk-premium";
import type { BreadthStatus } from "./market-breadth";

export const MACRO_PASSPORT_VERSION = 2 as const;

export const MACRO_PASSPORT_NOTE_RU =
  "Снимок макро-среды на момент среза. Фиксируется автоматически для ретроспективного "
  + "аудита решений и не меняет веса портфеля.";

export interface MacroPassportStress {
  level: StressLevel;
  /** Число напряжённых осей радара (status !== "calm" && !== "na"), 0..5. */
  score: number;
  headline: string;
  zcycSlope10y2yPp: number | null;
  ksExpect1yPp: number | null;
  liqSpreadPp: number | null;
}

export interface MacroPassportRotation {
  verdict: RotationVerdict;
  labelRu: string;
  scoreCount: number;
  ofz3to5yYtmPct: number | null;
}

export interface MacroPassportValuation {
  erpSpread5yPp: number | null;
  erpRegime: ErpRegime;
  dividendYield12mPct: number | null;
}

export interface MacroPassportBreadth {
  status: BreadthStatus;
  pctAboveSma50: number | null;
  pctAboveSma200: number | null;
  loadedTickers: number;
}

/** Блок RMLI (Этап R4, MacroPassport v2): справочный макрофон, 0 торговых глаголов. */
export interface MacroPassportRmli {
  asOf: string;
  rmliScore: number | null;
  regimeLabelRu: string;
  activeFactors: number;
  totalFactors: number;
  vintageSeeded: boolean;
  horizon63Status: Record<string, "above_cash" | "below_cash" | "abstain">;
}

export interface MacroPassport {
  /** v1 — исторические паспорта (rmli: null); новые захватываются с version: 2. */
  version: 1 | 2;
  capturedAt: string;
  asOf: string;
  stress: MacroPassportStress | null;
  rotation: MacroPassportRotation | null;
  valuation: MacroPassportValuation | null;
  breadth: MacroPassportBreadth | null;
  rmli: MacroPassportRmli | null;
}

const STRESS_LEVELS = ["calm", "elevated", "high", "critical", "na"] as const;
const ROTATION_VERDICTS = ["HOLD_CASH", "ROTATE_TO_BONDS", "ROTATE_TO_EQUITIES"] as const;
const ERP_REGIMES = ["insufficient", "extreme_low", "low", "normal", "high", "extreme_high"] as const;
const BREADTH_STATUSES = [
  "insufficient", "bearish_divergence", "bullish_divergence", "aligned_strong", "aligned_weak", "neutral",
] as const;

const STRESS_SHORT_RU: Readonly<Record<StressLevel, string>> = {
  calm: "спокойный",
  elevated: "умеренный",
  high: "высокий",
  critical: "критический",
  na: "данные недоступны",
};

const ROTATION_SHORT_RU: Readonly<Record<RotationVerdict, string>> = {
  HOLD_CASH: "ФДМ/кэш",
  ROTATE_TO_BONDS: "ФДМ/ОФЗ",
  ROTATE_TO_EQUITIES: "ФДМ/акции",
};

const SUMMARY_EMPTY_RU = "Макро-фон: данных нет";
const SUMMARY_UNAVAILABLE_RU = "Макро-паспорт недоступен";
const MINUS_SIGN = "−";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** round2 без −0; null при нечисловом входе. */
function round2(value: unknown): number | null {
  if (!isFiniteNumber(value)) return null;
  const v = Math.round(value * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
}

function fmtNum(value: number): string {
  const fixed = value.toFixed(2).replace(".", ",");
  // «5,50» → «5,5», «5,00» → «5»: компактная запись без нулей в конце.
  const trimmed = fixed.endsWith(",00") ? fixed.slice(0, -3)
    : fixed.endsWith("0") && fixed.includes(",") ? fixed.slice(0, -1) : fixed;
  return trimmed;
}

function fmtSigned(value: number, unit: string): string {
  const sign = value < 0 ? MINUS_SIGN : value > 0 ? "+" : "";
  return `${sign}${fmtNum(Math.abs(value))} ${unit}`;
}

function fmtPctPoint(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded.toLocaleString("ru-RU")}%`;
}

function pickEnum<K extends string>(raw: unknown, allowed: readonly K[], fallback: K): K {
  return (typeof raw === "string" && (allowed as readonly string[]).includes(raw)) ? (raw as K) : fallback;
}

function normalizeBlock<T>(raw: unknown, pick: (value: Record<string, unknown>) => T): T | null {
  if (typeof raw !== "object" || raw === null) return null;
  try {
    return pick(raw as Record<string, unknown>);
  } catch {
    return null;
  }
}

function normalizeRmliBlock(raw: unknown): MacroPassportRmli | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const statusAllowed = ["above_cash", "below_cash", "abstain"] as const;
  const statuses: MacroPassportRmli["horizon63Status"] = {};
  if (typeof r.horizon63Status === "object" && r.horizon63Status !== null) {
    const hs = r.horizon63Status as Record<string, unknown>;
    for (const [key, value] of Object.entries(hs)) {
      if (typeof value === "string" && (statusAllowed as readonly string[]).includes(value)) {
        statuses[key] = value as MacroPassportRmli["horizon63Status"][string];
      }
    }
  }
  return {
    asOf: typeof r.asOf === "string" ? r.asOf : "",
    rmliScore: isFiniteNumber(r.rmliScore) ? r.rmliScore : null,
    regimeLabelRu: typeof r.regimeLabelRu === "string" ? r.regimeLabelRu : "",
    activeFactors: isFiniteNumber(r.activeFactors) ? r.activeFactors : 0,
    totalFactors: isFiniteNumber(r.totalFactors) ? r.totalFactors : 0,
    vintageSeeded: r.vintageSeeded === true,
    horizon63Status: statuses,
  };
}

/**
 * Безопасный парсер: null / пустая строка / битый JSON / чужая версия → null.
 * v1 читается без потерь (rmli: null) — все исторические паспорта в БД живы;
 * v2 нормализует блок rmli. Никогда не бросает исключений.
 */
export function parseMacroPassport(raw: string | null | undefined): MacroPassport | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const obj = parsed as Record<string, unknown>;
  const version = obj.version;
  if (version !== 1 && version !== MACRO_PASSPORT_VERSION) return null;
  if (typeof obj.capturedAt !== "string" || typeof obj.asOf !== "string") return null;
  const stress = normalizeBlock(obj.stress, (s) => ({
    level: pickEnum(s.level, STRESS_LEVELS, "na"),
    score: isFiniteNumber(s.score) ? s.score : 0,
    headline: typeof s.headline === "string" ? s.headline : STRESS_SHORT_RU.na,
    zcycSlope10y2yPp: round2(s.zcycSlope10y2yPp),
    ksExpect1yPp: round2(s.ksExpect1yPp),
    liqSpreadPp: round2(s.liqSpreadPp),
  }));
  const rotation = normalizeBlock(obj.rotation, (r) => ({
    verdict: pickEnum(r.verdict, ROTATION_VERDICTS, "HOLD_CASH"),
    labelRu: typeof r.labelRu === "string" ? r.labelRu : "",
    scoreCount: isFiniteNumber(r.scoreCount) ? r.scoreCount : 0,
    ofz3to5yYtmPct: round2(r.ofz3to5yYtmPct),
  }));
  const valuation = normalizeBlock(obj.valuation, (v) => ({
    erpSpread5yPp: round2(v.erpSpread5yPp),
    erpRegime: pickEnum(v.erpRegime, ERP_REGIMES, "insufficient"),
    dividendYield12mPct: round2(v.dividendYield12mPct),
  }));
  const breadth = normalizeBlock(obj.breadth, (b) => ({
    status: pickEnum(b.status, BREADTH_STATUSES, "insufficient"),
    pctAboveSma50: round2(b.pctAboveSma50),
    pctAboveSma200: round2(b.pctAboveSma200),
    loadedTickers: isFiniteNumber(b.loadedTickers) ? b.loadedTickers : 0,
  }));
  return {
    version,
    capturedAt: obj.capturedAt,
    asOf: obj.asOf,
    stress,
    rotation,
    valuation,
    breadth,
    rmli: version === MACRO_PASSPORT_VERSION ? normalizeRmliBlock(obj.rmli) : null,
  };
}

/** Компактная нейтральная однострочная сводка; null → недоступен, пустые блоки → «данных нет». */
export function formatMacroPassportSummary(passport: MacroPassport | null): string {
  if (!passport) return SUMMARY_UNAVAILABLE_RU;
  const parts: string[] = [];
  if (passport.stress) {
    parts.push(`Стресс: ${STRESS_SHORT_RU[passport.stress.level]} (${passport.stress.score}/5)`);
    if (passport.stress.zcycSlope10y2yPp !== null) {
      parts.push(`КБД ${fmtSigned(passport.stress.zcycSlope10y2yPp, "п.п.")}`);
    }
  }
  if (passport.rotation) {
    parts.push(`Ротация: ${ROTATION_SHORT_RU[passport.rotation.verdict]}`);
  }
  if (passport.valuation && passport.valuation.erpSpread5yPp !== null) {
    parts.push(`ERP ${fmtSigned(passport.valuation.erpSpread5yPp, "п.п.")}`);
  }
  if (passport.breadth && passport.breadth.pctAboveSma50 !== null) {
    parts.push(`Ширина >50: ${fmtPctPoint(passport.breadth.pctAboveSma50)}`);
  }
  if (passport.rmli && passport.rmli.rmliScore !== null) {
    parts.push(`RMLI ${fmtSigned(passport.rmli.rmliScore, "").trim()}`);
  }
  return parts.length > 0 ? `Макро-фон: ${parts.join(" · ")}` : SUMMARY_EMPTY_RU;
}
