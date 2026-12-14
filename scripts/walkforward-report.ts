/**
 * @fileoverview Формирование Markdown-отчёта C4 (Walk-Forward + DSR) — вынесено из CLI
 * scripts/backtest-walkforward.ts ради бюджета строк.
 */

import {
  WFO_DEFAULT_GRID, WFO_MIN_HISTORY, WFO_STEP_BARS, WFO_TEST_BARS, WFO_TRAIN_BARS,
  type ChartWalkForwardResult,
} from "../src/shared/chart-walkforward";

export interface WalkRow {
  ticker: string;
  secid: string;
  sector?: string;
  bars: number;
  result: ChartWalkForwardResult;
}

const CONTROL = ["SBER", "LKOH", "GAZP", "ROSN", "NVTK", "TATN", "IMOEX"];
const fmt = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(digits);
const fmtPct = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} %`;
};

function quantile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function aggStat(values: Array<number | null>): { median: number | null; q25: number | null; q75: number | null } {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v)).sort((a, b) => a - b);
  return { median: quantile(nums, 0.5), q25: quantile(nums, 0.25), q75: quantile(nums, 0.75) };
}

function controlTable(rows: WalkRow[]): string[] {
  const lines = [
    "| Тикер | Bars | Windows (cnt) | Fixed OOS Net % | Fixed OOS Sharpe | Fixed DSR (N=1) | WFO OOS Net % | WFO OOS Sharpe | WFO DSR (N=6) | WFO Max DD % | Profitable Windows % | Δ WFO − Fixed (п.п.) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const row of rows) {
    const r = row.result;
    if (r.insufficientHistory) {
      lines.push(`| ${row.ticker} | ${row.bars} | 0 | — | — | — | — | — | — | — | — | — |`);
      continue;
    }
    lines.push([
      `| ${row.ticker}`, String(row.bars), String(r.windows.length), fmtPct(r.fixed.netPct),
      fmt(r.fixed.sharpe), fmt(r.fixed.dsr, 3), fmtPct(r.adaptive.netPct), fmt(r.adaptive.sharpe),
      fmt(r.adaptive.dsr, 3), fmtPct(r.adaptive.maxDrawdownPct), fmtPct(r.adaptive.profitableWindowsPct),
      fmt(r.deltaAdaptiveMinusFixedPp), "",
    ].join(" | ").trimEnd());
  }
  lines.push("");
  return lines;
}

function aggregateTable(rows: WalkRow[]): string[] {
  const valid = rows.filter((row) => row.sector !== undefined && !row.result.insufficientHistory);
  const skipped = rows.filter((row) => row.sector !== undefined && row.result.insufficientHistory);
  const metrics: Array<[string, (r: WalkRow) => number | null]> = [
    ["Fixed OOS Net %", (r) => r.result.fixed.netPct],
    ["WFO OOS Net %", (r) => r.result.adaptive.netPct],
    ["Fixed OOS Sharpe", (r) => r.result.fixed.sharpe],
    ["WFO OOS Sharpe", (r) => r.result.adaptive.sharpe],
    ["Fixed DSR (N=1)", (r) => r.result.fixed.dsr],
    ["WFO DSR (N=6)", (r) => r.result.adaptive.dsr],
    ["WFO Max DD %", (r) => r.result.adaptive.maxDrawdownPct],
    ["Fixed Max DD %", (r) => r.result.fixed.maxDrawdownPct],
    ["WFO Profitable Windows %", (r) => r.result.adaptive.profitableWindowsPct],
    ["Δ WFO − Fixed (п.п.)", (r) => r.result.deltaAdaptiveMinusFixedPp],
  ];
  const lines = [
    `Валидных бумаг корзины C3: **${valid.length}**${skipped.length > 0 ? `, исключено по insufficientHistory: ${skipped.length} (${skipped.map((r) => r.ticker).join(", ")})` : ""}.`,
    "",
    "| Метрика | Медиана | Q25 | Q75 |",
    "|---|---:|---:|---:|",
  ];
  for (const [label, pick] of metrics) {
    const st = aggStat(valid.map(pick));
    lines.push(`| ${label} | ${fmt(st.median, 3)} | ${fmt(st.q25, 3)} | ${fmt(st.q75, 3)} |`);
  }
  lines.push("");
  return lines;
}

function windowTable(row: WalkRow | undefined): string[] {
  if (!row) return ["Нет данных по тикеру.", ""];
  const r = row.result;
  const lines = [
    `### ${row.ticker} (bars=${row.bars}, windows=${r.windows.length})`,
    "",
    "| № | Окно test | Год | Выбранный профиль | OOS Net % | B&H TR % | Fixed Net % | Сделок |",
    "|---:|---|---:|---|---:|---:|---:|---:|",
  ];
  for (const w of r.windows) {
    lines.push(`| ${w.index + 1} | ${w.testStartDate} … ${w.testEndDate} | ${w.testEndDate.slice(0, 4)} | \`${w.profile}\` | ` +
      `${fmtPct(w.adaptiveNetPct)} | ${fmtPct(w.adaptiveBuyHoldPct)} | ${fmtPct(w.fixedNetPct)} | ${w.adaptiveTrades} |`);
  }
  lines.push("");
  return lines;
}

