/**
 * @fileoverview Рендер машинных блоков документации и генерируемой страницы
 * `docs/project-state.md`. Только форматирование — без чтения файлов и времени.
 */

import type { DocsFacts } from "./docs-facts";

const NOTICE = "<!-- Сгенерировано `pnpm docs:sync` (scripts/docs-sync.ts). Не редактировать вручную. -->";

export function autoStart(kind: string): string {
  return `<!-- docs:auto:start ${kind} -->`;
}

export function autoEnd(kind: string): string {
  return `<!-- docs:auto:end ${kind} -->`;
}

function tabLabels(facts: DocsFacts): string {
  return facts.tabs.map((t) => t.label).join(", ");
}

function testBreakdown(t: DocsFacts["counts"]["testFiles"]): string {
  const parts = [`shared ${t.shared}`, `server ${t.server}`, `app ${t.app}`];
  if (t.other > 0) parts.push(`other ${t.other}`);
  return parts.join(", ");
}

function testFilesLine(facts: DocsFacts): string {
  const t = facts.counts.testFiles;
  return `**${t.total}** (${testBreakdown(t).replace(/, /g, " / ")})`;
}

/** Полный блок для AGENTS.md. */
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
    `| Тест-файлы | ${testFilesLine(facts)} |`,
    `| Таблицы SQLite | **${c.sqliteTables}** |`,
    `| API-маршруты | **${facts.apiRoutes.length}** (перечень — \`docs/project-state.md\`) |`,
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
    `- Тест-файлов: ${testFilesLine(facts)}; фактический счёт кейсов печатает \`pnpm test\`.`,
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
    "> Сгенерировано `pnpm docs:sync` (scripts/docs-sync.ts). Не редактировать вручную.",
    "> Источник: код репозитория; правила — `AGENTS.md`.",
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
    `| API-маршруты | ${facts.apiRoutes.length} |`,
    `| Тест-файлы | ${c.testFiles.total} (${testBreakdown(c.testFiles)}) |`,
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
    "## API-маршруты (`server/*.ts`)",
    "",
    ...facts.apiRoutes.map((r) => `- \`${r}\``),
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
  // callback: иначе `$&`/`$'`/`$$` в тексте блока трактуются как подстановки RegExp.
  return text.replace(existing, () => block);
}
