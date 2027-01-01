/**
 * @fileoverview Подписи нижних панелей «Графика» в левом верхнем углу: DOM-оверлей
 * поверх chart-контейнера (pointer-events: none), позиционирование по сумме getHeight()
 * предшествующих панелей LWC v5 (штатного pane-header API в v5.4 нет). Обновляется из
 * useChartRender.render; смена темы/тикера не пересоздаёт узлы (guard по сигнатуре).
 */

import type { IChartApi } from "lightweight-charts";
import { isMacroPaneKind, MACRO_PANE_BY_KIND, macroPaneLabel } from "@shared/macro-hist-specs";
import { KS_CYCLE_UI_TEXT } from "@shared/ks-cycle-text";
import type { LowerPaneKind } from "./chart-theme";

/** Отступ подписи от верха панели, px. */
const LABEL_TOP_GAP_PX = 4;
/** Отступ подписи от левого края, px (синхронно с CSS .tv-pane-label). */
const LABEL_LEFT_PX = 8;

/** Устоявшиеся названия фиксированных нижних панелей (§6.6, без хардкода в шаблоне). */
const PANE_LABELS: Record<"obv-icalc" | "rsi", string> = {
  "obv-icalc": "Pro Clean OBV",
  rsi: "RSI (14)",
};

/** Текст подписи панели: макро — из SSOT-реестра, rs — с именем бенчмарка, инверсия — суффиксом. */
export function paneLabelText(kind: LowerPaneKind, rsPeerLabel: string, zcycInvert = false): string {
  if (isMacroPaneKind(kind)) {
    const spec = MACRO_PANE_BY_KIND.get(kind)!;
    return macroPaneLabel(spec.popoverLabel, kind === "zcyc-slope" && zcycInvert);
  }
  if (kind === "ks-cycle") return KS_CYCLE_UI_TEXT.popoverLabel;
  return kind === "rs" ? `RS к ${rsPeerLabel}` : PANE_LABELS[kind]!;
}

export interface PaneLabelEntry { paneIndex: number; kind: LowerPaneKind }

/**
 * Синхронизация оверлея подписей: одна подпись на каждую включённую нижнюю панель.
 * null-chart (dispose) чистит подписи; сигнатура (индексы+тексты) гасит лишние DOM-апдейты.
 */
export function syncPaneLabels(
  host: HTMLElement | null,
  chart: IChartApi | null,
  entries: PaneLabelEntry[],
  rsPeerLabel: string,
  zcycInvert = false,
): void {
  const overlay = ensureOverlay(host);
  if (!overlay) return;
  const signature = entries.map((e) => `${e.paneIndex}:${paneLabelText(e.kind, rsPeerLabel, zcycInvert)}`).join("|");
  if (chart === null || entries.length === 0) {
    if (overlay.childElementCount > 0) overlay.replaceChildren();
    delete overlay.dataset.signature;
    return;
  }
  if (overlay.dataset.signature === signature) return;
  overlay.dataset.signature = signature;
  const spans = entries.map((entry) => {
    const span = document.createElement("span");
    span.className = "tv-pane-label";
    span.textContent = paneLabelText(entry.kind, rsPeerLabel, zcycInvert);
    span.style.left = `${LABEL_LEFT_PX}px`;
    return span;
  });
  overlay.replaceChildren(...spans);
  // Высоты свежесозданных панелей в текущем тике равны 0 — позиционируем после layout.
  requestAnimationFrame(() => {
    if (!overlay.isConnected || overlay.dataset.signature !== signature) return;
    const panes = chart.panes();
    spans.forEach((span, i) => {
      let top = 0;
      const paneIndex = entries[i]?.paneIndex ?? 0;
      for (let j = 0; j < paneIndex && j < panes.length; j += 1) top += panes[j]?.getHeight() ?? 0;
      span.style.top = `${top + LABEL_TOP_GAP_PX}px`;
    });
  });
}

/** Оверлей создаётся один раз на chart-контейнере (лениво, при первых панелях). */
function ensureOverlay(host: HTMLElement | null): HTMLElement | null {
  if (!host) return null;
  let overlay = host.querySelector<HTMLElement>(".tv-pane-labels");
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "tv-pane-labels";
    host.appendChild(overlay);
  }
  return overlay;
}
