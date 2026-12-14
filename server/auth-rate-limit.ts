/**
 * @fileoverview In-memory sliding-window rate limiter для неудачных обменов DATA_TOKEN
 * (TD-31): 5 неудачных попыток за 15 минут на клиента → 429 + Retry-After.
 * Чистый модуль без Express/DOM, часы инжектируются для тестов.
 */

export const AUTH_RATE_LIMIT_MAX_FAILURES = 5;
export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
/** Ограничение памяти: число отслеживаемых ключей (при переполнении вытесняется старейший). */
const MAX_TRACKED_KEYS = 10_000;

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
}

export interface AuthRateLimiter {
  check(key: string, now?: number): RateLimitDecision;
  recordFailure(key: string, now?: number): void;
  reset(key?: string): void;
}

export function createAuthRateLimiter(
  nowFn: () => number = Date.now,
  maxFailures: number = AUTH_RATE_LIMIT_MAX_FAILURES,
  windowMs: number = AUTH_RATE_LIMIT_WINDOW_MS,
): AuthRateLimiter {
  const failures = new Map<string, number[]>();

  function prune(key: string, now: number): number[] {
    const list = (failures.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (list.length > 0) failures.set(key, list);
    else failures.delete(key);
    return list;
  }

  return {
    check(key: string, now: number = nowFn()): RateLimitDecision {
      const list = prune(key, now);
      if (list.length < maxFailures) return { allowed: true, retryAfterSec: 0 };
      const oldest = list[0]!;
      const retryMs = Math.max(1000, windowMs - (now - oldest));
      return { allowed: false, retryAfterSec: Math.ceil(retryMs / 1000) };
    },
    recordFailure(key: string, now: number = nowFn()): void {
      const list = prune(key, now);
      if (!failures.has(key) && failures.size >= MAX_TRACKED_KEYS) {
        const oldestKey = failures.keys().next().value;
        if (oldestKey !== undefined) failures.delete(oldestKey);
      }
      list.push(now);
      failures.set(key, list);
    },
    reset(key?: string): void {
      if (key === undefined) failures.clear();
      else failures.delete(key);
    },
  };
}
