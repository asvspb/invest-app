/**
 * @fileoverview Тест ограниченного опроса фонового синка календаря (фикс мигания UI):
 * опрос продолжается только при revalidating=true и в пределах лимита попыток.
 */

import { describe, expect, it } from "vitest";
import {
  SYNC_POLL_INTERVAL_MS, SYNC_POLL_MAX_ATTEMPTS, shouldContinueSyncPoll,
} from "../components/useEventCalendar";

describe("shouldContinueSyncPoll (опрос фонового синка)", () => {
  it("при revalidating=true опрос идёт до лимита и останавливается на нём", () => {
    expect(shouldContinueSyncPoll(true, 0)).toBe(true);
    expect(shouldContinueSyncPoll(true, SYNC_POLL_MAX_ATTEMPTS - 1)).toBe(true);
    expect(shouldContinueSyncPoll(true, SYNC_POLL_MAX_ATTEMPTS)).toBe(false);
    expect(shouldContinueSyncPoll(true, SYNC_POLL_MAX_ATTEMPTS + 5)).toBe(false);
  });
  it("при revalidating=false опрос не начинается и не продолжается", () => {
    expect(shouldContinueSyncPoll(false, 0)).toBe(false);
    expect(shouldContinueSyncPoll(false, 3)).toBe(false);
  });
  it("интервал опроса и лимит — конечные константы (без бесконечного цикла)", () => {
    expect(SYNC_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(500);
    expect(SYNC_POLL_MAX_ATTEMPTS).toBeLessThanOrEqual(20);
    expect(Number.isInteger(SYNC_POLL_MAX_ATTEMPTS)).toBe(true);
  });
});
