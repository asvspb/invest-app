/**
 * @fileoverview Golden-кейсы KC1–KC10 «Цикла КС (1→2→3)» — ТЗ архлидера, эталоны
 * не подгоняются под код. Фикстуры строго детерминированы (без Math.random).
 */

import { describe, expect, it } from "vitest";
import { alignKsCycleToCandles, computeKsCycleSeries, lookupKsCycleAtDate } from "../ks-cycle-indicator";
import { type KsCycleDailyBar, type KsCycleInputs, type KsCyclePoint, type KsCyclePhase } from "../ks-cycle-types";
import { KS_CYCLE_UI_TEXT } from "../ks-cycle-text";
import { INDICATOR_GUIDE } from "../chart-indicator-guide-text";
import { interpretKsCycle, KS_CYCLE_INTERPRETATION } from "../indicator-interpretation";

type CloseFn = (i: number) => number;
const MS_DAY = 86_400_000;

function isoDates(start: string, count: number, weekdaysOnly = false): string[] {
  const out: string[] = [];
  let cursor = Date.parse(`${start}T00:00:00Z`);
  while (out.length < count) {
    const day = new Date(cursor).getUTCDay();
    if (!weekdaysOnly || (day >= 1 && day <= 5)) out.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += MS_DAY;
  }
  return out;
}

function buildInputs(dates: string[], z: CloseFn, k: CloseFn, r: CloseFn): KsCycleInputs {
  const mk = (fn: CloseFn): KsCycleDailyBar[] => dates.map((date, i) => ({ date, close: fn(i) }));
  return { zcyc: mk(z), ksExpect: mk(k), rgbi: mk(r) };
}

/** KC1/KC6: 260 баров синхронного ужесточения → поочерёдный разворот ZCYC → KS_EXPECT_1Y → RGBI. */
function kc1Inputs(): KsCycleInputs {
  const z = (i: number): number => (i < 260 ? 5.4 - 0.015 * i : 1.5 + 0.015 * (i - 259));
  const k = (i: number): number => (i < 290 ? 0.5 + 0.015 * i : 4.835 - 0.015 * (i - 289));
  const r = (i: number): number => (i < 320 ? 100 * Math.exp(-0.0008 * i) : 100 * Math.exp(-0.256) * Math.exp(0.0008 * (i - 319)));
  return buildInputs(isoDates("2024-01-01", 350), z, k, r);
}

function findPhase(points: readonly KsCyclePoint[], phase: KsCyclePhase, from: number): number {
  const idx = points.findIndex((p, i) => i >= from && p.phase === phase);
  expect(idx, `фаза ${phase} не найдена после ${from}`).toBeGreaterThan(from - 1);
  return idx;
}

