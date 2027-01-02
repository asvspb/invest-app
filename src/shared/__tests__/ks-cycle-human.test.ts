/**
 * @fileoverview Golden-тесты человеческого переводчика «Цикла КС» (мини-ТЗ KH1–KH8):
 * 4 исторических архетипа, гистерезис, поимённые недостающие стадии,
 * D2/D4, деградация (null/stale/warmup) и regex-замок тона KS_TONE_BANNED.
 * Честная оговорка (ревью): числовые поля фикстур KH1–KH4 — приближённые кандидаты,
 * НЕ полностью сверенные с фактическими рядами SYN:ZCYC_10Y2Y / RU01Y / KEYRATE / RGBI;
 * ассерты проверяют формулировки и форматирование переводчика, а не точные значения рядов.
 */

import { describe, expect, it } from "vitest";
import { translateKsCycleHuman, type KsCycleHumanReading } from "../ks-cycle-human";
import { KS_CYCLE_HUMAN_TEXT } from "../ks-cycle-human-text";
import { collectStrings, emptyKsStage, KS_TONE_BANNED } from "./ks-cycle-test-utils";
import type { KsCyclePoint, KsCycleStageKey, KsCycleStageState } from "../ks-cycle-types";

function stage(key: KsCycleStageKey, patch: Partial<KsCycleStageState> = {}): KsCycleStageState {
  return { ...emptyKsStage(key, "2026-12-30"), ...patch };
}

function mkPoint(patch: Partial<KsCyclePoint> = {}, date = "2026-12-30"): KsCyclePoint {
  const base: KsCyclePoint = {
    date, phase: "easing_confirmed", direction: "easing", score: 0.9, strength: 90,
    confirmCount: 3, availableStages: 3, inOrder: true, warmupMa200: false, isLiveBar: false,
    divergences: [], ksSpreadPp: -0.5, anchorVeto: false,
    stages: {
      zcyc: stage("zcyc", { vote: 1, slope20: 1, rawValue: 2.28, levelDev: 2 }),
      ksExpect: stage("ksExpect", { vote: 1, slope20: 2, rawValue: 13.37, levelDev: -1 }),
      rgbi: stage("rgbi", { vote: 1, slope20: 3, rawValue: 105.4, levelDev: 5 }),
    },
  };
  return { ...base, ...patch, stages: patch.stages ?? base.stages };
}

/** Архетипная точка 30.12.2026 (раскол + гистерезис RGBI); числа — приближение, не сверка с рядом. */
function kh1Point(): KsCyclePoint {
  return mkPoint({
    phase: "divergence", direction: "tightening", strength: 5, confirmCount: 1,
    divergences: ["rgbi_without_ks", "stage_conflict"], ksSpreadPp: -0.63,
    stages: {
      zcyc: stage("zcyc", { vote: 1, slope20: 0.291, confirmedDir: 0, phase: "holding", levelDev: 0.7049, rawValue: 2.28 }),
      ksExpect: stage("ksExpect", { vote: 0, slope20: 0.4674, confirmedDir: 0, phase: "neutral", levelDev: -0.2646, rawValue: 13.37 }),
      rgbi: stage("rgbi", { vote: -1, slope20: 0.1209, confirmedDir: -1, phase: "confirmed_trend", levelDev: -3.1552, rawValue: 105.4 }),
    },
  });
}

/** Архетипная точка 28.01.2026 (3/3 к жёсткости + вето якоря); числа — приближение. */
function kh2Point(): KsCyclePoint {
  return mkPoint({
    date: "2026-01-28", phase: "divergence", direction: "tightening", strength: 45, confirmCount: 3,
    anchorVeto: true, divergences: ["anchor_veto"], ksSpreadPp: -1.45,
    stages: {
      zcyc: stage("zcyc", { vote: -1, slope20: -0.8671, confirmedDir: -1, phase: "confirmed_trend", levelDev: -0.2631, rawValue: 5.1 }),
      ksExpect: stage("ksExpect", { vote: -1, slope20: -1.5814, confirmedDir: -1, phase: "early_turn", isEarlyBeforeMa200: true, levelDev: -0.2844, rawValue: 14.55 }),
      rgbi: stage("rgbi", { vote: -1, slope20: -1.7805, confirmedDir: -1, phase: "early_turn", isEarlyBeforeMa200: true, levelDev: 0.6305, rawValue: 98.2 }),
    },
  });
}

