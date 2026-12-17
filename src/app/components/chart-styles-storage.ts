/**
 * @fileoverview LocalStorage persistence for chart MA and candle styles.
 */

/** Ключи совпадают с флагами useChartIndicators (Этап 1: разгрузка ChartView). */
export type MaKey = "ema20" | "sma50" | "sma200";
export interface MaStyle {
  color: string;
  lineWidth: 1 | 2 | 3 | 4;
}
import type { CandleStyle } from "./chart-theme";

const MA_STORAGE_KEY = "chart-ma-styles";
const CANDLE_STORAGE_KEY = "chart-candle-style";

const DEFAULT_MA_STYLES: Record<MaKey, MaStyle> = {
  ema20: { color: "#2962ff", lineWidth: 2 },
  sma50: { color: "#00acc1", lineWidth: 2 },
  sma200: { color: "#9d9220", lineWidth: 2 },
};

/** Старые ключи showEma20/… мигрируются на новые прозрачным чтением. */
export function loadMaStyles(): Record<MaKey, MaStyle> {
  try {
    const raw = localStorage.getItem(MA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MA_STYLES };
    const parsed = JSON.parse(raw) as Partial<Record<MaKey | "showEma20" | "showSma50" | "showSma200", Partial<MaStyle>>>;
    return {
      ema20: { ...DEFAULT_MA_STYLES.ema20, ...(parsed.ema20 ?? parsed.showEma20) },
      sma50: { ...DEFAULT_MA_STYLES.sma50, ...(parsed.sma50 ?? parsed.showSma50) },
      sma200: { ...DEFAULT_MA_STYLES.sma200, ...(parsed.sma200 ?? parsed.showSma200) },
    };
  } catch {
    return { ...DEFAULT_MA_STYLES };
  }
}

export function saveMaStyles(styles: Record<MaKey, MaStyle>): void {
  try { localStorage.setItem(MA_STORAGE_KEY, JSON.stringify(styles)); } catch { /* ignore */ }
}

export function loadCandleStyle(): CandleStyle {
  try {
    const raw = localStorage.getItem(CANDLE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CandleStyle) : {};
  } catch {
    return {};
  }
}

export function saveCandleStyle(style: CandleStyle): void {
  try { localStorage.setItem(CANDLE_STORAGE_KEY, JSON.stringify(style)); } catch { /* ignore */ }
}

export function clearCandleStyle(): void {
  try { localStorage.removeItem(CANDLE_STORAGE_KEY); } catch { /* ignore */ }
}
