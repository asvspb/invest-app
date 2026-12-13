# ТЗ: Светофор секторов — расширение листа (`MOEXCH`, `MREFTR`) и слой Pro-сигналов «Графика»

- **Дата:** 2026-12-13
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **База:** `origin/master HEAD e2993f0` (после принятия калибровки объёма `63993fd`, `790/790` тестов; в рабочем дереве возможен WIP владельца: `server/tv-candles.ts`, `src/app/components/chart-tickers.ts`).
- **Цель:**
  1. **Блок A (расширение листа):** добавить в `SECTOR_WATCHLIST` 2 недостающих отраслевых индекса MOEX — **химию (`chemicals` / `MOEXCH`)** и **недвижимость (`realestate` / `MREFTR`)**, централизовать русские названия секторов, перевести серверный бэкфилл на 400-дневные OHLC-свечи и герметично закрыть поведение провизорных секторов при короткой истории (`< 180` дней: `provisional: true`, причина `накопление истории N/180 дн.`, строка не исчезает из таблицы).
  2. **Блок B (слой Pro-сигналов):** переиспользовать без копипасты чистое ядро «Графика» (`buildSignalReport`, `supertrendPro`, `donchianPro`, `bollingerSqueezePro`, `mansfieldRs`, `rsiPro`, `atrPro`) через новый тонкий модуль `src/shared/sector-signals.ts` (`< 120` стр.) и вывести **дополнительным (не заменяющим!) слоем** в таблице светофора: **Pro-вердикт**, взвешенный **Баланс** (ренормализация по 4 осям без объёма), режим и уровень отмены **Pro Supertrend**, статус сжатия **«Пружина» (Squeeze)**, детектор **«Выдыхание»-лайт** (без объёма) и сортировку таблицы.
- **Открытые решения владельца (подтвердить до старта или зафиксировать дефолты):**
  - `inPortfolio` для `chemicals` (`MOEXCH`) и `realestate` (`MREFTR`): дефолт ТЗ — **`false` / `false`** (кандидаты; если у владельца в акциях есть застройщики, поменять `realestate.inPortfolio` на `true`).
  - `MOEXINN` (инновации): **НЕ добавлять** (тематический индекс, пересекается с `MOEXIT`).
  - `MOEXTL` (телеком): **НЕ восстанавливать** (не обновляется с 19.03.2026).
  - Слой Pro-сигналов **дополняет** базовый светофор (`sector-rules.ts`), **не заменяет** его.
- **Новые npm-зависимости:** **0**.
- **Миграции SQLite:** **0** (таблицы `sector_indicators` / `sector_events` не меняются; Pro-сигналы считаются из дневного OHLC-кеша в RAM с часовым TTL-обновлением).
- **Вкладка «График» и `src/styles/chart-workspace.css`:** **0 правок** (строго переиспользование существующих экспортов из `src/shared/*`).

---

## Шаг 0 (обязательный, до первой правки кода)

1. Сверить локальный `HEAD` (`e2993f0` или выше), фактические размеры всех затрагиваемых файлов и наличие донорских экспортов:

```bash
git log --oneline -10
wc -l src/shared/sector-rules.ts src/shared/types.ts \
      server/sector-data.ts server/sectorRoutes.ts \
      src/app/components/SectorTrafficLight.vue \
      src/app/components/useSectorTrafficLight.ts \
      src/app/components/SectorActionDrawer.vue \
      src/styles/calculators.css \
      src/shared/__tests__/sector-rules.test.ts
grep -rnE "SECTOR_WATCHLIST|sector-rules|SectorSnapshot|SectorRow" src/ server/
```

   Проверить точные сигнатуры донорских экспортов в `src/shared/chart-signal-guide.ts`, `src/shared/chart-trend-indicators.ts`, `src/shared/indicators-pro.ts`, `src/shared/indicators.ts`:
   - убедиться, где объявлен тип `Candle` (импортировать существующий, не дублировать);
   - проверить сигнатуру `buildSignalReport(...)` и точный набор возвращаемых полей (`verdict`, `verdictText`, `weightedScorePct`, `availableAxes`, `stopLevel`, `isSqueeze`, `mansfieldPct`, `insights`, `axes`);
   - проверить, принимает ли `donchianPro` / `bollingerSqueezePro` / `supertrendPro` предвычисленный `robustAtr` (пробрасывать единый `atrPro`, чтобы не считать `applyLag1SpikeCap` трижды).

