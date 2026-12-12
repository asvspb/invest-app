/**
 * @fileoverview LocalStorage persistence for chart MA and candle styles.
 */

export type MaKey = "showEma20" | "showSma50" | "showSma200";
export interface MaStyle {
  color: string;
  lineWidth: 1 | 2 | 3 | 4;
}
import type { CandleStyle } from "./chart-theme";

const MA_STORAGE_KEY = "chart-ma-styles";
const CANDLE_STORAGE_KEY = "chart-candle-style";

const DEFAULT_MA_STYLES: Record<MaKey, MaStyle> = {
  showEma20: { color: "#2962ff", lineWidth: 2 },
  showSma50: { color: "#00acc1", lineWidth: 2 },
  showSma200: { color: "#ff9800", lineWidth: 2 },
};

export function loadMaStyles(): Record<MaKey, MaStyle> {
  try {
    const raw = localStorage.getItem(MA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MA_STYLES };
    const parsed = JSON.parse(raw) as Partial<Record<MaKey, Partial<MaStyle>>>;
    return {
      showEma20: { ...DEFAULT_MA_STYLES.showEma20, ...parsed.showEma20 },
      showSma50: { ...DEFAULT_MA_STYLES.showSma50, ...parsed.showSma50 },
      showSma200: { ...DEFAULT_MA_STYLES.showSma200, ...parsed.showSma200 },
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
