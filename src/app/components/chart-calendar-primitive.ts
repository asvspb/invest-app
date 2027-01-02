/**
 * @fileoverview LWC v5 series primitive «События календаря» (ТЗ-2 §4.2.2): тонкие
 * вертикальные пунктиры + компактные верхние чипы (ЦБ / Див / ФЗ / Эксп) поверх pane 0,
 * zOrder top-под кроссхейром, клиппинг по paneWidth. Инварианты: не вызывает setData,
 * не трогает visibleRange/rightOffset; X — только timeToCoordinate с fallback по
 * целочисленному индексу бара (никакого дробного logicalToCoordinate-проекции дат).
 */

import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive,
  Logical, PrimitivePaneViewZOrder, SeriesAttachedParameter, Time,
} from "lightweight-charts";
import type { CalendarEvent } from "@shared/calendar-types";

export interface CalendarPrimitiveColors {
  line: string;
  chipText: string;
  cbr: string;
  dividend: string;
  legislation: string;
  moex: string;
}

export interface CalendarPrimitiveState {
  events: CalendarEvent[];
  colors: CalendarPrimitiveColors;
  showAll: boolean;
}

type RenderTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

/** Показ по умолчанию — только high-события (§9 п.1). */
const DEFAULT_IMPORTANCES: ReadonlySet<string> = new Set(["high"]);

function chipLabel(event: CalendarEvent): string | null {
  if (event.type === "cbr_rate") return "ЦБ";
  // «ЦБ·П» без хвостового «?»: unconfirmed добавит один «?» (иначе «ЦБ??», P2).
  if (event.type === "cbr_publication" || event.type === "cbr_survey") return "ЦБ·П";
  if (event.type === "dividend_ex") {
    const amount = (event.actual ?? event.forecast ?? "").replace(/\s*RUB$/, "");
    return amount === "" ? "Див" : `Див ${amount}₽`;
  }
  if (event.type === "legislation" || event.type === "tax_deadline") return "ФЗ";
  if (event.type === "moex_expiration") return "Эксп";
  return null;
}

function chipColor(event: CalendarEvent, colors: CalendarPrimitiveColors): string {
  if (event.type.startsWith("cbr_") || event.type === "rosstat_cpi") return colors.cbr;
  if (event.type.startsWith("dividend_")) return colors.dividend;
  if (event.type === "legislation" || event.type === "tax_deadline") return colors.legislation;
  return colors.moex;
}

/** Видимый по умолчанию набор: high-события; «Показать все» добавляет med/low. */
export function visibleCalendarEvents(events: readonly CalendarEvent[], showAll: boolean): CalendarEvent[] {
  return events.filter((event) => {
    if (event.status === "cancelled") return false;
    return showAll || DEFAULT_IMPORTANCES.has(event.importance);
  });
}

interface ChipLayout {
  event: CalendarEvent;
  x: number;
  label: string;
  color: string;
}

function eventX(param: SeriesAttachedParameter<Time>, date: string): number | null {
  const scale = param.chart.timeScale();
  const direct = scale.timeToCoordinate(date as Time);
  if (direct !== null) return direct as unknown as number;
  // Дата вне видимого окна (выходной/futureAxis) — ближайший бар справа по целочисленному индексу.
  const idx = scale.timeToIndex(date as Time, true);
  if (idx === null) return null;
  const coord = scale.logicalToCoordinate(Math.round(idx) as unknown as Logical);
  return coord === null ? null : coord as unknown as number;
}

function layoutsFor(param: SeriesAttachedParameter<Time> | null, state: CalendarPrimitiveState | null): ChipLayout[] {
  if (param === null || state === null) return [];
  const out: ChipLayout[] = [];
  for (const event of visibleCalendarEvents(state.events, state.showAll)) {
    const label = chipLabel(event);
    if (label === null) continue;
    const x = eventX(param, event.date);
    if (x === null) continue;
    out.push({ event, x, label: `${label}${event.unconfirmed ? "?" : ""}`, color: chipColor(event, state.colors) });
  }
  return out;
}

function dashedVerticalLine(
  context: CanvasRenderingContext2D, x: number, height: number, color: string,
): void {
  context.save();
  context.strokeStyle = color;
  context.globalAlpha = 0.55;
  context.setLineDash([4, 4]);
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(Math.round(x) + 0.5, 0);
  context.lineTo(Math.round(x) + 0.5, height);
  context.stroke();
  context.restore();
}

const CHIP_FONT = "10px system-ui, sans-serif";
const CHIP_PADDING_X = 4;
const CHIP_HEIGHT = 13;
const CHIP_GAP = 2;

function drawChip(
  context: CanvasRenderingContext2D, layout: ChipLayout, paneWidth: number, stackIndex: number,
): void {
  context.save();
  context.font = CHIP_FONT;
  const text = layout.label;
  const width = context.measureText(text).width + CHIP_PADDING_X * 2;
  let x = Math.round(layout.x - width / 2);
  x = Math.max(0, Math.min(x, paneWidth - width)); // клиппинг по paneWidth
  const y = stackIndex * (CHIP_HEIGHT + CHIP_GAP);
  context.fillStyle = layout.color;
  context.globalAlpha = 0.9;
  context.fillRect(x, y, width, CHIP_HEIGHT);
  context.globalAlpha = 1;
  context.fillStyle = "#fff";
  context.fillText(text, x + CHIP_PADDING_X, y + CHIP_HEIGHT - 3);
  context.restore();
}

class CalendarPaneRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: CalendarEventPrimitive) {}

  draw(target: RenderTarget): void {
    const param = this.owner.param;
    const state = this.owner.state;
    if (!param || !state || !state.events.length) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const layouts = layoutsFor(param, state);
      const perX = new Map<number, number>();
      for (const layout of layouts) {
        dashedVerticalLine(context, layout.x, mediaSize.height, state.colors.line);
        const stack = perX.get(layout.x) ?? 0;
        drawChip(context, layout, mediaSize.width, stack);
        perX.set(layout.x, stack + 1);
      }
    });
  }
}

class CalendarPaneView implements IPrimitivePaneView {
  private readonly rendererInstance: CalendarPaneRenderer;

  constructor(owner: CalendarEventPrimitive) {
    this.rendererInstance = new CalendarPaneRenderer(owner);
  }

  zOrder(): PrimitivePaneViewZOrder {
    return "top";
  }

  renderer(): IPrimitivePaneRenderer {
    return this.rendererInstance;
  }
}

export class CalendarEventPrimitive implements ISeriesPrimitive<Time> {
  param: SeriesAttachedParameter<Time> | null = null;
  state: CalendarPrimitiveState | null = null;

  private readonly paneView = new CalendarPaneView(this);
  private readonly paneViewsCache: readonly IPrimitivePaneView[] = [this.paneView];

  attached(param: SeriesAttachedParameter<Time>): void {
    this.param = param;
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

  updateAllViews(): void {
    // Геометрия X пересчитывается на каждый draw; стейт — рефы без копий.
  }

  setState(state: CalendarPrimitiveState): void {
    this.state = state;
    this.param?.requestUpdate();
  }

  requestUpdate(): void {
    this.param?.requestUpdate();
  }
}