2. Проверить живой ответ MOEX ISS для `MOEXCH` и `MREFTR` (и `IMOEX`):

```bash
curl -s "https://iss.moex.com/iss/engines/stock/markets/index/securities/MOEXCH.json?iss.meta=off&iss.only=marketdata" | head -c 400
curl -s "https://iss.moex.com/iss/engines/stock/markets/index/securities/MREFTR.json?iss.meta=off&iss.only=marketdata" | head -c 400
curl -s "https://iss.moex.com/iss/history/engines/stock/markets/index/securities/MREFTR.json?from=2025-11-01&history.columns=TRADEDATE,OPEN,HIGH,LOW,CLOSE&start=0" | head -c 600
```

   Зафиксировать в отчёте: (а) число строк истории за 400 календарных дней по `MOEXCH` и `MREFTR`; (б) заполнены ли `OPEN`/`HIGH`/`LOW` у `MREFTR` или приходят `null` (парсер обязан поддерживать фолбэк `open=high=low=close` при валидном `close > 0`!).

3. Проверить также в `src/app/components/chart-tickers.ts` (только чтение, не редактировать!), какие точные board/тикеры используются для `MOEXCH` и `MREFTR`.
4. Проверить текущую сортировку в таблицах проекта (`grep -rn "sort" src/app/components/`): переиспользовать существующий визуальный паттерн кликабельных `<th>` со стрелкой ▲/▼.

**Правила гигиены (обязательно):**
- Не раздувать `server/sector-data.ts` и `server/sectorRoutes.ts`: если на HEAD любой из них уже `> 220` строк — новую логику OHLC-кеша/бэкфилла выносить в новый `server/sector-candles.ts` (`< 190` стр.), а сборку payload светофора (при росте `sectorRoutes.ts > 265`) — в `server/sector-payload.ts` (`< 120` стр.).
- Потолок `src/shared/types.ts`: если на HEAD файл `>= 290` строк — вынести интерфейсы `Sector*` в `src/shared/sector-types.ts` и оставить в `types.ts` 1-строчный `export type { ... } from "./sector-types"`.
- Правило TS 7 / `.vue` (`6ca5688`): всю логику сортировки, форматирования Pro-сигналов и view-model держать в `.ts` (`useSectorTrafficLight.ts` / `sector-signals.ts`), 0 позиционных кортежей в `<script setup>`.
- Запрещён `git add -A` / `git add .`: стейджить только свои файлы поимённо (не трогать WIP владельца `server/tv-candles.ts`, `src/app/components/chart-tickers.ts`).
- Все файлы строго `< 300` строк, все функции `< 80` строк (`AGENTS.md §6.1`).

---

