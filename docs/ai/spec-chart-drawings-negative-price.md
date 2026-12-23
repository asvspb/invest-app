# ТЗ: Рисунки на «Графике» в отрицательной цене (SYN:ZCYC_10Y2Y)

> Автор ТЗ: удалённый Architect & TechLead (диагноз проверен по живому коду origin/master `25018f5`).
> Сохранено в репо владельцем 23.12.2026; заменило черновик `spec-drawings-negative-price.md`.
> Формат — `docs/ai/example-spec.md`; при расхождении главнее `AGENTS.md`.

**Симптом владельца:** на синтетическом тикере SYN:ZCYC_10Y2Y («Наклон КБД 10Y − 2Y», серия
+3.2…−5.5) вторую точку объекта «Фибоначчи» невозможно протянуть вниз — точка «залипает» на 0.00.
Обобщение: любую точку любого рисунка нельзя поставить/перетащить в отрицательную область цены.

## 🏗 Архитектурный разбор & Blast Radius (25018f5)

### Подтверждение диагноза + найденная 3-я точка отказа

| # | Файл и место (25018f5) | Статус | Что ломает |
|---|---|---|---|
| 1 | `src/app/components/chart-drawing-helpers.ts:86` (`pointFromEvent`) | Подтверждён | `if (price === null \|\| price <= 0) return null;` блокирует постановку точек, превью и перетаскивание ручек (`pointAt`, `toPoint`, `applyAutoScrollPoint`) при `price <= 0` для всех 3 инструментов (trendline, channel, fib). Плюс `ERROR_TEXT.place` (строка 20) захардкодила фразу «выше нулевой линии». |
| 2 | `src/app/components/chart-drawing-render.ts:185` (`drawFib`) | Подтверждён | `.filter((l) => l.price > 0)` вырезает все уровни Фибоначчи `<= 0` до `priceY(l.price)`. Дополнительно на строке 226 `formatDecimal(r.price)` печатает ASCII-дефис `-` вместо типографского `−` и даёт артефакт `"-0.00"` при значении около `-0.0004`. |
| 3 | `src/app/components/chart-primitives.ts:213` (`DrawingsPrimitive.hitsShape`) | Новый баг (пропущен в исходном диагнозе) | `if (level.price <= 0) continue;` в цикле по `fibLevels(p1, p2)`. Без этой правки сохранённый Fib в отрицательной области на SYN:ZCYC_10Y2Y будет некликабельным: его нельзя будет выделить, перетащить или удалить кликом по ленте/подписям. |

### Что проверено по всему контуру и НЕ требует правок

- `server/chart-drawings.ts` (263L) — уже обновлён в `f73198d`: `isSyntheticNegativeAllowed(ticker)`
  подключён в POST (`validateNewDrawing`), PATCH (`validateDrawingPatch`) и GET
  (`parsePointsJson`/`toDrawing`). Нужно только расширить тесты на GET/PATCH и `price === 0`.
- `src/shared/chart-geometry.ts` (223L) — `fibLevels`, `channelShiftDomain`, `channelLines`,
  `hitFibBand` линейны по цене и работают на любых конечных вещественных значениях
  (включая `<= 0` и пересечение нуля в обе стороны).
- `src/shared/channel-trend.ts` (245L) — использует `Math.log2(end.price / start.price)` и при
  `price <= 0` осознанно возвращает `null` (`validPrice`), после чего
  `chart-drawing-render.ts:265` безопасно красит канал нейтральным `--color-text-muted`
  (а ручной цвет из ChartDrawingStyleBar имеет приоритет). Для спреда в п.п. логарифмический
  наклон математически не определён — **не трогать**.
- `chart-drawings-projection.ts`, `chart-axis-future.ts`, `chart-drawing-preview.ts`,
  `chart-drag-autoscroll.ts`, `chart-drawing-style-actions.ts`, `chart-projection-clip.ts` —
  проверок `price <= 0` нет.

### Архитектурное решение: НЕ глобально, а через SSOT `isSyntheticNegativeAllowed(ticker)`

Снимать `price <= 0` глобально на клиенте нельзя по двум причинам:

