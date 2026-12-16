/**
 * @fileoverview Чистые функции слоя интерпретаций сигналов светофора: лейбл маржи,
 * тултип RS, пороговая зона, направление тренда, синтезирующая строка и «что смотреть
 * дальше». Без DOM и без рекомендаций (regex-замок в тестах). ТЗ:
 * docs/ai/spec-signal-layers-copy.md.
 */

import {
  MARGIN_TREND_LABELS,
  MARGIN_TAILS,
  MARGIN_TOOLTIP,
  MARGIN_UNIT,
  RS_BEHIND_MARKET_TAIL,
  RS_TOOLTIP_PREFIX,
  RS_TOOLTIP_TAIL,
  SECTOR_SYNTHESIS_MATRIX,
  SYNTHESIS_NO_HISTORY,
  SYNTHESIS_NO_PRO_TAIL,
  SYNTHESIS_REGULATORY_TAIL,
  SYNTHESIS_RS_WARMUP_TAILS,
  THRESHOLD_BADGE_LABEL,
  THRESHOLD_DIRECTED_EDGE_PCT,
  THRESHOLD_NEUTRAL_EDGE_PCT,
  THRESHOLD_STEP_PP,
  type MarginBucket,
  type SectorSynthesisInput,
  type RsBucket,
  type TrendBucket,
} from "./sector-interpretation-text";
import { MIN_COVERAGE_DAYS, RS_WINDOW_DAYS } from "./sector-rules";
import { formatDecimal } from "./format";
import type { SectorProSignal } from "./sector-signals";

export interface ThresholdZone {
  badge: string;
  pair: string;
  tooltip: string;
}

/** «маржа ↓ 2 кв.» / «маржа ↓» / «—» — без нулей и NaN (спека §2.1). */
export function formatMarginLabel(trend: string | null | undefined, streak: number | null | undefined): string {
  if (!trend) return "—";
  const base = MARGIN_TREND_LABELS[trend] ?? trend;
  const n = Number.isFinite(streak) && (streak as number) > 0 ? Math.floor(streak as number) : 0;
  return n > 0 ? `${base} ${n} ${MARGIN_UNIT}` : base;
}

export const MARGIN_LABEL_TOOLTIP = MARGIN_TOOLTIP;

/** Расшифровка базы RS 6м: окно, знак и «не изменение цены» (спека §2.2). */
export function formatRsTooltip(rs6m: number | null | undefined, coverageDays?: number | null): string {
  const window = `за ${RS_WINDOW_DAYS} дня`;
  if (rs6m === null || rs6m === undefined || !Number.isFinite(rs6m)) {
    const head = `накоплено ${Math.floor(coverageDays ?? 0)}/${MIN_COVERAGE_DAYS} дн. истории`;
    return `${RS_TOOLTIP_PREFIX}: ${head}; ${RS_TOOLTIP_TAIL}`;
  }
  const signed = `${rs6m > 0 ? "+" : ""}${formatDecimal(rs6m)} %`;
  const sense = rs6m > 0
    ? "сектор опередил индекс за полгода"
    : rs6m < 0
      ? "сектор отстал от индекса за полгода"
      : "сектор идёт вровень с индексом за полгода";
  return `${RS_TOOLTIP_PREFIX} ${window}: ${signed} = ${sense}; ${RS_TOOLTIP_TAIL}; база — ценовый IMOEX, без дивидендов`;
}

/** Пороговая зона: вердикт близок к границе ±20 п.п. (спека §2.3). */
export function getThresholdZone(proSignal: SectorProSignal | null): ThresholdZone | null {
  if (!proSignal) return null;
  const bal = proSignal.balancePct;
  if (!Number.isFinite(bal)) return null;
  let pair: string | null = null;
  if (proSignal.verdict === "neutral") {
    if (bal <= -THRESHOLD_NEUTRAL_EDGE_PCT) pair = "Флет ↔ Снижение";
    else if (bal >= THRESHOLD_NEUTRAL_EDGE_PCT) pair = "Флет ↔ Рост";
  } else if (proSignal.verdict === "bearish" && bal > -THRESHOLD_DIRECTED_EDGE_PCT) pair = "Снижение ↔ Флет";
  else if (proSignal.verdict === "bullish" && bal < THRESHOLD_DIRECTED_EDGE_PCT) pair = "Рост ↔ Флет";
  if (!pair) return null;
  return {
    badge: THRESHOLD_BADGE_LABEL,
    pair,
    tooltip: `±${THRESHOLD_STEP_PP} п.п. баланса меняют вердикт (${pair}); расхождение с графиком ожидаемо — ряды данных разные (sector-candles vs chart-feed)`,
  };
}

/** Направление дневного тренда Pro-слоя: вердикт приоритетен, Supertrend — подтверждающий (спека §2.4). */
export function resolveTrendDirection(proSignal: SectorProSignal | null): TrendBucket {
  if (!proSignal) return "flat";
  if (proSignal.verdict === "bullish") return "up";
  if (proSignal.verdict === "bearish") return "down";
  const st = proSignal.supertrend?.dir ?? 0;
  if (st === 1 && proSignal.balancePct > 0) return "up";
  if (st === -1 && proSignal.balancePct < 0) return "down";
  return "flat";
}

function rsBucketOf(rs6m: number | null): RsBucket | null {
  if (rs6m === null) return null;
  return rs6m > 0 ? "pos" : rs6m < 0 ? "neg" : "flat";
}