## 1. Blast Radius и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---:|---|
| `src/shared/sector-rules.ts` | `< 185` | Добавить `chemicals` (`MOEXCH`, `inPortfolio: false`) и `realestate` (`MREFTR`, `inPortfolio: false`) в `SECTOR_WATCHLIST`; экспортировать `SECTOR_LABELS_RU: Record<SectorKey, string>`; в `TrafficLightInput` добавить `coverageDays?: number \| null` — при `!regulated && rs === null` всегда `provisional: true` и причина `мало данных: накопление истории N/180 дн.` (при известном `coverageDays`) |
| `src/shared/sector-signals.ts` | новый → `< 120` | Чистый фасад `computeSectorProSignal(sectorCandles, imoexCandles): SectorProSignal \| null` + типы `SectorProSignal`, `SectorExhaustionLite` + хелпер `computeExhaustionLite`; переиспользует `atrPro`, `rsiPro`, `supertrendPro`, `donchianPro`, `bollingerSqueezePro`, `mansfieldRs`, `buildSignalReport` без копипасты и без изменения доноров |
| `src/shared/types.ts` (или `src/shared/sector-types.ts`) | `< 295` | Расширить `SectorSnapshot`: `row: SectorRow \| null`, опциональные `coverageDays?: number \| null` и `proSignal?: SectorProSignal \| null`; реэкспорт `SectorProSignal` |
| `server/sector-candles.ts` | новый → `< 190` | Загрузка и RAM-кеш 400-дневных OHLC-свечей (`Candle[]`, `volume = 0`) из MOEX ISS (`TRADEDATE,OPEN,HIGH,LOW,CLOSE` с фолбэком `open/high/low → close` при `null` для TR-индексов), пагинация `start=0,100,…`, `fetchWithTimeout` + `isHostCoolingDown`, TTL-обновление (`PRO_REFRESH_TTL_MS = 60` мин, in-flight дедуп), мемоизированный `getSectorProSignal(ticker)` по `(ticker, lastDate, lastClose)`, адаптер `getSectorSeriesPoints(ticker)` для `computeRs6m` |
| `server/sector-data.ts` | `< 260` | Делегировать хранение/бэкфилл истории в `sector-candles.ts` (или синхронизировать `touchSeries → touchCandle`), не раздувая файл |
| `server/sectorRoutes.ts` (+ при необходимости `server/sector-payload.ts < 120`) | `< 280` | В `GET /api/sector/traffic-light`: вызвать `ensureFreshSectorCandles()` в `try/catch` (с `console.warn`, без падения 500); пробросить `coverageDays` в `trafficLight`; при `!row` отдавать провизорный `signal` (yellow, `provisional: true`, `0/180`) вместо `signal: null`; добавить `proSignal` и `coverageDays` в каждый элемент `sectors[]`; сохранить все существующие поля ответа (вкл. `event_id`, `legislativeHorizon`, если присутствует на HEAD) |
| `src/app/components/useSectorTrafficLight.ts` | `< 245` | Не выкидывать строки с `row === null` (фильтровать только `signal !== null`); добавить сортировку `sortBy: "default" \| "status" \| "rs" \| "balance"` + `sortDir` + `sortedSectors` (`null` всегда внизу); дополнить `advisorBlock` (`copyForAdvisor`) компактной Pro-сводкой; вынести форматтеры (`formatBalance`, `formatSupertrend`, `proVerdictLabel`) |
| `src/app/components/SectorTrafficLight.vue` | `< 215` | Убрать локальный `SECTOR_NAMES` (импорт `SECTOR_LABELS_RU`); безопасно рендерить `item.row === null` (`—`); добавить кликабельные заголовки сортировки (Статус, RS 6м, Баланс) и 3 новые колонки Pro-блока: Pro-сигнал (вердикт-чип + бейджи Пружина / Выдыхание), Баланс, Supertrend |
| `src/app/components/SectorActionDrawer.vue` | `< 85` | Заменить локальный `SECTOR_NAMES` на `SECTOR_LABELS_RU` из `@shared/sector-rules` |
| `src/styles/calculators.css` | `< 175` | Компактные стили `.traffic-pro-*`, `.traffic-tag-*`, `.th-sort-btn` на существующих CSS-токенах (тёмная + светлая темы); `chart-workspace.css` НЕ трогать |
| `src/shared/__tests__/sector-rules.test.ts` | `< 150` | Убрать/не вводить хардкод на 6 секторов; добавить проверки `chemicals`/`realestate`, уникальности ключей/тикеров, полноты `SECTOR_LABELS_RU`, отсутствия `MOEXTL` и провизорности `coverageDays: 42` (42/180, `provisional: true` даже при `previousColor: "yellow"`) |
| `src/shared/__tests__/sector-signals.test.ts` | новый → `< 220` | Юнит-тесты `computeSectorProSignal`: ренормализация 4 осей без объёма, supertrend, squeeze, «выдыхание»-лайт (срабатывание / спокойный рост / даунтренд), короткий ряд (< 20 и 30 баров), плоские свечи `O=H=L=C` (эмуляция TR-индекса) без NaN |
| `server/__tests__/sector-candles.test.ts` | новый → `< 120` | Юнит-тесты парсера OHLC ISS: штатные бары, `OPEN/HIGH/LOW = null` (TR-фолбэк на CLOSE), битые строки (`CLOSE = null / 0 / NaN`), гарантия `volume === 0` и сортировки по дате |

---

## 2. Детальная спецификация

### 2.1 Блок A — Расширение листа и провизорность (`src/shared/sector-rules.ts`)

