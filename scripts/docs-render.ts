/**
 * @fileoverview Рендер машинных блоков документации и генерируемой страницы
 * `docs/project-state.md`. Только форматирование — без чтения файлов.
 */

import type { DocsFacts } from "./docs-facts";

const NOTICE = "<!-- Сгенерировано `pnpm docs:sync` (scripts/docs-sync.ts). Не редактировать вручную. -->";

export function autoStart(kind: string): string {
  return `<!-- docs:auto:start ${kind} -->`;
}

export function autoEnd(kind: string): string {
  return `<!-- docs:auto:end ${kind} -->`;
}

function testLine(facts: DocsFacts): string {
  const { total, recordedAt } = facts.tests;
  const value = total === null ? "н/д — запусти `pnpm docs:sync`" : `${total}`;
  const at = recordedAt ? ` (прогон ${recordedAt})` : "";
  return `${facts.counts.testFiles.total} / ${value}${at}`;
}

function tabLabels(facts: DocsFacts): string {
  return facts.tabs.map((t) => t.label).join(", ");
}

/** Полный блок для AGENTS.md (§ авто-факты). */
export function renderAgentsBlock(facts: DocsFacts): string {
  const c = facts.counts;
  return [
    autoStart("agents"),
    NOTICE,
    "| Факт | Значение |",
    "|---|---|",
    `| Вкладки | **${facts.tabs.length}** — ${tabLabels(facts)} |`,
    `| Корни \`*-root\` | **${facts.roots.length}** |`,
    `| Модули \`src/shared\` / \`server\` | **${c.sharedModules}** / **${c.serverModules}** |`,
    `| Vue SFC / композаблы | **${c.vueComponents}** / **${c.composables}** |`,
    `| Тест-файлы / тесты | **${testLine(facts)}** |`,
    `| Таблицы SQLite | **${c.sqliteTables}** |`,
    `| API-префиксы | **${facts.apiPrefixes.length}** (перечень — \`docs/project-state.md\`) |`,
    `| Скрипты \`package.json\` | ${facts.scripts.map((s) => `\`${s}\``).join(", ")} |`,
    autoEnd("agents"),
  ].join("\n");
}

/** Компактный блок для README.md. */
export function renderReadmeBlock(facts: DocsFacts): string {
  const c = facts.counts;
  return [
    autoStart("readme"),
    NOTICE,
    `- Вкладок: **${facts.tabs.length}** (${tabLabels(facts)}); Vue SFC: **${c.vueComponents}**; ` +
      `модулей \`src/shared\`: **${c.sharedModules}**, \`server\`: **${c.serverModules}**.`,
    `- Тесты: **${testLine(facts)}** — сверяй \`pnpm test\`.`,
    autoEnd("readme"),
  ].join("\n");
}

export function renderProjectState(facts: DocsFacts): string {
  const c = facts.counts;
  const tabRows = facts.tabs.map(
    (t, i) => `| ${i + 1} | \`${t.id}\` | ${t.label} | ${t.root ? `\`#${t.root}-root\`` : "—"} |`,
  );
  return [
    "# Состояние проекта (автогенерируется)",
    "",
    `> Сгенерировано \`pnpm docs:sync\` **${facts.date}**. Не редактировать вручную.`,
    "> Источник: код репозитория + `docs/.docs-facts.json`; правила — `AGENTS.md`.",
    "",
    "## Объёмы",
    "",
    "| Показатель | Значение |",
    "|---|---|",
    `| Вкладки | ${facts.tabs.length} |`,
    `| Корни \`*-root\` | ${facts.roots.length} |`,
    `| Модули \`src/shared\` | ${c.sharedModules} |`,
    `| Модули \`server\` | ${c.serverModules} |`,
    `| Vue SFC | ${c.vueComponents} |`,
    `| Композаблы | ${c.composables} |`,
    `| CSS-файлы | ${c.styles} |`,
    `| Таблицы SQLite | ${c.sqliteTables} |`,
    `| API-префиксы | ${facts.apiPrefixes.length} |`,
    `| Тест-файлы | ${c.testFiles.total} (shared ${c.testFiles.shared}, server ${c.testFiles.server}, app ${c.testFiles.app}) |`,
    `| Статические декларации тестов | ${c.staticTestDecls} |`,
    `| Тестов в прогоне | ${facts.tests.total ?? "н/д"}${facts.tests.recordedAt ? ` (${facts.tests.recordedAt})` : ""} |`,
    "",
    "## Вкладки",
    "",
    "| # | id | Подпись | Корень |",
    "|---|---|---|---|",
    ...tabRows,
    "",
    "## Таблицы SQLite",
    "",
    ...facts.tables.map((t) => `- \`${t}\``),
    "",
    "## API-префиксы (`server/*.ts`)",
    "",
    ...facts.apiPrefixes.map((p) => `- \`${p}\``),
    "",
    "## Зависимости",
    "",
    `- runtime: ${facts.deps.runtime.map((d) => `\`${d}\``).join(", ")}`,
    `- dev: ${facts.deps.dev.map((d) => `\`${d}\``).join(", ")}`,
    "",
    "## Скрипты",
    "",
    ...facts.scripts.map((s) => `- \`${s}\``),
    "",
  ].join("\n");
}

/** Возвращает блок вместе с маркерами или null, если маркеров нет. */
export function extractBlock(text: string, kind: string): string | null {
  const start = autoStart(kind);
  const end = autoEnd(kind);
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from < 0 || to < 0 || to < from) return null;
  return text.slice(from, to + end.length);
}

/** Заменяет блок (или вставляет в конец, если маркеров нет). */
export function replaceBlock(text: string, kind: string, block: string): string {
  const existing = extractBlock(text, kind);
  if (!existing) return `${text.replace(/\s*$/, "")}\n\n${block}\n`;
  return text.replace(existing, block);
}