1. **Отрицательные расширения Фибоначчи на обычных акциях.** В `FIB_RATIOS`
   (`chart-geometry.ts:36`) есть 1.618 и 2.618. Для растущей волны обычной акции 100 → 250
   (`p2 > p1`) расширение 2.618 даёт `250 + (100 - 250) × 2.618 = -142.7`. В линейной шкале LWC
   `priceToCoordinate(-142.7)` возвращает конечную Y-координату — без фильтра `price > 0`
   градиентная лента `fillRect` и хит-зона `hitFibBand` улетят в отрицательную область на
   обычной акции.
2. **Паритет клиент ↔ сервер при 2D-пане.** Сервер (`server/chart-drawings.ts:62`) уже отклоняет
   `price <= 0` для не-спредовых тикеров кодом 400. Если на клиенте разрешить клик/перетаскивание
   ниже нуля на IMOEX, пользователь получит 400 и ложную ошибку `ERROR_TEXT.save` («нужен доступ
   на запись») вместо локального отказа `ERROR_TEXT.place`.

При этом проброс флага `allowNegative` через единый SSOT `isSyntheticNegativeAllowed(ticker)`
(тот же предикат, что на сервере) укладывается в 0 добавленных строк в `useChartDrawings.ts`
и −1 строку в `chart-drawing-render.ts`.

### Бюджет строк (Watch-list AGENTS.md §6.1, предел < 300 строк)

| Файл | Было (25018f5) | Ожидается | Запас |
|---|---|---|---|
| `src/app/components/useChartDrawings.ts` | 299 | 299 (+0) | Watch-list: строго < 300 |
| `src/app/components/chart-drawing-render.ts` | 295 | 294 (−1) | Watch-list: уменьшается |
| `src/app/components/chart-primitives.ts` | 231 | ~236 | ОК |
| `src/app/components/chart-drawing-helpers.ts` | 147 | ~152 | ОК |
| `src/app/__tests__/chart-drawing-helpers.test.ts` | новый | ~80 | ОК |
| `src/app/__tests__/chart-primitives-hit.test.ts` | 51 | ~125 | ОК |
| `src/shared/__tests__/chart-geometry.test.ts` | 157 | ~180 | ОК |
| `server/__tests__/chart-synthetic.test.ts` | 135 | ~165 | ОК |

## 📋 Детальное ТЗ

### Шаг 0 (обязательно для кодера перед правками)

1. Проверить `git status` — не трогать незакоммиченный WIP в `server/screener-iss.ts`,
   коммитить файлы только поимённо (запрещён `git add -A`).
2. Зафиксировать исходные `wc -l` для `useChartDrawings.ts` (299) и `chart-drawing-render.ts` (295).

### 1. `src/app/components/chart-drawing-helpers.ts`

- Импортировать `isSyntheticNegativeAllowed` из `@shared/synthetic-series` и реэкспортировать его
  (или короткий алиас `allowNegativePrice = isSyntheticNegativeAllowed`) из
  `chart-drawing-helpers.ts`, чтобы `useChartDrawings.ts` подхватил его из уже существующего блока
  импорта `./chart-drawing-helpers` без добавления новой строки.
- В `pointFromEvent` добавить опциональный 5-й параметр `allowNegative = false`:
  - заменить проверку `if (price === null || price <= 0) return null;` на:
    если `price === null` ИЛИ `!Number.isFinite(price)` ИЛИ (`!allowNegative` И `price <= 0`) →
    вернуть `null`;
  - при `allowNegative === true` допускаются отрицательные значения и `price === 0`
    (при условии `Number.isFinite(price)`).
- В `ERROR_TEXT.place` (строка 20) обновить текст на нейтрально-точный для обоих классов тикеров:
  `"точка не поставлена: кликайте в основном поле графика (для ценовых рядов — выше нуля)"`
  (единая константа → 0 правок в логике сброса ошибок `useChartDrawings.ts:94`).

### 2. `src/app/components/chart-primitives.ts`