**Состав `SECTOR_WATCHLIST` (8 секторов):**
- Сохранить существующие 6 без изменения `key`/`moexTicker`/`inPortfolio`.
- Добавить в конец (кандидаты):
  - `{ key: "chemicals", moexTicker: "MOEXCH", inPortfolio: false }` (после подтверждения владельца);
  - `{ key: "realestate", moexTicker: "MREFTR", inPortfolio: false }` (после решения владельца: false или true).
- Оставить комментарий, почему `MOEXTL` не возвращается и почему `MOEXINN` не добавляется.

**Единый словарь названий `SECTOR_LABELS_RU: Record<SectorKey, string>`:**
`energy: "Электроэнергетика"`, `it: "ИТ"`, `oilgas: "Нефть и газ"`, `metals: "Металлургия"`, `consumer: "Потребительский сектор"`, `finance: "Финансы"`, `chemicals: "Химия и нефтехимия"`, `realestate: "Недвижимость"`.
Типизация `Record<SectorKey, string>` гарантирует compile-time проверку при будущем расширении списка.

**Провизорность и причина при истории < 180 дней (`trafficLight`):**
- В `TrafficLightInput` добавить опциональное `coverageDays?: number | null`.
- В ветке `else if (rs === null)` (когда нет регуляторного флага): `color = "yellow"`;
  - если `typeof coverageDays === "number" && Number.isFinite(coverageDays) && coverageDays >= 0` → `reasons.push(\`мало данных: накопление истории ${Math.floor(coverageDays)}/${MIN_COVERAGE_DAYS} дн.\`)`;
  - иначе → `reasons.push("мало данных: истории меньше 6 месяцев")` (100% совместимость с существующими тестами).
- Формула `provisional`: `const provisional = !regulated && (rs === null || color !== previousColor);`
- Сектор без 180-дневной истории всегда остаётся `provisional: true` (даже если прошлая неделя тоже была yellow), пока не наберёт `MIN_COVERAGE_DAYS` — за исключением явного регуляторного флага (`regulated === true`).

### 2.2 Серверный слой OHLC-свечей и бэкфилла (`server/sector-candles.ts`)

**Константы вверху модуля:**
- `CANDLE_HISTORY_DAYS = 400` (~270–280 торговых дней: полностью прогревает RS 6M (183 д), SMA 200, volRank (120), bwRank (120), Donchian (55/20), Mansfield RS (50)).
- `PAGE_SIZE = 100`, `MAX_PAGES = 10` (страховка от бесконечного цикла при аномальном ответе ISS).
- `PRO_REFRESH_TTL_MS = 60 * 60 * 1000` (1 час — актуальность дневных Pro-сигналов без лишней нагрузки на ISS).
- `ISS_HISTORY = "https://iss.moex.com/iss/history/engines/stock/markets/index/securities"` (использовать тот же хост/протокол, что в `server/sector-data.ts` на HEAD — сверить в Шаге 0).

**Чистая функция `parseIssIndexCandles(raw: unknown): Candle[]`** (экспортируется для юнит-тестов):
- читает `history.columns` и `history.data`, находит индексы `TRADEDATE`, `OPEN`, `HIGH`, `LOW`, `CLOSE`;
- пропускает строки, где `TRADEDATE` не строка `YYYY-MM-DD` или `CLOSE` не конечное число `> 0`;
- безопасный OHLC-фолбэк для TR-индексов (например, `MREFTR`):
  - `open = isPosFinite(rawOpen) ? rawOpen : close`;
  - `high = isPosFinite(rawHigh) ? Math.max(rawHigh, open, close) : Math.max(open, close)`;
  - `low = isPosFinite(rawLow) ? Math.min(rawLow, open, close) : Math.min(open, close)`;
  - `volume = 0` (секторные индексы ISS не имеют рыночных объёмов — жёсткий инвариант);
- дедупликация по `date` (последнее значение побеждает) + сортировка по `date` по возрастанию.

**Загрузка, инкрементальный догруз и кеш:**
- `backfillSectorCandles()`: при старте последовательно загружает `[IMOEX_TICKER, ...SECTOR_TICKERS]` через `fetchWithTimeout` (с защитой `isHostCoolingDown`, ошибка одного тикера логируется `console.warn` и не роняет остальные).
- `ensureFreshSectorCandles()`:
  - если `Date.now() - lastRefreshedAt < PRO_REFRESH_TTL_MS` и все тикеры есть в кеше → мгновенный `return`;
  - иначе под единым `inFlightRefresh: Promise<void> | null` догружает: если по тикеру кеш пуст → полный 400-дневный бэкфилл; если кеш есть → хвост от `lastDate` (обычно 1 страница ISS) + `touchCandle` из `fetchCurrent` на текущий московский торговый день (только в будни, без фейковых выходных свечей — ср. `toTradingDay` в `ARCHLEAD-MEMORY.md`, если `fetchCurrent` вернул значение).
