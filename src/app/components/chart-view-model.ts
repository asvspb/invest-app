/**
 * @fileoverview View-модель легенды и тостов «Графика» (чистые функции).
 */

import { type Candle, type IndicatorPoint, type RsPoint } from "@shared/indicators";
import type { ChartUnit } from "@shared/candles-aggregate";
export interface LegendIndicator { label: string; value: number | null; color: string; hint?: string | null; precision?: 2 | 3; unit?: ChartUnit }

/** Цвет точки легенды макро-гистограммы по знаку (токены темы, без hex-хардкода). */
function macroLegendColor(hist: number): string {
  if (hist === 0) return readToken("--color-text-muted");
  const base = readToken(hist > 0 ? "--color-success" : "--color-danger");
  return hexToRgba(base, 0.85);
}
import { hexToRgba } from "./chart-drawing-helpers";
import { lowerColor, overlayColorByKey, readToken, regimeColor } from "./chart-theme";
import type { ObvICalcResult } from "@shared/obv-icalc";
import { formatInterpretation, MANSFIELD_INTERPRETATION, RSI_INTERPRETATION } from "@shared/indicator-interpretation";
import type { MacroHistPoint } from "@shared/ks-expect-indicator";
import { MACRO_PANE_BY_FLAG, MACRO_PANE_SPECS, macroPaneLabel, type MacroPaneFlag } from "@shared/macro-hist-specs";
import { formatChartUnitValue } from "@shared/synthetic-series";
import type { RsiProPoint, AtrProPoint, VolumeProPoint } from "@shared/indicators-pro";
import { VOLUME_MISSING_WARN_RATIO, volumeMissingStats } from "@shared/volume-rvol";
import type { RvwapPoint } from "@shared/chart-rvwap";
import type { ChartMaSettings } from "@shared/chart-settings-types";
import type { OverlayKey, OverlayThemeStyle } from "./chart-theme";
import { KS_CYCLE_UI_TEXT } from "@shared/ks-cycle-text";
import { latestRenderableKsCyclePoint, pickKsCyclePointAt } from "@shared/ks-cycle-indicator";
import type { KsCyclePoint } from "@shared/ks-cycle-types";

/** Ключ/стиль MA-оверлея — SSOT контракта (ChartToolbar импортирует отсюда, TD-78 #3). */
export type MaKey = "ema20" | "sma50" | "sma200";
export interface MaStyle { color: string; lineWidth: 1 | 2 | 3 | 4 }

/** Цвета-фолбэки MA (исторические дефолты settings.ma, «Авто» = токен темы). */
const MA_FALLBACK_COLORS: Record<MaKey, string> = { ema20: "#2563eb", sma50: "#475569", sma200: "#9d9220" };

/** Настройки MA → стиль серии (перенесено из ChartView.vue, разгрузка ≤ 288). */
export function resolveMaStyles(ma: ChartMaSettings): Record<MaKey, MaStyle> {
  return {
    ema20: { color: ma.ema20.color ?? MA_FALLBACK_COLORS.ema20, lineWidth: ma.ema20.lineWidth },
    sma50: { color: ma.sma50.color ?? MA_FALLBACK_COLORS.sma50, lineWidth: ma.sma50.lineWidth },
    sma200: { color: ma.sma200.color ?? MA_FALLBACK_COLORS.sma200, lineWidth: ma.sma200.lineWidth },
  };
}

export interface ActiveOverlay { key: OverlayKey; label: string; points: IndicatorPoint[]; style: OverlayThemeStyle }

/** Активные MA-оверлеи по флагам (перенесено из ChartView.vue, разгрузка ≤ 288). */
export function buildActiveOverlays(
  flags: { ema20: boolean; sma50: boolean; sma200: boolean },
  series: Record<MaKey, IndicatorPoint[]>,
  maStyles: Record<MaKey, MaStyle>,
): ActiveOverlay[] {
  const defs: Array<[boolean, OverlayKey, string, IndicatorPoint[]]> = [
    [flags.ema20, "ema20", "EMA 20", series.ema20],
    [flags.sma50, "sma50", "SMA 50", series.sma50],
    [flags.sma200, "sma200", "SMA 200", series.sma200],
  ];
  return defs.filter(([on]) => on).map(([, key, label, points]) => ({
    key, label, points, style: maStyles[key] ?? { color: MA_FALLBACK_COLORS.ema20, lineWidth: 2 },
  }));
}

