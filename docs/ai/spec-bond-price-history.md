# ТЗ: Динамика тела облигации с момента выпуска (вкладка «Облигации»)

> **Статус:** реализовано (Этапы A+B) · **Дата:** 2026-12-17 · **База:** `HEAD 209198b`
> **Зависимости:** `0` новых npm-пакетов (используется установленный `lightweight-charts@^5.4.0`)
> **Утверждено владельцем (2026-12-17):** (1) размещение внутри вкладки «Облигации»; (2) `% от номинала` + переключатель `в валюте номинала` (для ОФЗ-ИН и амортизируемых) + линия `YTM` через MOEX ISS `/history/` с SQLite-кешем; (3) свечи `OHLC` с переключателем на линию.
> **Разбиение:** 2 атомарных коммита — **Коммит A** (SQLite + серверный прокси + чистое ядро + тесты) и **Коммит B** (Vue-композабл + карточка графика + подключение в `BondCalculator.vue`).

---

## 1. Архитектурный разбор & Blast Radius

### Живая верификация MOEX ISS (проверено 2026-12-17)

Эндпоинт истории:
`http://iss.moex.com/iss/history/engines/stock/markets/bonds/boards/{board}/securities/{secid}.json?iss.meta=off&tradingsession=3&limit=100&start={offset}&history.columns=TRADEDATE,TRADINGSESSION,OPEN,HIGH,LOW,CLOSE,LEGALCLOSEPRICE,WAPRICE,FACEVALUE,FACEUNIT,YIELDCLOSE,VOLUME,VALUE`

Факты, проверенные на живых бумагах:
- **ОФЗ-ПД (SU26238RMFS4, TQOB):** 1 396 торговых дней с 2021-06-23 (99.6 %) до 2026-12-17 (49.649 %, YTM 16.89 %, FACEVALUE = 1000, FACEUNIT = "RUB").
- **ОФЗ-ИН (SU52002RMFS1, TQOB):** 2 209 дней с 2018-04-04 (96.75 %, FACEVALUE = 1001.81 ₽) до 2026-12-17 (93.056 %, FACEVALUE = 1784.08 ₽, YTM 9.33 % реальная). В % тело почти плоское, а в ₽ (close × facevalue / 100) выросло с ~969 ₽ до ~1 660 ₽!
- **Валютная/CNY-облигация (RU000A10BU23, TQCB):** 382 дня с 2025-06-20 (FACEVALUE = 1000, FACEUNIT = "CNY", но CURRENCYID = "SUR"). Единица валюты номинала обязана браться из FACEUNIT ("CNY"), а не CURRENCYID! Причём в securities рубли приходят как "SUR", а в /history/ — как "RUB" → нормализовать оба ("RUB" | "SUR" → "₽").
- **Флоатер ОФЗ-ПК (SU29020RMFS3, TQOB):** на последних 55 днях 41 день имеет YIELDCLOSE = null, и только 14 дней заполнены (14.42 %). В LWC v5 LineSeries нельзя передавать { time, value: null } (краш) и нельзя молча пропускать даты (рисует ложный отрезок через месяцы) — нужен явный WhitespaceData { time }!
- **Аномальные/предпогашенческие YIELDCLOSE (SU46011RMFS1):** встречаются экстремальные значения (−61.67 %) и 0 у флоатеров → фильтровать ytm в валидный коридор (−50 < ytm <= 200, ytm !== 0), иначе null.
- **Низколиквидные корпы:** в дни без сделок OPEN/HIGH/LOW/CLOSE бывают null при заполненном LEGALCLOSEPRICE или WAPRICE → фолбэк CLOSE → LEGALCLOSEPRICE → WAPRICE, а при отсутствии OHL синтезируется плоский бар O=H=L=C (с защитой high = max(O,H,L,C), low = min(O,H,L,C)).
- **Ловушка ISS:** `limit` < 10 режется к неполной странице → брать `limit=100`.

### Blast Radius и бюджеты строк (< 300 стр./файл, < 80 стр./ф-я)

| Коммит | Файл | Было | Цель | Роль |
|---|---|---|---|---|
| A | `server/bond-history-schema.ts` | новый | < 140 | DDL `bond_history_daily` + индекс (secid, board_id, trade_date) + read/write/touch |
| A | `server/bond-history.ts` | новый | < 240 | Резолв boardId, пагинация ISS /history/, SQLite-кеш + инкрементальный догруз `from = nextDay(maxDate)`, in-flight дедуп, stale fallback |
| A | `server/bonds.ts` | 225 | < 260 | Маршрут `GET /api/bonds/:secid/history` (валидация secid/board, 503 при недоступности без кеша) |
| A | `src/shared/bond-history.ts` | новый | < 240 | Типы, подписи, `parseBondHistoryPage` (+ ре-экспорт серий) |
| A | `src/shared/bond-history-series.ts` | новый | < 240 | `toBondPriceSeries` (pct/currency), `toBondYtmSeries` (WhitespaceData), `toBondParSeries`, `computeBondHistorySummary`, `computeRangeFromDate`, `formatFaceUnit` |
| A | `src/shared/__tests__/bond-history.test.ts` | новый | < 230 | TDD-тесты на парсинг, неликвидный фолбэк, ОФЗ-ИН, CNY, YTM-разрывы и метрики |
| A | `server/__tests__/bond-history.test.ts` | новый | < 180 | Тесты SQLite-кеша, инкрементального догруза, неполного бэкфилла, stale-фолбэка и дедупа |
| B | `src/app/components/useBondHistory.ts` | новый | < 170 | Загрузка с AbortController (api-client) + requestId, сессионный LRU-кеш (20 бумаг), контролы |
| B | `src/app/components/BondPriceHistoryCard.vue` | новый | < 260 | Компактная карточка графика (LWC v5: свечи/линия + 100 %/динамический номинал + YTM на leftPriceScale + KPI + crosshair-легенда) |
| B | `src/app/components/BondCalculator.vue` | 298 | < 300 | +2 строки: импорт и `<BondPriceHistoryCard v-if="loadedBond" :bond="loadedBond" />` |
| B | `src/styles/bond-history.css` | новый | < 150 | Стили карточки (CSS-токены) |