- Мемоизация `getSectorProSignal(ticker)`: ключ кеша `${ticker}|${lastSectorDate}:${lastSectorClose}|${lastImoexDate}:${lastImoexClose}`. Пока последний бар сектора и IMOEX не изменились, повторные `GET /api/sector/traffic-light` отдают уже посчитанный `SectorProSignal` за O(1) (< 0.1 мс).

**Обратная совместимость `sector-data.ts` и `sectorRoutes.ts`:**
- `getSectorSeriesPoints(ticker)` возвращает `candles.map(c => ({ date: c.date, value: c.close }))` — `computeRs6m` получает тот же 400-дневный ряд (и `coverageDays` по факту!).

**В `GET /api/sector/traffic-light`:** если `row` отсутствует в SQLite (новый сектор не успел сохраниться из-за сбоя ISS), вернуть `{ sector: s.key, ticker: s.moexTicker, inPortfolio: s.inPortfolio, row: null, coverageDays: rsCoverage, signal: trafficLight({ row: { rs_6m: null, margin_streak: 0, regulatory_flag: 0 }, previousColor: null, inPortfolio: s.inPortfolio, coverageDays: rsCoverage }), proSignal }` — строка гарантированно видна в UI с жёлтым `provisional: true` и честной причиной `0/180` (или `N/180`).

### 2.3 Блок B — Чистый модуль `src/shared/sector-signals.ts` (`< 120` строк)

**Именованные константы** (согласованы с `chart-backtest.ts` и `chart-confluence.ts`):
- `MIN_PRO_BARS = 20` (ниже 20 баров даже EMA 20/ATR/RSI не прогреты → возвращать `null`);
- `EXH_RUNUP_BARS = 20`, `EXH_MIN_RUNUP = 0.05` (+5% за 20 торговых баров — аналог `EXHAUSTION_MIN_PROFIT = 0.05`);
- `EXH_DIST_ATR = 1.8`, `EXH_RSI_HIGH = 70` (те же пороги перегрева, что в `chart-backtest.ts`);
- `EXH_DIV_PRICE_MULT = 1.02`, `EXH_DIV_RSI_DROP = 4` (те же пороги медвежьей дивергенции, что в `weak_rally_conflict`).

**Конвейер `computeSectorProSignal(sectorCandles: Candle[], imoexCandles: Candle[]): SectorProSignal | null`:**
- если `sectorCandles.length < MIN_PRO_BARS` → вернуть `null`;
- принудительно гарантировать безобъёмность (`volume = 0` / передавать пустые `volumeSeries: []` и `obvSeries: []` в `buildSignalReport`, не вызывая `volumePro` и `cleanObv`);
- посчитать один раз общие серии на `sectorCandles`:
  - `ema20`, `sma50`, `sma200` (`indicators.ts`);
  - `atrSeries = atrPro(sectorCandles)` (`indicators-pro.ts`);
  - `rsiSeries = rsiPro(sectorCandles)` (`indicators-pro.ts`);
  - `robustAtr = atrSeries.map(p => p.robustAtr)` (пробросить в трендовые, не пересчитывать!);
  - `supertrend = supertrendPro(sectorCandles, ...)` (`chart-trend-indicators.ts`);
  - `donchian = donchianPro(sectorCandles, 55, 20, robustAtr)`;
  - `bb = bollingerSqueezePro(sectorCandles, 20, 2.0, 1.5, 120, robustAtr)`;
  - `rs = relativeStrength(sectorCandles, imoexCandles)` и `mansfield = mansfieldRs(sectorCandles, imoexCandles, 50)` (при `imoexCandles.length > 0`);
