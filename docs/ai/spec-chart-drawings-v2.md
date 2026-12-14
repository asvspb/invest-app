# ТЗ: Доработка инструментов рисования (Channel / Fib) и настройка цветов на вкладке «График»

> **СТАТУС: ЗАКРЫТО 14.12.2026.** Ревизия на `75634b7`: 9 из 10 требований уже были в коде (LWC-проекция по времени `378598d`, проекция канала вправо `2d13ffd`/`48afca8`, трендовая индикация `370a413`, `ChartDrawingStyleBar.vue`, `validateDrawingStyleJson`, `pointInParallelogram`, `FIB_RATIOS` — вертикальная лента). Остаток из 4 дефектов закрыт отдельным коммитом: дубль ползунка прозрачности, хит-тест Fib (`hitFibBand` в `chart-geometry.ts`), скрытие панели цветов для Fib + общий `mutationSeq` для `setSelectedColor`/`setSelectedOpacity`, утолщение границ выделенного канала (2 px).

- **Дата:** 2026-12-11
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master` `e717273` (TradingView full-bleed UI принят и доведён коммитами `482c981..e717273`).
- **Цель:**
  1. Довести 3-точечный параллельный канал (`channel`) до поведения TradingView: live-превью базовой линии после 1-го клика, live-превью параллельной линии + заливки после 2-го клика, корректная кросс-ТФ геометрия без горизонтального дрейфа и хит-тест по обеим линиям + заливке.
  2. Ограничить уровни Фибоначчи (`fib`) строго горизонтальным отрезком `[min(x1, x2), max(x1, x2)]`, добавить симметричные расширения выше и ниже прямоугольника `0–100 %`, ограничить хит-тест тем же отрезком и закрыть баг `priceToCoordinate ?? 0`.
  3. Добавить настройку цвета для любой созданной фигуры со строгой серверной валидацией `style_json`, плавающей панелью выбора цвета при выделении и сохранением адаптивного к теме дефолта.
- **Новые npm-зависимости:** **0**.
- **Схема SQLite (`server/chart-schema.ts`):** **0 правок** (`style_json TEXT` и `PATCH /api/chart/drawings/:id` уже существуют).

---

## Шаг 0 (обязательный, до первой правки кода)

Сверить локальный `HEAD` и текущий бюджет строк (`< 300` строк на файл, `< 80` строк на функцию):

```bash
git log --oneline -5
wc -l src/shared/chart-geometry.ts server/chart-drawings.ts \
      src/app/components/chart-drawing-helpers.ts src/app/components/useChartDrawings.ts \
      src/app/components/chart-drawing-render.ts src/app/components/chart-primitives.ts \
      src/app/components/ChartView.vue src/styles/chart-workspace.css
```

Ожидаемые размеры на `e717273`: `chart-geometry.ts` 130, `server/chart-drawings.ts` 235, `chart-drawing-helpers.ts` 64, `useChartDrawings.ts` 271, `chart-drawing-render.ts` 175, `chart-primitives.ts` 198, `ChartView.vue` 186, `chart-workspace.css` 226.

## 1. Аудит текущего состояния (e717273) и найденные дефекты
- Почему сейчас не работает live-превью канала между 1-м и 2-м кликом: `useChartDrawings.ts:57` формирует `points = [p1, cursor]` (2 точки), но `chart-drawing-render.ts:96-97` в `drawChannel` делает `if (!a || !b || !c) return;` — до 2-го клика вообще ничего не рисуется. Кроме того, при `draft = [p1]` до движения мыши (1 точка) ни один инструмент не рисует стартовую ручку.
- Схлопывание превью в ромб «масштаб»: `chart-primitives.ts:146` выставляет `collapsed = isCollapsedDrawing(first.x, second.x)` в том числе на `shape.preview === true` — при малом сдвиге курсора после 1-го клика вместо линии мигает ромб «масштаб».
- Горизонтальный дрейф канала при зуме и смене ТФ (D/W/M/Y): `channelLines` в `chart-geometry.ts:115-128` сдвигает параллельную линию по нормали в пикселях (`offset.x !== 0`). При изменении соотношения сторон или смене таймфрейма концы параллельной линии `s0.x, s1.x` уезжают во времени относительно `[t1, t2]`.
- Хит-тест канала не ловит заливку: `chart-primitives.ts:174-177` проверяет только отрезки `a→b` и `s0→s1`, но не внутреннюю область параллелограмма.
- Скрытый баг `priceToCoordinate ?? 0` в `chart-primitives.ts:48`: если цена уровня (особенно расширения Фибоначчи) не проецируется, уровень рисуется на `y = 0` вместо пропуска.
- Потеря визуальной обратной связи при смене цвета выделенной фигуры: `chart-drawing-render.ts:156` перекрашивает выделенную фигуру в `colors.selected` (жёлтый).
- Слабая валидация `style_json` на сервере: `server/chart-drawings.ts:58-67` принимает любой валидный JSON до 2000 символов.
- Спам PATCH-запросов от `<input type="color">`: нужен локальный live-превью на `@input` и один `PATCH` на `@change`.

## 2. Blast Radius и контроль лимита `< 300` строк
- `ChartToolbar.vue` и `ChartToolRail.vue` не трогаются — выбор цвета выносится в отдельную плавающую панель `ChartDrawingStyleBar.vue` внутри `.tv-stage`.
- 4 HTTP-обёртки (`fetchDrawings`, `createDrawing`, `patchDrawing`, `deleteDrawing`) выносятся в `chart-drawing-helpers.ts`.

## 3. Детальные требования по модулям

### 3.1 `src/shared/chart-geometry.ts` (чистая логика, без DOM)
- `FIB_RATIOS: readonly number[] = [-0.618, -0.272, 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.272, 1.618]`
- `export interface FibLevel { ratio: number; price: number; isExtension: boolean }`
- `fibLevels(p1, p2)`: `price = p2.price + (p1.price - p2.price) * ratio`, `isExtension = ratio < 0 || ratio > 1`.
- `channelLines(a: XY, b: XY, c: XY)`: вертикальный сдвиг `dy = c.y - (a.y + slope * (c.x - a.x))`, `offset = { x: 0, y: dy }`, `shifted = [{ x: a.x, y: a.y + dy }, { x: b.x, y: b.y + dy }]` (и обработка вертикальной/вырожденной базы `Math.abs(b.x - a.x) < 1e-6`).
- `pointInParallelogram(x, y, a, b, s1, s0): boolean`: проверка знака векторного произведения для 4 рёбер `a→b→s1→s0→a`, при площади `< 1e-6` → `false`.
- `DrawingStyle`, `DRAWING_COLOR_RE = /^#[0-9a-fA-F]{6}$/`, `MAX_STYLE_JSON_LENGTH = 200`, `DRAWING_COLOR_PRESETS` (8 цветов: `#2962ff`, `#089981`, `#f23645`, `#ff9800`, `#9c27b0`, `#00acc1`, `#e91e63`, `#787b86`), `validateDrawingStyleJson(raw)`, `parseDrawingColor(styleJson)`.

