/**
 * @fileoverview Чистая 2D-раскладка нижних чипов календаря (ТЗ-UX §2.2): отсев
 * закадровых X без прижатия к краям, интервальное анти-перекрытие [left, right],
 * стек снизу вверх с потолком MAX_STACK_ROWS, приоритет high > med > low.
 * Без DOM/Vue — покрывается vitest (chart-calendar-layout.test.ts).
 */

export const CHIP_HEIGHT = 14;
export const CHIP_PADDING_X = 4;
export const CHIP_GAP_X = 4;
export const CHIP_GAP_Y = 2;
export const CHIP_BOTTOM_MARGIN = 4;
export const CHIP_EDGE_PADDING = 2;
export const MAX_STACK_ROWS = 4;

export interface ChipLayoutInput {
  id: string;
  /** Координата вертикальной линии события (px). */
  x: number;
  /** Измеренная ширина чипа с паддингами (px). */
  width: number;
  label: string;
  color: string;
  /** 0 = high, 1 = med, 2 = low. */
  priority: number;
}

export interface PlacedCalendarChip {
  id: string;
  /** Исходный X события для вертикального пунктира. */
  lineX: number;
  /** Левый край прямоугольника чипа. */
  x: number;
  /** Верхний край прямоугольника чипа (растёт снизу вверх). */
  y: number;
  width: number;
  height: number;
  /** 0 = самый нижний ряд у нижней границы pane 0. */
  row: number;
  label: string;
  color: string;
}

type Interval = [number, number];

function overlaps(intervals: readonly Interval[], left: number, right: number): boolean {
  return intervals.some(([a, b]) => !(right + CHIP_GAP_X <= a || left >= b + CHIP_GAP_X));
}

/**
 * Раскладывает чипы по рядам снизу вверх. События вне `[0, paneWidth]` отбрасываются
 * (никакого клиппинга к краям), при переполнении `MAX_STACK_ROWS` чип скрыт.
 */
export function layoutCalendarChips(
  items: readonly ChipLayoutInput[], paneWidth: number, paneHeight: number,
): PlacedCalendarChip[] {
  if (paneWidth <= 0 || paneHeight <= 0) return [];

  // 1. Строгий отсев закадровых событий (без прижатия к x=0 или x=paneWidth).
  const visible = items.filter(
    (it) => Number.isFinite(it.x) && it.x >= 0 && it.x <= paneWidth && it.width > 0,
  );

  // 2. Приоритет: сначала high, затем med/low; внутри приоритета — слева направо.
  const sorted = [...visible].sort(
    (a, b) => (a.priority - b.priority) || (a.x - b.x) || a.id.localeCompare(b.id),
  );

  const rows: Interval[][] = [];
  const placed: PlacedCalendarChip[] = [];

  for (const it of sorted) {
    const maxLeft = Math.max(CHIP_EDGE_PADDING, paneWidth - it.width - CHIP_EDGE_PADDING);
    const left = Math.max(CHIP_EDGE_PADDING, Math.min(Math.round(it.x - it.width / 2), maxLeft));
    const right = left + it.width;

    let chosenRow = -1;
    for (let r = 0; r < MAX_STACK_ROWS; r++) {
      if (!overlaps(rows[r] ?? [], left, right)) {
        chosenRow = r;
        break;
      }
    }
    if (chosenRow === -1) continue; // переполнение > MAX_STACK_ROWS — чип скрыт

    const y = Math.round(paneHeight - CHIP_BOTTOM_MARGIN - (chosenRow + 1) * CHIP_HEIGHT - chosenRow * CHIP_GAP_Y);
    if (y < 0) continue; // экстремально низкий pane 0

    (rows[chosenRow] ??= []).push([left, right]);
    placed.push({
      id: it.id, lineX: it.x, x: left, y,
      width: it.width, height: CHIP_HEIGHT, row: chosenRow,
      label: it.label, color: it.color,
    });
  }

  // 3. Финальный порядок отрисовки: слева направо, затем снизу вверх.
  return placed.sort((a, b) => (a.x - b.x) || (a.row - b.row));
}