- вызвать `buildSignalReport(...)` из `src/shared/chart-signal-guide.ts` без изменения его контракта;
- убедиться, что ось `volume` в отчёте имеет `tone === "unavailable"` → `weightedScorePct` автоматически ренормализуется по оставшимся доступным осям (4 оси: 40/20/15/15 → 90% → 100%, или 3 оси при отсутствии IMOEX/коротком RS → 75% → 100%);
- собрать `supertrend` из `report.stopLevel` (или последнего валидного `SupertrendPoint`): `{ dir, level: round2(price), distPct: round2(((price - lastClose) / lastClose) * 100) }` (`null`, если `price === null` или `lastClose <= 0`);
- собрать `squeeze`: `{ active: Boolean(lastBb?.isSqueeze), bwRank: lastBb?.bwRank != null ? Math.round(lastBb.bwRank) : null }`;
- вычислить `exhaustion = computeExhaustionLite(...)`:
  - `lastClose`, `close20Ago` (`sectorCandles[n - 1 - EXH_RUNUP_BARS]`), `ema20Last`, `robustAtrLast`, `rsiLast`, `rsiSlopeLast`, `rsi20Ago`, `stDir`;
  - если любого из базовых (`close20Ago`, `ema20Last`, `robustAtrLast > 0`, `rsiLast`) нет → `{ active: false, reasons: [] }`;
  - `isUptrend = (stDir === 1) || (lastClose > ema20Last)`;
  - `runup = (lastClose - close20Ago.close) / close20Ago.close`; `hasRunup = runup >= EXH_MIN_RUNUP`;
  - `distAtr = (lastClose - ema20Last) / robustAtrLast`;
  - `overheatAtr = distAtr >= EXH_DIST_ATR`; `overheatRsi = rsiLast >= EXH_RSI_HIGH`; `isOverheated = overheatAtr || overheatRsi`;
  - `slopeFading = rsiSlopeLast !== null && rsiSlopeLast < 0`;
  - `rsiDiv = rsi20Ago !== null && lastClose > close20Ago.close * EXH_DIV_PRICE_MULT && rsiLast < rsi20Ago - EXH_DIV_RSI_DROP`;
  - `isFading = slopeFading || rsiDiv`;
  - `active = isUptrend && hasRunup && isOverheated && isFading`;
  - при `active === true` сформировать короткий массив `reasons` (например: разгон +X,X% за 20д, +X,X ATR от EMA20 / RSI XX, импульс затухает / дивергенция RSI);
- собрать `topInsights`: первые 2 заголовка/текста из `report.insights` (строки);
- **проверить инвариант:** ни одно числовое поле в `SectorProSignal` не может быть `NaN` или `Infinity`.

### 2.4 Витрина светофора и сортировка (`SectorTrafficLight.vue`, `useSectorTrafficLight.ts`, `SectorActionDrawer.vue`)

**Колонки таблицы (слева направо):**
1. Сектор (русское имя из `SECTOR_LABELS_RU` + `· портфель` / `· кандидат`)
2. Тикер (mono)
3. RS 6м (сортируемая, num)
4. Маржа
5. Флаг
6. Статус (сортируемая: red → yellow → green, базовый светофор — без изменений правил!)
7. Pro-сигнал (новая):
   - вердикт-чип (`bullish` → «Рост» зелёный, `bearish` → «Снижение» красный, `caution` → «Осторожно» янтарный, `neutral` → «Нейтрально» приглушённый; при `proSignal === null` → `—`);
   - компактная вторая строка/метки только при срабатывании:
     - `squeeze.active` → метка «Пружина» (`title`: «Сжатие BB/Keltner (bwRank PXX) — вероятен сильный выход»);
     - `exhaustion.active` → метка «Выдыхание» (`title`: «Выдыхание-лайт (без объёма, цена + RSI): <reasons>»).
8. Баланс (новая, сортируемая, num): `+62 %` / `−45 %` / `0 %` (знак текстом обязателен + `.num-pos` / `.num-neg`; `title`: «Взвешенный баланс по N из 5 осей (объём недоступен на индексах)» + `topInsights`).
9. Supertrend (новая, num): `▲ 2 910 (−3,2 %)` (`.num-pos` на ▲) или `▼ 3 180 (+4,1 %)` (`.num-neg` на ▼), `title`: «Режим Pro Supertrend и дистанция до уровня отмены идеи»; при `null` → `—`.
10. Причина (существующая колонка причин базового светофора, включая «мало данных: накопление истории N/180 дн.»)
11. Кнопка действий (Снять событие, если `item.row?.event_id`).

