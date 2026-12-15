import { describe, expect, it } from "vitest";
import { buildWalkforwardFromRows } from "../walkforward-routes";
import type { HistoryRow } from "../market-history";
import { STORED_SERIES_IDS } from "../market-history";

const MOEX_ONLY_IDS = new Set(["ofz_pd_ladder", "corporate_bonds", "index_equities", "money_market"]);

describe("walkforward-routes: выравнивание дат и bank_deposits", () => {
  it("выравнивает разнодлинные ряды по commonDates и не даёт ERC/HRP выродиться", () => {
    const rows: HistoryRow[] = [];
    const totalCalendarDays = 400;
    const baseMs = Date.parse("2024-01-01T00:00:00Z");
    let expectedCommonCloses = 0;

    for (let i = 0; i < totalCalendarDays; i += 1) {
      const date = new Date(baseMs + i * 86_400_000).toISOString().slice(0, 10);
      const isSat = i % 7 === 5;
      let allPresent = true;
      for (const id of STORED_SERIES_IDS) {
        // money_market короче на 15 первых дней; в субботу MOEX-рядов нет (только ЦБ: gold и replacement_bonds)
        if ((id === "money_market" && i < 15) || (isSat && MOEX_ONLY_IDS.has(id))) {
          allPresent = false;
          continue;
        }
        const drift = id === "money_market" ? 0.0004
          : id === "ofz_pd_ladder" ? 0.0005 + 0.002 * Math.sin(i * 0.3)
          : id === "corporate_bonds" ? 0.00055 + 0.0015 * Math.cos(i * 0.25)
          : id === "replacement_bonds" ? 0.0003 + 0.006 * Math.sin(i * 0.4 + 1)
          : id === "gold" ? 0.0004 + 0.007 * Math.cos(i * 0.35)
          : 0.0006 + 0.01 * Math.sin(i * 0.5);
        const prev = rows.filter((r) => r.series_id === id).at(-1)?.close ?? 100;
        rows.push({ series_id: id, trade_date: date, close: prev * (1 + drift) });
      }
      if (allPresent) expectedCommonCloses += 1;
    }

    const res = buildWalkforwardFromRows(rows, "2025-03-01");
    expect(res.steps).toBeGreaterThan(0);
    expect(res.totalDays).toBeLessThan(totalCalendarDays);
    // §3.1: последняя рыночная дата выпадает — после неё в фикстуре нет публикации ЦБ
    // (d > t в окне ≤ 7 дней), и CBR-лаг-выравнивание её исключает.
    expect(res.totalDays).toBe(expectedCommonCloses - 2);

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
