import { describe, expect, it } from "vitest";
import { decideWriteAccess } from "../write-access";

const write = (overrides: Partial<Parameters<typeof decideWriteAccess>[0]> = {}) => (
  decideWriteAccess({ method: "POST", remoteAddress: "10.0.0.5", ...overrides })
);

describe("write-access: read methods", () => {
  it("never restricts GET/HEAD/OPTIONS", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(decideWriteAccess({ method, remoteAddress: "10.0.0.5" }).allowed).toBe(true);
    }
  });
});

describe("write-access: loopback when DATA_TOKEN is absent", () => {
  it("allows writes from loopback, including the IPv4-mapped form", () => {
    expect(write({ remoteAddress: "127.0.0.1" }).allowed).toBe(true);
    expect(write({ remoteAddress: "::1" }).allowed).toBe(true);
    expect(write({ remoteAddress: "::ffff:127.0.0.1" }).allowed).toBe(true);
  });

  it("rejects external addresses with 403", () => {
    const decision = write({ remoteAddress: "10.0.0.5" });
    expect(decision.allowed).toBe(false);
    expect(decision.status).toBe(403);
    expect(decision.reason).toContain("loopback");
  });
});

describe("write-access: DATA_TOKEN", () => {
  const token = "secret-token";

  it("rejects a missing or wrong bearer with 401", () => {
    expect(write({ dataToken: token }).status).toBe(401);
    expect(write({ dataToken: token, authorization: "Bearer nope" }).status).toBe(401);
    expect(write({ dataToken: token, authorization: "Basic czE6" }).status).toBe(401);
  });

  it("allows the matching bearer and does not echo the token", () => {
    const decision = write({
      dataToken: token,
      authorization: `Bearer ${token}`,
      remoteAddress: "10.0.0.5",
    });
    expect(decision.allowed).toBe(true);
    expect(decision.reason).not.toContain(token);
  });
});

describe("write-access: session cookie + CSRF (spec-write-session)", () => {
  const token = "secret-token";

  it("valid session with passing CSRF is allowed as session_cookie", () => {
    const decision = write({
      dataToken: token,
      sessionValid: true,
      csrfValid: true,
      csrfReason: "csrf_ok",
    });
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe("session_cookie");
  });

  it("valid session with failing CSRF is rejected 403 with the given reason", () => {
    const decision = write({
      dataToken: token,
      sessionValid: true,
      csrfValid: false,
      csrfReason: "csrf_origin_mismatch",
    });
    expect(decision.status).toBe(403);
    expect(decision.reason).toBe("csrf_origin_mismatch");
  });

  it("valid session without csrfReason falls back to csrf_forbidden", () => {
    const decision = write({ dataToken: token, sessionValid: true, csrfValid: false });
    expect(decision.status).toBe(403);
    expect(decision.reason).toBe("csrf_forbidden");
  });

  it("invalid session without bearer is rejected 401", () => {
    const decision = write({ dataToken: token, sessionValid: false, csrfValid: true });
    expect(decision.status).toBe(401);
  });

  it("loopback behaviour is unchanged when DATA_TOKEN is absent", () => {
    expect(write({ remoteAddress: "127.0.0.1" }).reason).toBe("loopback");
  });
});