**Сортировка (`useSectorTrafficLight.ts`):**
- `sortBy: "default" | "status" | "rs" | "balance"`, `sortDir: "asc" | "desc"`.
- Дефолт: `sortBy = "default"` — исходный порядок `SECTOR_WATCHLIST` (портфельные сверху, кандидаты ниже).
- Клик по заголовку: первый клик ставит естественный приоритет (`balance` → `desc` [сильные сверху], `rs` → `desc`, `status` → `asc` [красные сверху]); повторный клик инвертирует `asc` ↔ `desc`; третий клик возвращает `"default"`.
- **Инвариант null:** строки без числа (`rs_6m === null` / `proSignal === null`) при сортировке по `rs` или `balance` всегда остаются внизу таблицы при любом `sortDir`.

**Копирование для советника (`advisorBlock`):**
- сохранить существующий формат строки базового светофора и аккуратно добавить хвост, если есть `proSignal`:
  `energy — green (RS +4.2% ...) | Pro: Рост, баланс +67%, ST ▲ 2150 (−3.1%) (+ , Пружина / , Выдыхание при активности)`.

**Доступность и стили (`src/styles/calculators.css`):**
- все цвета строго через CSS-переменные (`--color-success*`, `--color-danger*`, `--color-warning*`, `--color-border`, `--color-text-muted`) — читаемо и в тёмной, и в светлой темах;
- горизонтальный скролл таблицы остаётся внутри `.table-scroll` (не ломает ширину вкладки «Рынок» на узких экранах);
- никаких `v-html`, никаких `onXxx`-пропов, никаких `alert()`/`confirm()`.

---

## 3. Граничные случаи и защита архитектуры

- **Короткая история / пустой ISS (< 180 дней или 0 баров):** сектор не выпадает из ответа `/api/sector/traffic-light` и не фильтруется на фронте: отображается жёлтым с `provisional: true` и «мало данных: накопление истории N/180 дн.»; при `< 20` баров `proSignal: null` (прочерки `—`, 0 NaN).
- **TR-индексы с `OPEN/HIGH/LOW = null` (`MREFTR`):** парсер строит валидную плоскую свечу `O=H=L=C`; все Pro-индикаторы (`atrPro`, `supertrendPro`, `donchianPro`, `bollingerSqueezePro`, `rsiPro`) корректно работают без NaN/Infinity.
- **Недоступность ISS при старте или при обновлении:** все вызовы ISS строго через `fetchWithTimeout` + `isHostCoolingDown`; ошибка изолирована по тикеру и логируется `console.warn` (0 тихих `.catch(() => {})`); `GET /api/sector/traffic-light` отвечает 200 со stale/пустым `proSignal`, не роняя вкладку «Рынок».
- **Параллельные запросы `GET /api/sector/traffic-light`:** `inFlightRefresh` в `sector-candles.ts` дедуплицирует параллельные обновления свечей; `inFlightSnapshot` в `sectorRoutes.ts` сохранён.
- **Публичный репозиторий (`AGENTS.md §7`):** никаких приватных сумм, портфельных долей в ₽ или секретов — только публичные индексы MOEX и агрегированные статусы.

---

## 4. Проверочные тесты (обязательные кейсы)

**`src/shared/__tests__/sector-rules.test.ts`:**
- в `SECTOR_WATCHLIST` присутствуют `chemicals` (`MOEXCH`) и `realestate` (`MREFTR`), отсутствует `MOEXTL`, нет дублей `key`/`moexTicker`, у каждого элемента есть непустой `SECTOR_LABELS_RU[s.key]`;
- `trafficLight({ row: { rs_6m: null, margin_streak: 0, regulatory_flag: 0 }, previousColor: "yellow", coverageDays: 42 })` → `color === "yellow"`, `provisional === true`, `reasons.join(" ")` содержит `42/180`;
- `trafficLight({ row: { rs_6m: null, margin_streak: 0, regulatory_flag: 1 }, previousColor: "yellow", coverageDays: 42 })` → `color === "red"`, `provisional === false` (регуляторный флаг по-прежнему сильнее провизорности!).

