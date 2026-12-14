import { afterEach, describe, expect, it } from "vitest";
import {
  NETWORK_OFFLINE_ERROR,
  NETWORK_TIMEOUT_ERROR,
  apiFetchRaw,
  apiRequestJson,
} from "../api-client";

const realFetch = globalThis.fetch;

function stubFetchReject(error: unknown): void {
  globalThis.fetch = (() => Promise.reject(error)) as typeof fetch;
}

function stubFetchResponse(status: number, body: unknown, rawText?: string): void {
  globalThis.fetch = (() => Promise.resolve(new Response(rawText ?? (body === null ? "" : JSON.stringify(body)), { status }))) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("TD-33: apiFetchRaw не реджектит при сетевом сбое", () => {
  it("TypeError('Failed to fetch') → status 0 + NETWORK_OFFLINE_ERROR", async () => {
    stubFetchReject(new TypeError("Failed to fetch"));
    const res = await apiFetchRaw("/api/x");
    expect(res).toEqual({ status: 0, ok: false, body: null, networkError: NETWORK_OFFLINE_ERROR });
  });

  it("AbortError (таймаут) → status 0 + NETWORK_TIMEOUT_ERROR", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    stubFetchReject(abort);
    const res = await apiFetchRaw("/api/x");
    expect(res).toEqual({ status: 0, ok: false, body: null, networkError: NETWORK_TIMEOUT_ERROR });
  });

  it("apiRequestJson при сетевой ошибке бросает Error с message и status 0", async () => {
    stubFetchReject(new TypeError("Failed to fetch"));
    await expect(apiRequestJson("/api/x")).rejects.toMatchObject({ message: NETWORK_OFFLINE_ERROR, status: 0 });
  });

  it("HTTP 500 с { error: 'boom' } и без тела — прежнее поведение", async () => {
    stubFetchResponse(500, { error: "boom" });
    const raw = await apiFetchRaw("/api/x");
    expect(raw).toEqual({ status: 500, ok: false, body: { error: "boom" } });
    await expect(apiRequestJson("/api/x")).rejects.toMatchObject({ message: "boom", status: 500 });

    stubFetchResponse(500, null);
    const empty = await apiFetchRaw("/api/x");
    expect(empty).toEqual({ status: 500, ok: false, body: null });
    await expect(apiRequestJson("/api/x")).rejects.toMatchObject({ message: "HTTP 500", status: 500 });
  });

  it("успешный ответ 200 резолвится в body", async () => {
    stubFetchResponse(200, { ok: true });
    const res = await apiFetchRaw<{ ok: boolean }>("/api/x");
    expect(res).toEqual({ status: 200, ok: true, body: { ok: true } });
  });
});