function verdictLines(rows: WalkRow[]): string[] {
  const valid = rows.filter((row) => row.sector !== undefined && !row.result.insufficientHistory);
  const dFixed = aggStat(valid.map((r) => r.result.fixed.netPct));
  const dWfo = aggStat(valid.map((r) => r.result.adaptive.netPct));
  const dDelta = aggStat(valid.map((r) => r.result.deltaAdaptiveMinusFixedPp));
  const wfoWins = valid.filter((r) => (r.result.deltaAdaptiveMinusFixedPp ?? 0) > 0).length;
  const profileUses = new Map<string, number>();
  for (const r of valid) for (const w of r.result.windows) profileUses.set(w.profile, (profileUses.get(w.profile) ?? 0) + 1);
  const usage = [...profileUses.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `\`${k}\` ${v}`).join(", ");
  return [
    "## (e) Диагностический вердикт",
    "",
    `- Медиана OOS Net: Fixed **${fmtPct(dFixed.median)}** vs WFO **${fmtPct(dWfo.median)}**; медиана Δ WFO − Fixed **${fmt(dDelta.median)} п.п.**`,
    `- WFO обошёл Fixed на ${wfoWins} из ${valid.length} бумаг; выбор профиля по окнам: ${usage || "—"}.`,
    "- Диагностика переобучения: положительная Δ WFO − Fixed означает, что адаптивный выбор профиля на train добавляет OOS-доходность; отрицательная — что подгонка профиля вредит (шум).",
    "",
  ];
}

export function buildWalkForwardReport(rows: WalkRow[], meta: { ruoniaPoints: number; dbPath: string }): string {
  const control = rows.filter((row) => CONTROL.includes(row.secid));
  const sber = rows.find((row) => row.secid === "SBER");
  const lkoh = rows.find((row) => row.secid === "LKOH");
  const lines: string[] = [
    "# Walk-Forward (WFO) + DSR Тестера стратегий Pro 5-Axis — срез 2026-12-14",
    "",
    "## Методология",
    "",
    `- Окна на ТФ D: train **${WFO_TRAIN_BARS}** / test **${WFO_TEST_BARS}** / step **${WFO_STEP_BARS}** баров; минимум истории **${WFO_MIN_HISTORY}** баров (короче → \`insufficientHistory\`).`,
    "- Режим прогона: **TR Net 13% + RUONIA** (`useTotalReturn: true`, `divTaxPct: 13`, `cashYieldMode: \"ruonia\"`), дефолтные фильтры `DEFAULT_BACKTEST_CONFIG`, исполнение по open[i+1], комиссия 0.05 %, проскальзывание 5 bps.",
    "- **Fixed-default Rolling OOS**: дефолтный конфиг на каждом test-окне (без оптимизации).",
    `- **A priori 6-profile WFO**: фиксированная сетка N_trials = ${WFO_DEFAULT_GRID.length} (${WFO_DEFAULT_GRID.map((p) => p.id).join(", ")}); выбор профиля на train по excess Sharpe vs RUONIA, при < 3 сделках у всех → fallback на дефолтный профиль.`,
    "- **Rolling train + zero-leakage:** train — ровно 756 свежих баров `[testStart − 756, testStart)` с прогревом индикаторов на 250 баров до `trainStart` (`startDate` на границе окна), данные после `testStart` не участвуют; дивиденды и RUONIA фильтруются по `trainLastDate`. Test-окно получает `candles.slice(0, testEnd)` + `startDate = candles[testStart].date` (индикаторы греются на train, капитал стартует с 1.0, позиция из train не переносится).",
    "- **DSR:** `deflatedSharpeRatio` + `sampleMoments` из `src/shared/portfolio-walkforward.ts` в дневной шкале (skew/kurt по склеенному ряду дневных excess-доходностей; `nTrials = 6` для WFO, `1` для Fixed; дисперсия Sharpe профилей — по дневным train-оценкам, ann. Sharpe / √252).",
    `- Данные: БД \`${meta.dbPath}\` (read-only), RUONIA ${meta.ruoniaPoints} точек.`,
    "",
    "## (a) Контрольные тикеры",
    "",
    ...controlTable(control),
    "## (b) Агрегат по валидной корзине C3 (25 TQBR)",
    "",
    ...aggregateTable(rows),
    "## (c) Пооконные таблицы (SBER, LKOH)",
    "",
    ...windowTable(sber),
    ...windowTable(lkoh),
    "## (d) Ограничения глубины истории",
    "",
    "- Число OOS-окон определяется глубиной ряда: `floor((bars − 1008) / 252) + 1`.",
    "- На длинной истории (SBER, LKOH, GAZP ≈ 5000 баров; IMOEX ≈ 7322) получается 16–26 годовых окон; на укороченных бумагах (ROSN, NVTK, TATN ≈ 1374 бара — история с 2021-06) доступно только **2 окна**, поэтому их DSR/Sharpe статистически ненадёжны.",
    "- `chart-moex.ts` и глубина истории в C4 не менялись — ограничение зафиксировано, а не обойдено.",
    "- Данные содержат survivorship bias (ныне торгующиеся бумаги) и один кризис 2022 года; результаты — диагностика, не гарантия доходности.",
    "",
    ...verdictLines(rows),
    "Пороги и сетка профилей заданы априорно (ТЗ-3 §12–13), подгонка параметров не выполнялась.",
    "",
  ];
  return lines.join("\n");
}
