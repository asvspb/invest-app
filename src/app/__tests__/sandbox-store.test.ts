import { describe, expect, it } from "vitest";
import {
  buildRowsFromAllocation,
  defaultSandboxState,
  MAX_SANDBOX_ROWS,
  normalizeSandboxWeights,
  PLAN_V24_SANDBOX_ROWS,
  useSandboxStore,
} from "../sandbox-store";

describe("sandbox-store", () => {
  it("PLAN_V24_SANDBOX_ROWS defaults to 5y, includes RU000A105SG2 (5%), sums to 100%, and sets GLDRUB_TOM on bs", () => {
    expect(defaultSandboxState().horizonYears).toBe(5);
    const sum = PLAN_V24_SANDBOX_ROWS.reduce((s, r) => s + r.weightPercent, 0);
    expect(sum).toBe(100);
    expect(PLAN_V24_SANDBOX_ROWS.find((r) => r.secid === "RU000A105SG2")?.weightPercent).toBe(5);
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

  it("syncFromAdvisor transfers 30/30/30/5/5, target_roll, 14% key rate, and opens 5y horizon", () => {
    const store = useSandboxStore();
    store.syncFromAdvisor({
      allocation: {
        money_market: 30, ofz_pd_ladder: 30, corporate_bonds: 30,
        replacement_bonds: 5, gold: 5, index_equities: 0, bank_deposits: 0,
      },
      capitalRub: 27_000_000,
      iisRub: 25_000_000,
      horizonYears: 4,
      iisOpenYear: 2026,
      reinvestMode: "target_roll",
      keyRatePercent: 14,
    });
    expect(store.draft.value.horizonYears).toBe(5);
    expect(store.draft.value.reinvestMode).toBe("target_roll");
    expect(store.draft.value.customKeyRatePercent).toBe(14);
    const totalW = store.draft.value.rows.reduce((s, r) => s + r.weightPercent, 0);
    expect(totalW).toBe(100);
  });

  it("maps bank_deposits to SBMM on bs without merging into LQDT on iis3", () => {
    const rows = buildRowsFromAllocation(
      {
        money_market: 60, ofz_pd_ladder: 5, corporate_bonds: 10,
        replacement_bonds: 5, gold: 5, index_equities: 0, bank_deposits: 15,
      },
      20_000_000,
      16_000_000,
    );
    expect(rows.find((r) => r.secid === "LQDT")).toEqual({ secid: "LQDT", weightPercent: 60, account: "iis3" });
    expect(rows.find((r) => r.secid === "SBMM")).toEqual({ secid: "SBMM", weightPercent: 15, account: "bs" });
    expect(rows.find((r) => r.secid === "GLDRUB_TOM")).toEqual({ secid: "GLDRUB_TOM", weightPercent: 5, account: "bs" });
  });
});
