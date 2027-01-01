/**
 * @fileoverview Golden-кейсы v2 (V2-1..V2-9, ТЗ §3.1): эталоны выведены независимо
 * из методики (OLS20/MAD60/MA200, таблица 27 фаз §2.3), не подгоняются под код.
 */

import { describe, expect, it } from "vitest";
import { computeKsCycleSeries } from "../ks-cycle-indicator";
import { type KsCycleDailyBar, type KsCycleDir, type KsCycleInputs, type KsCyclePhase } from "../ks-cycle-types";
import { formatKsCycleAnchor, formatKsCycleStageHint, KS_CYCLE_UI_TEXT } from "../ks-cycle-text";
import { interpretKsCycle } from "../indicator-interpretation";
import { buildInputs, collectStrings, isoDates, KS_TONE_BANNED, MS_DAY, type CloseFn } from "./ks-cycle-test-utils";

/** Прогон фикстуры → точка на баре idx (по умолчанию последняя). */
function pointOf(inputs: KsCycleInputs, idx = -1) {
  const { points } = computeKsCycleSeries(inputs);
  return points.at(idx)!;
}

describe("ks-cycle v2: golden-кейсы V2-1..V2-9", () => {
  it("V2-1 иммунитет к ступеньке снижения КС: чистая RU01Y не видит шаги KEYRATE", () => {
    const dates = isoDates("2024-01-01", 300);
    const inputs = buildInputs(dates, (i) => 1 + 0.02 * i, (i) => 16 - 0.021 * i,
      (i) => 100 * Math.exp(0.0008 * i), (i) => (i < 200 ? 18 : i < 260 ? 17 : 16));
    const latest = pointOf(inputs);
    // Стадия 2 по чистой RU01Y: наклон в оси смягчения положителен, голос +1.
    expect(latest.stages.ksExpect.slope20).toBeGreaterThan(0);
    expect(latest.stages.ksExpect.vote).toBe(1);
    expect(latest.phase).toBe("easing_confirmed");
    expect(latest.divergences).toEqual([]);
    // Якорь каузален: шаг КС 18→17 на баре 200 виден на баре 200 (as-of ≤ d).
    const full = computeKsCycleSeries(inputs).points;
    expect(full[199]!.ksSpreadPp).not.toBeNull();
    expect(full[200]!.ksSpreadPp! - full[199]!.ksSpreadPp!).toBeCloseTo(0.979, 6);
    // 0 ложных tightening_* на всём прогоне, включая бары сразу после заседаний ЦБ.
    for (let i = 30; i < full.length; i += 1) {
      expect(["tightening_confirmed", "tightening_working", "tightening_early"]).not.toContain(full[i]!.phase);
    }
  });

  it("V2-2a якорь 28.01.2026: все 3 голосуют −1, но спред < −1 п.п. → anchor_veto", () => {
    const dates = isoDates("2024-01-01", 280);
    const inputs = buildInputs(dates, (i) => 5 - 0.02 * i,
      (i) => (i < 200 ? 16 - 0.02 * i : 12.0 + 0.02 * (i - 199)),
      (i) => 100 * Math.exp(-0.0008 * i), () => 16);
    const latest = pointOf(inputs);
    expect(latest.stages.zcyc.vote).toBe(-1);
    expect(latest.stages.ksExpect.vote).toBe(-1);
    expect(latest.stages.rgbi.vote).toBe(-1);
    expect(latest.ksSpreadPp).not.toBeNull();
    expect(latest.ksSpreadPp!).toBeLessThan(-1);
    expect(latest.anchorVeto).toBe(true);
    expect(latest.phase).toBe("divergence");
    expect(latest.inOrder).toBe(false);
    expect(latest.direction).toBe("tightening");
    expect(latest.strength).toBeLessThanOrEqual(45);
    expect(latest.divergences).toContain("anchor_veto");
    expect(latest.divergences).not.toContain("stage_conflict");
  });

  it("V2-2b симметрия вверх: голоса +1 при спреде > +1 п.п. → anchor_veto", () => {
    const dates = isoDates("2024-01-01", 280);
    const inputs = buildInputs(dates, (i) => 1 + 0.02 * i, (i) => 27.5 - 0.025 * i,
      (i) => 100 * Math.exp(0.0008 * i), () => 19);
    const latest = pointOf(inputs);
    expect(latest.stages.zcyc.vote).toBe(1);
    expect(latest.stages.ksExpect.vote).toBe(1);
    expect(latest.stages.rgbi.vote).toBe(1);
    expect(latest.ksSpreadPp!).toBeGreaterThan(1);
    expect(latest.anchorVeto).toBe(true);
    expect(latest.phase).toBe("divergence");
    expect(latest.inOrder).toBe(false);
    expect(latest.direction).toBe("easing");
    expect(latest.strength).toBeLessThanOrEqual(45);
    expect(latest.divergences).toContain("anchor_veto");
  });

  it("V2-2c граница ±1.0 п.п.: −1.00 и −0.95 не вето, −1.05 вето", () => {
    const mk = (tail: number): KsCycleInputs => buildInputs(isoDates("2024-01-01", 280),
      (i) => 5 - 0.02 * i, (i) => 14 + tail - (279 - i) * 0.02,
      (i) => 100 * Math.exp(-0.0008 * i), () => 15);
    const at = pointOf(mk(0));
    expect(at.ksSpreadPp).toBeCloseTo(-1.0, 10);
    expect(at.anchorVeto).toBe(false);
    expect(at.phase).toBe("tightening_confirmed");
    const below = pointOf(mk(-0.05));
    expect(below.ksSpreadPp).toBeCloseTo(-1.05, 10);
    expect(below.anchorVeto).toBe(true);
    expect(below.phase).toBe("divergence");
    const above = pointOf(mk(0.05));
    expect(above.ksSpreadPp).toBeCloseTo(-0.95, 10);
    expect(above.anchorVeto).toBe(false);
    expect(above.phase).toBe("tightening_confirmed");
  });

  it("V2-2d отсутствие keyRate: якорь выключен, расчёт 3 стадий не падает", () => {
    const dates = isoDates("2024-01-01", 280);
    const inputs = buildInputs(dates, (i) => 5 - 0.02 * i,
      (i) => (i < 200 ? 16 - 0.02 * i : 12.0 + 0.02 * (i - 199)),
      (i) => 100 * Math.exp(-0.0008 * i));
    const latest = pointOf(inputs);
    expect(latest.ksSpreadPp).toBeNull();
    expect(latest.anchorVeto).toBe(false);
    expect(latest.phase).toBe("tightening_confirmed");
    expect(latest.inOrder).toBe(true);
  });

  it("V2-3 вето RGBI: (+1,+1,−1) → divergence со stage_conflict и ks_without_rgbi", () => {
    const dates = isoDates("2024-01-01", 280);
    const inputs = buildInputs(dates, (i) => 1 + 0.02 * i, (i) => 16 - 0.02 * i,
      (i) => (i < 250 ? 100 * Math.exp(0.0008 * i) : 100 * Math.exp(0.2) * Math.exp(-0.004 * (i - 249))));
    const latest = pointOf(inputs);
    expect(latest.phase).toBe("divergence");
    expect(latest.inOrder).toBe(false);
    expect(latest.direction).toBe("easing");
    expect(latest.confirmCount).toBe(2);
    expect(latest.divergences).toContain("stage_conflict");
    expect(latest.divergences).toContain("ks_without_rgbi");
    // Симметрия: (−1,−1,+1) — тоже divergence с вето RGBI.
    const mirror = buildInputs(dates, (i) => 5 - 0.02 * i, (i) => 16 + 0.02 * i,
      (i) => (i < 250 ? 100 * Math.exp(-0.0008 * i) : 100 * Math.exp(-0.2) * Math.exp(0.004 * (i - 249))));
    const m = pointOf(mirror);
    expect(m.phase).toBe("divergence");
    expect(m.direction).toBe("tightening");
    expect(m.divergences).toContain("stage_conflict");
    expect(m.divergences).toContain("ks_without_rgbi");
  });

  it("V2-4 бесконфликтные ±1/0/±1: (±1, 0, ±1) → *_working 2/3, inOrder", () => {
    const dates = isoDates("2024-01-01", 260);
    const up = pointOf(buildInputs(dates, (i) => 1 + 0.02 * i, () => 16, (i) => 100 * Math.exp(0.0008 * i)));
    expect(up.phase).toBe("easing_working");
    expect(up.confirmCount).toBe(2);
    expect(up.inOrder).toBe(true);
    expect(up.stages.ksExpect.vote).toBe(0);
    expect(up.divergences).toEqual(["rgbi_without_ks"]);
    const down = pointOf(buildInputs(dates, (i) => 5 - 0.02 * i, () => 16, (i) => 100 * Math.exp(-0.0008 * i)));
    expect(down.phase).toBe("tightening_working");
    expect(down.confirmCount).toBe(2);
    expect(down.inOrder).toBe(true);
    expect(down.divergences).toEqual(["rgbi_without_ks"]);
  });

  it("V2-5 полный перебор 27 комбинаций + теорема знака на направленных фазах", () => {
    const D = "divergence" as const;
    const N = "neutral" as const;
    const matrix: Array<[KsCycleDir, KsCycleDir, KsCycleDir, KsCyclePhase, string | null, number | null]> = [
      [1, 1, 1, "easing_confirmed", "easing", 3],
      [1, 1, 0, "easing_working", "easing", 2],
      [1, 0, 1, "easing_working", "easing", 2],
      [1, 0, 0, "easing_early", "easing", 1],
      [0, 0, 0, N, "neutral", 0],
      [-1, 0, 0, "tightening_early", "tightening", 1],
      [-1, 0, -1, "tightening_working", "tightening", 2],
      [-1, -1, 0, "tightening_working", "tightening", 2],
      [-1, -1, -1, "tightening_confirmed", "tightening", 3],
      [1, 1, -1, D, "easing", 2],
      [-1, -1, 1, D, "tightening", 2],
      [1, -1, -1, D, "tightening", 2],
      [-1, 1, 1, D, "easing", 2],
      [1, -1, 1, D, "easing", 2],
      [-1, 1, -1, D, "tightening", 2],
      [1, -1, 0, D, "tightening", 1],
      [-1, 1, 0, D, "easing", 1],
      [1, 0, -1, D, null, null],
      [-1, 0, 1, D, null, null],
      [0, 1, -1, D, "easing", 1],
      [0, -1, 1, D, "tightening", 1],
      [0, 1, 1, D, "easing", 2],
      [0, 1, 0, D, "easing", 1],
      [0, 0, 1, D, "easing", 1],
      [0, -1, -1, D, "tightening", 2],
      [0, -1, 0, D, "tightening", 1],
      [0, 0, -1, D, "tightening", 1],
    ];
    const dates = isoDates("2024-01-01", 260);
    const mkVote = (v: KsCycleDir, up: CloseFn, down: CloseFn, flat: CloseFn): CloseFn =>
      v === 1 ? up : v === -1 ? down : flat;
    for (const [v1, v2, v3, phase, dir, confirm] of matrix) {
      const inputs = buildInputs(
        dates,
        mkVote(v1, (i) => 1 + 0.02 * i, (i) => 5 - 0.02 * i, () => 1),
        mkVote(v2, (i) => 16 - 0.02 * i, (i) => 16 + 0.02 * i, () => 16),
        mkVote(v3, (i) => 100 * Math.exp(0.0008 * i), (i) => 100 * Math.exp(-0.0008 * i), () => 100),
      );
      const p = pointOf(inputs, 240);
      const label = `(${v1},${v2},${v3})`;
      expect(p.phase, label).toBe(phase);
      if (dir !== null) expect(p.direction, label).toBe(dir);
      if (confirm !== null) expect(p.confirmCount, label).toBe(confirm);
      if (phase === N) expect(p.score, label).toBe(0);
      // Теорема знака v2: направленная фаза без stage_conflict, знак score = направление.
      if (phase.startsWith("easing")) {
        expect(p.score, label).toBeGreaterThan(0);
        expect(p.divergences, label).not.toContain("stage_conflict");
      }
      if (phase.startsWith("tightening")) {
        expect(p.score, label).toBeLessThan(0);
        expect(p.divergences, label).not.toContain("stage_conflict");
      }
      // Направленные фазы соблюдают порядок каскада (inOrder), divergence — нет.
      expect(p.inOrder, label).toBe(phase !== D);
      // Tie-break строк #18/#19 при wSum = 0 проверен в ks-cycle-tiebreak.test.ts
      // (детерминированные стадии через aggregateKsCyclePoint).
    }
  });

  it("V2-6 инвариант 0 look-ahead по всем 4 рядам (prefix + шок keyRate/ru01y на T+1)", () => {
    const dates = isoDates("2024-01-01", 280);
    const inputs = buildInputs(dates, (i) => 5 - 0.02 * i,
      (i) => (i < 200 ? 16 - 0.02 * i : 12.0 + 0.02 * (i - 199)),
      (i) => 100 * Math.exp(-0.0008 * i), () => 16);
    const full = computeKsCycleSeries(inputs).points;
    const sliced = (rows: readonly KsCycleDailyBar[]): KsCycleDailyBar[] => rows.filter((b) => b.date <= full[250]!.date);
    const prefix = computeKsCycleSeries({
      zcyc: sliced(inputs.zcyc), ru01y: sliced(inputs.ru01y!), rgbi: sliced(inputs.rgbi), keyRate: sliced(inputs.keyRate!),
    });
    expect(prefix.latest).toEqual(full[250]);
    const future = new Date(Date.parse(`${dates.at(-1)}T00:00:00Z`) + MS_DAY).toISOString().slice(0, 10);
    const shock: KsCycleInputs = {
      ...inputs,
      ru01y: [...inputs.ru01y!, { date: future, close: 25 }],
      keyRate: [...inputs.keyRate!, { date: future, close: 25 }],
    };
    const after = computeKsCycleSeries(shock);
    expect(after.points).toHaveLength(full.length);
    expect(after.points[250]).toEqual(full[250]);
  });

  it("V2-7 регрессии TD-78 #1/#6: rawValue конечен у доступных стадий; встречный всплеск в pending не меняет статус", () => {
    const dates = isoDates("2024-01-01", 260);
    const inputs = buildInputs(dates, (i) => 1 + 0.02 * i, () => 16, (i) => 100 * Math.exp(0.0008 * i));
    const { points } = computeKsCycleSeries(inputs);
    for (const idx of [100, 250]) {
      const p = points[idx]!;
      expect(p.stages.zcyc.rawValue).toBe(1 + 0.02 * idx);
      expect(p.stages.ksExpect.rawValue).toBe(16);
      expect(p.stages.rgbi.rawValue).toBeCloseTo(100 * Math.exp(0.0008 * idx), 10);
    }
    // Встречный 2-барный всплеск значения (pendingStreak < confirmBars): статус
    // confirmedDir/vote не меняется на барах всплеска, decelerating не возникает
    // (dirSlope встречный), stageScore остаётся знака тренда и в капе 1.0.
    const spiky = buildInputs(dates, (i) => (i === 200 || i === 201 ? -1.5 : 1 + 0.02 * i),
      () => 16, (i) => 100 * Math.exp(0.0008 * i));
    const { points: spikyPoints } = computeKsCycleSeries(spiky);
    const s = spikyPoints[201]!.stages.zcyc;
    expect(s.confirmedDir).toBe(1);
    expect(s.vote).toBe(1);
    expect(s.decelerating).toBe(false);
    expect(s.stageScore).toBeGreaterThan(0);
    expect(s.stageScore).toBeLessThanOrEqual(1);
  });

  it("V2-8 тултип: точные единицы, фактический знак Δ20д, строка якоря", () => {
    const stage = (rawValue: number | null, levelDev: number | null, slope20: number | null) =>
      ({ rawValue, levelDev, slope20 });
    expect(formatKsCycleStageHint("zcyc", stage(-1.45, -0.62, 0.34)))
      .toBe("значение: −1.45 п.п. · к MA200: −0.62 п.п. · Δ20д: +0.34 п.п. (к смягч.)");
    expect(formatKsCycleStageHint("ksExpect", stage(14.53, -1.67, 0.48)))
      .toBe("значение: 14.53 % · к MA200: −1.67 п.п. · Δ20д: −0.48 п.п. (к смягч.)");
    expect(formatKsCycleStageHint("rgbi", stage(112.4, 1.85, 2.1)))
      .toBe("значение: 112.40 п. · к MA200: +1.85 % · Δ20д: +2.10 % (к смягч.)");
    expect(formatKsCycleStageHint("zcyc", stage(null, null, null)))
      .toBe("значение: — · к MA200: — · Δ20д: —");
    expect(formatKsCycleAnchor(-1.47)).toBe("−1.47 п.п.");
    expect(formatKsCycleAnchor(null)).toBe("н/д");
  });

  it("V2-9 рекурсивный KC9: словари + интерпретация всех 9 фаз и 6 кодов с якорем — 0 совпадений", () => {
    const texts = collectStrings(KS_CYCLE_UI_TEXT);
    const phases: KsCyclePhase[] = [
      "easing_confirmed", "easing_working", "easing_early", "tightening_confirmed", "tightening_working",
      "tightening_early", "divergence", "neutral", "insufficient_data",
    ];
    const codes = ["ks_without_zcyc", "ks_without_rgbi", "rgbi_without_ks", "stage_conflict", "anchor_veto", "impulse_fading"] as const;
    const tpl = { ...pointOf(buildInputs(isoDates("2024-01-01", 80), (i) => 1 + 0.02 * i, (i) => 16 - 0.02 * i,
      (i) => 100 * Math.exp(0.0008 * i))), ksSpreadPp: -1.47, anchorVeto: true };
    for (const phase of phases) texts.push(...collectStrings(interpretKsCycle({ ...tpl, phase })));
    for (const code of codes) texts.push(...collectStrings(interpretKsCycle({ ...tpl, divergences: [code] })));
    for (const spread of [null, -1.47, 1.4, 0]) {
      texts.push(...collectStrings(interpretKsCycle({ ...tpl, ksSpreadPp: spread, anchorVeto: spread === null || Math.abs(spread) <= 1 })));
    }
    expect(texts.length).toBeGreaterThan(100);
    expect(texts.filter((t) => KS_TONE_BANNED.test(t))).toEqual([]);
  });
});
