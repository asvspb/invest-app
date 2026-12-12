/**
 * @fileoverview Small HTTP helpers shared by the proxy endpoints.
 */

const FETCH_TIMEOUT_MS = 5_000;
const FETCH_UA = "Mozilla/5.0";
/** Пауза перед повторной попыткой: сетевой сбой обычно транзиентный. */
const FETCH_RETRY_DELAY_MS = 1_500;
/** Статусы, при которых есть смысл повторить запрос (шлюз/сервер). 429 — не в списке:
 *  мгновенный повтор лимита только усиливает блокировку. */
const RETRYABLE_STATUS = new Set([502, 503, 504]);
// Per-host cooldown: после неудачи хост считается недоступным HOST_COOLDOWN_MS —
// фоновые джобы не копят 5-секундные таймауты на каждый вызов (адаптация
// из AI Studio-копии: iss.moex.com недоступен из облака). Восстановление
// доступа подхватывается автоматически по истечении окна.
const HOST_COOLDOWN_MS = 5 * 60_000;
/** Rate-limit (429): хост просит подождать — пауза растёт от 2 до 30 минут. */
const RATE_LIMIT_STEPS_MS = [2 * 60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000];
const hostCooldownUntil = new Map<string, number>();
/** Уровень rate-limit по хосту: растёт на каждом 429 и сбрасывается на успехе. */
const hostRateLimitLevel = new Map<string, number>();

export interface FetchOptions {
  /** Дополнительные заголовки: у внешних провайдеров свой User-Agent. */
  headers?: Record<string, string>;
  /** Дополнительные попытки после сетевого сбоя или повторяемого статуса. */
  retries?: number;
  /** Таймаут запроса, мс; по умолчанию FETCH_TIMEOUT_MS. Медленные источники (ЦБ) — свой. */
  timeoutMs?: number;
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

/** Параметры запроса, значения которых нельзя показывать в логах. */
const SECRET_QUERY_PARAMS = ["token", "apikey", "api_key", "key", "access_token"];

/**
 * URL без значений секретных параметров — для сообщений об ошибках.
 * Иначе ключ провайдера уходит в лог сервера (AGENTS.md §7).
 */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    for (const name of SECRET_QUERY_PARAMS) {
      if (parsed.searchParams.has(name)) parsed.searchParams.set(name, "***");
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Rate-limit: пауза растёт по ступеням, Retry-Response провайдера важнее. */
function applyRateLimitCooldown(host: string, resp: globalThis.Response): void {
  const level = hostRateLimitLevel.get(host) ?? 0;
  hostRateLimitLevel.set(host, Math.min(level + 1, RATE_LIMIT_STEPS_MS.length - 1));
  const retryAfter = Number(resp.headers.get("retry-after"));
  const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter * 1000
    : RATE_LIMIT_STEPS_MS[level] ?? RATE_LIMIT_STEPS_MS[RATE_LIMIT_STEPS_MS.length - 1]!;
  hostCooldownUntil.set(host, Date.now() + waitMs);
}

/**
 * Fetch with AbortController timeout (AGENTS.md §8.1 — no hanging fetch).
 *
 * 429 — это лимит частоты: ответ отдаётся сразу, а хост уходит в паузу
 * (растущую). Ошибки 502/503/504 и сетевые обрывы повторяются.
 */
export async function fetchWithTimeout(
  url: string,
  options: FetchOptions = {},
): Promise<globalThis.Response> {
  const host = hostOf(url);
  const attempts = Math.max(1, (options.retries ?? 0) + 1);
  let lastError: unknown = new Error(`fetch ${redactUrl(url)} failed`);
  let networkFailed = false;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      // Хост мог уйти в cooldown (например, по лимиту частоты) — дальше нет смысла.
      if (isHostCoolingDown(url)) break;
      await delay(FETCH_RETRY_DELAY_MS);
    } else if (isHostCoolingDown(url)) {
      // Fail fast: хост недавно был недоступен, ждать 5с таймаута бессмысленно.
      throw new Error(`host ${host} is cooling down after a recent failure`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": FETCH_UA, ...options.headers },
      });
      if (resp.status === 429) {
        // Лимит частоты: повтор сейчас только его продлит.
        applyRateLimitCooldown(host, resp);
        return resp;
      }
      if (attempt < attempts && RETRYABLE_STATUS.has(resp.status)) {
        lastError = new Error(`host ${host} replied HTTP ${resp.status}`);
        continue;
      }
      hostCooldownUntil.delete(host);
      hostRateLimitLevel.delete(host);
      return resp;
    } catch (err) {
      // Сетевой отказ (таймаут/abort/DNS) — хост уходит в cooldown после всех попыток.
      lastError = err;
      networkFailed = true;
    } finally {
      clearTimeout(timer);
    }
  }
  if (networkFailed) hostCooldownUntil.set(host, Date.now() + HOST_COOLDOWN_MS);
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
