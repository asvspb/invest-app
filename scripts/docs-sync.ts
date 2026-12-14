/**
 * @fileoverview CLI авто-обновления документации.
 *
 *   pnpm docs:check   — сверка (exit 1 при дрейфе), ничего не пишет
 *   pnpm docs:sync    — обновить авто-блоки и docs/project-state.md
 *
 * Синк быстрый и детерминированный: только чтение ФС, без запуска тестов.
 * Фактический счёт тест-кейсов в документах не хранится — его печатает `pnpm test`.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectFacts } from "./docs-facts";
import { renderAgentsBlock, renderProjectState, renderReadmeBlock, replaceBlock } from "./docs-render";
import { checkDocs } from "./docs-check";

const ROOT = process.cwd();
const WRITE = process.argv.slice(2).includes("--write");

function writeFile(rel: string, content: string): void {
  writeFileSync(join(ROOT, rel), content);
}

function sync(): void {
  const facts = collectFacts(ROOT);

  const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
  writeFile("AGENTS.md", replaceBlock(agents, "agents", renderAgentsBlock(facts)));
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  writeFile("README.md", replaceBlock(readme, "readme", renderReadmeBlock(facts)));
  writeFile("docs/project-state.md", renderProjectState(facts));

  const post = checkDocs(ROOT);
  if (post.ok) {
    console.log(`docs: обновлено (вкладок ${facts.tabs.length}, тест-файлов ${facts.counts.testFiles.total})`);
    return;
  }
  console.error(`docs: после записи остались расхождения:\n- ${post.problems.join("\n- ")}`);
  process.exitCode = 1;
}

function check(): void {
  const result = checkDocs(ROOT);
  if (result.ok) {
    console.log("docs: актуальны");
    return;
  }
  console.error(`docs: расхождения:\n- ${result.problems.join("\n- ")}`);
  process.exitCode = 1;
}

if (WRITE) sync();
else check();
