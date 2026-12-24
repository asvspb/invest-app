/**
 * @fileoverview Canvas2D-рендер Volume Profile: горизонтальные корзины (upDown/
 * total/delta), контраст Value Area vs хвостов, линии POC/VAH/VAL, рамка FRVP,
 * сегменты SVP, линии пикера. Чистый рисовальщик — без LWC и Vue.
 */

import type { VpBin, VpResult } from "@shared/volume-profile-types";
import type { ChartVolumeProfileSettings } from "@shared/chart-settings-vp";
import type { VolumeProfileColors } from "./chart-theme";
import { hexToRgba } from "./chart-drawing-helpers";

const MIN_FLAT_BAR_PX = 4;
const NARROW_SEGMENT_PX = 6;
const LABEL_FONT_PX = 10;
const TAIL_ALPHA_FACTOR = 0.42;

export interface VpDrawSegment {
  profile: VpResult;
  /** Пиксельные границы сегмента по X. */
  x0: number;
  x1: number;
  /** К какой границе прижаты бары. */
  align: "left" | "right";
  /** FRVP: фоновая подложка 0.04 и вертикальные границы диапазона. */
  frame?: boolean;
}

export interface VpDrawOptions {
  settings: ChartVolumeProfileSettings;
  colors: VolumeProfileColors;
  segments: VpDrawSegment[];
  pickerX: number[];
  width: number;
  height: number;
  priceToY: (price: number) => number | null;
}

type Ctx = CanvasRenderingContext2D;

