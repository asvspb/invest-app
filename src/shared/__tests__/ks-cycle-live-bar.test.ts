/**
 * @fileoverview Golden-кейсы живого бара «Цикла КС» (KC8/KC8a/KC10b, TD-50): заморозка
 * структурного статуса стадии rgbi на интрадей-тике, пересчёт только числовых полей и
 * величины stageScore (fadeMult 0.80). Фикстуры детерминированы, числа не подгоняются.
 */

import { describe, expect, it } from "vitest";
import { computeKsCycleSeries, evaluateKsCycleLiveBar } from "../ks-cycle-indicator";
import { type KsCycleDailyBar, type KsCycleInputs } from "../ks-cycle-types";

const MS_DAY = 86_400_000;

function isoDates(start: string, count: number): string[] {
  const out: string[] = [];
  let cursor = Date.parse(`${start}T00:00:00Z`);
  while (out.length < count) {
    out.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += MS_DAY;
  }
  return out;
}

function buildInputs(dates: string[], z: (i: number) => number, k: (i: number) => number, r: (i: number) => number): KsCycleInputs {
  const mk = (fn: (i: number) => number): KsCycleDailyBar[] => dates.map((date, i) => ({ date, close: fn(i) }));
  return { zcyc: mk(z), ksExpect: mk(k), rgbi: mk(r) };
}

