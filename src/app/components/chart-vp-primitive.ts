/**
 * @fileoverview LWC v5 series primitive для Volume Profile: рисует корзины под
 * свечами (zOrder: bottom), не сбивает autoscale (autoscaleInfo → null), отдаёт
 * опциональные метки POC/VAH/VAL на оси цены. Геометрия X считается по
 * timeToCoordinate (никогда дробный logicalToCoordinate).
 */

import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive,
  ISeriesPrimitiveAxisView, Logical, PrimitivePaneViewZOrder, SeriesAttachedParameter, Time,
} from "lightweight-charts";
import type { ChartVolumeProfileSettings } from "@shared/chart-settings-vp";
import type { VolumeProfileColors } from "./chart-theme";
import type { VpLayout, VpLayoutSegment } from "./chart-vp-layout";
import { contrastTextColor, drawVolumeProfile, type VpDrawSegment } from "./chart-vp-render";

const DEFAULT_BAR_SPACING = 6;

export interface VpPrimitiveState {
  settings: ChartVolumeProfileSettings;
  colors: VolumeProfileColors;
  layout: VpLayout;
}

type RenderTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

function dateToX(param: SeriesAttachedParameter<Time>, date: string): number | null {
  const scale = param.chart.timeScale();
  const direct = scale.timeToCoordinate(date as Time);
  if (direct !== null) return direct as unknown as number;
  // Вне видимого окна timeToCoordinate отдаёт null — берём целочисленный индекс бара.
  const idx = scale.timeToIndex(date as Time, true);
  if (idx === null) return null;
  const coord = scale.logicalToCoordinate(idx as unknown as Logical);
  return coord === null ? null : coord as unknown as number;
}

function segmentCoords(param: SeriesAttachedParameter<Time>, seg: VpLayoutSegment): { x0: number; x1: number } | null {
  if (!seg.fromDate || !seg.toDate) return null;
  const scale = param.chart.timeScale();
  const a = dateToX(param, seg.fromDate);
  const b = dateToX(param, seg.toDate);
  if (a === null || b === null) return null;
  const spacing = scale.options().barSpacing || DEFAULT_BAR_SPACING;
  return { x0: Math.min(a, b), x1: Math.max(a, b) + spacing };
}

class VpRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: VolumeProfilePrimitive) {}

  draw(target: RenderTarget): void {
    const param = this.owner.param;
    const state = this.owner.state;
    if (!param || !state || !state.settings.enabled) return;
    if (state.layout.segments.length === 0 && state.layout.pickerDates.length === 0) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const { settings, colors, layout } = state;
      const segments: VpDrawSegment[] = [];
      if (settings.mode === "vpvr") {
        const profile = layout.segments[0]?.profile;
        if (!profile) return;
        const width = (mediaSize.width * settings.widthPct) / 100;
        const isRight = settings.placement === "right";
        segments.push({ profile, x0: isRight ? mediaSize.width - width : 0, x1: isRight ? mediaSize.width : width, align: isRight ? "right" : "left" });
      } else {
        const isFrvp = settings.mode === "frvp";
        const align: "left" | "right" = isFrvp && settings.placement !== "left" ? "right" : "left";
        for (const seg of layout.segments) {
          const coords = segmentCoords(param, seg);
          if (!coords || seg.profile.status !== "ok") continue;
          if (coords.x1 < 0 || coords.x0 > mediaSize.width) continue;
          segments.push({ profile: seg.profile, x0: coords.x0, x1: coords.x1, align, frame: isFrvp });
        }
      }
      const pickerX: number[] = [];
      for (const d of layout.pickerDates) {
        const x = param.chart.timeScale().timeToCoordinate(d as Time);
        if (x !== null) pickerX.push(x as number);
      }
      drawVolumeProfile(context, {
        settings, colors, segments, pickerX,
        width: mediaSize.width, height: mediaSize.height,
        priceToY: (price) => param.series.priceToCoordinate(price),
      });
    });
  }
}

class VpPaneView implements IPrimitivePaneView {
  private readonly rendererInstance: VpRenderer;

  constructor(owner: VolumeProfilePrimitive) {
    this.rendererInstance = new VpRenderer(owner);
  }

  zOrder(): PrimitivePaneViewZOrder {
    return "bottom";
  }

  renderer(): IPrimitivePaneRenderer {
    return this.rendererInstance;
  }
}

/** Метка на оси цены (POC/VAH/VAL), координата пересчитывается на каждый вызов. */
class VpAxisView implements ISeriesPrimitiveAxisView {
  constructor(
    private readonly owner: VolumeProfilePrimitive,
    private readonly price: number,
    private readonly label: string,
    private readonly color: string,
  ) {}

  coordinate(): number {
    const y = this.owner.param?.series.priceToCoordinate(this.price);
    return y ?? -1;
  }

  text(): string { return this.label; }
  textColor(): string { return contrastTextColor(this.color); }
  backColor(): string { return this.color; }
  visible(): boolean {
    const y = this.coordinate();
    return y >= 0;
  }
}

export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  param: SeriesAttachedParameter<Time> | null = null;
  state: VpPrimitiveState | null = null;

  private readonly paneView = new VpPaneView(this);
  private readonly paneViewsCache: readonly IPrimitivePaneView[] = [this.paneView];
  private axisViews: readonly ISeriesPrimitiveAxisView[] = [];

  attached(param: SeriesAttachedParameter<Time>): void {
    this.param = param;
    this.rebuildAxisViews();
  }

  detached(): void {
    this.param = null;
  }

  autoscaleInfo(): null {
    return null;
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.paneViewsCache;
  }

  priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this.axisViews;
  }

  updateAllViews(): void {
    this.rebuildAxisViews();
  }

  setState(state: VpPrimitiveState): void {
    this.state = state;
    this.rebuildAxisViews();
    this.param?.requestUpdate();
  }

  requestUpdate(): void {
    this.param?.requestUpdate();
  }

  private rebuildAxisViews(): void {
    const state = this.state;
    const param = this.param;
    if (!state || !param || !state.settings.enabled || !state.settings.showAxisLabels) {
      this.axisViews = [];
      return;
    }
    const profile = state.layout.segments[state.layout.segments.length - 1]?.profile;
    if (!profile || profile.status !== "ok") {
      this.axisViews = [];
      return;
    }
    const views: ISeriesPrimitiveAxisView[] = [];
    if (profile.poc !== null) views.push(new VpAxisView(this, profile.poc, "POC", state.colors.poc));
    if (profile.vah !== null) views.push(new VpAxisView(this, profile.vah, "VAH", state.colors.va));
    if (profile.val !== null) views.push(new VpAxisView(this, profile.val, "VAL", state.colors.va));
    this.axisViews = views;
  }
}
