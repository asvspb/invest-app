/**
 * @fileoverview Форматтеры Pro-слоя светофора секторов (чистые функции для UI и копирования).
 */

import { formatDecimal } from "@shared/format";
import type { SectorProSignal, SectorSupertrendInfo } from "@shared/sector-signals";

const VERDICT_LABELS: Record<SectorProSignal["verdict"], string> = {
  bullish: "Рост",
  bearish: "Снижение",
  caution: "Осторожно",
  neutral: "Нейтрально",
};

export function proVerdictLabel(pro: SectorProSignal): string {
  return VERDICT_LABELS[pro.verdict];
}

/** Взвешенный баланс со знаком: +62 % / −45 % / 0 %. */
export function formatBalance(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${formatDecimal(Math.abs(value))} %`;
}

/** Supertrend: ▲ 2 910 (−3,2 %) — стрелка + уровень + дистанция. */
export function formatSupertrend(st: SectorSupertrendInfo): string {
  const arrow = st.dir === 1 ? "▲" : "▼";
  const dist = `${st.distPct > 0 ? "+" : st.distPct < 0 ? "−" : ""}${formatDecimal(Math.abs(st.distPct))} %`;
  return `${arrow} ${formatDecimal(st.level)} (${dist})`;
}
