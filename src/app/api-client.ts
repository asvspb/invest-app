/**
 * @fileoverview Single client helper for all /api/* calls (spec-write-session.md part 3).
 * credentials: "include" + X-Requested-With on mutations + AbortController timeout
 * + auth:required event on 401 write_forbidden. Never logs headers, cookie or body secrets.
 */

export const AUTH_REQUIRED_EVENT = "auth:required";
export const AUTH_CHANGED_EVENT = "auth:changed";
const DEFAULT_TIMEOUT_MS = 20_000;
const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const WRITE_FORBIDDEN_ERROR = "write_forbidden";
export const NETWORK_TIMEOUT_ERROR = "Превышено время ожидания ответа сервера";
export const NETWORK_OFFLINE_ERROR = "Нет связи с сервером";

export interface ApiResponse<T> {
  status: number;
  ok: boolean;
  body: T | null;
  /** Заполняется только при сетевом сбое / таймауте (`status === 0`). */
  networkError?: string;
}

interface ErrorBody {
  error?: string;
}

export interface ApiRequestOptions extends Omit<RequestInit, "signal"> {
  timeoutMs?: number;
}

function notifyAuthRequired(body: unknown): void {
  const error = (body as ErrorBody | null)?.error;
  if (error === WRITE_FORBIDDEN_ERROR) {
    document.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT));
  }
}

async function parseBody<T>(response: Response): Promise<T | null> {
  const text = await response.text().catch(() => "");
  if (text === "") return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/**
 * Fetch wrapper for /api/*. Sets credentials:"include", X-Requested-With: fetch on
 * mutations, aborts after timeoutMs (default 20 s) with clearTimeout in finally.
 */
export async function apiFetchRaw<T>(
  url: string,
  options: ApiRequestOptions = {},
): Promise<ApiResponse<T>> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...init } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = new Headers(init.headers);
    const method = (init.method ?? "GET").toUpperCase();
    if (MUTATING_METHODS.has(method) && !headers.has("X-Requested-With")) {
      headers.set("X-Requested-With", "fetch");
    }
    const response = await fetch(url, {
      ...init,
      method,
      headers,
      credentials: "include",
      signal: controller.signal,
    });
    const body = await parseBody<T>(response);
    if (!response.ok && response.status === 401) notifyAuthRequired(body);
    return { status: response.status, ok: response.ok, body };
  } catch (err) {
    // Сетевые сбои и таймаут не должны превращаться в unhandled rejection (TD-33).
    const aborted = (err as { name?: string } | null)?.name === "AbortError";
    return {
      status: 0, ok: false, body: null,
      networkError: aborted ? NETWORK_TIMEOUT_ERROR : NETWORK_OFFLINE_ERROR,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Throwing variant: resolves with parsed JSON body or rejects with server error message. */
export async function apiRequestJson<T>(url: string, options: ApiRequestOptions = {}): Promise<T> {
  const { status, ok, body, networkError } = await apiFetchRaw<T>(url, options);
  if (!ok) {
    const message = (body as ErrorBody | null)?.error ?? networkError ?? `HTTP ${status}`;
    throw Object.assign(new Error(message), { status });
  }
  return body as T;
}
