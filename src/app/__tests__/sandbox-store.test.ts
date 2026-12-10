import { describe, expect, it } from "vitest";
import { MAX_SANDBOX_ROWS, normalizeSandboxWeights, PLAN_V24_SANDBOX_ROWS, useSandboxStore } from "../sandbox-store";

describe("sandbox-store", () => {
  it("PLAN_V24_SANDBOX_ROWS sums to 100% and sets GLDRUB_TOM on bs", () => {
    const sum = PLAN_V24_SANDBOX_ROWS.reduce((s, r) => s + r.weightPercent, 0);
    expect(sum).toBe(100);
    const gld = PLAN_V24_SANDBOX_ROWS.find((r) => r.secid === "GLDRUB_TOM");
    expect(gld?.account).toBe("bs");
  });

  it("normalizeSandboxWeights scales arbitrary weights to exact 100%", () => {
    const normalized = normalizeSandboxWeights([
      { secid: "LQDT", weightPercent: 30, account: "iis3" },
      { secid: "SU26242RMFS6", weightPercent: 30, account: "iis3" },
      { secid: "GOLD", weightPercent: 10, account: "iis3" },
    ]);
    const sum = normalized.reduce((s, r) => s + r.weightPercent, 0);
    expect(sum).toBe(100);
  });

  it("adds GLDRUB_TOM with bs default and prevents duplicates", () => {
    const store = useSandboxStore();
    store.clearRows();
    expect(store.addTicker("GLDRUB_TOM")).toBe("added");
    expect(store.addTicker("GLDRUB_TOM")).toBe("exists");
    expect(store.draft.value.rows[0]?.account).toBe("bs");
    for (let i = 1; i < MAX_SANDBOX_ROWS; i += 1) {
      expect(store.addTicker(`T${i}`)).toBe("added");
    }
    expect(store.addTicker("OVER_LIMIT")).toBe("limit");
    store.applyPresetV24();
  });
});