describe("ks-cycle-live-bar: заморозка стадии rgbi на живом тике (TD-50)", () => {
  it("KC8 живой бар TD-50: заморозка rgbi-стадии, 0 мутации baseResult", () => {
    const inputs = buildInputs(isoDates("2024-01-01", 80),
      (i) => (i < 55 ? 2 - 0.015 * i : 1.175 + 0.015 * (i - 54)),
      (i) => (i < 55 ? -1 + 0.015 * i : -0.175 - 0.015 * (i - 54)),
      (i) => (i < 55 ? 100 * Math.exp(-0.0008 * i) : 100 * Math.exp(-0.044) * Math.exp(0.0008 * (i - 54))));
    const base = computeKsCycleSeries(inputs);
    const snapshot = JSON.stringify(base.points);
    const lastBar = inputs.rgbi.at(-1)!;
    const live = evaluateKsCycleLiveBar(inputs, base, { date: lastBar.date, close: lastBar.close * 0.9 });
    const lastRgbi = live.latest!.stages.rgbi;
    expect(live.latest!.isLiveBar).toBe(true);
    expect(JSON.stringify(base.points)).toBe(snapshot);
    expect(lastRgbi.confirmedDir).toBe(base.latest!.stages.rgbi.confirmedDir);
    expect(lastRgbi.vote).toBe(base.latest!.stages.rgbi.vote);
    expect(lastRgbi.phase).toBe(base.latest!.stages.rgbi.phase);
    expect(lastRgbi.decelerating).toBe(base.latest!.stages.rgbi.decelerating);
    expect(lastRgbi.isTurn).toBe(base.latest!.stages.rgbi.isTurn);
    expect(lastRgbi.isEarlyBeforeMa200).toBe(base.latest!.stages.rgbi.isEarlyBeforeMa200);
    // Точка каскада структурно совпадает с базой; меняются только числа и stageScore.
    expect(live.latest!.phase).toBe(base.latest!.phase);
    expect(live.latest!.confirmCount).toBe(base.latest!.confirmCount);
    expect(live.latest!.inOrder).toBe(base.latest!.inOrder);
    expect(live.latest!.divergences).toEqual(base.latest!.divergences);
  });

  it("KC8a живой бар при confirmedDir = 0 (holding): score заморожен, без скачка 0 ↔ 0.35", () => {
    // RGBI медленно растёт 150 баров и стоит на плато: MA200 ниже плато → levelDir +1,
    // наклон во флэте → confirmedDir = 0, фаза holding с stageScore = +0.35.
    const dates = isoDates("2024-01-01", 260);
    const inputs = buildInputs(dates, () => 1.0, () => -1.0,
      (i) => (i < 150 ? 100 * Math.exp(0.0006 * i) : 100 * Math.exp(0.09)));
    const base = computeKsCycleSeries(inputs);
    const baseRgbi = base.latest!.stages.rgbi;
    expect(baseRgbi.confirmedDir).toBe(0);
    expect(baseRgbi.phase).toBe("holding");
    expect(baseRgbi.vote).toBe(1);
    expect(baseRgbi.stageScore).toBeCloseTo(0.35, 10);
    const lastBar = inputs.rgbi.at(-1)!;
    const live = evaluateKsCycleLiveBar(inputs, base, { date: lastBar.date, close: lastBar.close * 1.10 });
    const liveRgbi = live.latest!.stages.rgbi;
    // Весь структурный статус заморожен: vote/phase не мигают, score остаётся 0.35.
    expect(liveRgbi.confirmedDir).toBe(0);
    expect(liveRgbi.vote).toBe(1);
    expect(liveRgbi.phase).toBe("holding");
    expect(liveRgbi.stageScore).toBeCloseTo(0.35, 10);
    // Числовые поля живые (slope20 пересчитан), точка каскада совпадает с базой.
    expect(liveRgbi.slope20).not.toBe(baseRgbi.slope20);
    expect(live.latest!.phase).toBe(base.latest!.phase);
    expect(live.latest!.score).toBeCloseTo(base.latest!.score, 10);
    expect(live.latest!.confirmCount).toBe(base.latest!.confirmCount);
    expect(live.latest!.inOrder).toBe(base.latest!.inOrder);
    expect(live.latest!.divergences).toEqual(base.latest!.divergences);
  });

  it("KC10b числовой golden impulse_fading: decelerating заморожен, stageScore с fadeMult 0.80", () => {
    // RGBI: линейный в u рост (наклон 1.90 %/20д) 200 баров → более пологий (0.76 %/20д);
    // на баре 215 наклон ещё не доложился (accel < −0.28), импульс decelerating.
    const dates = isoDates("2024-01-01", 216);
    const inputs = buildInputs(dates,
      (i) => (i < 200 ? 4.55 - 0.015 * i : 1.55 + 0.004 * (i - 199)),
      (i) => (i < 200 ? -1 + 0.015 * i : 2.0 + 0.004 * (i - 199)),
      (i) => (i < 200 ? 100 * Math.exp(0.0010 * i) : 100 * Math.exp(0.2) * Math.exp(0.0004 * (i - 199))));
    const base = computeKsCycleSeries(inputs);
    const baseRgbi = base.latest!.stages.rgbi;
    expect(baseRgbi.confirmedDir).toBe(1);
    expect(baseRgbi.decelerating).toBe(true);
    expect(baseRgbi.phase).toBe("confirmed_trend");
    // base: slope 0.9422857/θ 0.80 → rawMag = 0.9422857/1.6 + 0.15 = 0.7389; ×0.80 fade = 0.5911429.
    expect(baseRgbi.slope20).toBeCloseTo(0.9422857142857017, 6);
    expect(baseRgbi.stageScore).toBeCloseTo(0.5911428571428509, 6);
    expect(base.latest!.divergences).toContain("impulse_fading");
    const lastBar = inputs.rgbi.at(-1)!;
    const live = evaluateKsCycleLiveBar(inputs, base, { date: lastBar.date, close: lastBar.close * 1.02 });
    const liveRgbi = live.latest!.stages.rgbi;
    // Затухание не мигает от живого тика: decelerating заморожен.
    expect(liveRgbi.decelerating).toBe(true);
    expect(liveRgbi.confirmedDir).toBe(1);
    // live slope 1.4797856/θ 0.80 → rawMag = 0.9248660 + 0.15 (confirmed_trend); ×0.80 fade = 0.8598928.
    // Без fadeMult score был бы 1.0 — число 0.8598928 фиксирует множитель 0.80.
    expect(liveRgbi.slope20).toBeCloseTo(1.4797855980391303, 6);
    expect(liveRgbi.stageScore).toBeCloseTo(0.8598927990195652, 6);
    // Знак и структура каскада не меняются от тика.
    expect(live.latest!.phase).toBe(base.latest!.phase);
    expect(live.latest!.confirmCount).toBe(base.latest!.confirmCount);
    expect(live.latest!.divergences).toEqual(base.latest!.divergences);
    expect(live.latest!.isLiveBar).toBe(true);
  });
});
