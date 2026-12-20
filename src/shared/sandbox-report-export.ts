/**
 * @fileoverview Pure exporters (CSV for Excel RU, Markdown, JSON) for Sandbox Operations Report.
 * No DOM / Vue dependencies. Reuses filterReportOperations from sandbox-report.
 */

import { filterReportOperations } from "./sandbox-report";
import type {
  SandboxInitialAllocationRow,
  SandboxOperationRow,
  SandboxOperationsReport,
  SandboxReportScope,
} from "./sandbox-report-types";

const UTF8_BOM = "\uFEFF";
const CSV_SEP = ";";
const CSV_EOL = "\r\n";

const FORMULA_INJECTION_RE = /^[=+@\t\r]/;

const CSV_HEADERS = [
  "№",
  "Дата",
  "Месяц",
  "Год",
  "Счёт",
  "Тикер",
  "Название",
  "Операция",
  "Описание",
  "Сумма, ₽",
  "Кол-во",
  "Цена, ₽",
  "Ставка, %",
  "НДФЛ, ₽",
  "Доход реинвеста, ₽",
] as const;

const TD_70_NOTE_RU =
  "Сноска (TD-70): помесячный профиль для инструментов с закрытой формулой (1 + r)^t и парковочного буфера ФДМ является аналитической проекцией; точные итоги сверяются на дату закрытия endDate.";

function formatCsvNumber(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return "";
  return value.toFixed(digits).replace(".", ",");
}