- В `DrawingsPrimitive` добавить поле `allowNegative = false`.
- Расширить сигнатуру `setShapes(shapes: ShapeInput[], allowNegative = this.allowNegative): void`:
  - атомарно обновлять `this.shapesList = shapes` и `this.allowNegative = allowNegative` до
    `this.requestRedraw()`;
  - значение по умолчанию `this.allowNegative` сохраняет 100% обратную совместимость со всеми
    существующими вызовами/тестами.
- В `DrawingsRenderer.draw` (`chart-primitives.ts:51`) заменить `priceY`:
  ```
  priceY(price):
    если !Number.isFinite(price) ИЛИ (!owner.allowNegative И price <= 0) → вернуть null
    иначе → вернуть series.priceToCoordinate(price)
  ```
- В `DrawingsPrimitive.hitsShape` (`chart-primitives.ts:213`, цикл по `fibLevels(p1, p2)`)
  заменить `if (level.price <= 0) continue;` на:
  ```
  если !Number.isFinite(level.price) ИЛИ (!this.allowNegative И level.price <= 0) → continue
  ```

### 3. `src/app/components/chart-drawing-render.ts`

- В `drawFib` (строка 185) удалить `.filter((l) => l.price > 0)` — фильтрация по `allowNegative`
  и `Number.isFinite` теперь живёт в `priceY(l.price)` (единственная точка вызова `priceY`
  в файле — `drawFib`), а невалидные координаты отсекаются существующим
  `.filter((l) => l.y !== null)`.
- Заменить `import { formatDecimal } from "@shared/format"` (строка 8, используется только на
  строке 226) на `import { formatChartUnitValue } from "@shared/synthetic-series"`.
- На строке 226 заменить `formatDecimal(r.price)` на `formatChartUnitValue(r.price, "")`:
  - для положительных цен формат 1-в-1 совпадает с `formatDecimal` (`"2 500.50"`);
  - для отрицательных — типографский минус `−` (`"−3.55"`, `"−1 234.50"`), единообразно с осью Y
    и кроссхейром;
  - для околонулевых отрицательных (`-0.0004`) — `"0.00"` вместо `"-0.00"` за счёт `normalizeZero`.
- Итоговый размер файла: 294 строки (< 300).

### 4. `src/app/components/useChartDrawings.ts` (Watch-list: строго < 300, целевые 299 строк)

- В существующий импорт из `./chart-drawing-helpers` (строки 20–23) добавить
  `allowNegativePrice` (или реэкспортированный `isSyntheticNegativeAllowed`) без увеличения числа
  строк файла.
- В `pointAt` (строка 50) передать 5-м аргументом `allowNegativePrice(ticker.value)`.
- В `syncPrimitive` (строка 253) передавать
  `primitive.setShapes(shapes.value, allowNegativePrice(ticker.value))`.
- Проверить инвариант рассинхрона: `syncPrimitive` вызывается в `watch(shapes)`,
  `watch(selectedId)` и `watch(api)`; при смене ticker `watch(ticker)` присваивает
  `drawings.value = []` (новая ссылка → пересчёт shapes → `syncPrimitive`), а при старте рисования
  меняется draft/cursor → `syncPrimitive`. Флаг и фигуры всегда синхронны атомарно.
- Ограничение: после правок проверить
  `wc -l src/app/components/useChartDrawings.ts` — должно быть `<= 299`.

### 5. Тесты (TDD: сначала падающие кейсы, потом правки)

- Новый файл `src/app/__tests__/chart-drawing-helpers.test.ts` — unit-тесты `pointFromEvent`
  с моком `ChartRenderApi` (`series.coordinateToPrice`, `chart.timeScale()`).
- `src/shared/__tests__/chart-geometry.test.ts` — кейсы `fibLevels` при пересечении нуля
  (обычный и flipped).
- `src/app/__tests__/chart-primitives-hit.test.ts` — кейсы:
  - `DrawingsPrimitive.hitShape` для fib с отрицательными и нулевым уровнями при
    `allowNegative = true` (клик по ленте и по подписи на отрицательном уровне возвращает id)
    и при `allowNegative = false` (отрицательное расширение 2.618 не перехватывает клик);
  - рендер `drawShape` для fib с отрицательными уровнями (mock `CanvasRenderingContext2D`
    со шпионом `fillText`): проверяется, что вызываются подписи для отрицательных уровней с `−`
    и что уровень `-0.0004` форматируется как `0.00`, а не `-0.00`.
