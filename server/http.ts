/**
 * @fileoverview Small HTTP helpers shared by the proxy endpoints.
 */

const FETCH_TIMEOUT_MS = 5_000;
const FETCH_UA = "Mozilla/5.0";
// Per-host cooldown: после неудачи хост считается недоступным COOLDOWN_MS —
// фоновые джобы не копят 5-секундные таймауты на каждый вызов (адаптация
// из AI Studio-копии: iss.moex.com недоступен из облака). Восстановление
// доступа подхватывается автоматически по истечении окна.
const HOST_COOLDOWN_MS = 5 * 60_000;
const hostCooldownUntil = new Map<string, number>();

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** True, пока хост в cooldown (недавно был недоступен). */
export function isHostCoolingDown(url: string): boolean {
  const until = hostCooldownUntil.get(hostOf(url));
  return until !== undefined && until > Date.now();
}

/** Fetch with AbortController timeout (AGENTS.md §8.1 — no hanging fetch). */
export async function fetchWithTimeout(url: string): Promise<globalThis.Response> {
  const host = hostOf(url);
  if (isHostCoolingDown(url)) {
    // Fail fast: хост недавно был недоступен, ждать 5с таймаута бессмысленно.
    throw new Error(`host ${host} is cooling down after a recent failure`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": FETCH_UA },
    });
    hostCooldownUntil.delete(host);
    return resp;
  } catch (err) {
    // Сетевой отказ (таймаут/abort/DNS) — хост на cooldown; HTTP-ошибки
    // (resp.ok === false) не сетевые, cooldown не вешают.
    hostCooldownUntil.set(host, Date.now() + HOST_COOLDOWN_MS);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
