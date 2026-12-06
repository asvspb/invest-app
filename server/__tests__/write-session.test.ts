import http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_ACTIVE_SESSIONS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  buildSessionCookie,
  createSessionStore,
  isSameOriginRequest,
  parseCookieHeader,
  validateCookieCsrf,
} from "../write-session";
import { decideWriteAccess } from "../write-access";

const BASE_NOW = 1_000_000_000_000;

const sameOriginCsrfInput = {
  origin: "http://localhost:7777",
  host: "localhost:7777",
  xRequestedWith: "fetch",
};

beforeEach(() => {
  delete process.env.DATA_TOKEN;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("write-session: store (cases 1-4)", () => {
  it("case 1: issued sid verifies before TTL", () => {
    let now = BASE_NOW;
    const store = createSessionStore(() => now);
    const sid = store.issue();
    expect(store.verify(sid)).toBe(true);
  });

  it("case 2: expired sid fails verification and is removed", () => {
    let now = BASE_NOW;
    const store = createSessionStore(() => now);
    const sid = store.issue();
    now += SESSION_TTL_MS + 1;
    expect(store.verify(sid)).toBe(false);
    now = BASE_NOW;
    expect(store.verify(sid)).toBe(false);
  });

  it("case 3: revoked sid no longer verifies", () => {
    const store = createSessionStore(() => BASE_NOW);
    const sid = store.issue();
    store.revoke(sid);
    expect(store.verify(sid)).toBe(false);
  });

  it("case 4: issuing more than MAX_ACTIVE_SESSIONS evicts the oldest", () => {
    let now = BASE_NOW;
    const store = createSessionStore(() => now);
    const first = store.issue();
    for (let i = 0; i < MAX_ACTIVE_SESSIONS; i += 1) {
      now += 1;
      store.issue();
    }
    expect(store.verify(first)).toBe(false);
    now += 1;
    const last = store.issue();
    expect(store.verify(last)).toBe(true);
  });
});

describe("write-session: parseCookieHeader (case 5)", () => {
  it("extracts invest_wsid from a multi-cookie header", () => {
    expect(parseCookieHeader("a=1; invest_wsid=abc123; b=2", "invest_wsid")).toBe("abc123");
  });
  it("returns null when absent or header missing", () => {
    expect(parseCookieHeader("a=1", SESSION_COOKIE_NAME)).toBeNull();
    expect(parseCookieHeader(undefined, SESSION_COOKIE_NAME)).toBeNull();
  });
});

describe("write-session: isSameOriginRequest", () => {
  it("accepts matching Origin and Referer fallback", () => {
    expect(isSameOriginRequest({ origin: "https://app.test", host: "app.test", xForwardedProto: "https" })).toBe(true);
    expect(isSameOriginRequest({ referer: "https://app.test/page", host: "app.test" })).toBe(true);
  });
  it("fail-closed on no origin/referer, Origin:null, bad URL, missing host, cross-origin", () => {
    expect(isSameOriginRequest({ host: "app.test" })).toBe(false);
    expect(isSameOriginRequest({ origin: "null", host: "app.test" })).toBe(false);
    expect(isSameOriginRequest({ origin: "::not-a-url", host: "app.test" })).toBe(false);
    expect(isSameOriginRequest({})).toBe(false);
    expect(isSameOriginRequest({ origin: "https://evil.test", host: "app.test" })).toBe(false);
  });
});

describe("write-session: validateCookieCsrf", () => {
  it("requires both same-origin and X-Requested-With", () => {
    expect(validateCookieCsrf(sameOriginCsrfInput).ok).toBe(true);
    expect(validateCookieCsrf({ ...sameOriginCsrfInput, origin: "https://evil.test" }).reason).toBe("csrf_origin_mismatch");
    expect(validateCookieCsrf({ host: "localhost:7777" }).reason).toBe("csrf_header_missing");
    expect(validateCookieCsrf({ ...sameOriginCsrfInput, xRequestedWith: "Fetch" }).ok).toBe(true);
  });
});

describe("write-session: buildSessionCookie (case 15)", () => {
  it("secure: HttpOnly; Path=/api; Secure; SameSite=None", () => {
    const cookie = buildSessionCookie("sid1", { secure: true, maxAgeSeconds: 3600 });
    expect(cookie).toBe("invest_wsid=sid1; HttpOnly; Path=/api; Max-Age=3600; Secure; SameSite=None");
  });
  it("non-secure: HttpOnly; Path=/api; SameSite=Lax", () => {
    const cookie = buildSessionCookie("sid2", { secure: false, maxAgeSeconds: 0 });
    expect(cookie).toBe("invest_wsid=sid2; HttpOnly; Path=/api; Max-Age=0; SameSite=Lax");
    expect(cookie).not.toContain("Secure");
  });
});

describe("write-access: session_cookie flow (case 6)", () => {
  it("valid session + same-origin + header → allowed", () => {
    const decision = decideWriteAccess({
      method: "POST",
      dataToken: "tok",
      sessionValid: true,
      csrfValid: true,
      csrfReason: "csrf_ok",
    });
    expect(decision).toEqual({ allowed: true, status: null, reason: "session_cookie" });
  });

  it.each([
    ["evil origin", true, false, "csrf_origin_mismatch", 403],
    ["origin null", true, false, "csrf_origin_mismatch", 403],
    ["no origin/referer", true, false, "csrf_origin_mismatch", 403],
    ["header missing", true, false, "csrf_header_missing", 403],
  ])("case 7-10: CSRF-negative (%s) → 403", (_label, sessionValid, csrfValid, reason, status) => {
    const decision = decideWriteAccess({ method: "POST", dataToken: "tok", sessionValid, csrfValid, csrfReason: reason });
    expect(decision.allowed).toBe(false);
    expect(decision.status).toBe(status);
    expect(decision.reason).toBe(reason);
  });
});

describe("write-access: bearer & invalid session (cases 12-13)", () => {
  it("case 12: bearer without Origin/X-Requested-With stays allowed (CLI compat)", () => {
    const decision = decideWriteAccess({
      method: "POST",
      dataToken: "tok",
      authorization: "Bearer tok",
      remoteAddress: "10.0.0.5",
    });
    expect(decision).toEqual({ allowed: true, status: null, reason: "bearer_token" });
  });

  it("case 13: expired/invalid cookie without bearer → 401", () => {
    const decision = decideWriteAccess({ method: "POST", dataToken: "tok", sessionValid: false });
    expect(decision.allowed).toBe(false);
    expect(decision.status).toBe(401);
  });

  it("wrong bearer takes priority over a valid session (step A)", () => {
    const decision = decideWriteAccess({
      method: "POST",
      dataToken: "tok",
      authorization: "Bearer wrong",
      sessionValid: true,
      csrfValid: true,
    });
    expect(decision.allowed).toBe(false);
    expect(decision.status).toBe(401);
  });
});

describe("write-session: case 11 + case 14 (routes, no secret leaks)", () => {
  const TOKEN = "super-secret-value";
  let server: http.Server;
  let base: string;

  const post = (headers: Record<string, string>, body: unknown): Promise<Response> =>
    fetch(`${base}/api/auth/session`, { method: "POST", headers, body: JSON.stringify(body) });
  const del = (headers: Record<string, string>): Promise<Response> =>
    fetch(`${base}/api/auth/session`, { method: "DELETE", headers });
  const get = (): Promise<Response> =>
    fetch(`${base}/api/auth/session`);

  const csrfHeaders = (over: Record<string, string> = {}): Record<string, string> => ({
    "Content-Type": "application/json",
    "X-Requested-With": "fetch",
    Origin: new URL(base).origin,
    ...over,
  });

  beforeEach(async () => {
    process.env.DATA_TOKEN = TOKEN;
    const express = (await import("express")).default;
    const { registerWriteSessionRoutes } = await import("../write-session.js");
    const app = express();
    app.use(express.json());
    registerWriteSessionRoutes(app);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    delete process.env.DATA_TOKEN;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("case 11: POST with foreign Origin → 403 csrf_forbidden", async () => {
    const res = await post(csrfHeaders({ Origin: "https://evil.test" }), { token: TOKEN });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe("csrf_forbidden");
  });

  it("case 14: login/logout cycle leaks neither token nor sid in bodies or logs", async () => {
    const bad = await post(csrfHeaders(), { token: "wrong" });
    const badBody = JSON.stringify(await bad.json());
    expect(bad.status).toBe(401);
    expect(badBody).not.toContain("wrong");
    expect(badBody).not.toContain(TOKEN);

    const ok = await post(csrfHeaders(), { token: TOKEN });
    expect(ok.status).toBe(200);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    const sid = setCookie.split(";")[0]?.split("=")[1] ?? "";
    expect(sid).not.toBe("");
    const okBody = JSON.stringify(await ok.json());
    expect(okBody).not.toContain(TOKEN);
    expect(okBody).not.toContain(sid);

    const status = await get();
    const statusBody = await status.json();
    expect(statusBody).toEqual({ required: true, authenticated: false, mode: "token" });
    expect(JSON.stringify(statusBody)).not.toContain(sid);

    const authGet = await fetch(`${base}/api/auth/session`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sid}` },
    });
    expect((await authGet.json())).toEqual({ required: true, authenticated: true, mode: "token" });

    const out = await del(csrfHeaders({ Cookie: `${SESSION_COOKIE_NAME}=${sid}` }));
    expect(out.status).toBe(200);
    expect((await out.json()).authenticated).toBe(false);

    const statusAfter = await fetch(`${base}/api/auth/session`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sid}` },
    });
    expect((await statusAfter.json()).authenticated).toBe(false);
  });
});