describe("translateKsCycleHuman — реальные архетипы", () => {
  it("KH1: 30.12.2026 — раскол контуров, восстановленная КС 14.00 %, гистерезис RGBI словами", () => {
    const r = translateKsCycleHuman(kh1Point());
    expect(r.tone).toBe("warning");
    expect(r.title).toContain("2026-12-30");
    expect(r.verdict).toContain("Рабочего сигнала по ставке ЦБ нет");
    expect(r.verdict).toContain("расколоты");
    // P1-2: стороны раскола названы по именам стадий по фактическому голосу (+1/0/−1).
    expect(r.verdict).toContain("за снижение КС — 1. Кривая КБД; за повышение КС — 3. RGBI");
    expect(r.anchorReading).toContain("13.37 %");
    expect(r.anchorReading).toContain("14.00 %");
    expect(r.stages[2].detail).toContain("выросли на +0.12 % за 20 дн.");
    expect(r.stages[2].detail).toContain("подтверждение 3 торговых дня подряд");
    expect(r.stages[1].stance).toBe("нейтрально");
    expect(r.stages[0].detail).toContain("фаза плато");
    // P1-1: двойная точка (или многоточие) не появляется ни в одной строке чтения.
    for (const s of collectStrings(r)) expect(s).not.toMatch(/\.\./);
  });

  it("KH2: 28.01.2026 — вето якоря блокирует сигнал к повышению, спред −1.45 п.п. и порог −1.00 п.п.", () => {
    const r = translateKsCycleHuman(kh2Point());
    expect(r.tone).toBe("warning");
    expect(r.verdict).toContain("заблокирован якорем уровня");
    expect(r.verdict).toContain("к повышению ключевой ставки ЦБ");
    expect(r.verdict).toContain("внутри мягкого режима");
    expect(r.anchorReading).toContain("14.55 %");
    expect(r.anchorReading).toContain("16.00 %");
    expect(r.anchorReading).toContain("−1.45 п.п.");
    expect(r.nextTrigger).toContain("−1.00 п.п.");
  });

  it("KH3: 07.07.2025 — easing_confirmed 3/3: снижение доходности ОФЗ 1Y словами, caveat чист", () => {
    const p = mkPoint({ date: "2025-07-07", phase: "easing_confirmed", strength: 97, ksSpreadPp: -4.92 }, "2025-07-07");
    p.stages.ksExpect = stage("ksExpect", { vote: 1, slope20: 2.2951, rawValue: 15.08, levelDev: -3.8707 });
    p.stages.zcyc = stage("zcyc", { vote: 1, slope20: 1.1071, rawValue: 2.45, levelDev: 2.4468 });
    const r = translateKsCycleHuman(p);
    expect(r.tone).toBe("easing");
    expect(r.verdict).toContain("к снижению ключевой ставки ЦБ");
    expect(r.verdict).toContain("не вероятность шага на ближайшем заседании");
    expect(r.stages[1].detail).toContain("снизилась на −2.30 п.п.");
    expect(r.stages[1].detail).not.toContain("выросла");
    expect(r.caveat).toBeNull();
  });

  it("KH4: 07.06.2024 — tightening_confirmed 3/3; вариант с затуханием и живым баром попадает в caveat", () => {
    const p = mkPoint({ date: "2024-06-07", phase: "tightening_confirmed", direction: "tightening", strength: 94, ksSpreadPp: -0.25 }, "2024-06-07");
    p.stages.ksExpect = stage("ksExpect", { vote: -1, slope20: -1.207, rawValue: 15.75, levelDev: 2.4598 });
    p.stages.rgbi = stage("rgbi", { vote: -1, slope20: -4.3164, rawValue: 98.1, levelDev: -7.7057 });
    const base = translateKsCycleHuman(p);
    expect(base.verdict).toContain("к повышению ключевой ставки ЦБ");
    expect(base.stages[1].detail).toContain("выросла на +1.21 п.п.");
    expect(base.stages[2].detail).toContain("снизились на −4.32 %");
    expect(base.caveat).toBeNull();
    const live = translateKsCycleHuman({ ...p, isLiveBar: true, divergences: ["impulse_fading"] });
    expect(live.caveat).toContain("затухает");
    expect(live.caveat).toContain("внутри торговой сессии");
  });
});

