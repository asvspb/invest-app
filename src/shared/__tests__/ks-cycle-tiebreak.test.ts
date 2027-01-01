/**
 * @fileoverview Tie-break строк #18 `(+1, 0, −1)` / #19 `(−1, 0, +1)` матрицы §2.3:
 * при `wSum = 0` направление divergence — по знаку rawScore: `> 0` → easing / confirm 1,
 * `< 0` → tightening / confirm 1, `= 0` → neutral / confirm 0. Стадии строятся
 * детерминированно, вызывается чистый агрегатор (эталоны — из методики, не из кода).
 */

import { describe, expect, it } from "vitest";
import { aggregateKsCyclePoint } from "../ks-cycle-indicator";
import { KS_CYCLE_DEFAULTS, type KsCycleDir, type KsCycleStageKey, type KsCycleStageState } from "../ks-cycle-types";
import { emptyKsStage } from "./ks-cycle-test-utils";

const DATE = "2026-12-01";

/** Стадия с заданными голосом и вкладом (доступна: confirmed_trend, MA200 есть). */
function stage(key: KsCycleStageKey, order: 1 | 2 | 3, vote: KsCycleDir, stageScore: number): KsCycleStageState {
  return { ...emptyKsStage(key, DATE), order, vote, stageScore };
}

/** Точка агрегатора для тройки (v1, v2, v3) с заданными вкладами стадий 1 и 3. */
function pointOf(s1: number, s3: number, v1: KsCycleDir, v3: KsCycleDir) {
  return aggregateKsCyclePoint(DATE, {
    zcyc: stage("zcyc", 1, v1, s1),
    ksExpect: stage("ksExpect", 2, 0, 0),
    rgbi: stage("rgbi", 3, v3, s3),
  }, null, KS_CYCLE_DEFAULTS);
}

describe("ks-cycle §2.3: tie-break divergence при wSum = 0 (#18/#19)", () => {
  it("#18 (+1, 0, −1): rawScore > 0 → easing / confirm 1; < 0 → tightening / confirm 1; = 0 → neutral / 0", () => {
    const up = pointOf(0.9, -0.3, 1, -1); // 0.30·0.9 − 0.30·0.3 = +0.18
    expect(up.phase).toBe("divergence");
    expect(up.inOrder).toBe(false);
    expect(up.direction).toBe("easing");
    expect(up.confirmCount).toBe(1);
    expect(up.score).toBeGreaterThan(0);
    expect(up.divergences).toContain("stage_conflict");

    const down = pointOf(0.3, -0.9, 1, -1); // rawScore = −0.18
    expect(down.phase).toBe("divergence");
    expect(down.direction).toBe("tightening");
    expect(down.confirmCount).toBe(1);
    expect(down.score).toBeLessThan(0);

    const flat = pointOf(0.9, -0.9, 1, -1); // rawScore = 0
    expect(flat.phase).toBe("divergence");
    expect(flat.direction).toBe("neutral");
    expect(flat.confirmCount).toBe(0);
    expect(flat.score).toBe(0);
  });

  it("#19 (−1, 0, +1): зеркальная симметрия tie-break", () => {
    const up = pointOf(-0.3, 0.9, -1, 1); // rawScore = +0.18
    expect(up.phase).toBe("divergence");
    expect(up.direction).toBe("easing");
    expect(up.confirmCount).toBe(1);
    const down = pointOf(-0.9, 0.3, -1, 1); // rawScore = −0.18
    expect(down.direction).toBe("tightening");
    expect(down.confirmCount).toBe(1);
    const flat = pointOf(-0.9, 0.9, -1, 1);
    expect(flat.direction).toBe("neutral");
    expect(flat.confirmCount).toBe(0);
    expect(flat.score).toBe(0);
  });
});
