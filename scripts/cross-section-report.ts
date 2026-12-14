/**
 * @fileoverview Формирование Markdown-отчёта кросс-секции C3 (вынесено из CLI
 * scripts/backtest-cross-section.ts, чтобы каждый файл укладывался в бюджет строк).
 */

import {
  MOEX_CROSS_SECTION_UNIVERSE, CROSS_SECTION_VERDICT_LABELS, MIN_CROSS_SECTION_BARS,
  type CrossSectionMetricKey, type CrossSectionSummary, type runCrossSection,
} from "../src/shared/chart-cross-section";
import type { RuoniaPoint } from "../src/shared/ruonia-curve";
import type { Candle } from "../src/shared/indicators";

const METRIC_LABELS: Array<[CrossSectionMetricKey, string, boolean]> = [
  ["netPct", "Net %", false], ["cagrPct", "CAGR %", false], ["buyHoldPct", "B&H TR %", false],
  ["exposureMatchedPct", "Exposure-Matched %", false], ["sharpe", "Sharpe", false],
  ["sortino", "Sortino", false], ["maxDrawdownPct", "Max DD %", false],
  ["buyHoldMaxDrawdownPct", "B&H Max DD %", false], ["calmarRatio", "MAR", false],
  ["exposurePct", "Exposure %", false], ["trades", "Trades", true],
];

const fmt = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(digits);
const fmtPct = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} %`;
};
const fmtHit = (v: number | null): string => (v === null ? "—" : `${v.toFixed(1)} %`);

function summaryTables(label: string, s: CrossSectionSummary): string[] {
  const lines = [
    `### ${label}`,
    "",
    `Валидных бумаг: **${s.count}** · вердикт: **${CROSS_SECTION_VERDICT_LABELS[s.verdict]}**`,
    "",
    "| Метрика | Медиана | Q25 | Q75 |",
    "|---|---:|---:|---:|",
  ];
  for (const [key, name, integer] of METRIC_LABELS) {
    const st = s.stats[key];
    lines.push(`| ${name} | ${fmt(st.median, integer ? 1 : 2)} | ${fmt(st.q25, integer ? 1 : 2)} | ${fmt(st.q75, integer ? 1 : 2)} |`);
  }
  const h = s.hitRates;
  lines.push(
    "",
    `| Hit-rate | Значение |`,
    "|---|---:|",
    `| Net > B&H TR | ${fmtHit(h.beatBuyHoldPct)} |`,
    `| Net > Exposure-Matched | ${fmtHit(h.beatExposureMatchedPct)} |`,
    `| Sharpe > 0 | ${fmtHit(h.sharpePositivePct)} |`,
    `| \\|MaxDD\\| < 0.6 × \\|B&H DD\\| | ${fmtHit(h.ddUnder60Pct)} |`,
    `| OOS Net > 0 (OOS-сделок ≥ 10; n=${h.oosEligible}) | ${fmtHit(h.oosPositivePct)} |`,
    "",
  );
  if (h.oosEligible === 0) {
    lines.push("Примечание: OOS-окно (30 % длины ряда) содержит < 10 сделок у всех бумаг — hit-rate OOS не оценивается (n=0).", "");
  }
  return lines;
}

function modeBlocks(label: string, result: ReturnType<typeof runCrossSection>, s: CrossSectionSummary): string[] {
  const lines = summaryTables(label, s);
  lines.push(
    "| Тикер | Сектор | Баров | Сделок | Net % | B&H TR % | Exp-Match % | Sharpe | Sortino | Max DD % | B&H DD % | MAR | OOS Net % | OOS сд. | RuCov % | Див. |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const r of result.included) {
    lines.push([
      `| ${r.ticker}`, r.sector, String(r.bars), String(r.trades), fmtPct(r.netPct), fmtPct(r.buyHoldPct),
      fmtPct(r.exposureMatchedPct), fmt(r.sharpe), fmt(r.sortino), fmtPct(r.maxDrawdownPct),
      fmtPct(r.buyHoldMaxDrawdownPct), fmt(r.calmarRatio), fmtPct(r.oosNetPct), String(r.oosTrades),
      fmt(r.ruoniaCoveragePct, 1), String(r.totalReturnApplied),
    ].join(" | ") + " |");
  }
  lines.push("");
  return lines;
}

function mcfLines(candles: ReadonlyMap<string, Candle[]>, firstDate: string, lastDate: string): string[] {
  const mcftr = (candles.get("MCFTR") ?? []).filter((c) => c.date >= firstDate && c.date <= lastDate);
  if (mcftr.length < 2) return ["MCFTR: нет данных на общем пересечении дат.", ""];
  const first = mcftr[0]!, last = mcftr[mcftr.length - 1]!;
  const bhPct = (last.close / first.close - 1) * 100;
  const days = (Date.parse(`${last.date}T00:00:00Z`) - Date.parse(`${first.date}T00:00:00Z`)) / 86_400_000;
  const cagr = (Math.pow(last.close / first.close, 365.25 / days) - 1) * 100;
  return [
    `MCFTR за общее пересечение дат бумаг (${first.date} … ${last.date}): **B&H ${fmtPct(bhPct)}**, CAGR **${fmtPct(cagr)}**`,
    "(MCFTR — индекс полной доходности с реинвестом дивидендов; окно пересечения уже полных окон отдельных бумаг).",
    "",
  ];
}

