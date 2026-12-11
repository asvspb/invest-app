import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchWithTimeout, isHostCoolingDown } from "../http";

/**
 * Повторная попытка: сетевой сбой и rate-limit (429) — транзиентные,
 * остальные ответы провайдера повторять бессмысленно.
 * Хосты в тестах разные: cooldown после сетевого отказа живёт 5 минут
 * в модульном состоянии и иначе ломает соседние кейсы.
 */
describe("http: повторная попытка", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("на 429 не повторяет: лимит частоты только продлится от мгновенной попытки", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response("rate limited", { status: 429 });
    }) as typeof fetch;

    const resp = await fetchWithTimeout("https://limit-429.example/data", { retries: 1 });
    expect(resp.status).toBe(429);
    expect(calls).toBe(1);
    // Хост ушёл в паузу: следующий запрос отбивается мгновенно, без обращения к сети.
    expect(isHostCoolingDown("https://limit-429.example/data")).toBe(true);
    await expect(fetchWithTimeout("https://limit-429.example/data")).rejects.toThrow(/cooling down/);
    expect(calls).toBe(1);
  });

  it("повторяет запрос после 503", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return calls === 1
        ? new Response("unavailable", { status: 503 })
        : new Response("ok", { status: 200 });
    }) as typeof fetch;

    const resp = await fetchWithTimeout("https://retry-503.example/data", { retries: 1 });
    expect(resp.status).toBe(200);
    expect(calls).toBe(2);
  });

  it("не повторяет запрос после 404", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response("missing", { status: 404 });
    }) as typeof fetch;

    const resp = await fetchWithTimeout("https://no-retry-404.example/data", { retries: 1 });
    expect(resp.status).toBe(404);
    expect(calls).toBe(1);
  });

  it("повторяет после сетевого отказа и снимает cooldown хоста", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("ECONNRESET");
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    const resp = await fetchWithTimeout("https://retry-net.example/data", { retries: 1 });
    expect(resp.status).toBe(200);
    expect(calls).toBe(2);
    expect(isHostCoolingDown("https://retry-net.example/data")).toBe(false);
  });

  it("без повторов сетевой отказ пробрасывается и вешает cooldown", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as typeof fetch;

    await expect(fetchWithTimeout("https://fail-net.example/data")).rejects.toThrow(/ECONNRESET/);
    expect(isHostCoolingDown("https://fail-net.example/data")).toBe(true);
  });

  it("передаёт свои заголовки (User-Agent провайдера)", async () => {
    let seen: string | undefined;
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = (init?.headers as Record<string, string> | undefined)?.["User-Agent"];
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    await fetchWithTimeout("https://ua.example/data", {
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/124.0" },
    });
    expect(seen).toBe("Mozilla/5.0 (X11; Linux x86_64) Chrome/124.0");
  });
});
