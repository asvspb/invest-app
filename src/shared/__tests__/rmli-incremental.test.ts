/**
 * @fileoverview Тесты Этапа R4A (RM-T24, RM-T25): строгий инкрементальный
 * отбор (сильный ортогональный сигнал ADMIT, белый шум REJECT, BY-FDR) и
 * обратная совместимость MacroPassport v1/v2 с regex-замком тона.
 */

import { describe, expect, it } from "vitest";
import {
  applyIncrementalAdmission,
  evaluateIncrementalCandidate,
  RMLI_EXTENDED_SPECS,
  type IncrementalCandidateVerdict,
  type RmliExtendedSpec,
} from "../rmli-incremental";
import { mulberry32 } from "../rmli-stats";
import {
  MACRO_PASSPORT_VERSION,
  formatMacroPassportSummary,
  parseMacroPassport,
  type MacroPassportRmli,
} from "../macro-passport";
import { RMLI_TONE_BANNED_RE } from "../rmli-view-model";
import type { RmliFeatureColumn } from "../rmli-model-types";
import type { RmliTxMarketId } from "../rmli-model-types";

const N_OBS = 2000;
const HORIZON = 21 as const;
const MARKET: RmliTxMarketId = "imoex_tr";

function axisOf(n: number): string[] {
  const base = Date.parse("2019-01-01T00:00:00Z");
  return Array.from({ length: n }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

function colOf(id: string, values: Array<number | null>): RmliFeatureColumn {
  return { id, factorId: "extended_candidate", labelRu: id, values };
}

/** Детерминированный ортогональный сигнал: ±1 блоками по 21 дню. */
function signalValues(n: number): Array<number | null> {
  return Array.from({ length: n }, (_, t) => (Math.floor(t / 21) % 2 === 0 ? 1 : -1));
}

/** Детерминированный белый шум (mulberry32, без Math.random). */
function noiseValues(n: number, seed: number): Array<number | null> {
  const rng = mulberry32(seed);
  return Array.from({ length: n }, () => rng() * 2 - 1);
}

/** Идеальный таргет: y = 0.02 × сигнал в той же точке. */
function targetOf(signal: ReadonlyArray<number | null>): Array<number | null> {
  return signal.map((v) => (v === null ? null : 0.02 * v));
}

function verdictOf(id: string, partial: Omit<IncrementalCandidateVerdict, "candidateId">): IncrementalCandidateVerdict {
  return { candidateId: id, ...partial };
}

describe("RM-T24: инкрементальный отбор (парный OOS, HAC DM, BY-FDR)", () => {
  const axis = axisOf(N_OBS);
  const signal = signalValues(N_OBS);
  const y = targetOf(signal);
  // Ядро Core-10 моделируется 5 шумовыми колонками: минимум активных фич Ridge = 4.
  const coreCols = [
    colOf("core_noise_1", noiseValues(N_OBS, 42)),
    colOf("core_noise_2", noiseValues(N_OBS, 43)),
    colOf("core_noise_3", noiseValues(N_OBS, 44)),
    colOf("core_noise_4", noiseValues(N_OBS, 45)),
    colOf("core_noise_5", noiseValues(N_OBS, 46)),
  ];
  const strong = evaluateIncrementalCandidate({
    featureCols: coreCols, candidateCol: colOf("strong_signal", signal), y, axisDates: axis,
    horizonDays: HORIZON, market: MARKET,
  });
  const noise = evaluateIncrementalCandidate({
    featureCols: coreCols, candidateCol: colOf("pure_noise", noiseValues(N_OBS, 7)), y, axisDates: axis,
    horizonDays: HORIZON, market: MARKET,
  });

  it("сильный ортогональный предиктор улучшает лог-лосс и Brier", () => {
    expect(strong.nPaired).toBeGreaterThan(100);
    expect(strong.deltaLogLoss).toBeLessThan(-0.005);
    expect(strong.deltaBrier).toBeLessThan(0);
  });

  it("admitted === true только у сильного сигнала (строгая формула допуска)", () => {
    const verdicts: IncrementalCandidateVerdict[] = applyIncrementalAdmission([
      { ...strong }, { ...noise },
    ]);
    expect(verdicts[0]!.admitted).toBe(true);
    expect(verdicts[0]!.byQ).not.toBeNull();
    expect(verdicts[0]!.byQ!).toBeLessThanOrEqual(0.10);
    expect(verdicts[1]!.admitted).toBe(false);
    expect(verdicts[1]!.byQ!).toBeGreaterThan(0.10);
  });

  it("каталог 26 кандидатов: 10 локальных + 3 ISS + 13 винтажей = 36 факторов с Core-10", () => {
    expect(RMLI_EXTENDED_SPECS).toHaveLength(26);
    const bySource = (kind: RmliExtendedSpec["source"]["kind"]): number =>
      RMLI_EXTENDED_SPECS.filter((s) => s.source.kind === kind).length;
    expect(bySource("iss")).toBe(2); // rvi_level, rusfar_cny_level (imoexf_basis — derived, читает ISS)
    expect(bySource("vintage")).toBe(14); // breakeven_5y + 13 опциональных R4
    expect(bySource("derived")).toBe(7); // + brent_rub (R4.2: cb.f × USDRUB ЦБ)
  });
});

const RMLI_BLOCK = {
  asOf: "2026-12-30",
  rmliScore: 24,
  regimeLabelRu: "Мягкий макрофон / приток ликвидности",
  activeFactors: 8,
  totalFactors: 10,
  vintageSeeded: true,
  horizon63Status: { imoex_tr: "above_cash", cny_rub: "abstain", bogus: "buy_all" },
} as unknown as MacroPassportRmli;

describe("RM-T25: MacroPassport v1/v2 обратная совместимость + regex-замок", () => {
  it("version 1 парсится без ошибок с rmli: null (исторические политики живы)", () => {
    const v1 = JSON.stringify({
      version: 1, capturedAt: "2026-01-01T00:00:00Z", asOf: "2026-01-01",
      stress: { level: "calm", score: 0, headline: "Спокойный" }, rmli: { rmliScore: 99 },
    });
    const parsed = parseMacroPassport(v1);
    expect(parsed?.version).toBe(1);
    expect(parsed?.rmli).toBeNull();
  });

  it("version 2 нормализует rmli; сводка содержит 'RMLI +24' без торговых глаголов", () => {
    const v2 = JSON.stringify({
      version: 2, capturedAt: "2026-12-30T00:00:00Z", asOf: "2026-12-30",
      stress: null, rotation: null, valuation: null, breadth: null, rmli: RMLI_BLOCK,
    });
    const parsed = parseMacroPassport(v2);
    expect(parsed?.version).toBe(MACRO_PASSPORT_VERSION);
    expect(parsed?.rmli?.rmliScore).toBe(24);
    expect(parsed?.rmli?.horizon63Status).toEqual({ imoex_tr: "above_cash", cny_rub: "abstain" });
    const summary = formatMacroPassportSummary(parsed);
    expect(summary).toContain("RMLI +24");
    expect(RMLI_TONE_BANNED_RE.test(summary)).toBe(false);
  });

  it("v2 без rmli и чужая версия 99 → rmli: null / null", () => {
    const v2Empty = parseMacroPassport(JSON.stringify({
      version: 2, capturedAt: "2026-12-30T00:00:00Z", asOf: "2026-12-30", rmli: null,
    }));
    expect(v2Empty?.version).toBe(2);
    expect(v2Empty?.rmli).toBeNull();
    expect(parseMacroPassport(JSON.stringify({
      version: 99, capturedAt: "x", asOf: "y", rmli: RMLI_BLOCK,
    }))).toBeNull();
    expect(verdictOf("x", {
      market: "imoex_tr", nPaired: 0, nEff: 0, deltaLogLoss: 0, deltaBrier: 0, dmT: 0, pOneSided: 1, byQ: null, admitted: false,
    }).admitted).toBe(false);
  });
});
