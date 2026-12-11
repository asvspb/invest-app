/**
 * @fileoverview Small HTTP helpers shared by the proxy endpoints.
 */

const FETCH_TIMEOUT_MS = 5_000;
const FETCH_UA = "Mozilla/5.0";
/** Пауза перед повторной попыткой: сетевой сбой обычно транзиентный. */
const FETCH_RETRY_DELAY_MS = 1_500;
/** Статусы, при которых есть смысл повторить запрос (rate-limit, шлюз). */
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);
// Per-host cooldown: после неудачи хост считается недоступным COOLDOWN_MS —
// фоновые джобы не копят 5-секундные таймауты на каждый вызов (адаптация
// из AI Studio-копии: iss.moex.com недоступен из облака). Восстановление
// доступа подхватывается автоматически по истечении окна.
const HOST_COOLDOWN_MS = 5 * 60_000;
/** Rate-limit (429): хост просит подождать — короткая пауза вместо пяти минут. */
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const hostCooldownUntil = new Map<string, number>();

export interface FetchOptions {
  /** Дополнительные заголовки: у внешних провайдеров свой User-Agent. */
  headers?: Record<string, string>;
  /** Дополнительные попытки после сетевого сбоя или повторяемого статуса. */
  retries?: number;
}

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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Fetch with AbortController timeout (AGENTS.md §8.1 — no hanging fetch). */
export async function fetchWithTimeout(
  url: string,
  options: FetchOptions = {},
): Promise<globalThis.Response> {
  const host = hostOf(url);
  const attempts = Math.max(1, (options.retries ?? 0) + 1);
  let lastError: unknown = new Error(`fetch ${url} failed`);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      // Явный повтор снимает cooldown: иначе он отбил бы попытку мгновенно.
      hostCooldownUntil.delete(host);
      await delay(FETCH_RETRY_DELAY_MS);
    } else if (isHostCoolingDown(url)) {
      // Fail fast: хост недавно был недоступен, ждать 5с таймаута бессмысленно.
      throw new Error(`host ${host} is cooling down after a recent failure`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": FETCH_UA, ...options.headers },
      });
      if (attempt < attempts && RETRYABLE_STATUS.has(resp.status)) {
        lastError = new Error(`host ${host} replied HTTP ${resp.status}`);
        // Провайдер просит подождать: следующие вызовы не должны его доставать.
        hostCooldownUntil.set(
          host,
          Date.now() + (resp.status === 429 ? RATE_LIMIT_COOLDOWN_MS : HOST_COOLDOWN_MS),
        );
        continue;
      }
      hostCooldownUntil.delete(host);
      return resp;
    } catch (err) {
      // Сетевой отказ (таймаут/abort/DNS) — хост на cooldown; HTTP-ошибки
      // (resp.ok === false) не сетевые, cooldown не вешают.
      lastError = err;
      hostCooldownUntil.set(host, Date.now() + HOST_COOLDOWN_MS);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