function escapeCsvCell(raw: string): string {
  const safe = FORMULA_INJECTION_RE.test(raw) ? `'${raw}` : raw;
  if (safe.includes(CSV_SEP) || safe.includes('"') || safe.includes("\n") || safe.includes("\r")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function csvAccountLabel(account: SandboxOperationRow["account"]): string {
  if (account === "iis3") return "ИИС-3";
  if (account === "bs") return "БС";
  return "Портфель";
}

function formatOperationCsvRow(op: SandboxOperationRow): string {
  const cells = [
    String(op.seq),
    escapeCsvCell(op.date),
    String(op.monthIndex),
    String(op.yearIndex),
    escapeCsvCell(csvAccountLabel(op.account)),
    escapeCsvCell(op.secid ?? ""),
    escapeCsvCell(op.shortName ?? ""),
    escapeCsvCell(op.labelRu),
    escapeCsvCell(op.detailsRu),
    formatCsvNumber(op.amountRub, 2),
    formatCsvNumber(op.quantity, 2),
    formatCsvNumber(op.priceRub, 4),
    formatCsvNumber(op.ratePercent, 2),
    formatCsvNumber(op.taxRub, 2),
    formatCsvNumber(op.reinvestGainRub, 2),
  ];
  return cells.join(CSV_SEP);
}

/**
 * Exports operation ledger as Excel RU compatible CSV (UTF-8+BOM, `;`, CRLF, decimal comma).
 */
export function exportReportToCsv(
  report: SandboxOperationsReport,
  scope: SandboxReportScope = "all",
): string {
  const ops = filterReportOperations(report.operations, {
    scope,
    secid: null,
    kinds: null,
  });
  const lines = [CSV_HEADERS.map(escapeCsvCell).join(CSV_SEP), ...ops.map(formatOperationCsvRow)];
  return `${UTF8_BOM}${lines.join(CSV_EOL)}${CSV_EOL}`;
}

function escMd(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function fmtRub(value: number): string {
  return Math.round(value).toLocaleString("ru-RU");
}

function fmtPct(value: number): string {
  return `${value.toFixed(2)}%`;
}

function buildAllocationMdTable(rows: SandboxInitialAllocationRow[]): string {
  const lines = [
    "## Первоначальное распределение",
    "",
    "| Тикер | Название | Счёт | Цель, % | План, ₽ | Лоты t=0 | На старте, ₽ | В буфере ФДМ, ₽ | Остаток, ₽ | Примечание |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const r of rows) {
    lines.push(
      `| ${escMd(r.secid)} | ${escMd(r.shortName)} | ${r.account === "iis3" ? "ИИС-3" : "БС"} | ${fmtPct(r.targetWeightPercent)} | ${fmtRub(r.targetRub)} | ${r.initialLots} | ${fmtRub(r.investedAtStartRub)} | ${fmtRub(r.parkedInBufferRub)} | ${fmtRub(r.uninvestedCashRub)} | ${escMd(r.noteRu)} |`,
    );
  }
  return lines.join("\n");
}

function buildReconciliationMdSection(report: SandboxOperationsReport): string {
  const rec = report.reconciliation;
  const status = rec.isExactMatch ? "Сошлось 1:1" : "Есть расхождение";
  const lines = [
    "## Сверка 1:1",
    "",
    `- Статус: **${status}**`,
    `- Капитал: ${fmtRub(rec.capitalRub)} ₽`,
    `- Инвестировано: ${fmtRub(rec.investedExactRub)} ₽`,
    `- Неинвестированный остаток: ${fmtRub(rec.uninvestedCashExactRub)} ₽`,
    `- Купоны и дивиденды (брутто): ${fmtRub(rec.couponsAndDivsExactRub)} ₽`,
    `- Погашения и выход: ${fmtRub(rec.terminalProceedsExactRub)} ₽`,
    `- Доход реинвестирования: ${fmtRub(rec.reinvestGainExactRub)} ₽`,
    `- Итог брутто (точный): ${fmtRub(rec.grossFinalExactRub)} ₽ (Δ ${rec.diffGrossRub.toFixed(4)} ₽)`,
    `- Налоги (точные): ${fmtRub(rec.totalTaxExactRub)} ₽ (Δ ${rec.diffTaxRub.toFixed(4)} ₽)`,
    `- Итог нетто (точный): ${fmtRub(rec.netFinalExactRub)} ₽ (Δ ${rec.diffNetRub.toFixed(4)} ₽)`,
    `- Расхождение округления строк: ${rec.roundingDiffRub} ₽`,
  ];
  return lines.join("\n");
}

function buildOperationsMdTable(ops: SandboxOperationRow[]): string {
  const lines = [
    "## Журнал операций",
    "",
    "| № | Дата | Счёт | Тикер | Операция | Сумма, ₽ | НДФЛ, ₽ | Реинвест, ₽ | Описание |",
    "|---:|---|---|---|---|---:|---:|---:|---|",
  ];
  for (const op of ops) {
    lines.push(
      `| ${op.seq} | ${escMd(op.date)} | ${csvAccountLabel(op.account)} | ${escMd(op.secid ?? "—")} | ${escMd(op.labelRu)} | ${fmtRub(op.amountRub)} | ${fmtRub(op.taxRub)} | ${fmtRub(op.reinvestGainRub)} | ${escMd(op.detailsRu)} |`,
    );
  }
  return lines.join("\n");
}

/**
 * Exports full operations report as Markdown with escaped pipe characters and TD-70 footnote.
 */
export function exportReportToMarkdown(
  report: SandboxOperationsReport,
  scope: SandboxReportScope = "all",
): string {
  const ops = filterReportOperations(report.operations, {
    scope,
    secid: null,
    kinds: null,
  });
  const header = [
    "# Пошаговый отчёт по операциям (Sandbox)",
    "",
    `- Период: ${report.asOfDate} — ${report.endDate} (${report.horizonYears} г.)`,
    `- Капитал: ${fmtRub(report.capitalRub)} ₽`,
    `- Режим входа: ${escMd(report.entryMode)}, реинвест: ${escMd(report.reinvestMode)}, налог: ${escMd(report.taxScaleMode)}`,
    `- Фильтр счёта: ${scope === "all" ? "Все счета" : scope === "iis3" ? "ИИС-3" : "БС"}`,
  ].join("\n");

  const notes = [
    "## Примечания",
    "",
    `- ${TD_70_NOTE_RU}`,
    ...report.warningsRu.map((w) => `- ⚠️ ${escMd(w)}`),
    ...report.notesRu.map((n) => `- ${escMd(n)}`),
  ].join("\n");

  return [
    header,
    buildAllocationMdTable(report.initialAllocations),
    buildReconciliationMdSection(report),
    buildOperationsMdTable(ops),
    notes,
  ].join("\n\n");
}

/**
 * Exports full operations report as formatted JSON.
 */
export function exportReportToJson(report: SandboxOperationsReport): string {
  return JSON.stringify(report, null, 2);
}