function marginBucketOf(trend: string | null | undefined): MarginBucket {
  if (trend === "up" || trend === "down" || trend === "flat") return trend;
  return "none";
}

function marginTailOf(trend: string | null | undefined): string {
  const bucket = marginBucketOf(trend);
  return bucket === "none" ? "" : MARGIN_TAILS[bucket];
}

/** Синтезирующая строка слоя: RS 6м × тренд × маржа + фолбэки и регуляторный хвост (спека §2.4). */
export function buildSectorSynthesis(input: SectorSynthesisInput): string {
  const rs6m = input.rs6m ?? null;
  if (rs6m === null && !input.proSignal) return SYNTHESIS_NO_HISTORY;
  let text: string;
  const rsBucket = rsBucketOf(rs6m);
  const trendBucket = resolveTrendDirection(input.proSignal);
  if (rsBucket === null) {
    text = `${SYNTHESIS_RS_WARMUP_TAILS[trendBucket]}${marginTailOf(input.marginTrend)}`;
  } else if (!input.proSignal) {
    const nonNullRs = rs6m as number;
    const rsText = nonNullRs > 0
      ? "опережает рынок за полгода"
      : nonNullRs < 0
        ? "отстаёт от рынка за полгода"
        : RS_BEHIND_MARKET_TAIL;
    text = `${rsText}; ${SYNTHESIS_NO_PRO_TAIL}${marginTailOf(input.marginTrend)}`;
  } else {
    text = SECTOR_SYNTHESIS_MATRIX[rsBucket][trendBucket][marginBucketOf(input.marginTrend)];
  }
  return input.regulatoryFlag ? `${text}${SYNTHESIS_REGULATORY_TAIL}` : text;
}

/** «Что смотреть дальше» — блок маржи (спека §2.6). */
export function sectorMarginWatchNext(trend: string | null | undefined, streak: number | null | undefined): string {
  const n = Number.isFinite(streak) && (streak as number) > 0 ? Math.floor(streak as number) : 0;
  if (trend === "down") {
    return n < 2
      ? "2-й подряд спад маржи переведёт светофор минимум в жёлтый (при RS ≤ −10 % — в красный)"
      : "стабилизация маржи в следующем квартале снимет триггер «≥ 2 кв.»";
  }
  if (trend === "flat") {
    return "переход маржи в спад запустит отсчёт до 2 кварталов подряд, рост усилит слой";
  }
  if (trend === "up") {
    return "подтверждение роста удержит слой сильным, разворот вниз обнулит серию";
  }
  return "маржа не заполнена — ждём данные еженедельного снапшота";
}

/** «Что смотреть дальше» — блок ручного события (спека §2.6). */
export function sectorEventWatchNext(flagged: boolean): string {
  return flagged
    ? "регуляторный флаг удерживает красный статус без провизорности до снятия кнопкой «Снять событие»"
    : "флаг не выставлен; событие добавляется вручную и окрашивает статус до снятия";
}

/** «Что смотреть дальше» — базовый светофор в guide-drawer (спека §2.6). */
export function sectorTrafficWatchNext(item: { signal?: { color?: string; provisional?: boolean }; coverageDays?: number | null; row?: { regulatory_flag?: number | null } | null } | null): string {
  if (!item) return "сектор ещё не попал в снапшот — ждём данные";
  if (item.row?.regulatory_flag) return "статус держит ручной регуляторный флаг — снятие кнопкой «Снять событие» вернёт слой в расчёт";
  const coverage = Math.floor(item.coverageDays ?? 0);
  if (coverage > 0 && coverage < MIN_COVERAGE_DAYS) {
    return `прогрев: накоплено ${coverage}/${MIN_COVERAGE_DAYS} дн. истории — статус уточняется по мере данных`;
  }
  const color = item.signal?.color;
  if (color === "red") return "выход из красного — возврат RS выше −10 % или стабилизация маржи (2-й подряд спад отменяется)";
  if (color === "yellow") {
    return item.signal?.provisional
      ? `прогрев: накоплено ${coverage}/${MIN_COVERAGE_DAYS} дн. — жёлтый предварительный, уточняется данными`
      : "выход из жёлтого — RS выше −5 % и/или снятие маржинального триггера «2 кв. подряд»";
  }
  return "удержание зелёного — RS остаётся выше −5 % и маржа без спада 2 кварталов подряд";
}

/** «Что смотреть дальше» — Pro-сигнал сектора (уровень Supertrend + пороговая зона; спека §2.6). */
export function sectorProWatchNext(proSignal: SectorProSignal | null | undefined): string {
  if (!proSignal) return "дневной Pro-слой прогревается — нужно ≥ 20 баров истории";
  const st = proSignal.supertrend;
  if (!st) return "уровень Supertrend не сформирован — ждём валидный бар Pro-расчёта";
  const sign = st.distPct > 0 ? "+" : "−";
  const flip = st.dir === 1 ? "ниже" : "выше";
  let text = `сценарий отменит закрытие ${flip} уровня Supertrend ${st.level} (${sign}${Math.abs(st.distPct)} % от цены)`;
  const zone = getThresholdZone(proSignal);
  if (zone) text += `; до границы «${zone.pair}» осталось ±${THRESHOLD_STEP_PP} п.п. баланса`;
  return text;
}
