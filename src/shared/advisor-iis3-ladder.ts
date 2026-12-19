/**
 * @fileoverview Пресет «Лестница ОФЗ» конструктора ИИС-3: до 5 ОФЗ-ПД разных сроков
 * без оферт/амортизации, равные доли. Pure functions, no DOM.
 */

import { addYearsIso, parseIsoDate } from "./bond-dates";
import type { Iis3InstrumentInput, Iis3Leg, Iis3Portfolio } from "./advisor-iis3-types";

const DAY_MS = 86_400_000;
const LADDER_MAX_LEGS = 5;
const LADDER_MIN_GAP_DAYS = 180;
const LADDER_FALLBACK_YEARS = 5;
const OFZ_SECID_PATTERN = /^SU26/i;
const OFZ_NAME_PATTERN = /офз/i;

function safeNumber(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function isCleanLadderCandidate(candidate: Iis3InstrumentInput, buyDate: string): boolean {
  if (candidate.kind !== "rub_bond") return false;
  if (!(candidate.pricePercent > 0)) return false;
  if (candidate.hasAmortization) return false;
  if (candidate.couponModel && candidate.couponModel !== "fixed") return false; // ОФЗ-ПК (в т.ч. немоделируемые) — не ступень лестницы ОФЗ-ПД
  if (candidate.offerDate && candidate.matDate && candidate.offerDate < candidate.matDate) return false;
  return candidate.matDate !== null && candidate.matDate > buyDate;
}

function isOfz(candidate: Iis3InstrumentInput): boolean {
  return OFZ_SECID_PATTERN.test(candidate.id) || OFZ_NAME_PATTERN.test(candidate.name);
}

function distributeEqual(instruments: Iis3InstrumentInput[], capitalRub: number): Iis3Leg[] {
  if (instruments.length === 0 || capitalRub <= 0) return [];
  const share = capitalRub / instruments.length;
  return instruments.map((inst, idx) => ({
    ...inst,
    amountRub:
      idx === instruments.length - 1
        ? Math.max(0, capitalRub - share * (instruments.length - 1))
        : share,
  }));
}

/** Пресет «Лестница ОФЗ»: до 5 ОФЗ-ПД разных сроков без оферт/амортизации, равные доли. */
export function buildEqualLadderPreset(
  candidates: Iis3InstrumentInput[],
  capitalRub: number,
  horizonYears: number,
  buyDate: string,
): Iis3Portfolio {
  const capital = Math.max(0, safeNumber(capitalRub));
  const eligible = candidates.filter((candidate) => isCleanLadderCandidate(candidate, buyDate));
  const ofz = eligible.filter(isOfz);
  const pool = (ofz.length >= 2 ? ofz : eligible)
    .filter((candidate, idx, arr) => arr.findIndex((c) => c.id === candidate.id) === idx)
    .sort((a, b) => (a.matDate ?? "").localeCompare(b.matDate ?? ""));
  const horizon = Math.max(1, Math.round(safeNumber(horizonYears))) || LADDER_FALLBACK_YEARS;
  const horizonEnd = addYearsIso(buyDate, horizon);
  const within = pool.filter((candidate) => candidate.matDate !== null && candidate.matDate <= horizonEnd);
  const source = within.length >= 2 ? within : pool;
  const picked: Iis3InstrumentInput[] = [];
  let lastMs = -Infinity;
  for (const candidate of source) {
    const ms = candidate.matDate ? parseIsoDate(candidate.matDate) : null;
    if (ms === null) continue;
    if (lastMs !== -Infinity && (ms - lastMs) / DAY_MS < LADDER_MIN_GAP_DAYS) continue;
    picked.push(candidate);
    lastMs = ms;
    if (picked.length >= LADDER_MAX_LEGS) break;
  }
  return {
    id: "preset_ofz_ladder",
    name: `Лестница ОФЗ (${picked.length})`,
    legs: distributeEqual(picked, capital),
  };
}
