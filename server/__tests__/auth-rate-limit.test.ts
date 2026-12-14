import type http from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AUTH_RATE_LIMIT_MAX_FAILURES,
  AUTH_RATE_LIMIT_WINDOW_MS,
  createAuthRateLimiter,
} from "../auth-rate-limit";

describe("TD-31: auth-rate-limit (sliding window)", () => {
  it("5 неудач за 15 мин → 6-я проверка blocked с Retry-After; окно проходит — снова allowed", () => {
    let now = 1_000_000;
    const limiter = createAuthRateLimiter(() => now);
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_FAILURES; i += 1) {
      expect(limiter.check("1.2.3.4").allowed).toBe(true);
      limiter.recordFailure("1.2.3.4");
    }
    const blocked = limiter.check("1.2.3.4");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(Math.ceil(AUTH_RATE_LIMIT_WINDOW_MS / 1000));
    now += AUTH_RATE_LIMIT_WINDOW_MS + 1;
    expect(limiter.check("1.2.3.4").allowed).toBe(true);
  });

  it("ключи изолированы; reset(key) сбрасывает только свой ключ", () => {
    let now = 5_000;
    const limiter = createAuthRateLimiter(() => now);
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_FAILURES; i += 1) limiter.recordFailure("a");
    expect(limiter.check("a").allowed).toBe(false);
    expect(limiter.check("b").allowed).toBe(true);
    limiter.reset("a");
    expect(limiter.check("a").allowed).toBe(true);
  });
});

describe("TD-31: POST /api/auth/session — 429 и Retry-After", () => {
  const TOKEN = "rate-limit-secret";
  let server: http.Server;
  let base: string;

  const post = (token: string): Promise<Response> =>
    fetch(`${base}/api/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "fetch", Origin: new URL(base).origin },
      body: JSON.stringify({ token }),
    });

  beforeEach(async () => {
    process.env.DATA_TOKEN = TOKEN;
    const express = (await import("express")).default;
    const mod = await import("../write-session.js");
    mod.authRateLimiter.reset();
    const app = express();
    app.use(express.json());
    mod.registerWriteSessionRoutes(app);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    delete process.env.DATA_TOKEN;
    const mod = await import("../write-session.js");
    mod.authRateLimiter.reset();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("после 5 неверных токенов — 429 + Retry-After, даже с верным токеном; reset снимает блок", async () => {
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_FAILURES; i += 1) {
      const res = await post("wrong");
      expect(res.status).toBe(401);
      expect(JSON.stringify(await res.json())).not.toContain("wrong");
    }
    const limited = await post(TOKEN);
    expect(limited.status).toBe(429);
    const retryAfter = Number(limited.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(AUTH_RATE_LIMIT_WINDOW_MS / 1000);
    expect(await limited.json()).toEqual({ error: "rate_limited", retryAfterSec: retryAfter });

    const mod = await import("../write-session.js");
    mod.authRateLimiter.reset();
    const ok = await post(TOKEN);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("HttpOnly");
  });

  it("успешный вход сбрасывает счётчик неудач", async () => {
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_FAILURES - 1; i += 1) {
      expect((await post("wrong")).status).toBe(401);
    }
    expect((await post(TOKEN)).status).toBe(200);
    for (let i = 0; i < AUTH_RATE_LIMIT_MAX_FAILURES; i += 1) {
      expect((await post("wrong")).status).toBe(401);
    }
    expect((await post("wrong")).status).toBe(429);
  });
});