- `server/__tests__/chart-synthetic.test.ts` — расширить кейс S5:
  - POST → GET → PATCH на `SYN:ZCYC_10Y2Y` с точками `price < 0` и `price === 0`
    (201 / 200 / точки сохраняются без искажения);
  - POST с `price = 0` и `price = -1.5` на IMOEX → 400, и PATCH существующего рисунка IMOEX на
    `price = -1` → 400.

### Не трогать в этом коммите (границы минимального диффа §6.7)

`server/chart-drawings.ts` (уже корректен), `src/shared/channel-trend.ts` (математически
корректен), `server/screener-iss.ts` (чужой WIP), `src/shared/format.ts`, `.vue`-компоненты.

## 🛡 Граничные случаи & Защита архитектуры

- **`price === 0`** (ровно нулевая линия спреда): при `allowNegative = true` допускается везде
  (`pointFromEvent`, `priceY`, `hitsShape`, `server/chart-drawings.ts`); при
  `allowNegative = false` отвергается (`price <= 0`), как и раньше.
- **NaN / ±Infinity от LWC `coordinateToPrice`:** `Number.isFinite(price)` отсекает невалидные
  значения даже при `allowNegative = true`.
- **Обратный Фибоначчи** (`flipped = p2.price > p1.price`, напр. `p1 = -4, p2 = +2`): `fibLevels`
  и `fibZoneColor` работают без привязки к знаку; градиентная лента `minY..maxY` и `toStop`
  в `drawFib` используют только экранные `y`, которые линейны и при отрицательных ценах.
- **Смена тикера SYN:ZCYC_10Y2Y → IMOEX:** `watch(ticker)` очищает `drawings.value = []` и
  переводит `primitive.allowNegative` обратно в `false` через `syncPrimitive()` — утечка флага
  на положительные тикеры исключена.
- **Перетаскивание ручки через 0 (drag + PATCH):** `onPointerMove` и `autoScroll` идут через
  `pointAt` → `pointFromEvent(..., allowNegativePrice(ticker.value))`, поэтому ручка плавно
  переходит через 0 в обе стороны и сохраняется через PATCH.
- **Слепая зона TS 7 (`.vue`):** `.vue`-файлы не затрагиваются, но финальная проверка всё равно
  требует `npm run build`.
- **Инварианты TD-49 / TD-50:** `chart_drawings` — отдельная таблица пользовательской разметки
  (не `chart_candles_daily`); синтетические свечи в SQLite по-прежнему не пишутся.

## 🧪 Проверочные кейсы

### Числовые кейсы (unit / integration)

| Слой | Вход | Ожидаемый результат |
|---|---|---|
| `pointFromEvent` (allowNegative=false) | `coordinateToPrice(y)` = −3.5 / 0 / NaN | null во всех 3 случаях |
| `pointFromEvent` (allowNegative=false) | `coordinateToPrice(y)` = 100 | `{ time: "2026-01-05", price: 100 }` |
| `pointFromEvent` (allowNegative=true) | `coordinateToPrice(y)` = −3.5 | `{ time: "2026-01-05", price: -3.5 }` |
| `pointFromEvent` (allowNegative=true) | `coordinateToPrice(y)` = 0 | `{ time: "2026-01-05", price: 0 }` |
| `pointFromEvent` (allowNegative=true) | `coordinateToPrice(y)` = NaN / −Infinity | null |
| `fibLevels` (вниз через 0) | p1 = +2.0, p2 = −4.0 | 0 → −4.0, 0.5 → −1.0, 1 → +2.0, 1.618 → +5.708 |
| `fibLevels` (flipped, вверх через 0) | p1 = −4.0, p2 = +2.0 | 0 → +2.0, 0.5 → −1.0, 1 → −4.0, 2.618 → −13.708 |
| `drawFib` подпись уровня | r.price = −3.55 | `fillText` получает `"(−3.55)"` |
| `drawFib` подпись около −0 | p1 = 1.0, p2 = −1.0008 (0.5 → −0.0004) | `fillText` получает `"0,5 (0.00)"`, без `"-0.00"` |
| `DrawingsPrimitive.hitShape` (allowNegative=true) | Fib p1 = +2, p2 = −4, клик на y(−4) и по подписи на y(−1) | возвращает id фигуры |
| `DrawingsPrimitive.hitShape` (allowNegative=false) | Fib p1 = 100, p2 = 250, клик на уровне 2.618 (price = −142.7) | null (не перехватывает) |
| API SYN:ZCYC_10Y2Y | POST `[{t1, 1.5}, {t2, -3.5}]` → GET → PATCH `[{t1, 0}, {t2, -4.2}]` | 201, GET содержит −3.5, PATCH 200 с 0 и −4.2 |
| API IMOEX | POST с price = 0 или −1.5; PATCH существующего на price = −1 | 400 во всех 3 случаях |