describe("ks-cycle-indicator: каскад 1→2→3 (KC1–KC10)", () => {
  it("KC1 классический разворот к снижению КС: 1/3 → 2/3 → 3/3 с монотонным скором", () => {
    const { points } = computeKsCycleSeries(kc1Inputs());
    expect(points.at(-1)!.stages.rgbi.obsDate).not.toBeNull();
    const base = 200;
    expect(points[base]!.phase).toBe("tightening_confirmed");
    expect(points[base]!.score).toBeLessThan(-0.70);
    const i1 = findPhase(points, "easing_early", 260);
    const s1 = points[i1]!.stages.zcyc;
    expect(points[i1]!.confirmCount).toBe(1);
    expect(points[i1]!.score).toBeGreaterThan(0);
    expect(s1.confirmedDir).toBe(1);
    expect(s1.isTurn).toBe(true);
    expect(s1.isEarlyBeforeMa200).toBe(true);
    const i2 = findPhase(points, "easing_working", i1 + 1);
    expect(points[i2]!.confirmCount).toBe(2);
    expect(points[i2]!.score).toBeGreaterThan(points[i1]!.score);
    expect(points[i2]!.divergences).toContain("ks_without_rgbi");
    const i3 = findPhase(points, "easing_confirmed", i2 + 1);
    expect(points[i3]!.inOrder).toBe(true);
    expect(points[i3]!.score).toBeGreaterThan(0.70);
    expect(points[i3]!.score).toBeGreaterThan(points[i2]!.score);
    expect(points[i1]!.score).toBeGreaterThan(0);
  });

  it("KC2a резкий 2-барный всплеск KS_EXPECT_1Y не подтверждается: neutral, score 0", () => {
    const dates = isoDates("2024-01-01", 300);
    const k = (i: number): number => (i === 150 || i === 151 ? -0.5 : -1.0);
    const { points, latest } = computeKsCycleSeries(buildInputs(dates, () => 1.0, k, () => 100));
    expect(latest!.stages.ksExpect.confirmedDir).toBe(0);
    expect(latest!.phase).toBe("neutral");
    expect(latest!.confirmCount).toBe(0);
    expect(latest!.score).toBe(0);
    expect(points.every((p) => p.score === 0)).toBe(true);
  });

  it("KC2b устойчивый сдвиг только KS_EXPECT_1Y: divergence 1/3, сила ≤ 35, оба кода", () => {
    const dates = isoDates("2024-01-01", 300);
    const k = (i: number): number => (i < 274 ? -1.0 : -1.0 - 0.03 * (i - 273));
    const { latest } = computeKsCycleSeries(buildInputs(dates, () => 1.0, k, () => 100));
    expect(latest!.phase).toBe("divergence");
    expect(latest!.inOrder).toBe(false);
    expect(latest!.confirmCount).toBe(1);
    expect(latest!.strength).toBeLessThanOrEqual(35);
    expect(latest!.divergences).toContain("ks_without_zcyc");
    expect(latest!.divergences).toContain("ks_without_rgbi");
  });

  it("KC3 флэт/шум вокруг нуля: 0 смен confirmedDir, phase neutral, score 0", () => {
    const w = (i: number): number => Math.sin((2 * Math.PI * i) / 60);
    const { points } = computeKsCycleSeries(buildInputs(
      isoDates("2024-01-01", 320), (i) => 1 + 0.06 * w(i), (i) => -1 + 0.08 * w(i), (i) => 100 * (1 + 0.0025 * w(i)),
    ));
    for (let i = 30; i < points.length; i += 1) {
      const p = points[i]!;
      for (const stage of [p.stages.zcyc, p.stages.ksExpect, p.stages.rgbi]) {
        expect(stage.confirmedDir, `бар ${i}`).toBe(0);
      }
      expect(p.phase, `бар ${i}`).toBe("neutral");
      expect(p.score).toBe(0);
    }
  });

  it("KC4a ZCYC разворачивается вверх до пересечения MA200: early_turn без затухания", () => {
    const z = (i: number): number => (i < 275 ? 4.55 - 0.015 * i : i < 278 ? 0.43 : 0.43 + 0.015 * (i - 277));
    const { points } = computeKsCycleSeries(buildInputs(isoDates("2024-01-01", 310), z, () => -1.0, () => 100));
    const s1 = points[306]!.stages.zcyc;
    expect(s1.confirmedDir).toBe(1);
    expect(s1.isTurn).toBe(true);
    expect(s1.isEarlyBeforeMa200).toBe(true);
    expect(s1.levelDev).toBeLessThan(-0.5);
    expect(s1.phase).toBe("early_turn");
    expect(s1.decelerating).toBe(false);
  });

  it("KC4b RGBI разворачивается вниз при levelDev > +1%: симметричный early_turn", () => {
    const r = (i: number): number => (i < 300 ? 100 * Math.exp(0.0008 * i) : 100 * Math.exp(0.24) * Math.exp(-0.0008 * (i - 299)));
    const { points } = computeKsCycleSeries(buildInputs(isoDates("2024-01-01", 330), () => 1.0, () => -1.0, r));
    const s3 = points[325]!.stages.rgbi;
    expect(s3.confirmedDir).toBe(-1);
    expect(s3.levelDir).toBe(1);
    expect(s3.levelDev).toBeGreaterThan(1.0);
    expect(s3.isTurn).toBe(true);
    expect(s3.isEarlyBeforeMa200).toBe(true);
  });

  it("KC5a плато после спада: нет ложного перелома к смягчению", () => {
    const z = (i: number): number => (i < 250 ? 3 - 0.02 * i : -2.0);
    const { points } = computeKsCycleSeries(buildInputs(isoDates("2024-01-01", 280), z, () => -1.0, () => 100));
    const s1 = points[279]!.stages.zcyc;
    expect(s1.slope20).toBe(0);
    expect(s1.confirmedDir).toBe(0);
    expect(s1.isTurn).toBe(false);
    expect(points[240]!.stages.zcyc.confirmedDir).toBe(-1);
  });

  it("KC5b пауза за MA200 после отскока: neutral (vote 0), а не ложный holding старого тренда", () => {
    const z = (i: number): number => (i < 250 ? 3 - 0.02 * i : i < 275 ? -2 + 0.02 * (i - 249) : -1.5);
    const { points } = computeKsCycleSeries(buildInputs(isoDates("2024-01-01", 311), z, () => -1.0, () => 100));
    expect(points[270]!.stages.zcyc.confirmedDir).toBe(1);
    const s1 = points[305]!.stages.zcyc;
    expect(s1.confirmedDir).toBe(0);
    expect(s1.levelDir).toBe(-1);
    expect(s1.vote).toBe(0);
    expect(s1.phase).toBe("neutral");
  });

  it("KC6 инвариант 0 look-ahead: prefix-срезы тождественны, шок T+1 не меняет точку T", () => {
    const inputs = kc1Inputs();
    const full = computeKsCycleSeries(inputs).points;
    for (const idx of [45, 140, 235, 285, 315, 345]) {
      const cut = full[idx]!.date;
      const sliced = (rows: readonly KsCycleDailyBar[]): KsCycleDailyBar[] => rows.filter((b) => b.date <= cut);
      const prefix = computeKsCycleSeries({
        zcyc: sliced(inputs.zcyc), ksExpect: sliced(inputs.ksExpect), rgbi: sliced(inputs.rgbi),
      });
      expect(prefix.latest).toEqual(full[idx]);
    }
    const shock: KsCycleInputs = {
      zcyc: inputs.zcyc,
      ksExpect: inputs.ksExpect,
      rgbi: [...inputs.rgbi, { date: "2024-12-16", close: 500 }],
    };
    const after = computeKsCycleSeries(shock);
    expect(after.points[349]).toEqual(full[349]);
    expect(after.points).toHaveLength(full.length + 1);
  });

  it("KC7 короткая история, пропуски, stale > 14 дней, несортированный вход", () => {
    const short = computeKsCycleSeries(buildInputs(isoDates("2024-01-01", 15), () => 1, () => -1, () => 100));
    expect(short.latest!.phase).toBe("insufficient_data");
    // 80 баров разворота: MA200 ещё нет, но наклон и подтверждение работают
    const z = (i: number): number => (i < 55 ? 2 - 0.015 * i : 1.175 + 0.015 * (i - 54));
    const k = (i: number): number => (i < 55 ? -1 + 0.015 * i : -0.175 - 0.015 * (i - 54));
    const r = (i: number): number => (i < 55 ? 100 * Math.exp(-0.0008 * i) : 100 * Math.exp(-0.044) * Math.exp(0.0008 * (i - 54)));
    const turn80 = buildInputs(isoDates("2024-01-01", 80), z, k, r);
    const t80 = computeKsCycleSeries(turn80).latest!;
    expect(t80.warmupMa200).toBe(true);
    expect(t80.stages.zcyc.ma200).toBeNull();
    expect(t80.stages.zcyc.isEarlyBeforeMa200).toBe(false);
    expect(t80.stages.zcyc.slope20).not.toBeNull();
    expect(t80.stages.zcyc.confirmedDir).toBe(1);
    expect(t80.phase).toBe("easing_confirmed");
    // RGBI отсутствует: стадия stale, каскад живёт на 2 стадиях с потолком ≤ 67
    const noRgbi = computeKsCycleSeries({ zcyc: turn80.zcyc, ksExpect: turn80.ksExpect, rgbi: [] });
    expect(noRgbi.missingTickers).toContain("RGBI");
    expect(noRgbi.latest!.stages.rgbi.phase).toBe("stale");
    expect(noRgbi.latest!.availableStages).toBe(2);
    expect(noRgbi.latest!.phase).toBe("easing_working");
    expect(noRgbi.latest!.strength).toBeLessThanOrEqual(67);
    // ZCYC отстаёт на 20 кал. дн. → stale, KS+RGBI дают easing_working без ks_without_zcyc
    const lagging = computeKsCycleSeries({ zcyc: turn80.zcyc.slice(0, 60), ksExpect: turn80.ksExpect, rgbi: turn80.rgbi });
    expect(lagging.latest!.stages.zcyc.phase).toBe("stale");
    expect(lagging.latest!.availableStages).toBe(2);
    expect(lagging.latest!.phase).toBe("easing_working");
    expect(lagging.latest!.divergences).not.toContain("ks_without_zcyc");
    // перемешанные и дублированные входы дают идентичный результат
    const shuffled: KsCycleInputs = {
      zcyc: [...turn80.zcyc].reverse(),
      ksExpect: [...turn80.ksExpect].reverse(),
      rgbi: [...turn80.rgbi, turn80.rgbi[0]!, turn80.rgbi.at(-1)!].reverse(),
    };
    expect(computeKsCycleSeries(shuffled).points).toEqual(computeKsCycleSeries(turn80).points);
  });

  it("KC9 выравнивание D/W/M/Y: 1:1 с барами, пятница недели без weekend-артефактов", () => {
    const w = (i: number): number => Math.sin((2 * Math.PI * i) / 60);
    const inputs = buildInputs(isoDates("2024-01-01", 300, true), (i) => 1 + 0.06 * w(i), (i) => -1 + 0.08 * w(i), (i) => 100 * (1 + 0.0025 * w(i)));
    const points = computeKsCycleSeries(inputs).points;
    const mondays = points.map((p) => p.date).filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1).slice(0, 2);
    const assetCandles = mondays.map((date) => ({ date, open: 1, high: 1, low: 1, close: 1 }));
    const aligned = alignKsCycleToCandles(assetCandles, points, "W");
    expect(aligned).toHaveLength(assetCandles.length);
    const firstWeek = points.filter((p) => p.date >= mondays[0]! && p.date < mondays[1]!);
    // W-бар берёт последний торговый день недели (пятницу); дата бара = дата свечи
    expect(aligned[0]!.score).toBe(firstWeek.at(-1)!.score);
    expect(aligned[0]!.date).toBe(mondays[0]!);
    // lookup W с субботним баром: не захватывает выходной, берёт Monday+4 (пятницу)
    const tpl = points[100]!;
    const stub = (date: string): KsCyclePoint => ({ ...tpl, date });
    const sat = new Date(Date.parse(`${mondays[0]}T00:00:00Z`) + 5 * MS_DAY).toISOString().slice(0, 10);
    const withSat = firstWeek.map((p) => p).concat([stub(sat)]).sort((a, b) => a.date.localeCompare(b.date));
    expect(lookupKsCycleAtDate(withSat, mondays[0]!, "W")!.date).toBe(firstWeek.at(-1)!.date);
    // D: точечный as-of с лагом ≤ 14; даты баров = даты свечей (уникальные времена, без дублей)
    const daily = alignKsCycleToCandles(points.map((p) => ({ date: p.date })), points, "D");
    expect(daily).toHaveLength(points.length);
    expect(daily.at(-1)!.score).toBe(points.at(-1)!.score);
    expect(daily.at(-1)!.date).toBe(points.at(-1)!.date);
    const histDates = daily.filter((p) => p !== null).map((p) => p.date);
    expect(histDates.every((d, i) => i === 0 || d > histDates[i - 1]!)).toBe(true);
  });

  it("KC11a недоступная Стадия 2 (stale) при v1 = v3 ≠ 0: working 2/3, без ложных расхождений", () => {
    const dates = isoDates("2024-01-01", 320);
    const z = (i: number): number => (i < 260 ? 5.4 - 0.015 * i : 1.5 + 0.015 * (i - 259));
    const k = (i: number): number => 0.5 + 0.015 * i;
    const r = (i: number): number => (i < 300 ? 100 * Math.exp(-0.0008 * i) : 100 * Math.exp(-0.24) * Math.exp(0.0008 * (i - 299)));
    const full = buildInputs(dates, z, k, r);
    // KS_EXPECT_1Y обрезан на 290 баров: лаг > 14 дн. → стадия stale, доступно 2 из 3.
    const inputs: KsCycleInputs = { zcyc: full.zcyc, ksExpect: full.ksExpect.slice(0, 290), rgbi: full.rgbi };
    const latest = computeKsCycleSeries(inputs).latest!;
    expect(latest.stages.ksExpect.phase).toBe("stale");
    expect(latest.availableStages).toBe(2);
    // v1 = v3 = +1 при недоступной Стадии 2 → easing_working (confirmCount = 2, inOrder).
    expect(latest.phase).toBe("easing_working");
    expect(latest.confirmCount).toBe(2);
    expect(latest.inOrder).toBe(true);
    expect(latest.divergences).toEqual([]);
    // Дисконт × (availableStages / 3) уже в скоре: сила 55 ≤ 67.
    expect(latest.strength).toBe(55);
    expect(latest.strength).toBeLessThanOrEqual(67);
  });

  it("KC10 regex-замок нейтрального тона: словари, справка, интерпретация — 0 совпадений", () => {
    const banned = /покупа|продава|фиксиру|сокраща|докуп|рекоменду|совету|держит|входи|выходи|шорти|лонгу/i;
    const collect = (value: unknown, acc: string[] = []): string[] => {
      if (typeof value === "string") acc.push(value);
      else if (Array.isArray(value)) value.forEach((v) => collect(v, acc));
      else if (value !== null && typeof value === "object") Object.values(value).forEach((v) => collect(v, acc));
      return acc;
    };
    const texts = [
      ...collect(KS_CYCLE_UI_TEXT),
      ...collect(KS_CYCLE_INTERPRETATION),
      ...collect(INDICATOR_GUIDE.find((card) => card.id === "ksCycle")),
    ];
    const base = computeKsCycleSeries(buildInputs(isoDates("2024-01-01", 80),
      (i) => (i < 55 ? 2 - 0.015 * i : 1.175 + 0.015 * (i - 54)),
      (i) => (i < 55 ? -1 + 0.015 * i : -0.175 - 0.015 * (i - 54)),
      (i) => (i < 55 ? 100 * Math.exp(-0.0008 * i) : 100 * Math.exp(-0.044) * Math.exp(0.0008 * (i - 54))),
    )).latest!;
    const tpl = base;
    const phases: KsCyclePhase[] = [
      "easing_confirmed", "easing_working", "easing_early", "tightening_confirmed", "tightening_working",
      "tightening_early", "divergence", "neutral", "insufficient_data",
    ];
    const codes = ["ks_without_zcyc", "ks_without_rgbi", "rgbi_without_ks", "stage_conflict", "impulse_fading"] as const;
    for (const phase of phases) texts.push(...collect(interpretKsCycle({ ...tpl, phase })));
    for (const code of codes) texts.push(...collect(interpretKsCycle({ ...tpl, divergences: [code] })));
    expect(texts.length).toBeGreaterThan(80);
    const hits = texts.filter((t) => banned.test(t));
    expect(hits).toEqual([]);
    expect(KS_CYCLE_UI_TEXT.popoverLabel).toBe("Цикл КС (1→2→3)");
  });
});
