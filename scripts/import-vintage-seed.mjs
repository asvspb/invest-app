#!/usr/bin/env node
/**
 * Импортёр seed-винтажей RMLI: читает CSV и шлёт батчи в POST /api/rmli/vintage.
 *
 * CSV-колонки (первая строка — заголовок, порядок произвольный):
 *   seriesId,obsDate,pubDate,availableAt,revisionSeq,value[,source]
 * Пример строки:
 *   m2x_yoy,2024-03-01,2024-04-15,2024-04-15T10:00:00Z,0,19.7,manual_seed
 *
 * Использование:
 *   node scripts/import-vintage-seed.mjs --file data/vintage-seed.csv \
 *        [--url http://localhost:7777] [--token <DATA_TOKEN>]
 *
 * DATA_TOKEN берётся из флага, переменной окружения DATA_TOKEN или серверного .env.
 * Чанкование: ≤400 записей на запрос (глобальный express.json() 100 KB на сервере).
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const MAX_BATCH = 400;
const DEFAULT_URL = 'http://localhost:7777';
const VINTAGE_PATH = '/api/rmli/vintage';
const REQUIRED_COLS = ['seriesId', 'obsDate', 'pubDate', 'availableAt', 'revisionSeq', 'value'];
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Белый список series_id из server/rmli-routes.ts (ALLOWED_VINTAGE_SERIES_IDS) — валидируем локально, чтобы один неверный ряд не ронял весь батч на сервере. */
const ALLOWED_SERIES = new Set([
  'm2x_yoy', 'infl_exp_pop', 'fx_exporter_sales', 'urals_usd', 'breakeven_5y', 'corp_gspread_pp',
  'cpi_weekly', 'cpi_saar', 'corp_price_exp', 'cbr_bci', 'minfin_fx_ops', 'oil_gas_rev', 'budget_deficit',
  'ofz_auctions', 'credit_impulse_corp', 'credit_impulse_ret', 'bank_liquidity', 'dep_top10_cbr', 'npl_share',
  // Контур GLI (docs/ai/spec-gli-stage1.md §3.1): FRED / CFTC / ручные винтажи золота.
  'fred_dfii10', 'fred_t10yie', 'fred_dgs2', 'fred_dgs10', 'fred_vixcls', 'fred_sofr', 'fred_walcl',
  'fred_wtregen', 'fred_rrpontsyd', 'fred_dexchus', 'fred_dexjpus',
  'cftc_gold_oi', 'cftc_gold_mm_net', 'cftc_gold_prod_net',
  'wgc_cb_tonnes', 'gld_holdings_tonnes', 'sge_premium_usd',
]);

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--file' || a === '--url' || a === '--token') {
      args[a.slice(2)] = argv[i + 1];
      i += 1;
    } else if (a === '--help' || a === '-h') {
      args.help = true;
    }
  }
  return args;
}

/** Парсинг строки CSV с кавычками и запятыми внутри полей. */
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0 && !l.startsWith('#'));
  if (lines.length < 2) throw new Error('CSV пуст или содержит только заголовок');
  const header = splitCsvLine(lines[0]);
  const missing = REQUIRED_COLS.filter((c) => !header.includes(c));
  if (missing.length > 0) throw new Error(`В CSV отсутствуют колонки: ${missing.join(', ')}`);
  const idx = Object.fromEntries(header.map((c, i) => [c, i]));
  const rows = [];
  const errors = [];
  lines.slice(1).forEach((line, lineNo) => {
    const cells = splitCsvLine(line);
    const row = {
      seriesId: cells[idx.seriesId],
      obsDate: cells[idx.obsDate],
      pubDate: cells[idx.pubDate],
      availableAt: cells[idx.availableAt],
      revisionSeq: Number(cells[idx.revisionSeq] ?? 0) || 0,
      value: Number(cells[idx.value]),
      source: idx.source !== undefined ? (cells[idx.source] || 'manual_seed') : 'manual_seed',
    };
    const problems = [];
    if (!row.seriesId) problems.push('seriesId пуст');
    if (!ALLOWED_SERIES.has(row.seriesId)) problems.push(`seriesId вне белого списка (${[...ALLOWED_SERIES].join(', ')})`);
    if (!ISO_DATE_RE.test(row.obsDate ?? '')) problems.push('obsDate не YYYY-MM-DD');
    if (!ISO_DATE_RE.test(row.pubDate ?? '')) problems.push('pubDate не YYYY-MM-DD');
    if (!row.availableAt || Number.isNaN(Date.parse(row.availableAt))) problems.push('availableAt не ISO-дата/таймстамп');
    if (!Number.isFinite(row.value)) problems.push('value не число');
    if (Date.parse(row.availableAt) < Date.parse(`${row.obsDate}T00:00:00Z`)) problems.push('availableAt < obsDate');
    if (problems.length > 0) errors.push(`строка ${lineNo + 2}: ${problems.join('; ')}`);
    else rows.push(row);
  });
  return { rows, errors };
}

/** Кандидаты .env: корень репозитория и server/.env (серверные env). */
const ENV_CANDIDATES = ['.env', 'server/.env'];

function loadToken(args) {
  if (args.token) return args.token;
  if (process.env.DATA_TOKEN) return process.env.DATA_TOKEN;
  for (const rel of ENV_CANDIDATES) {
    const envPath = resolve(rel);
    if (!existsSync(envPath)) continue;
    const m = readFileSync(envPath, 'utf8').match(/^DATA_TOKEN=(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

async function postBatch(url, token, items) {
  const res = await fetch(`${url}${VINTAGE_PATH}`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help || !args.file) {
    console.log('Использование: node scripts/import-vintage-seed.mjs --file data/vintage-seed.csv [--url http://localhost:7777] [--token TOKEN]');
    process.exit(args.help ? 0 : 1);
  }
  const token = loadToken(args);
  if (!token) {
    console.error('DATA_TOKEN не найден: передайте --token, экспортируйте DATA_TOKEN или заполните .env / server/.env');
    process.exit(1);
  }
  const url = args.url ?? DEFAULT_URL;
  const { rows, errors } = parseCsv(readFileSync(args.file, 'utf8'));
  for (const e of errors) console.error(`ОТКЛОНЕНА ${e}`);
  if (rows.length === 0) {
    console.error('Валидных строк нет — загрузка не выполнялась.');
    process.exit(1);
  }

  let upserted = 0;
  let batchNo = 0;
  for (let i = 0; i < rows.length; i += MAX_BATCH) {
    batchNo += 1;
    const chunk = rows.slice(i, i + MAX_BATCH);
    try {
      const result = await postBatch(url, token, chunk);
      upserted += result.upserted ?? 0;
      console.log(`Батч ${batchNo}: ${chunk.length} записей → OK (upserted=${result.upserted})`);
    } catch (err) {
      console.error(`Батч ${batchNo} (${chunk[0]?.seriesId}…) ОШИБКА: ${err.message}`);
      process.exit(1);
    }
  }
  console.log(`Готово: ${upserted} записей в macro_vintage_obs (${batchNo} батч(ей), отклонено строк: ${errors.length}).`);
  console.log('Проверка: curl -s http://localhost:7777/api/rmli/dataset-status | jq');
}

main().catch((err) => {
  console.error(`Неожиданная ошибка: ${err.message}`);
  process.exit(1);
});
