/**
 * @fileoverview SSOT-реестр макро-гистограмм «Графика» (панели «к MA200» вокруг нуля,
 * классический MACD). Каждая запись = один тумблер, одна нижняя панель LWC v5 и один
 * лениво загружаемый дневной ряд. Чистые данные, без DOM; рендер и фетч читают этот
 * реестр, а не дублируют описания.
 */

import type { ValueInterpretation } from "./indicator-interpretation";
import { KS_EXPECT_INTERPRETATION, KEY_RATE_INTERPRETATION, ZCYC_SLOPE_INTERPRETATION } from "./indicator-interpretation";
import { KS_EXPECT_TICKER } from "./ks-expect-indicator";

/** Флаг тумблера индикатора (ключ ChartIndicatorFlags). */
export type MacroPaneFlag = "ksExpect" | "keyRate" | "zcycSlope";
/** Вид нижней панели LWC v5 (ключ LowerPaneKind). */
export type MacroPaneKind = "ks-expect" | "key-rate" | "zcyc-slope";

export interface MacroPaneSpec {
  flag: MacroPaneFlag;
  paneKind: MacroPaneKind;
  /** Дневной тикер /api/chart (SYN:* или реальный ряд). */
  ticker: string;
  /** Подпись строки поповера индикаторов. */
  popoverLabel: string;
  /** Подпись в плавающей легенде. */
  legendLabel: string;
  /** Заголовок hint легенды («Ожидание КС: … · MA200: …»). */
  hintTitle: string;
  /** Единица исходного значения и MA200 в hint легенды. */
  valueUnit: "%" | "п.п.";
  /** Единица гистограммы (Δ и шкала панели). */
  histUnit: "%" | "п.п.";
  /** CSS-токен точки легенды/строки поповера. */
  dotColorToken: string;
  /** Текст тоста, когда панель включена, но ряд недоступен. */
  unavailableText: string;
  /** true = доступна опция инверсии ряда (close → −close до SMA200, эквивалент 2Y−10Y). */
  invertible?: boolean;
  interpretation: ValueInterpretation[];
}

/** Суффикс подписи панели/легенды при включённой инверсии (§6.6). */
export const MACRO_INVERT_SUFFIX = " (инв.)";

/** Подпись с маркером инверсии: «Наклон КБД 10Y−2Y (к MA200) (инв.)». */
export function macroPaneLabel(label: string, inverted: boolean): string {
  return inverted ? `${label}${MACRO_INVERT_SUFFIX}` : label;
}

/** Реестр трёх макро-гистограмм (единый порядок создания панелей). */
export const MACRO_PANE_SPECS: readonly MacroPaneSpec[] = [
  {
    flag: "ksExpect", paneKind: "ks-expect", ticker: KS_EXPECT_TICKER,
    popoverLabel: "Ожидание КС (к MA200)", legendLabel: "КС−MA200", hintTitle: "Ожидание КС",
    valueUnit: "п.п.", histUnit: "п.п.", dotColorToken: "--color-warning",
    unavailableText: "Данные «Ожидание КС» временно недоступны",
    interpretation: KS_EXPECT_INTERPRETATION,
  },
  {
    flag: "keyRate", paneKind: "key-rate", ticker: "KEYRATE",
    popoverLabel: "Ключевая ставка ЦБ (к MA200)", legendLabel: "КС ЦБ−MA200", hintTitle: "Ключевая ставка ЦБ",
    valueUnit: "%", histUnit: "п.п.", dotColorToken: "--color-primary",
    unavailableText: "Данные «Ключевая ставка ЦБ» временно недоступны",
    interpretation: KEY_RATE_INTERPRETATION,
  },
  {
    flag: "zcycSlope", paneKind: "zcyc-slope", ticker: "SYN:ZCYC_10Y2Y",
    popoverLabel: "Наклон КБД 10Y−2Y (к MA200)", legendLabel: "КБД 10−2−MA200", hintTitle: "Наклон КБД (10Y−2Y)",
    valueUnit: "п.п.", histUnit: "п.п.", dotColorToken: "--color-fetch",
    unavailableText: "Данные «Наклон КБД» временно недоступны",
    invertible: true,
    interpretation: ZCYC_SLOPE_INTERPRETATION,
  },
];

/** Флаг → спецификация (легенда/тосты/фетч по тумблеру). */
export const MACRO_PANE_BY_FLAG = new Map<MacroPaneFlag, MacroPaneSpec>(
  MACRO_PANE_SPECS.map((spec) => [spec.flag, spec]),
);

/** Вид панели → спецификация (рендер LWC v5). */
export const MACRO_PANE_BY_KIND = new Map<MacroPaneKind, MacroPaneSpec>(
  MACRO_PANE_SPECS.map((spec) => [spec.paneKind, spec]),
);

/** Гвард LowerPaneKind → ветки макро-гистограмм в рендере. */
export function isMacroPaneKind(kind: string): kind is MacroPaneKind {
  return MACRO_PANE_BY_KIND.has(kind as MacroPaneKind);
}