/** Контрастный цвет текста метки оси для фона-плашки (hex #rrggbb). */
export function contrastTextColor(backgroundColor: string): string {
  const clean = backgroundColor.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return "#ffffff";
  const channel = (offset: number): number => {
    const v = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return lum > 0.35 ? "#0f172a" : "#ffffff";
}

function fillBar(ctx: Ctx, anchorX: number, dir: -1 | 1, len: number, y: number, h: number, color: string, alpha: number): void {
  if (len <= 0.5) return;
  ctx.fillStyle = hexToRgba(color, alpha);
  const x = dir < 0 ? anchorX - len : anchorX;
  ctx.fillRect(x, y, len, h);
}

function binSpan(bin: VpBin, maxAbs: number, span: number): { len: number; color: "up" | "down" } {
  if (maxAbs <= 0) return { len: 0, color: "up" };
  return { len: (Math.abs(bin.delta) / maxAbs) * span, color: bin.delta >= 0 ? "up" : "down" };
}

function drawBins(ctx: Ctx, profile: VpResult, seg: VpDrawSegment, opts: VpDrawOptions): void {
  const { settings, colors, priceToY } = opts;
  const span = seg.x1 - seg.x0;
  const dir: -1 | 1 = seg.align === "right" ? -1 : 1;
  const anchor = seg.align === "right" ? seg.x1 : seg.x0;
  const maxVol = profile.maxBinVolume;
  const maxAbs = profile.maxAbsDelta;
  for (const bin of profile.bins) {
    const yHi = priceToY(bin.priceHigh);
    const yLo = priceToY(bin.priceLow);
    if (yHi === null || yLo === null) continue;
    let y = Math.min(yHi, yLo);
    let h = Math.abs(yLo - yHi);
    if (profile.effectiveStep === 0 || profile.bins.length === 1) {
      const yc = priceToY(profile.poc ?? bin.priceMid);
      if (yc === null) continue;
      y = yc - MIN_FLAT_BAR_PX / 2;
      h = MIN_FLAT_BAR_PX;
    } else if (h >= 3) {
      h -= 1; // 1 px зазор между корзинами
    } else {
      h = Math.max(1, h);
    }
    const alpha = bin.inValueArea ? settings.opacity : settings.opacity * TAIL_ALPHA_FACTOR;
    if (settings.displayMode === "upDown") {
      if (maxVol <= 0) continue;
      const upLen = (bin.upVol / maxVol) * span;
      const dnLen = (bin.downVol / maxVol) * span;
      fillBar(ctx, anchor, dir, upLen, y, h, colors.up, alpha);
      const nextAnchor = dir < 0 ? anchor - upLen : anchor + upLen;
      fillBar(ctx, nextAnchor, dir, dnLen, y, h, colors.down, alpha);
    } else if (settings.displayMode === "total") {
      if (maxVol <= 0) continue;
      fillBar(ctx, anchor, dir, (bin.totalVol / maxVol) * span, y, h, colors.up, alpha);
    } else {
      const d = binSpan(bin, maxAbs, span);
      fillBar(ctx, anchor, dir, d.len, y, h, colors[d.color], alpha);
    }
  }
}

function labelText(ctx: Ctx, text: string, x: number, y: number, color: string, align: CanvasTextAlign): void {
  ctx.font = `${LABEL_FONT_PX}px sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawLines(ctx: Ctx, seg: VpDrawSegment, opts: VpDrawOptions): void {
  const { profile } = seg;
  const { settings, colors, priceToY } = opts;
  const left = Math.min(seg.x0, seg.x1);
  const labelX = seg.align === "right" ? left + 3 : Math.max(seg.x0, seg.x1) - 3;
  const labelAlign: CanvasTextAlign = seg.align === "right" ? "left" : "right";
  const safeLabel = (text: string, x: number, y: number, color: string, align: CanvasTextAlign): void => {
    if (y >= 12 && y <= opts.height - 6) labelText(ctx, text, x, y, color, align);
  };
  if (settings.showPoc && profile.poc !== null) {
    const y = priceToY(profile.poc);
    if (y !== null) {
      ctx.strokeStyle = colors.poc;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(Math.max(seg.x0, seg.x1), y);
      ctx.stroke();
      safeLabel("POC", labelX, y - 7, colors.poc, labelAlign);
    }
  }
  if (!settings.showValueAreaLines) return;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = colors.va;
  if (profile.vah !== null) {
    const y = priceToY(profile.vah);
    if (y !== null) {
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(Math.max(seg.x0, seg.x1), y);
      ctx.stroke();
      safeLabel("VAH", labelX, y - 7, colors.va, labelAlign);
    }
  }
  if (profile.val !== null) {
    const y = priceToY(profile.val);
    if (y !== null) {
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(Math.max(seg.x0, seg.x1), y);
      ctx.stroke();
      safeLabel("VAL", labelX, y - 7, colors.va, labelAlign);
    }
  }
  ctx.setLineDash([]);
}

function drawFrame(ctx: Ctx, seg: VpDrawSegment, opts: VpDrawOptions): void {
  const x = Math.min(seg.x0, seg.x1);
  const w = Math.abs(seg.x1 - seg.x0);
  ctx.fillStyle = hexToRgba(opts.colors.va, 0.04);
  ctx.fillRect(x, 0, w, opts.height);
  ctx.strokeStyle = hexToRgba(opts.colors.va, 0.35);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, 0); ctx.lineTo(x, opts.height);
  ctx.moveTo(x + w, 0); ctx.lineTo(x + w, opts.height);
  ctx.stroke();
}

function drawSegment(ctx: Ctx, seg: VpDrawSegment, opts: VpDrawOptions): void {
  if (seg.profile.status !== "ok" || seg.x1 <= seg.x0) return;
  if (seg.frame) drawFrame(ctx, seg, opts);
  const narrow = seg.x1 - seg.x0 < NARROW_SEGMENT_PX;
  if (narrow) {
    // Узкая сессия SVP: без «каши» — только ступенька POC.
    const y = seg.profile.poc !== null ? opts.priceToY(seg.profile.poc) : null;
    if (y !== null && opts.settings.showPoc) {
      ctx.fillStyle = opts.colors.poc;
      ctx.fillRect(seg.x0, y - 1, Math.max(2, seg.x1 - seg.x0), 2);
    }
    return;
  }
  drawBins(ctx, seg.profile, seg, opts);
  drawLines(ctx, seg, opts);
}

function drawPicker(ctx: Ctx, xs: number[], opts: VpDrawOptions): void {
  if (xs.length === 0) return;
  ctx.strokeStyle = opts.colors.va;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  for (const x of xs) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, opts.height);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

/** Основная точка входа рендера (вызывать внутри useMediaCoordinateSpace). */
export function drawVolumeProfile(ctx: Ctx, opts: VpDrawOptions): void {
  ctx.save();
  try {
    for (const seg of opts.segments) drawSegment(ctx, seg, opts);
    drawPicker(ctx, opts.pickerX, opts);
  } finally {
    ctx.setLineDash([]);
    ctx.restore();
  }
}
