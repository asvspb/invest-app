# План развития вкладки «График» (v2): внешние котировки (Stooq), индикаторы и рисование

> Статус: **утверждены архитектурные решения (11.12.2026)**, ожидает внешнего ревью / реализации.
> Базовый документ: `docs/plan-charts.md`, реестр источников: `docs/data-sources.md`.

---

## 1. Утверждённые требования

1. **Источники и тикеры (единый селектор):**
   - **Stooq** (без ключа, CSV): `xauusd` (золото), `xagusd` (серебро), `xptusd` (платина), `hg.f` (медь), `cb.f` (Brent), `cl.f` (WTI), `dx.f` (DXY), `btc.v` (BTC).
   - **MOEX ISS** (уже есть): `IMOEX`, `RGBI`, а также акции `TQBR`.
2. **Таймфреймы:** переключение `D / W / M / Y` прямо на панели графика (как в TradingView), без внутридневных интервалов.
3. **Единая разметка:** рисунки (уровни Фибоначчи, каналы, трендовые линии) привязываются к инструменту (`ticker`), а не к одному таймфрейму, и корректно отображаются при переключении `D / W / M / Y`.
4. **Индикаторы:** мувинги (`SMA`, `EMA`) и `OBV` (с явной обработкой отсутствия объёмов на спотовых тикерах вроде `xauusd`).
5. **Инструменты рисования:** нативный **Primitives API** `lightweight-charts` v5 (без сторонних зависимостей; сторонние пакеты вроде `lightweight-charts-line-tools` — только как резерв).

---

## 2. Архитектура и Blast Radius

### Бэкенд (`server/`)
- `server/stooq.ts` (новый, `< 300` строк):
  - Запрос `https://stooq.com/q/d/l/?s={symbol}&i={d|w|m|y}` через `fetchWithTimeout` (`AbortController`).
  - Строгий серверный whitelist тикеров.
  - Парсинг CSV `Date,Open,High,Low,Close[,Volume]`; если `Volume` отсутствует или `0`/`NaN`, поле `volume` остаётся `undefined`.
  - TTL-кеш (1–6 ч) + fallback в SQLite (`stale: true` при недоступности/rate-limit Stooq).
- `server/db.ts`:
  - Новая таблица `chart_drawings`: `id TEXT PRIMARY KEY`, `ticker TEXT NOT NULL`, `tool_type TEXT NOT NULL` (`trendline` | `channel` | `fib`), `points_json TEXT NOT NULL` (`[{ time, price }]`), `style_json TEXT`, `created_at TEXT`.
  - Кеш внешних свечей в SQLite (для stale-fallback).
- `server/chartRoutes.ts`:
  - Расширение `GET /api/chart` поддержкой тикеров Stooq, акций `TQBR` и таймфреймов `d / w / m / y` (агрегация дневных свечей MOEX ISS на сервере).
  - CRUD `/api/chart/drawings` (`GET`, `POST`, `DELETE`) с защитой `requireWriteAccess`.

### Чистая логика (`src/shared/`)
- `src/shared/indicators.ts`: `calculateSMA`, `calculateEMA`, `calculateOBV` (`{ points, hasVolume }`).
- `src/shared/__tests__/indicators.test.ts`: юнит-тесты, включая кейс без объёмов (`hasVolume === false`).

### Фронтенд (`src/app/components/`)
- `src/app/components/useChartData.ts`: выбор источника/тикера, переключение `D / W / M / Y`, загрузка/сохранение разметки.
- `src/app/components/ChartView.vue`: панель таймфреймов, переключатели индикаторов (SMA/EMA/OBV, скрытие панели OBV при `hasVolume === false`), панель инструментов рисования.
- `src/app/components/chart-drawings.ts` (новый, `< 300` строк): примитивы `ISeriesPrimitive` для `lightweight-charts` v5 (трендовая линия, канал, уровни Фибоначчи) с проекцией точек `(time, price)` на бары любого таймфрейма.

---

## 3. Ключевые риски
1. **Rate-limit / капча Stooq** → митигация через whitelist, TTL-кеш и stale-fallback в SQLite.
2. **Отсутствие объёмов на споте (`xauusd` и др.)** → флаг `hasVolume` и скрытие панели OBV в UI.
3. **Проекция разметки между `D / W / M / Y`** → привязка к ближайшему бару по дате/времени (`time`) при рендере примитива.