**Что НЕ трогаем:** `src/shared/bond-moex.ts`, `src/app/components/useBondCalculator.ts`, `ChartView.vue`, `useChartDrawings.ts`, `chart_candles_daily`, `index.html`, `src/shared/bonds-v2.ts`.

## 2. Детальное ТЗ

### 2.1. SQLite-схема
Таблица `bond_history_daily`: secid, board_id, trade_date, open, high, low, close, face_value, face_unit, ytm, volume, value_rub, fetched_at; PK (secid, board_id, trade_date); индекс `idx_bond_history_lookup`.

### 2.2. Чистое ядро
- Константы: `PERCENT_PAR = 100`, `DEFAULT_FACE_VALUE = 1000`, `DEFAULT_FACE_UNIT = "RUB"`, `YTM_MIN_VALID = -50`, `YTM_MAX_VALID = 200`, `FACE_CHANGE_EPS = 0.01`, `BOND_HISTORY_UI_TEXT`.
- Функции: `normalizeFaceUnit`, `formatFaceUnit`, `parseBondHistoryPage`, `toBondPriceSeries`, `toBondYtmSeries`, `toBondParSeries`, `computeBondHistorySummary`, `computeRangeFromDate`.

### 2.3. Сервер
Константы: `HISTORY_PAGE_SIZE = 100`, `HISTORY_MAX_PAGES = 40`, `HISTORY_TOTAL_TIMEOUT_MS = 25_000`, `HISTORY_PAGE_TIMEOUT_MS = 8_000`, `HISTORY_TTL_MS = 3_600_000`, `BOARD_TTL_MS = 86_400_000`, `BOARD_PATTERN = /^[A-Z0-9]{2,8}$/`.
`loadBondHistory(secid, requestedBoard, refresh)`: boardId через запрос или `/securities/{secid}.json?iss.only=boards`; in-flight дедуп; свежий кеш → `cached: true`; полный бэкфилл (обрыв → не писать обрубок) или инкремент `from = nextDay(latest)`; при сбое с кешем → `stale: true`, без кеша → HTTP 503 `{ error, unavailable: true }`.

### 2.4. Клиент
`useBondHistory.ts`: watch по secid/boardId, requestId, LRU 20, контролы (`chartType = "candles"`, `unitMode = "pct"`, `showYtm = true`, `rangePreset = "all"`, `isCollapsed = false`).
`BondPriceHistoryCard.vue`: шапка с контролами, KPI-полоса, crosshair-легенда, LWC v5 (height 340, leftPriceScale для YTM, `setData([])` скрытым сериям, `createPriceLine`/`removePriceLine`, ResizeObserver/autoSize, `theme:changed`, `chart.remove()` в `onUnmounted`).

## 3. Граничные случаи
ОФЗ-ИН (пунктир растущего номинала в ₽), амортизация (ступенчатый номинал), валютная облигация (CNY из FACEUNIT), флоатер (WhitespaceData для null YTM), свежее размещение (откат на fitContent), быстрая смена бумаги (requestId), таймаут бэкфилла (без записи обрубка), 0 innerHTML/v-html/alert/as any/onXxx.

## 4. Проверочные кейсы
Юнит-тесты (TDD): `src/shared/__tests__/bond-history.test.ts` (1–8d) и `server/__tests__/bond-history.test.ts` (9–11c).
Браузерный смок: С1 SU26238RMFS4, С2 SU52002RMFS1, С3 RU000A10BU23 (CNY), С4 SU29020RMFS3 (YTM-разрывы), С5 темы/ресайз/«Очистить».

## 5. Definition of Done
`pnpm typecheck` / `typecheck:node` = 0; `pnpm test` зелёный; `pnpm docs:check` = 0; `pnpm build` OK; файлы < 300 стр., функции < 80; запреты = 0; 0 onXxx; цвета из токенов; `curl /api/bonds/SU26238RMFS4/history?board=TQOB` 200 и повторно `cached:true`; смоки С1–С5 в обеих темах; 2 поимённых коммита A и B.