**`src/shared/__tests__/sector-signals.test.ts` (новый):**
- ренормализация 4 осей (без объёма): на синтетическом устойчивом бычьем тренде (250 баров, `volume = 0`, сильнее IMOEX) `availableAxes === 4`, `balancePct > 50` (и равен 100, если все 4 оси bullish), `verdict === "bullish"`, 0 NaN; на зеркальном медвежьем тренде `balancePct < -50`, `verdict === "bearish"`;
- supertrend: в бычьем тренде `dir === 1`, `level < lastClose`, `distPct < 0`; в медвежьем — `dir === -1`, `level > lastClose`, `distPct > 0`;
- squeeze: узкий боковик после волатильного участка даёт `squeeze.active === true`; резкое расширение диапазона — `squeeze.active === false`;
- «выдыхание»-лайт без объёма:
  - сильное ралли (+15% за 20 баров, перегрев `distAtr >= 1.8` / `RSI >= 70`) + 2–3 слабых бара с `rsiSlope < 0` → `exhaustion.active === true`, `exhaustion.reasons.length > 0`;
  - здоровый плавный рост (`rsiSlope > 0`, без перегрева) → `exhaustion.active === false`;
  - нисходящий тренд (`stDir === -1`, `close < ema20`) → `exhaustion.active === false`;
- граничные ряды: `< 20` баров → `null`; 35 баров → не `null`, `mansfieldPct === null`, 0 NaN; 250 плоских свечей (`O=H=L=C`, эмуляция TR-индекса) → валидный `SectorProSignal`, 0 NaN.

**`server/__tests__/sector-candles.test.ts` (новый):**
- парсинг стандартных OHLC-строк ISS → корректные `Candle[]`, `volume === 0`, сортировка по возрастанию `date`;
- парсинг строк с `OPEN=null`, `HIGH=null`, `LOW=null`, `CLOSE=2450.5` → `open=high=low=close=2450.5`, `volume=0`;
- отбрасывание строк с `CLOSE=null`, `CLOSE<=0`, невалидной датой; дедупликация одинаковых дат.

---

## 5. Критерии приёмки (DoD — `AGENTS.md §9`, полный)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (> 790, включая обновлённый `sector-rules.test.ts` и новые `sector-signals.test.ts`, `sector-candles.test.ts`)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] Dev-smoke (`pnpm dev`): `GET /api/sector/traffic-light` отдаёт 200 и 8 секторов (6 базовых + `chemicals`/`MOEXCH` + `realestate`/`MREFTR`), у каждого заполнены `signal` и `proSignal` (или честный `provisional: true` + `N/180` при короткой истории)
- [ ] Все новые и изменённые файлы строго `< 300` строк, все функции `< 80` строк; `src/styles/chart-workspace.css` и вкладка «График» не тронуты; 0 позиционных кортежей в `.vue` (`6ca5688`)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0; `v-html` = 0; `alert(`/`confirm(` = 0; `onXxx`-пропов = 0; новых npm-зависимостей = 0; тихих `.catch(() => {})` = 0
- [ ] Секреты и приватные суммы не затронуты (`AGENTS.md §7`); файлы закоммичены поимённо (WIP владельца `server/tv-candles.ts`, `src/app/components/chart-tickers.ts` не захвачен)
- [ ] Ручной браузерный смок (тёмная + светлая темы):
  - вкладка «Рынок» → «Светофор секторов»: отображаются все 8 секторов с русскими названиями; видны колонки Pro-сигнал, Баланс, Supertrend; у провизорных секторов пометка «предварительно» и честная причина; нет NaN/undefined и сломанной вёрстки;
  - клики по заголовкам Баланс, RS 6м, Статус сортируют таблицу (и возвращают дефолт), строки без данных остаются внизу;
  - дроверы «Обновить маржу» и «+ Событие» содержат в `<select>` оба новых сектора с русскими названиями; кнопка «Скопировать для советника» включает Pro-сводку;
  - консоль браузера чистая (0 ошибок).
- [ ] Диф минимален (`AGENTS.md §6.7`); все `shortcut:`-маркеры (если появятся) занесены в `docs/tech-debt.md` (§6.8)
- [ ] Отчёт кодера завершается фактическими замерами ISS по `MOEXCH`/`MREFTR` (число баров, наличие OHLC), таблицей `wc -l` и списком пропущенного и оставшихся рисков
