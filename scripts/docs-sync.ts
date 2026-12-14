/**
 * @fileoverview CLI авто-обновления документации.
 *
 *   pnpm docs:check   — быстрая сверка (без запуска тестов), exit 1 при дрейфе
 *   pnpm docs:sync    — обновить авто-блоки + docs/project-state.md (прогон тестов)
 *   pnpm docs:sync --fast        — без прогона тестов (счёт остаётся прежним)
 */

import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FACTS_PATH, collectFacts } from "./docs-facts";
import { renderAgentsBlock, renderProjectState, renderReadmeBlock, replaceBlock } from "./docs-render";
import { checkDocs } from "./docs-check";

const ROOT = process.cwd();
const ARGS = process.argv.slice(2);
const WRITE = ARGS.includes("--write");
const FAST = ARGS.includes("--fast");

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function stdoutOf(error: unknown): string {
  if (typeof error !== "object" || error === null || !("stdout" in error)) return "";
  const raw = (error as { stdout?: unknown }).stdout;
  if (typeof raw === "string") return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw).toString("utf8");
  return "";
}

/** Итог из строки vitest: `Tests  1 failed | 855 passed (856)` → 856. */
export function parseTestTotal(output: string): number | null {
  const line = output.split("\n").find((l) => /^\s*Tests\s+/.test(l));
  if (!line) return null;
  const paren = /\((\d+)\)\s*$/.exec(line.trim());
  if (paren?.[1]) return Number(paren[1]);
  const passed = /(\d+)\s+passed/.exec(line);
  return passed?.[1] ? Number(passed[1]) : null;
}

function runTests(): number | null {
  const bin = join(ROOT, "node_modules", ".bin", "vitest");
  const [cmd, argv]: [string, string[]] = existsSync(bin)
    ? [bin, ["run"]]
    : ["npx", ["--no-install", "vitest", "run"]];
  const opts = {
    cwd: ROOT,
    encoding: "utf8" as const,
    timeout: 300_000,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
  };
  try {
    return parseTestTotal(execFileSync(cmd, argv, opts));
  } catch (error) {
    return parseTestTotal(stdoutOf(error));
  }
}

function writeFile(rel: string, content: string): void {
  writeFileSync(join(ROOT, rel), content);
}

function sync(): void {
  // Сначала прогон тестов, затем снимок дерева: иначе staticTestDecls может
  // поймать промежуточное состояние файлов (владелец коммитит параллельно).
  const total = FAST ? null : runTests();
  const facts = collectFacts(ROOT);
  facts.date = today();
  if (total !== null) {
    facts.tests = { total, recordedAt: facts.date };
  } else if (!FAST && facts.tests.total === null) {
    console.warn("docs: счёт тестов не получен — поле останется пустым");
  }

  writeFile(
    FACTS_PATH,
    `${JSON.stringify(
      { generatedAt: facts.date, tests: facts.tests, counts: { staticTestDecls: facts.counts.staticTestDecls } },
      null,
      2,
    )}\n`,
  );

  const agents = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
  writeFile("AGENTS.md", replaceBlock(agents, "agents", renderAgentsBlock(facts)));
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  writeFile("README.md", replaceBlock(readme, "readme", renderReadmeBlock(facts)));
  writeFile("docs/project-state.md", renderProjectState(facts));

  console.log(`docs: обновлено (${facts.date}); тестов: ${facts.tests.total ?? "н/д"}`);
  const post = checkDocs(ROOT);
  if (!post.ok) {
    console.error(`docs: после записи остались расхождения:\n- ${post.problems.join("\n- ")}`);
    process.exitCode = 1;
  }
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
