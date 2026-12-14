/**
 * @fileoverview Сбор фактов о репозитории для авто-обновления документации.
 * Читает index.html, каталоги исходников, package.json и docs/.docs-facts.json.
 * Ничего не пишет — запись в `docs-sync.ts`.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export interface TabFact {
  id: string;
  label: string;
  root: string | null;
}

export interface TestCounts {
  shared: number;
  server: number;
  app: number;
  total: number;
}

export interface DocsCounts {
  sharedModules: number;
  serverModules: number;
  vueComponents: number;
  composables: number;
  styles: number;
  sqliteTables: number;
  testFiles: TestCounts;
  staticTestDecls: number;
}

export interface DocsTests {
  total: number | null;
  recordedAt: string | null;
}

export interface DocsFacts {
  date: string;
  tabs: TabFact[];
  roots: string[];
  counts: DocsCounts;
  tables: string[];
  apiPrefixes: string[];
  scripts: string[];
  deps: { runtime: string[]; dev: string[] };
  tests: DocsTests;
}

const FACTS_PATH = "docs/.docs-facts.json";

interface RecordedFacts {
  generatedAt?: string;
  tests?: DocsTests;
  counts?: { staticTestDecls?: number };
}

function readText(root: string, rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

function listFiles(root: string, rel: string, ext: string): string[] {
  const dir = join(root, rel);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(ext) && statSync(join(dir, f)).isFile());
}

function countVue(root: string): number {
  let n = 0;
  const walk = (rel: string): void => {
    const dir = join(root, rel);
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith(".vue")) n += 1;
    }
  };
  walk("src/app");
  return n;
}

function readRecorded(root: string): RecordedFacts | null {
  const path = join(root, FACTS_PATH);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as RecordedFacts;
  } catch {
    return null;
  }
}

/** Статические объявления тестов — детектор «набор кейсов изменился». */
export function countStaticTestDecls(root: string): number {
  const dirs = ["src/shared/__tests__", "server/__tests__", "src/app/__tests__"];
  const re = /^\s*(it|test)(\.(each|skip|only|todo|concurrent|fails|sequential))?\s*\(/gm;
  let total = 0;
  for (const dir of dirs) {
    for (const file of listFiles(root, dir, ".ts")) {
      total += readText(root, `${dir}/${file}`).match(re)?.length ?? 0;
    }
  }
  return total;
}

function parseTabs(root: string): { tabs: TabFact[]; roots: string[] } {
  const html = readText(root, "index.html");
  const nav = /<nav[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
  const tabs: TabFact[] = [];
  // Режем по кнопкам: между data-tab и подписью стоит SVG-иконка (сотни символов),
  // поэтому «жадный» поиск по расстоянию ненадёжен.
  for (const chunk of nav.split("<button").slice(1)) {
    const id = /data-tab="([^"]+)"/.exec(chunk)?.[1];
    const label = /<span class="nav-label">([^<]+)<\/span>/.exec(chunk)?.[1];
    if (!id || !label) continue;
    const panel = new RegExp(`id="panel-${id}"[\\s\\S]*?<\\/section>`).exec(html)?.[0] ?? "";
    const root = /id="([a-z0-9-]+)-root"/.exec(panel)?.[1] ?? null;
    tabs.push({ id, label: label.trim(), root });
  }
  const roots = [...html.matchAll(/id="([a-z0-9-]+)-root"/g)]
    .map((m) => m[1] ?? "")
    .filter((id) => id !== "");
  return { tabs, roots };
}

function parseServerFacts(root: string): { tables: string[]; apiPrefixes: string[] } {
  const files = listFiles(root, "server", ".ts");
  const tables = new Set<string>();
  const prefixes = new Set<string>();
  for (const file of files) {
    const text = readText(root, `server/${file}`);
    for (const m of text.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)) {
      if (m[1]) tables.add(m[1]);
    }
    for (const m of text.matchAll(/"(\/api\/[^"$]+)"/g)) {
      const raw = m[1];
      if (!raw) continue;
      prefixes.add(raw.replace(/\/$/, ""));
    }
  }
  return { tables: [...tables].sort(), apiPrefixes: [...prefixes].sort() };
}

/** Собирает факты. Дата и счёт тестов берутся из зафиксированного снапшота. */
export function collectFacts(root: string): DocsFacts {
  const recorded = readRecorded(root);
  const pkg = JSON.parse(readText(root, "package.json")) as {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const { tabs, roots } = parseTabs(root);
  const { tables, apiPrefixes } = parseServerFacts(root);
  const testFiles: TestCounts = {
    shared: listFiles(root, "src/shared/__tests__", ".test.ts").length,
    server: listFiles(root, "server/__tests__", ".test.ts").length,
    app: listFiles(root, "src/app/__tests__", ".test.ts").length,
    total: 0,
  };
  testFiles.total = testFiles.shared + testFiles.server + testFiles.app;
  return {
    date: recorded?.generatedAt ?? new Date().toISOString().slice(0, 10),
    tabs,
    roots,
    counts: {
      sharedModules: listFiles(root, "src/shared", ".ts").filter((f) => !f.endsWith(".test.ts")).length,
      serverModules: listFiles(root, "server", ".ts").filter((f) => !f.endsWith(".test.ts")).length,
      vueComponents: countVue(root),
      composables: listFiles(root, "src/app/components", ".ts").filter((f) => f.startsWith("use")).length,
      styles: listFiles(root, "src/styles", ".css").length,
      sqliteTables: tables.length,
      testFiles,
      staticTestDecls: countStaticTestDecls(root),
    },
    tables,
    apiPrefixes,
    scripts: Object.keys(pkg.scripts ?? {}).sort(),
    deps: {
      runtime: Object.keys(pkg.dependencies ?? {}).sort(),
      dev: Object.keys(pkg.devDependencies ?? {}).sort(),
    },
    tests: recorded?.tests ?? { total: null, recordedAt: null },
  };
}

export { FACTS_PATH, readRecorded };