/** Точка «Цикла КС» под кроссхейром: O(1) по индексу, fallback — последняя непустая. */
export function ksCyclePointAt(rows: ReadonlyArray<KsCyclePoint | null> | null, index: number | null): KsCyclePoint | null {
  if (!rows) return null;
  return (index !== null ? rows[index] : undefined) ?? rows.filter((p) => p !== null).at(-1) ?? null;
}

/**
 * Точка легенды «Цикла КС» v2 (P2-B/P2-C, TD-78 #8) через SSOT pickKsCyclePointAt:
 * 0 .filter() на ховер, под insufficient/null-баром — null (точка 2026 г. не
 * подставляется под свечу 2001 г.), на последнем баре/вне курсора — livePoint.
 */
export function ksCyclePointForLegend(
  rows: ReadonlyArray<KsCyclePoint | null> | null,
  index: number | null,
  livePoint: KsCyclePoint | null,
): KsCyclePoint | null {
  return pickKsCyclePointAt(rows, index, latestRenderableKsCyclePoint(rows), livePoint);
}

/** Legacy (P1-2): live-точка выравнивается на дату последней свечи ТФ. Не трогается: тест 295. */
export function ksCycleLivePointForBar(live: KsCyclePoint | null, lastBarDate: string): KsCyclePoint | null {
  if (live === null || lastBarDate === "" || live.date < lastBarDate) return null;
  return { ...live, date: lastBarDate };
}

/** Режим OBV-iCalc по-русски — метка в легенде (статус-панель Pine). */
const ICALC_REGIME_RU = { "breakout-up": "Бычий пробой", "breakout-down": "Медвежий пробой", up: "Бычий", down: "Медвежий", neutral: "Нейтр." } as const;

export interface LegendArgs {
  index: number | null;
  overlays: Array<{ key: string; label: string; points: IndicatorPoint[]; color: string }>;
  volume: VolumeProPoint[];
  showVolume: boolean;
  rvwap: RvwapPoint[] | null;
  showRvwap: boolean;
  rvwapWindow: number;
  obvICalc: ObvICalcResult | null;
  showObv: boolean;
  rsi: RsiProPoint[];
  showRsi: boolean;
  atr: AtrProPoint[];
  showAtr: boolean;
  rsPoints: RsPoint[];
  showRs: boolean;
  date: string;
  rsByDate: Map<string, number>;
  stPoint: { value: number; dir: 1 | -1 } | null;
  showSt: boolean;
  dcPosPct: number | null;
  showDc: boolean;
  bbPoint: { percentB: number | null; isSqueeze: boolean } | null;
  showBb: boolean;
  mrsPct: number | null;
  showMrs: boolean;
  rsiPoint: RsiProPoint | undefined;
  atrPoint: AtrProPoint | undefined;
  /** Выровненные макро-гистограммы по флагу (пустой ряд = выключено/нет данных). */
  macroPoints: Partial<Record<MacroPaneFlag, MacroHistPoint[]>>;
  /** Включённые сейчас макро-тумблеры (легенда показывает только их). */
  activeMacroFlags: MacroPaneFlag[];
  /** Инверсия zcycSlope (2Y−10Y): подпись легенды получает суффикс « (инв.)». */
  zcycSlopeInvert?: boolean;
  /** Активный режим RSI (тренд вверх?) — для режимной интерпретации зон. */
  rsiUptrend: boolean;
  /** Единица измерения инструмента — переключает ATR % ↔ ATR п.п. */
  unit?: ChartUnit;
  /** Знаков после запятой у ценовых оверлеев (EMA/SMA/RVWAP/ST); безразмерные индикаторы — 2. */
  pricePrecision?: 2 | 3;
}

/** Подпись объёма в легенде: V (×rvol), неполный бар с темпом/guard, CAP. */
export function volumeLegendLabel(p: VolumeProPoint): string {
  const cap = p.isCapped ? "CAP" : "";
  if (p.isIncomplete === true) {
    const parts: string[] = [];
    if (p.rvol !== null) {
      const arrow = p.paceRvol !== null && p.paceRvol !== undefined ? ` → ~×${p.paceRvol.toFixed(1)}` : "";
      parts.push(`×${p.rvol.toFixed(1)}${arrow}`);
    }
    if (cap) parts.push(cap);
    parts.push("неполн.");
    return `V (${parts.join(", ")})`;
  }
  const inner = [p.rvol !== null ? `×${p.rvol.toFixed(1)}` : "", cap].filter(Boolean).join(" ");
  return inner ? `V (${inner})` : "V";
}