### Ручной смок в живом браузере (после сборки)

1. Открыть SYN:ZCYC_10Y2Y (дневка):
   - Фибоначчи: 1-я точка выше 0 (напр. +2.0), 2-я ниже 0 (напр. −4.0) → превью плавно тянется
     ниже 0, при клике сохраняется, видны все отрицательные уровни с `−`, клик по отрицательному
     уровню выделяет фигуру, перетаскивание ручки через 0 сохраняется, F5 восстанавливает рисунок
     1-в-1, Delete удаляет.
   - Фибоначчи целиком в минусе (−1.0 → −4.5) и пересекая 0 снизу вверх (−4.0 → +2.0).
   - Линия тренда и Канал с отрицательными точками: ставятся, перетаскиваются через 0, переживают
     F5 и смену ТФ D → W → M (канал без ручного цвета — нейтрально-серый, ручной цвет применяется).
2. Переключиться на IMOEX:
   - Нарисовать Fib p1 < p2 с большим размахом (где расширение 2.618 уходит в минус) — лента не
     уходит ниже нуля, отрицательные уровни не рисуются и не ловят клик.
   - При вертикальном сдвиге шкалы ниже 0 клик ниже нуля не ставит точку и показывает
     `ERROR_TEXT.place`.

## ✅ Definition of Done (AGENTS.md §9)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (включая новые кейсы в `chart-drawing-helpers.test.ts`,
      `chart-geometry.test.ts`, `chart-primitives-hit.test.ts`, `chart-synthetic.test.ts`)
- [ ] `npm run build` — exit 0 (dist/ + dist/server/server.js)
- [ ] `wc -l` всех изменённых файлов строго < 300 (особенно `useChartDrawings.ts <= 299` и
      `chart-drawing-render.ts <= 294`), каждая функция < 80 строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] `git status`: в коммит не попал `server/screener-iss.ts` и сторонние файлы;
      `shortcut:`-маркеры не вводились (или занесены в `docs/tech-debt.md`)
- [ ] Если изменилось число тестов в документации — прогнать `npm run docs:check`
      (и при необходимости `npm run docs:sync`)
- [ ] Реплика кодера заканчивается списком непроверенного и оставшихся рисков

## Непроверенное / оставшиеся риски

- Живое поведение LWC v5 `priceToCoordinate`/`coordinateToPrice` на крайних отрицательных
  значениях и при `autoScale: false` на SYN:ZCYC_10Y2Y не прогонялось в браузере
  (подтвердится на ручном смоке после реализации).
- Подписи уровней Фибоначчи для SYN:ZCYC_10Y2Y будут форматироваться без суффикса «п.п.»
  (`"0,5 (−1.00)"`), единообразно с остальными тикерами (на обычных инструментах
  валюта/единица в подписи Fib также не выводится, чтобы не загромождать полосу).
- `docs/ai/ARCHLEAD-MEMORY.md` обновить после ревью и принятия фикса, чтобы не засорять журнал
  незакрытым промежуточным статусом.
