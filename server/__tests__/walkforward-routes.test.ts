import { describe, expect, it } from "vitest";
import { buildWalkforwardFromRows } from "../walkforward-routes";
import type { HistoryRow } from "../market-history";
import { STORED_SERIES_IDS } from "../market-history";

describe("walkforward-routes: выравнивание дат и bank_deposits", () => {
  it("выравнивает разнодлинные ряды по commonDates и не даёт ERC/HRP выродиться", () => {
    const rows: HistoryRow[] = [];
    const totalDays = 360;
    const baseMs = Date.parse("2024-01-01T00:00:00Z");
    for (let i = 0; i < totalDays; i += 1) {
      const date = new Date(baseMs + i * 86_400_000).toISOString().slice(0, 10);
      for (const id of STORED_SERIES_IDS) {
        // money_market короче на 15 первых дней; у разных классов разная динамика.
        if (id === "money_market" && i < 15) continue;
        const drift = id === "money_market" ? 0.0004
          : id === "ofz_pd_ladder" ? 0.0005 + 0.002 * Math.sin(i * 0.3)
          : id === "corporate_bonds" ? 0.00055 + 0.0015 * Math.cos(i * 0.25)
          : id === "replacement_bonds" ? 0.0003 + 0.006 * Math.sin(i * 0.4 + 1)
          : id === "gold" ? 0.0004 + 0.007 * Math.cos(i * 0.35)
          : 0.0006 + 0.01 * Math.sin(i * 0.5);
        const prev = rows.filter((r) => r.series_id === id).at(-1)?.close ?? 100;
        rows.push({ series_id: id, trade_date: date, close: prev * (1 + drift) });
      }
      // Лишняя субботняя точка только у ЦБ-рядов (должна отсечься commonDates)
      if (i % 7 === 5) {
        const satDate = new Date(baseMs + (i + 0.5) * 86_400_000).toISOString().slice(0, 10);
        rows.push({ series_id: "gold", trade_date: satDate, close: 101 });
      }
    }

    const res = buildWalkforwardFromRows(rows, "2025-01-01");
    expect(res.steps).toBeGreaterThan(0);
    const erc = res.candidates.find((c) => c.name === "erc");
    const hrp = res.candidates.find((c) => c.name === "hrp");
    expect(erc).toBeDefined();
    expect(hrp).toBeDefined();
    // При ненулевом bank_deposits (= money_market) ERC и HRP не вырождаются в одинаковый портфель
    const diff = Math.abs((erc?.annualReturn ?? 0) - (hrp?.annualReturn ?? 0))
      + Math.abs((erc?.annualVol ?? 0) - (hrp?.annualVol ?? 0));
    expect(diff).toBeGreaterThan(1e-5);
  });
});