export function buildLegendIndicators(args: LegendArgs): LegendIndicator[] {
  const index = args.index;
  if (index === null) return [];
  const p = args.pricePrecision ?? 2;
  const list: LegendIndicator[] = args.overlays.map((item) => ({
    label: item.label, value: item.points[index]?.value ?? null, color: item.color, precision: p,
  }));
  const volumePoint = args.volume[index];
  if (args.showVolume && volumePoint) {
    const missingStats = volumeMissingStats(args.volume);
    const hasSeriesGaps = missingStats.missing > 0 && missingStats.ratio >= VOLUME_MISSING_WARN_RATIO;
    const gapsHint = `Нет данных об объёме на ${missingStats.missing} из ${missingStats.total} баров`
      + ` (${Math.round(missingStats.ratio * 100)}%) — RVOL и VP могут быть неполными.`;
    if (volumePoint.hasVolume === false) {
      list.push({
        label: hasSeriesGaps ? "V (н/д · пропуски)" : "V (н/д)", value: null, color: lowerColor("rs"),
        hint: hasSeriesGaps ? gapsHint : "Нет данных об объёме на этом баре",
      });
    } else {
      const label = hasSeriesGaps ? `${volumeLegendLabel(volumePoint)} · пропуски` : volumeLegendLabel(volumePoint);
      list.push({
        label, value: volumePoint.volume, color: lowerColor("rs"),
        ...(hasSeriesGaps ? { hint: gapsHint } : {}),
      });
    }
  }
  const rvPoint = args.showRvwap ? args.rvwap?.[index] : undefined;
  if (args.showRvwap && args.rvwap) {
    if (!rvPoint || rvPoint.value === null) {
      list.push({ label: `RVWAP(${args.rvwapWindow}) прогрев`, value: null, color: overlayColorByKey("ema20") });
    } else {
      const prefix = rvPoint.mode === "twap" ? "TWAP" : "RVWAP";
      const z = rvPoint.zScore ?? 0;
      const sig = `${z >= 0 ? "+" : "−"}${Math.abs(z).toFixed(1)}σ`;
      const skew = rvPoint.volSkewTone === "accum_low" ? " · накоп.↓" : rvPoint.volSkewTone === "overhead_high" ? " · навес↑" : "";
      const cap = rvPoint.isCapped ? " (CAP)" : "";
      list.push({ label: `${prefix}(${args.rvwapWindow}) ${sig}${skew}${cap}`, value: rvPoint.value, color: overlayColorByKey("ema20"), precision: p });
    }
  }
  const obvPoint = args.showObv ? args.obvICalc?.points[index] : undefined;
  if (obvPoint) {
    const cap = obvPoint.isCapped ? " (CAP)" : "";
    list.push({ label: `Clean OBV · ${ICALC_REGIME_RU[obvPoint.regime]}${cap}`, value: obvPoint.value, color: regimeColor(obvPoint.regime) });
  }
  if (args.showRsi) {
    const rsiValue = args.rsiPoint?.value ?? null;
    list.push({ label: "RSI 14", value: rsiValue, color: overlayColorByKey("ema20"),
      hint: rsiValue !== null ? formatInterpretation(RSI_INTERPRETATION, rsiValue, args.rsiUptrend) : null });
  }
  const isRateUnit = args.unit === "п.п." || args.unit === "%";
  if (args.showAtr) {
    list.push(isRateUnit
      ? { label: "ATR п.п.", value: args.atrPoint?.robustAtr ?? null, color: overlayColorByKey("sma50") }
      : { label: "ATR %", value: args.atrPoint?.atrPct ?? null, color: overlayColorByKey("sma50") });
  }
  if (args.showRs && !args.showMrs) list.push({ label: "RS", value: args.rsByDate.get(args.date) ?? null, color: lowerColor("rs") });
  if (args.showSt && args.stPoint) {
    list.push({
      label: `ST ${args.stPoint.dir === 1 ? "▲" : "▼"}`, value: args.stPoint.value, precision: p,
      color: args.stPoint.dir === 1 ? overlayColorByKey("ema20") : lowerColor("rs"),
    });
  }
  if (args.showDc && args.dcPosPct !== null) list.push({ label: "DC", value: args.dcPosPct, color: overlayColorByKey("sma50") });
  if (args.showBb && args.bbPoint) list.push({ label: `BB %B${args.bbPoint.isSqueeze ? " (SQZ)" : ""}`, value: args.bbPoint.percentB, color: overlayColorByKey("ema20") });
  if (args.showMrs && args.mrsPct !== null) {
    list.push({ label: "MRS", value: args.mrsPct, color: lowerColor("obv"),
      hint: formatInterpretation(MANSFIELD_INTERPRETATION, args.mrsPct, true) });
  }
  for (const spec of MACRO_PANE_SPECS) {
    if (!args.activeMacroFlags.includes(spec.flag)) continue;
    const pt = args.macroPoints[spec.flag]?.[index] ?? null;
    const hist = pt?.hist ?? null;
    const hint = pt && pt.hist !== null && pt.value !== null && pt.ma200 !== null
      ? `${spec.hintTitle}: ${formatChartUnitValue(pt.value, spec.valueUnit, 2)} · MA200: ${formatChartUnitValue(pt.ma200, spec.valueUnit, 2)} · Δ ${formatChartUnitValue(pt.hist, spec.histUnit, 2)} — ${formatInterpretation(spec.interpretation, pt.hist, true) ?? ""}`
      : null;
    const label = macroPaneLabel(spec.legendLabel, spec.flag === "zcycSlope" && !!args.zcycSlopeInvert);
    list.push({
      label, value: hist, unit: spec.histUnit, precision: 2,
      color: pt && pt.hist !== null ? macroLegendColor(pt.hist) : lowerColor(spec.paneKind), hint,
    });
  }
  return list;
}

