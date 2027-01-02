/**
 * @fileoverview LWC v5 series primitive «События календаря» (ТЗ-2 §4.2.2 + ТЗ-UX):
 * вертикальные пунктиры + чипы ВНИЗУ ценового pane 0 (стек снизу вверх, раскладка —
 * чистый layoutCalendarChips). Строгий eventX: даты вне видимого окна возвращают null
 * (никаких прилипаний к крайнему бару через timeToIndex(..., true)). Инварианты:
 * не вызывает setData, не трогает visibleRange/rightOffset, autoscaleInfo → null.
 */

import type {
  IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive,
  Logical, PrimitivePaneViewZOrder, SeriesAttachedParameter, Time,
} from "lightweight-charts";
import type { CalendarEvent } from "@shared/calendar-types";
import {
  CHIP_PADDING_X, layoutCalendarChips,
  type ChipLayoutInput, type PlacedCalendarChip,
} from "@shared/chart-calendar-layout";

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

const CHIP_FONT = "10px system-ui, sans-serif";
const CHIP_TEXT_BASELINE_OFFSET = 3;
const LINE_DASH_ALPHA = 0.55;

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

/** Time → ISO YYYY-MM-DD; нераспознаваемый формат → null. */
function timeToIso(t: Time): string | null {
  if (typeof t === "string") return t.slice(0, 10);
  const obj = t as { year?: unknown; month?: unknown; day?: unknown };
  if (typeof obj.year === "number" && typeof obj.month === "number" && typeof obj.day === "number") {
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${String(obj.year).padStart(4, "0")}-${pad(obj.month)}-${pad(obj.day)}`;
  }
  return null;
}

function eventX(param: SeriesAttachedParameter<Time>, date: string): number | null {
  const scale = param.chart.timeScale();
  const direct = scale.timeToCoordinate(date as Time);
  if (direct !== null) return direct as unknown as number;
  // Дата вне видимого окна или таймфрейм W/M/Y между барами: fallback по индексу
  // разрешён СТРОГО внутри visible range — иначе timeToIndex(..., true) приклеил бы
  // дату к крайнему бару (ТЗ-UX §1 причина B).
  const visible = scale.getVisibleRange();
  if (visible === null) return null;
  const fromIso = timeToIso(visible.from);
  const toIso = timeToIso(visible.to);
  if (fromIso === null || toIso === null || date < fromIso || date > toIso) return null;
  const idx = scale.timeToIndex(date as Time, true);
  if (idx === null) return null;
  const coord = scale.logicalToCoordinate(Math.round(idx) as unknown as Logical);
  return coord === null ? null : coord as unknown as number;
}

function eventPriority(event: CalendarEvent): number {
  return event.importance === "high" ? 0 : event.importance === "med" ? 1 : 2;
}

interface ChipDraft {
  input: ChipLayoutInput;
  event: CalendarEvent;
}

function chipDrafts(param: SeriesAttachedParameter<Time>, state: CalendarPrimitiveState): ChipDraft[] {
  const out: ChipDraft[] = [];
  for (const event of visibleCalendarEvents(state.events, state.showAll)) {
    const label = chipLabel(event);
    if (label === null) continue;
    const x = eventX(param, event.date);
    if (x === null) continue;
    out.push({
      event,
      input: {
        id: `${event.type}:${event.date}:${event.title}`,
        x,
        width: 0, // измеряется ниже по CHIP_FONT
        label: `${label}${event.unconfirmed ? "?" : ""}`,
        color: chipColor(event, state.colors),
        priority: eventPriority(event),
      },
    });
  }
  return out;
}

function dashedVerticalLine(
  context: CanvasRenderingContext2D, x: number, height: number, color: string,
): void {
  context.save();
  context.strokeStyle = color;
  context.globalAlpha = LINE_DASH_ALPHA;
  context.setLineDash([4, 4]);
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(Math.round(x) + 0.5, 0);
  context.lineTo(Math.round(x) + 0.5, height);
  context.stroke();
  context.restore();
}

function drawChip(context: CanvasRenderingContext2D, chip: PlacedCalendarChip, textColor: string): void {
  context.save();
  context.fillStyle = chip.color;
  context.globalAlpha = 0.9;
  context.fillRect(chip.x, chip.y, chip.width, chip.height);
  context.globalAlpha = 1;
  context.fillStyle = textColor;
  context.fillText(chip.label, chip.x + CHIP_PADDING_X, chip.y + chip.height - CHIP_TEXT_BASELINE_OFFSET);
  context.restore();
}

class CalendarPaneRenderer implements IPrimitivePaneRenderer {
  constructor(private readonly owner: CalendarEventPrimitive) {}

  draw(target: RenderTarget): void {
    const param = this.owner.param;
    const state = this.owner.state;
    if (!param || !state || !state.events.length) return;
    target.useMediaCoordinateSpace(({ context, mediaSize }) => {
      const drafts = chipDrafts(param, state);
      if (!drafts.length) return;
      context.font = CHIP_FONT;
      const inputs = drafts.map(({ input }) => ({
        ...input,
        width: Math.ceil(context.measureText(input.label).width) + CHIP_PADDING_X * 2,
      }));
      const placed = layoutCalendarChips(inputs, mediaSize.width, mediaSize.height);
      const drawnLines = new Set<number>();
      for (const chip of placed) {
        const key = Math.round(chip.lineX);
        if (!drawnLines.has(key)) {
          drawnLines.add(key);
          dashedVerticalLine(context, chip.lineX, mediaSize.height, state.colors.line);
        }
        drawChip(context, chip, state.colors.chipText);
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
