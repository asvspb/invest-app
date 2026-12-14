/**
 * @fileoverview Проверка актуальности документации: авто-блоки, генерируемая
 * страница состояния и «набор тестов не менялся». Используется CLI (`--check`)
 * и vitest-гейтом (`server/__tests__/docs-freshness.test.ts`).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FACTS_PATH, collectFacts, readRecorded } from "./docs-facts";
import { extractBlock, renderAgentsBlock, renderProjectState, renderReadmeBlock } from "./docs-render";

export interface CheckResult {
  ok: boolean;
  problems: string[];
}

const LIVE: ReadonlyArray<readonly [string, string, (facts: ReturnType<typeof collectFacts>) => string]> = [
  ["AGENTS.md", "agents", renderAgentsBlock],
  ["README.md", "readme", renderReadmeBlock],
];

const STATE_PAGE = "docs/project-state.md";
const LEGACY_REFS = /public\/script\.js|node --check/;

export function checkDocs(root: string): CheckResult {
  const facts = collectFacts(root);
  const problems: string[] = [];

  for (const [file, kind, render] of LIVE) {
    const path = join(root, file);
    if (!existsSync(path)) {
      problems.push(`${file}: файл не найден`);
      continue;
    }
    const text = readFileSync(path, "utf8");
    const block = extractBlock(text, kind);
    if (!block) {
      problems.push(`${file}: нет маркеров docs:auto ${kind} — вставь блок и запусти pnpm docs:sync --write`);
    } else if (block !== render(facts)) {
      problems.push(`${file}: авто-блок устарел — pnpm docs:sync --write`);
    }
    if (LEGACY_REFS.test(text)) {
      problems.push(`${file}: ссылка на удалённые артефакты (public/script.js / node --check)`);
    }
  }

  const statePath = join(root, STATE_PAGE);
  if (!existsSync(statePath)) {
    problems.push(`${STATE_PAGE}: нет файла — pnpm docs:sync --write`);
  } else if (readFileSync(statePath, "utf8") !== renderProjectState(facts)) {
    problems.push(`${STATE_PAGE}: устарел — pnpm docs:sync --write`);
  }

  const recorded = readRecorded(root);
  if (!recorded) {
    problems.push(`${FACTS_PATH}: нет снапшота — pnpm docs:sync --write`);
  } else if (recorded.counts?.staticTestDecls !== facts.counts.staticTestDecls) {
    problems.push(
      `набор тестов изменился: деклараций ${facts.counts.staticTestDecls}, в снапшоте ${recorded.counts?.staticTestDecls ?? "—"} — pnpm docs:sync`,
    );
  }

  return { ok: problems.length === 0, problems };
}