export interface Toast { id: string; text: string; error: boolean }

export interface ToastArgs {
  tool: string | null;
  arity: number | undefined;
  draftCount: number;
  selected: boolean;
  obvUnavailable: boolean;
  /** Включённые макро-панели, чей дневной ряд недоступен (адресные тосты по флагу). */
  macroUnavailable: MacroPaneFlag[];
  /** «Цикл КС» включён, но доступно < 2 из 3 рядов (адресный неблокирующий тост). */
  ksCycleUnavailable?: boolean;
  customError: string;
  error: string;
  rsError: string;
  drawingError: string;
}

export function buildToasts(args: ToastArgs): Toast[] {
  const list: Toast[] = [];
  const drawLabels: Record<string, string> = { trendline: "линия", channel: "канал", fib: "фибо" };
  if (args.tool) {
    list.push({ id: "draft", error: false,
      text: `${drawLabels[args.tool] ?? args.tool}: кликните по графику — точка ${args.draftCount + 1} из ${args.arity ?? 0}` });
  } else if (args.selected) {
    list.push({ id: "selected", error: false, text: "Перетащите точки · Del — удалить · Esc — снять выделение" });
  }
  if (args.obvUnavailable) list.push({ id: "obv", error: false, text: "Нет данных об объёме для данного инструмента" });
  for (const flag of args.macroUnavailable) {
    const spec = MACRO_PANE_BY_FLAG.get(flag);
    if (spec) list.push({ id: flag, error: false, text: spec.unavailableText });
  }
  if (args.ksCycleUnavailable) list.push({ id: "ksCycleUnavailable", error: false, text: KS_CYCLE_UI_TEXT.unavailableText });
  for (const [id, text] of [["custom", args.customError], ["error", args.error], ["rs", args.rsError], ["drawing", args.drawingError]] as const) {
    if (text) list.push({ id, text, error: true });
  }
  return list;
}

/** Свеча под курсором с процентом и абсолютом изменения. */
export function legendCandleOf(candles: Candle[], index: number | null): (Candle & { chgPct: number | null; chgAbs: number | null }) | null {
  const candle = index === null ? undefined : candles[index];
  if (!candle) return null;
  const prevClose = index !== null && index > 0 ? candles[index - 1]?.close : undefined;
  return {
    ...candle,
    chgPct: prevClose ? (candle.close / prevClose - 1) * 100 : null,
    chgAbs: prevClose === undefined ? null : candle.close - prevClose,
  };
}