export function buildReport(
  candles: ReadonlyMap<string, Candle[]>,
  ruonia: readonly RuoniaPoint[],
  blocks: Array<{ label: string; result: ReturnType<typeof runCrossSection>; summary: CrossSectionSummary }>,
): string {
  const allRows = blocks.flatMap((b) => b.result.included);
  const firstDate = allRows.reduce((max, r) => (r.firstDate > max ? r.firstDate : max), "0000-00-00");
  const lastDate = allRows.reduce((min, r) => (r.lastDate < min ? r.lastDate : min), "9999-99-99");
  const excluded = blocks[0]?.result.excluded ?? [];
  const lines: string[] = [
    "# Кросс-секционная валидация Pro 5-Axis — 25 бумаг MOEX TQBR (срез 2026-12-14)",
    "",
    "## Методология",
    "",
    "- Корзина `MOEX_CROSS_SECTION_UNIVERSE`: 25 ликвидных TQBR-бумаг по 7 секторам (фиксированный срез 2026-12-14, без подгонки под доходность).",
    "- Стратегия: `DEFAULT_BACKTEST_CONFIG` (Combined вход, Pro Supertrend выход, SMA200/OBV/RVOL/Анти-перегрев/Mansfield RS выкл. по умолчанию), ТФ D, исполнение по open[i+1] с комиссией 0.05 % и проскальзыванием 5 bps.",
    "- Режим 1: **TR Net 13% + RUONIA** (`useTotalReturn: true`, `divTaxPct: 13`, `cashYieldMode: \"ruonia\"`).",
    "- Режим 2: **TR Gross 0% + Fixed 0%** (`useTotalReturn: true`, `divTaxPct: 0`, `cashYieldMode: \"fixed\"`, `cashYieldPct: 0`).",
    `- Включение: баров ≥ ${MIN_CROSS_SECTION_BARS} и отсутствие флага \`unadjustedSplitWarning\`.`,
    `- Данные: общее пересечение дат включённых бумаг ${firstDate} … ${lastDate}; RUONIA — ${ruonia.length} точек (${ruonia[0]?.date ?? "—"} … ${ruonia[ruonia.length - 1]?.date ?? "—"}); MCFTR — из той же БД.`,
    "- **Survivorship bias:** корзина состоит из ныне торгующихся голубых фишек; делистингованные, переехавшие и обанкротившиеся бумаги отсутствуют в TQBR — результаты смещены в сторону выживших.",
    "",
    "## (a) Включённые и исключённые бумаги",
    "",
    `Включено: **${blocks[0]?.result.included.length ?? 0}** из ${MOEX_CROSS_SECTION_UNIVERSE.length}.`,
    "",
  ];
  if (excluded.length > 0) {
    lines.push("| Исключён | Сектор | Причина |", "|---|---|---|");
    for (const e of excluded) lines.push(`| ${e.ticker} | ${e.sector} | ${e.reason} |`);
    lines.push("");
  } else {
    lines.push("Исключённых нет.", "");
  }
  lines.push("## (b) Сводка и hit-rates по режимам", "");
  for (const b of blocks) lines.push(...summaryTables(b.label, b.summary));
  lines.push("## (c) Потикерные таблицы", "");
  for (const b of blocks) lines.push(...modeBlocks(b.label, b.result, b.summary));
  lines.push("## (d) Сравнение с MCFTR", "", ...mcfLines(candles, firstDate, lastDate));
  lines.push("## (e) Итоговый диагностический вердикт", "");
  for (const b of blocks) {
    lines.push(`- **${b.label}** (вал. бумаг ${b.summary.count}): **${CROSS_SECTION_VERDICT_LABELS[b.summary.verdict]}** — ` +
      `медиана Sharpe ${fmt(b.summary.stats.sharpe.median)}, hit-rate Net > Exposure-Matched ${fmtHit(b.summary.hitRates.beatExposureMatchedPct)}, ` +
      `медиана |MaxDD| ${fmt(Math.abs(b.summary.stats.maxDrawdownPct.median ?? 0))} % vs |B&H DD| ${fmt(Math.abs(b.summary.stats.buyHoldMaxDrawdownPct.median ?? 0))} %.`);
  }
  lines.push("", "Пороги диагностики заданы до прогона (ТЗ-3 §9), параметры стратегии под них не тюнились:", "",
    "`Сильная альфа` — median Sharpe > 0.3 и hit-rate против Exposure-Matched ≥ 60 %; `Риск-редуктор` — median |DD| ≤ 0.5 × median |B&H DD| и median Sharpe > 0; иначе `Нет статистического преимущества`.", "");
  return lines.join("\n");
}

