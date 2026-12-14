/**
 * @fileoverview Сбор детерминированных фактов о репозитории для авто-документации.
 * Только файловая система и package.json: без запуска тестов, без сети, без времени.
 * Запись — `docs-sync.ts`.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export interface TabFact {
  id: string;
  label: string;
  root: string | null;
}

export interface TestFileCounts {
  shared: number;
  server: number;
  app: number;
  other: number;
  total: number;
}

export interface DocsCounts {
  sharedModules: number;
  serverModules: number;
  vueComponents: number;
  composables: number;
  styles: number;
  sqliteTables: number;
  testFiles: TestFileCounts;
}

export interface DocsFacts {
  tabs: TabFact[];
  roots: string[];
  counts: DocsCounts;
  tables: string[];
  apiRoutes: string[];
  scripts: string[];
  deps: { runtime: string[]; dev: string[] };
}

function readText(root: string, rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

function listFiles(root: string, rel: string, ext: string): string[] {
  const dir = join(root, rel);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(ext) && statSync(join(dir, f)).isFile());
}

/** Рекурсивный обход каталога с фильтром по имени файла. */
function walkFiles(root: string, rel: string, accept: (name: string) => boolean): string[] {
  const out: string[] = [];
  const dir = join(root, rel);
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walkFiles(root, child, accept));
    else if (accept(entry.name)) out.push(child);
  }
  return out;
}

const isTestFile = (name: string): boolean => name.endsWith(".test.ts");

function countTestFiles(root: string): TestFileCounts {
  const all = [...walkFiles(root, "src", isTestFile), ...walkFiles(root, "server", isTestFile)];
  const counts: TestFileCounts = { shared: 0, server: 0, app: 0, other: 0, total: all.length };
  for (const file of all) {
    if (file.startsWith("src/shared/")) counts.shared += 1;
    else if (file.startsWith("src/app/")) counts.app += 1;
    else if (file.startsWith("server/")) counts.server += 1;
    else counts.other += 1;
  }
  return counts;
}

function parseTabs(root: string): { tabs: TabFact[]; roots: string[] } {
  // Комментарии выкидываем: закомментированная кнопка не должна попадать в факты.
  const html = readText(root, "index.html").replace(/<!--[\s\S]*?-->/g, "");
  const nav = /<nav[^>]*(?:sidebar-nav|role="tablist")[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
  const tabs: TabFact[] = [];
  for (const chunk of nav.split("<button").slice(1)) {
    const id = /data-tab="([^"]+)"/.exec(chunk)?.[1];
    const label = /<span class="nav-label">([^<]+)<\/span>/.exec(chunk)?.[1];
    if (!id || !label) continue;
    const panelRe = new RegExp(`id="panel-${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[\\s\\S]*?</section>`);
    const panel = panelRe.exec(html)?.[0] ?? "";
    const root = /id="([a-z0-9-]+)-root"/.exec(panel)?.[1] ?? null;
    tabs.push({ id, label: label.trim(), root });
  }
  const roots = [...html.matchAll(/id="([a-z0-9-]+)-root"/g)]
    .map((m) => m[1] ?? "")
    .filter((id) => id !== "");
  return { tabs, roots };
}

function parseServerFacts(root: string): { tables: string[]; apiRoutes: string[] } {
  const tables = new Set<string>();
  const routes = new Set<string>();
  // Только регистрации маршрутов: app/router.get|post|put|patch|delete("/api/...").
  // app.use(...) — middleware (защита записи), не эндпоинт.
  const routeRe = /\b(?:app|router)\.(get|post|put|patch|delete)\(\s*["'`](\/api\/[^"'`$]+)["'`]/g;
  // Требуем `(` после имени: иначе комментарий «CREATE TABLE IF NOT EXISTS — …»
  // захватывает `IF` как имя таблицы (фикс ревью P0).
  const tableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?([a-z_][a-z0-9_]*)["'`]?\s*\(/gi;
  const sqlKeywords = new Set(["IF", "NOT", "EXISTS", "TABLE", "CREATE"]);
  for (const file of listFiles(root, "server", ".ts")) {
    const text = readText(root, `server/${file}`);
    for (const m of text.matchAll(tableRe)) {
      if (m[1] && !sqlKeywords.has(m[1].toUpperCase())) tables.add(m[1]);
    }
    for (const m of text.matchAll(routeRe)) {
      if (m[1] && m[2]) routes.add(`${m[1].toUpperCase()} ${m[2].replace(/\/$/, "")}`);
    }
  }
  return { tables: [...tables].sort(), apiRoutes: [...routes].sort() };
}

/** Собирает факты из ФС. Функция детерминирована для неизменного дерева. */
export function collectFacts(root: string): DocsFacts {
  const pkg = JSON.parse(readText(root, "package.json")) as {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const { tabs, roots } = parseTabs(root);
  const { tables, apiRoutes } = parseServerFacts(root);
  return {
    tabs,
    roots,
    counts: {
      sharedModules: listFiles(root, "src/shared", ".ts").filter((f) => !f.endsWith(".test.ts")).length,
      serverModules: listFiles(root, "server", ".ts").filter((f) => !f.endsWith(".test.ts")).length,
      vueComponents: walkFiles(root, "src/app", (f) => f.endsWith(".vue")).length,
      composables: walkFiles(root, "src/app", (f) => /^use[A-Z].*\.ts$/.test(f) && !isTestFile(f)).length,
      styles: listFiles(root, "src/styles", ".css").length,
      sqliteTables: tables.length,
      testFiles: countTestFiles(root),
    },
    tables,
    apiRoutes,
    scripts: Object.keys(pkg.scripts ?? {}).sort(),
    deps: {
      runtime: Object.keys(pkg.dependencies ?? {}).sort(),
      dev: Object.keys(pkg.devDependencies ?? {}).sort(),
    },
  };
}