### 3.2 `server/chart-drawings.ts`
- Заменить `validStyle` на `validateDrawingStyleJson` из `../src/shared/chart-geometry`.

### 3.3 `src/app/components/chart-drawing-render.ts`
- `ShapeInput`: добавить `color?: string | null;`, убрать `width`, `priceY: (price: number) => number | null`.
- Выделенная фигура сохраняет свой цвет `stroke` (не перекрашивается в жёлтый), выделяется ручками и `lineWidth = selected ? 2.5 : 2`.
- Live-превью: при 1 точке рисовать ручку; в `drawChannel` при 2 точках рисовать базовую линию + ручки `a, b`; при ≥ 3 — заливку, обе линии и ручки.
- `drawFib`: линии строго в `[Math.min(a.x, b.x), Math.max(a.x, b.x)]`, диагональ пунктиром `[4, 4]`, расширения пунктиром `[4, 3]`, пропуск `level.price <= 0` или `y === null`, сброс `setLineDash([])`.

### 3.4 `src/app/components/chart-primitives.ts`
- `priceY = (price: number): number | null => series.priceToCoordinate(price)`.
- `collapsed: !shape.preview && ...`.
- `hitsShape`: для `channel` добавить `pointInParallelogram(x, y, a, b, s1, s0)`; для `fib` ограничить `[min(a.x, b.x) - tol, max(a.x, b.x) + tol]` и `level.price > 0`.

### 3.5 `src/app/components/chart-drawing-helpers.ts` и `useChartDrawings.ts`
- В `chart-drawing-helpers.ts`: `FILL_ALPHA = 0.12`, `hexToRgba(hex, alpha)`, `fetchDrawings`, `createDrawing`, `patchDrawing`, `deleteDrawing`.
- В `useChartDrawings.ts`: передавать `color: parseDrawingColor(d.style_json)`, добавить `selectedColor`, `previewSelectedColor`, `setSelectedColor` с оптимистичным обновлением, `colorSeq` и `committedStyleJson` (откат при ошибке или отмене).

### 3.6 UI: `ChartDrawingStyleBar.vue`, `ChartView.vue`, `src/styles/chart-workspace.css`
- `ChartDrawingStyleBar.vue` (`< 85` строк): 8 свотчей, `<input type="color">` (`@input` → `preview`, `@change` → `select`), кнопка «Авто» (`select(null)`).
- В `ChartView.vue`: смонтировать `<ChartDrawingStyleBar v-if="selectedId !== null" ... />` в `.tv-toast-layer`.
- Стили `.tv-style-bar`, `.tv-swatch`, `.tv-color-pick` в `chart-workspace.css`.

## 4. Тесты и DoD
- Обновить `src/shared/__tests__/chart-geometry.test.ts` и `server/__tests__/chart-drawings.test.ts`.
- `npm run typecheck`, `npm run typecheck:node`, `npm test`, `npm run build`, `rg -n "as any|@ts-ignore" src/ server/` (0), все файлы `< 300` строк.
