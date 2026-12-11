# План развития вкладки «График» (v2): внешние котировки, индикаторы и рисование

> Статус: **обновлён после параноид-ревью (11.12.2026)**, разбит на 3 этапа.
> Базовый документ: `docs/plan-charts.md`, реестр источников: `docs/data-sources.md`.

---

## 1. Утверждённые требования

1. **Источники и тикеры (единый селектор):**
   - **Внешние (Stooq + автоматический fallback Yahoo Finance v8):**
     - Золото: `xauusd` / `GC=F`
     - Серебро: `xagusd` / `SI=F`
     - Платина: `xptusd` / `PL=F`
     - Медь: `hg.f` / `HG=F`
     - Нефть Brent: `cb.f` / `BZ=F`
     - Нефть WTI: `cl.f` / `CL=F`
     - Индекс доллара: `dx.f` / `DX-Y.NYB`
     - Биткоин: `btc.v` / `BTC-USD`
   - **MOEX ISS:** `IMOEX`, `RGBI`, а также акции `TQBR`.
2. **Таймфреймы:** загрузка только дневных свечей (`D`), единая чистая агрегация `D → W / M / Y` в `src/shared/` (ISO-понедельник для `W`, `YYYY-MM-01` для `M`, `YYYY-01-01` для `Y`). Переключение `D / W / M / Y` на панели графика.
3. **Индикаторы:** `SMA`, `EMA`, `OBV` (`{ points, hasVolume }`, проверка доли баров с `volume > 0` ≥ 80 %). Для `IMOEX` (где `VOLUME = null`, но есть `VALUE`) — явно скрывать OBV или помечать «по обороту ₽» (по умолчанию скрываем OBV при отсутствии `VOLUME`).
4. **Инструменты рисования:** нативный **Primitives API** (`ISeriesPrimitive`) `lightweight-charts` v5 (трендовая линия, канал, уровни Фибоначчи).
5. **Единая разметка и шкала:**
   - Рисунки привязываются к `ticker` (не к таймфрейму) и проецируются через дробный логический индекс (`fractional logical`) в `src/shared/chart-geometry.ts`.
   - `scaleMode: "linear"` зафиксирован для v2 (без переключения в `log`).

---

## 2. Декомпозиция на 3 этапа

### Этап 1: Данные, инкрементальный кеш и `GET /api/chart`
- **БД (`server/db.ts`):**
  - `chart_candles_daily(ticker, source, trade_date, open, high, low, close, volume, PRIMARY KEY (ticker, trade_date))`
  - `chart_feed_meta(ticker PRIMARY KEY, source, last_fetched_at, last_trade_date, status)`
- **Провайдер (`server/external-candles.ts`):**
  - Whitelist тикеров, `fetchWithTimeout`, `isHostCoolingDown` (`server/http.ts`).
  - Stooq (`i=d`) со строгой проверкой заголовка `Date,Open,High,Low,Close` и `rows.length > 0` (защита от HTTP 200 `Exceeded the daily hits limit`).
  - Автоматический fallback на Yahoo Finance v8 chart JSON при 403/429/ошибке Stooq.
  - Запрет записи пустого батча в SQLite; stale-fallback при недоступности обоих.
- **Агрегация (`src/shared/candles-aggregate.ts` + тесты):**
  - Чистая функция `aggregateDailyCandles(daily, timeframe: "D" | "W" | "M" | "Y")`.
- **API (`server/chartRoutes.ts`):**
  - Инкрементальная догрузка от `last_trade_date` для MOEX ISS (`IMOEX`, `RGBI`, `TQBR` с `VOLUME`) и внешних тикеров.
  - `GET /api/chart?ticker=...&tf=D|W|M|Y`.

### Этап 2: Индикаторы и рефактор `ChartView.vue` (LWC v5 panes)
- `src/shared/indicators.ts` + тесты: `calculateSMA`, `calculateEMA`, `calculateOBV` (доля `volume > 0` ≥ 80 %).
- Фикс `null → 0` в `ChartView.vue` (whitespace `{ time }` или фильтрация `null`).
- Переход на встроенные `panes` `lightweight-charts` v5 (вместо 3 отдельных `createChart`).
- Выделение `ChartToolbar.vue` (селектор тикеров, `D/W/M/Y`, индикаторы), скрытие панели RS на внешних тикерах и акциях `TQBR`.

### Этап 3: Разметка, `chart-geometry.ts` и Primitives API
- **БД и API:** таблица `chart_drawings` (+ `updated_at`, индекс `idx_chart_drawings_ticker`, валидация точек/типов/лимита 100 на тикер), `GET/POST/PATCH/DELETE /api/chart/drawings` с `requireWriteAccess`, на фронте — через `src/app/api-client.ts`.
- **Геометрия (`src/shared/chart-geometry.ts` + тесты):** дробный `logical` (бинарный поиск + линейная интерполяция/экстраполяция), обработка схлопывания (`|x2 - x1| < 2px`), 3-я точка канала в `(time, price)`, Фибоначчи в price-space.
- **UI (`chart-primitives.ts`, `useChartDrawings.ts`):** `ISeriesPrimitive` с `useMediaCoordinateSpace` (HiDPI); подэтап 3а — создание кликами + удаление (`POST/DELETE`), подэтап 3б — drag-редактирование ручек (`PATCH` + блокировка `handleScroll/handleScale`).
