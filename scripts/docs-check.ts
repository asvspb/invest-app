/**
 * @fileoverview Проверка актуальности документации: авто-блоки, генерируемая
 * страница состояния, отсутствие legacy-путей. Используется CLI (`docs:check`)
 * и vitest-гейтом (`server/__tests__/docs-freshness.test.ts`).
 *
 * Только детерминированные факты ФС: ни времени, ни запуска тестов.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { collectFacts, type DocsFacts } from "./docs-facts";
import { extractBlock, renderAgentsBlock, renderProjectState, renderReadmeBlock } from "./docs-render";

export interface CheckResult {
  ok: boolean;
  problems: string[];
}

type Renderer = (facts: DocsFacts) => string;

const LIVE: ReadonlyArray<readonly [string, string, Renderer]> = [
  ["AGENTS.md", "agents", renderAgentsBlock],
  ["README.md", "readme", renderReadmeBlock],
];

const STATE_PAGE = "docs/project-state.md";
const LEGACY_REFS = /public\/script\.js|node --check/;
const SYNC_HINT = "pnpm docs:sync";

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
      problems.push(`${file}: нет маркеров docs:auto ${kind} — вставь блок и запусти ${SYNC_HINT}`);
    } else if (block !== render(facts)) {
      problems.push(`${file}: авто-блок устарел — ${SYNC_HINT}`);
    }
    if (LEGACY_REFS.test(text)) {
      problems.push(`${file}: ссылка на удалённые артефакты (public/script.js / node --check)`);
    }
  }

  const statePath = join(root, STATE_PAGE);
  if (!existsSync(statePath)) {
    problems.push(`${STATE_PAGE}: нет файла — ${SYNC_HINT}`);
  } else if (readFileSync(statePath, "utf8") !== renderProjectState(facts)) {
    problems.push(`${STATE_PAGE}: устарел — ${SYNC_HINT}`);
  }

  return { ok: problems.length === 0, problems };
}
