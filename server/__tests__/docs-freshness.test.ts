import { describe, expect, it } from "vitest";
import { checkDocs } from "../../scripts/docs-check";
import { collectFacts } from "../../scripts/docs-facts";

/**
 * Гейт актуальности документации (AGENTS.md §9, §13).
 * Падает, когда код разошёлся с авто-блоками или добавлялись/удалялись тест-файлы.
 * Починка: `pnpm docs:sync` (обновит блоки и docs/project-state.md).
 */
describe("docs: актуальность", () => {
  it("авто-блоки и project-state.md совпадают с кодом", () => {
    const { problems } = checkDocs(process.cwd());
    expect(problems).toEqual([]);
  });

  it("счётчики фактов непустые (защита от молчаливого нуля)", () => {
    const facts = collectFacts(process.cwd());
    expect(facts.tabs.length).toBeGreaterThan(0);
    expect(facts.counts.sharedModules).toBeGreaterThan(0);
    expect(facts.counts.serverModules).toBeGreaterThan(0);
    expect(facts.counts.testFiles.total).toBeGreaterThan(0);
    expect(facts.tables.length).toBeGreaterThan(0);
    const sqlKeywords = new Set(["IF", "NOT", "EXISTS", "TABLE", "CREATE"]);
    for (const table of facts.tables) {
      expect(sqlKeywords.has(table.toUpperCase())).toBe(false);
    }
  });
});
