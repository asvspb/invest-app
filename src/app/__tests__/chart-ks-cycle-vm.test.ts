/**
 * @fileoverview Тесты view-модели «Цикла КС» на «Графика» (P2-A/P2-B/P2-C, TD-78 #4/#8):
 * флаг открытия панели по рендерабельным точкам и выбор точки легенды без подстановки
 * точки 2026 г. под старый бар и с livePoint на последнем баре/вне графика.
 */

import { describe, expect, it } from "vitest";
import { hasRenderableKsCycle } from "../components/chart-render-panes";
import { ksCyclePointForLegend } from "../components/chart-view-model";
import { mkKsPoint } from "@shared/__tests__/ks-cycle-test-utils";
import type { KsCyclePoint } from "@shared/ks-cycle-types";

const BAD = mkKsPoint("2020-05-15", "insufficient_data");
const GOOD_1 = mkKsPoint("2024-03-15", "easing_working");
const GOOD_LAST = mkKsPoint("2024-12-20", "easing_confirmed");
const LIVE = { ...mkKsPoint("2024-12-20", "easing_confirmed"), isLiveBar: true };

describe("Цикл КС: view-модель легенды и флаг панели (P2-A/B/C)", () => {
  it("P2-A: панель открывается только по рендерабельным точкам (insufficient_data не считается)", () => {
    expect(hasRenderableKsCycle(null)).toBe(false);
    expect(hasRenderableKsCycle([])).toBe(false);
    expect(hasRenderableKsCycle([null, null])).toBe(false);
    expect(hasRenderableKsCycle([BAD, mkKsPoint("2020-06-15", "insufficient_data")])).toBe(false);
    expect(hasRenderableKsCycle([BAD, GOOD_LAST])).toBe(true);
    expect(hasRenderableKsCycle([null, GOOD_LAST])).toBe(true);
  });

  it("P2-B: под insufficient/null-баром — null, никогда не точка 2024/2026 (подмена «свеча 2001 — бейдж 2026»)", () => {
    const rows: Array<KsCyclePoint | null> = [null, BAD, GOOD_1, null, GOOD_LAST];
    expect(ksCyclePointForLegend(rows, 0, null)).toBeNull();
    expect(ksCyclePointForLegend(rows, 1, null)).toBeNull();
    expect(ksCyclePointForLegend(rows, 3, null)).toBeNull();
    expect(ksCyclePointForLegend(rows, 2, null)).toBe(GOOD_1);
    expect(ksCyclePointForLegend(rows, 4, null)).toBe(GOOD_LAST);
    // Курсор вне графика → последняя рендерабельная (фолбэк легенды).
    expect(ksCyclePointForLegend(rows, null, null)).toBe(GOOD_LAST);
    expect(ksCyclePointForLegend(null, 2, null)).toBeNull();
  });

  it("P2-C: livePoint на последнем баре и при уходе курсора; негодный livePoint отброшен", () => {
    const rows: Array<KsCyclePoint | null> = [GOOD_1, null, BAD, GOOD_LAST];
    expect(ksCyclePointForLegend(rows, rows.length - 1, LIVE)).toBe(LIVE);
    expect(ksCyclePointForLegend(rows, null, LIVE)).toBe(LIVE);
    expect(LIVE.isLiveBar).toBe(true);
    // Живая точка на промежуточном баре не подменяет точку бара.
    expect(ksCyclePointForLegend(rows, 0, LIVE)).toBe(GOOD_1);
    // insufficient_data в livePoint не показывается: фолбэк на последнюю рендерабельную.
    const badLive = { ...LIVE, phase: "insufficient_data" } as KsCyclePoint;
    expect(ksCyclePointForLegend(rows, rows.length - 1, badLive)).toBe(GOOD_LAST);
    expect(ksCyclePointForLegend([null, BAD], 0, badLive)).toBeNull();
  });
});