describe("translateKsCycleHuman — поимённые стадии и диагнозы D1–D4", () => {
  it("KH5: в *_working недостающая стадия называется по имени (RGBI / ОФЗ 1Y)", () => {
    const missingRgbi = mkPoint({ phase: "easing_working", confirmCount: 2, strength: 60 });
    missingRgbi.stages = { ...missingRgbi.stages, rgbi: stage("rgbi", { vote: 0, slope20: 0 }) };
    const a = translateKsCycleHuman(missingRgbi);
    expect(a.nextTrigger).toContain("3. RGBI");
    const missingKs = mkPoint({ phase: "easing_working", confirmCount: 2, strength: 60 });
    missingKs.stages = { ...missingKs.stages, ksExpect: stage("ksExpect", { vote: 0, slope20: 0 }) };
    const b = translateKsCycleHuman(missingKs);
    expect(b.nextTrigger).toContain("2. ОФЗ 1Y");
    expect(a.nextTrigger).not.toContain("стадия 2 или 3");
    expect(b.nextTrigger).not.toContain("стадия 2 или 3");
  });

  it("KH6: (1,1,−1) — вето длинных денег D2; (0,1,0) — движение вне очереди D4", () => {
    const d2 = mkPoint({ phase: "divergence", direction: "easing" });
    d2.stages = { ...d2.stages, rgbi: stage("rgbi", { vote: -1, slope20: -2 }) };
    const r2 = translateKsCycleHuman(d2);
    expect(r2.verdict).toContain("вето длинных ОФЗ");
    expect(r2.verdict).toContain("к снижению ставки");
    const d4 = mkPoint({ phase: "divergence", divergences: ["ks_without_zcyc"] });
    d4.stages = { ...d4.stages, zcyc: stage("zcyc", { vote: 0, slope20: 0 }) };
    const r4 = translateKsCycleHuman(d4);
    expect(r4.verdict).toContain("без разворота старшего фильтра кривой 10Y−2Y");
    expect(r4.nextTrigger).toContain("10Y−2Y");
  });

  it("KH7: spread=null, stale-стадия и warmupMa200 — честная деградация без NaN/undefined/−0.00", () => {
    const p = mkPoint({ phase: "easing_working", confirmCount: 2, strength: 40, ksSpreadPp: null, warmupMa200: true });
    p.stages = { ...p.stages, ksExpect: stage("ksExpect", { vote: 0, slope20: null, levelDev: null, phase: "stale", lagDays: 30, rawValue: null }) };
    const r = translateKsCycleHuman(p);
    expect(r.anchorReading).toContain("отсутствуют");
    expect(r.stages[1].stance).toBe("нет свежих данных");
    expect(r.stages[1].detail).toContain("отстаёт от даты на 30 дн.");
    expect(r.caveat).toContain("прогреве");
    const strings = collectStrings(r);
    for (const s of strings) {
      expect(s).not.toContain("NaN");
      expect(s).not.toContain("undefined");
      expect(s).not.toContain("−0.00");
      expect(s).not.toContain("..");
    }
  });

  it("KH9: neutral при availableStages === 2 — «доступные контуры», не «все три»", () => {
    const p = mkPoint({ phase: "neutral", availableStages: 2, strength: 0 });
    p.stages = { ...p.stages, rgbi: stage("rgbi", { vote: 0, slope20: 0 }) };
    const r = translateKsCycleHuman(p);
    expect(r.verdict).toContain("доступные контуры долгового рынка находятся в боковике");
    expect(r.verdict).not.toContain("все три");
  });

  it("KH8: regex-замок KS_TONE_BANNED и запрет стрелок по всем фазам, D1–D4 и спец-состояниям", () => {
    const variants: KsCyclePoint[] = [];
    const phases: KsCyclePoint["phase"][] = [
      "easing_confirmed", "easing_working", "easing_early",
      "tightening_confirmed", "tightening_working", "tightening_early",
      "neutral", "insufficient_data",
    ];
    for (const phase of phases) variants.push(mkPoint({ phase, strength: 10 }));
    const d1 = mkPoint({ phase: "divergence", direction: "easing", anchorVeto: true, ksSpreadPp: 1.45 });
    d1.stages = { ...d1.stages, zcyc: stage("zcyc", { vote: -1, slope20: -1 }) };
    const d2 = mkPoint({ phase: "divergence" });
    d2.stages = { ...d2.stages, rgbi: stage("rgbi", { vote: -1, slope20: -2 }) };
    const d3 = mkPoint({ phase: "divergence", divergences: ["stage_conflict"] });
    d3.stages = { ...d3.stages, ksExpect: stage("ksExpect", { vote: -1, slope20: -2 }) };
    const d4 = mkPoint({ phase: "divergence", divergences: ["ks_without_zcyc"] });
    d4.stages = { ...d4.stages, zcyc: stage("zcyc", { vote: 0, slope20: 0 }) };
    variants.push(d1, d2, d3, d4);
    const flagged = mkPoint({ isLiveBar: true, warmupMa200: true, divergences: ["impulse_fading"] });
    flagged.stages = {
      zcyc: stage("zcyc", { phase: "holding", confirmedDir: 1, slope20: 0 }),
      ksExpect: stage("ksExpect", { phase: "warmup", slope20: null, levelDev: null, vote: 0 }),
      rgbi: stage("rgbi", { isEarlyBeforeMa200: true, decelerating: true, slope20: 0.5, confirmedDir: 1 }),
    };
    variants.push(flagged);
    const staleVariant = mkPoint({ phase: "neutral" });
    staleVariant.stages = { ...staleVariant.stages, zcyc: stage("zcyc", { phase: "stale", lagDays: 20, slope20: null, vote: 0 }) };
    variants.push(staleVariant);
    const all: KsCycleHumanReading[] = variants.map((p) => translateKsCycleHuman(p));
    const strings = all.flatMap((r) => collectStrings(r));
    // Ревью P2: замок тона проходит и по самому словарю (рекурсивно по всем листам).
    strings.push(...collectStrings(KS_CYCLE_HUMAN_TEXT));
    expect(strings.length).toBeGreaterThan(50);
    for (const s of strings) {
      expect(s).not.toMatch(KS_TONE_BANNED);
      expect(s).not.toContain("↑");
      expect(s).not.toContain("↓");
      expect(s).not.toContain("..");
    }
  });
});
