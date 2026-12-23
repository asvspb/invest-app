# ТЗ: Уточнение математики и join синтетических рацио (as-of ЦБ, лог z-score, легенда)

> Автор ТЗ: удалённый Architect & TechLead (архитектурный разбор & blast radius по `0a511f4`).
> Сохранено в репо владельцем 23.12.2026. Формат — `docs/ai/example-spec.md`;
> при расхождении главнее `AGENTS.md`.

## 🏗 Архитектурный разбор & Blast Radius (0a511f4)

### Вердикт по 3 пунктам аудита

### 🔴 Календарь ЦБ РФ (as-of join для USDRUB.CBR) + фильтр выходных (Sat/Sun) — ПРИНЯТО с 2 критичными инвариантами

1. **Инвариант порядка фильтрации:** `isUtcWeekday` (Sat/Sun отсекаются строго по UTC
   `getUTCDay()`) применяется только к выходной торговой оси (датам ведущей ноги
   `spec.legs[0]`), но **НИКОГДА к входному ряду asOfLegs (USDRUB.CBR)!** Субботний курс ЦБ РФ —
   официальный курс на понедельник; если вырезать субботу до join, понедельник откатится на
   пятничный курс с лишним днём лага.
2. **Декларативность и maxLagDays = 14:** правило as-of задаётся явно в SyntheticSpec
   (`asOfLegs: ["USDRUB.CBR"]` только у SYN:BRENT_RUB и SYN:IMOEX_GOLD), с тем же лимитом
   `AS_OF_MAX_LAG_DAYS = 14`, что в `server/cbr-fx-history.ts:184` (`CBR_FX_MAX_LAG_DAYS = 14`).
   Это покрывает и обычные выходные (лаг 2 дн.), и новогодние каникулы ЦБ РФ (9–11 дн.), но не даёт
   молча «заморозить» протухший курс при падении фида (> 14 дн.). Рыночные ноги (xauusd, cb.f,
   IMOEX, RU10Y, RU02Y) сохраняют строгий exact join, чтобы не фабриковать фейковые бары
   в праздники Мосбиржи.

### 🟡 Логарифмический z-score z(ln X) для мультипликативных рацио (`!spec.allowsNegative`) — ПРИНЯТО

- Для SYN:XAU_BRENT, SYN:BRENT_RUB, SYN:IMOEX_GOLD (`allowsNegative: false`) z-score считается
  по `ln(close)` (двухпроходная выборочная дисперсия N − 1): строго антисимметричен к перевороту
  дроби (`z(ln(A/B)) = −z(ln(B/A))`) и инвариантен к масштабу единиц
  (`z(ln(k·X)) = z(ln X)`).
- Для аддитивного спреда SYN:ZCYC_10Y2Y (`allowsNegative: true`) остаётся линейный sample z-score.
- `percentileMidRank` и границы режимов P10/P25/P75/P90 инвариантны к ln — ничего не ломается.
- Wire-формат `SyntheticStatsPayload` не меняем (§6.7).

### 🟢 Индикаторы на «Графике» — ПРИНЯТО + найден скрытый баг в formatChartUnitValue

- **3A (ATR п.п. для `unit === "п.п." | "%"`):** в `buildLegendIndicators`
  (`src/app/components/chart-view-model.ts:85`) при `unit === "п.п." || unit === "%"` показывать
  `{ label: "ATR п.п.", value: args.atrPoint?.robustAtr ?? null }` вместо ATR % (`atrPct`).
  Исправляет одновременно и взрыв около 0.00 п.п., и null на отрицательном спреде,
  и бессмысленность относительного ATR % для процентных ставок (RU10Y, RU02Y, CBR_KEY_RATE).
- **3B (3 знака для ценовых оверлеев в легенде — скрытый баг `synthetic-series.ts:92`):**
  сейчас `formatChartUnitValue(0.224, "", 3)` игнорирует `precision = 3` и проваливается в
  `formatDecimal` (жёстко `.toFixed(2)` → `"0.22"`). Поэтому нужно:
  - починить ветку `unit === ""` в `formatChartUnitValue` (разделение целой/дробной части
    с пробелом тысяч и точным precision);
  - добавить опциональное `precision?: 2 | 3` в `LegendIndicator`, выставляя `pricePrecision`
    только для ценовых оверлеев (EMA 20, SMA 50, SMA 200, RVWAP/TWAP, ST), чтобы безразмерные
    индикаторы (RSI 14, ATR %, ATR п.п., RS, DC, BB %B, MRS) оставались с 2 знаками;
  - в `ChartFloatingLegend.vue:147` заменить `formatDecimal(item.value)` на уже импортированную
    `formatChartUnitValue(item.value, "", item.precision ?? 2)` — бонусом отрицательные
    EMA/SMA/ST/MRS на SYN:ZCYC_10Y2Y получат типографский минус `−` и защиту от `"-0.00"`.

### Скрытый Blast Radius в существующих тестах (проверено по 0a511f4)

- `src/shared/__tests__/synthetic-series.test.ts`:
  - фикстуры K2 и K3 используют дату `"2026-12-20"` — это воскресенье! С фильтром выходных они
    вернут `[]`, дату нужно перевести на будний день (`"2026-12-21"` / `"2026-12-22"`).
  - K5 проверял старый строгий join на SYN:BRENT_RUB — адаптировать под as-of (и перенести
    проверку строгого join на SYN:XAU_BRENT).
  - K7/K8 проверяли линейный z-score (+1.69 / −1.69) на SYN:XAU_BRENT — линейный z-score
    проверять на SYN:ZCYC_10Y2Y, а на SYN:XAU_BRENT добавить проверку лог-z-score
    и антисимметрии.
- `server/__tests__/chart-synthetic.test.ts`:
  - S1 (80 календарных дней) и S4 (70 календарных дней) генерируют подряд календарные дни
    с субботами/воскресеньями → после фильтра выходных останется ~57 и ~50 точек
    (< SYNTHETIC_MIN_STATS_POINTS = 60!). В `makeSeries` нужно увеличить длину до 100 календарных
    дней (или генерировать будни), чтобы оставалось ≥ 60 будних баров.

### Бюджет строк (AGENTS.md §6.1, предел < 300 строк)

| Файл | Было (0a511f4) | Ожидается | Замечание |
|---|---|---|---|
| `src/shared/synthetic-specs.ts` | 103 | ~108 | добавить `asOfLegs?: readonly string[]` |
| `src/shared/synthetic-join.ts` | новый | ~75 | вынос чистого join, чтобы synthetic-series.ts не пробил 300L |
| `src/shared/synthetic-series.ts` | 272 | ~245 | сжимается после выноса join + добавлен computeSampleZScore + фикс formatChartUnitValue |
| `src/app/components/chart-view-model.ts` | 160 | ~168 | unit + pricePrecision → ATR п.п. и precision на ценовых оверлеях |
| `src/app/components/ChartFloatingLegend.vue` | 161 | 162 | precision?: 2 \| 3 + formatChartUnitValue(item.value, "", item.precision ?? 2) |
| `src/app/components/ChartView.vue` | 261 | ~263 | передать unit и pricePrecision в buildLegendIndicators |
| Тесты (synthetic-join.test.ts, synthetic-series.test.ts, chart-synthetic.test.ts, тест chart-view-model) | — | все < 250 | ОК |

## 📋 Детальное ТЗ

### Шаг 0 (обязательно для кодера)

1. Проверить `git status` — не трогать сторонний WIP (`server/screener-iss.ts`), коммитить файлы
   поимённо (без `git add -A`).
2. Убедиться, что `src/shared/synthetic-series.ts` после изменений остаётся < 270 строк
   (вынести join в `src/shared/synthetic-join.ts`).

### 1. `src/shared/synthetic-specs.ts`

- В интерфейс `SyntheticSpec` добавить опциональное поле `asOfLegs?: readonly string[];`.
- Проставить `asOfLegs: ["USDRUB.CBR"]` у SYN:BRENT_RUB и SYN:IMOEX_GOLD.
- У SYN:XAU_BRENT и SYN:ZCYC_10Y2Y поле не задаётся (строгий exact join).

### 2. Новый модуль `src/shared/synthetic-join.ts` (чистый, без DOM/SQLite)

- Константы: `AS_OF_MAX_LAG_DAYS = 14`, `MS_PER_DAY = 86_400_000`.
- `isUtcWeekday(isoDate: string): boolean`:
  - парсит `Date.parse(\`${isoDate}T00:00:00Z\`)`, при `NaN` возвращает `false`;
  - проверяет `day !== 0 && day !== 6` через `new Date(ms).getUTCDay()`.
- `alignSyntheticLegs(spec: SyntheticSpec, legSeriesMap: Record<string, DailyCandle[] | undefined>): Array<{ date: string; values: number[] }>`:
  - подготовить набор `asOfSet = new Set(spec.asOfLegs ?? [])`;
  - для каждой ноги построить структуру поиска из конечных `Number.isFinite(point.close)`:
    дедупликация по `date` через `Map<string, number>` (последняя запись побеждает);
    если нога НЕ в asOfSet → exact (`Map<string, number>`);
    если нога В asOfSet → asOf (отсортированный по возрастанию `date` массив
    `{ date, ms, close }[]` **БЕЗ удаления суббот/воскресений** + указатель `cursor = -1`);
  - если хотя бы одна нога пуста → вернуть `[]`;
  - торговая ось `dates`: отсортированные по возрастанию уникальные даты ведущей ноги
    `spec.legs[0]`, отфильтрованные через `isUtcWeekday(date)`;
  - для каждой `date` из `dates` (`dateMs = Date.parse(\`${date}T00:00:00Z\`)`):
    собрать `values` по всем ногам в порядке `spec.legs`:
    для exact: `map.get(date)` (если `undefined` → пропуск даты);
    для asOf: сдвигать `cursor` вперёд, пока `rows[cursor + 1].date <= date`;
    если `cursor < 0` или `Math.round((dateMs - rows[cursor].ms) / MS_PER_DAY) > AS_OF_MAX_LAG_DAYS`
    → пропуск даты; иначе взять `rows[cursor].close`.
  - вернуть `{ date, values }`.

### 3. `src/shared/synthetic-series.ts`

- Заменить внутренний `buildCloseMap`/цикл join в `computeSyntheticDailySeries` на вызов
  `alignSyntheticLegs(spec, legSeriesMap)` из `./synthetic-join`, далее применять
  `evalSyntheticOp(spec.op, row.values)` (как сейчас).
- В `formatChartUnitValue(value, unit, precision = 2)`:
  - починить ветку `unit === ""` (сейчас теряет `precision = 3` из-за `formatDecimal`):
    ```
    absFormatted = Math.abs(clean).toFixed(precision)
    [intPart, fracPart] = absFormatted.split(".")
    withSep = intPart с тонким пробелом тысяч \B(?=(\d{3})+(?!\d))
    вернуть `${sign}${fracPart !== undefined ? `${withSep}.${fracPart}` : withSep}`
    ```
  - убрать неиспользуемый импорт `formatDecimal` из `./format`, если больше не используется.
- Вынести чистую функцию `computeSampleZScore(values: number[], lastValue: number, useLog: boolean): number | null`:
  - при `useLog === true`:
    если `lastValue <= SYNTHETIC_DIV_EPS` → вернуть `null`;
    преобразовать `xs = values.filter((x) => x > SYNTHETIC_DIV_EPS).map(Math.log)`;
    если `xs.length < SYNTHETIC_MIN_STATS_POINTS` → вернуть `null`;
    `target = Math.log(lastValue)`.
  - при `useLog === false`: `xs = values`, `target = lastValue`.
  - двухпроходное выборочное среднее и `std = Math.sqrt(sumSq / (xs.length - 1))`;
    если `std <= SYNTHETIC_STD_EPS` → вернуть `null`;
    вернуть `Number(((target - mean) / std).toFixed(2))`.
- В `computeSyntheticStats`: вызывать `computeSampleZScore(values, last.close, !spec.allowsNegative)`.

### 4. Легенда «Графика»: chart-view-model.ts, ChartFloatingLegend.vue, ChartView.vue

- `src/app/components/chart-view-model.ts`:
  - импортировать `type ChartUnit` из `@shared/candles-aggregate`;
  - в `LegendIndicator` добавить `precision?: 2 | 3`;
  - в `LegendArgs` добавить `unit?: ChartUnit` и `pricePrecision?: 2 | 3`;
  - в `buildLegendIndicators`:
    - `const p = args.pricePrecision ?? 2;`
    - передавать `precision: p` только для ценовых оверлеев: `args.overlays` (EMA 20, SMA 50,
      SMA 200), RVWAP/TWAP, ST ▲/▼;
    - для ATR (строка 85):
      ```
      если args.unit === "п.п." || args.unit === "%" →
        { label: "ATR п.п.", value: args.atrPoint?.robustAtr ?? null, color: overlayColorByKey("sma50") }
      иначе →
        { label: "ATR %", value: args.atrPoint?.atrPct ?? null, color: overlayColorByKey("sma50") }
      ```
    - остальные безразмерные индикаторы (V, Clean OBV, RSI 14, RS, DC, BB %B, MRS) остаются без
      precision (т.е. 2 знака).
- `src/app/components/ChartFloatingLegend.vue`:
  - добавить `precision?: 2 | 3` в локальный `export interface LegendIndicator` (или импортировать
    тип из `./chart-view-model`, чтобы не дублировать — ещё чище по §6.7);
  - на строке 147 заменить `formatDecimal(item.value)` на
    `formatChartUnitValue(item.value, "", item.precision ?? 2)`.
- `src/app/components/ChartView.vue`:
  - в `buildLegendIndicators({ ... })` (строки 131–145) передать:
    ```
    unit: unit.value,
    pricePrecision: synthetic.value?.precision ?? (unit.value === "г" ? 3 : 2).
    ```

### Не трогать в этом коммите (границы минимального диффа §6.7)

- `src/shared/indicators-pro.ts` и `src/shared/chart-signal-axes.ts` (панель «Сигналы» — вынести
  в отдельную задачу при необходимости, чтобы не менять контракт `atrPro` / `volRank` для всех
  инструментов).
- `server/chart-synthetic.ts` (подхватывает изменения автоматически через
  `computeSyntheticDailySeries`/`computeSyntheticStats`; инвариант TD-49 не затронут).
- `server/screener-iss.ts` (чужой WIP).

## 🛡 Граничные случаи & Защита архитектуры

- **Субботний курс USDRUB.CBR → понедельник:** 2026-12-12 (Сб) НЕ удаляется из asOf-ноги,
  поэтому понедельник 2026-12-14 получает курс субботы (лаг 2 дня ≤ 14), а не пятницы 2026-12-11
  и не выпадает.
- **Воскресные UTC-бары TradingView (xauusd, cb.f):** 2026-12-13 (Вс) и 2026-12-20 (Вс)
  отсекаются `isUtcWeekday` на выходной оси — в окне 5Y ~1250–1300 будних баров (5 в неделю),
  агрегация на W не закидывает воскресенье в прошлую ISO-неделю.
- **Новогодние каникулы ЦБ РФ vs мёртвый фид:** лаг 10 дней (31 дек → 10 янв) ≤ 14 → бар
  строится; лаг 15 дней > 14 → бар пропускается; дата раньше первой записи USDRUB.CBR → бар
  пропускается (нет заглядывания в будущее — строго `rateDate <= date`).
- **Лог-z-score на константе / <= 0:** константный ряд (std = 0) → zScore = null,
  percentile = 50, regime = "normal"; защита `x > SYNTHETIC_DIV_EPS` исключает
  `Math.log(0) = -Infinity` и NaN.
- **Слепая зона TS 7 (`.vue`):** затронуты ChartView.vue и ChartFloatingLegend.vue → обязательно
  проверять через `npm run build` (vite build компилирует SFC).

## 🧪 Проверочные кейсы

### Числовые кейсы (unit / integration)

| Модуль / сценарий | Вход | Ожидаемый результат |
|---|---|---|
| synthetic-join: субботний ЦБ → понедельник | cb.f: 2026-12-11 (Пт, 75), 2026-12-14 (Пн, 76); USDRUB.CBR: 2026-12-11 (99), 2026-12-12 (Сб, 100) | 2 бара: 2026-12-11 → 7425, 2026-12-14 → 7600 (взят субботний 100, а не 99) |
| synthetic-join: воскресный бар TV | xauusd и cb.f содержат 2026-12-13 (Вс) и 2026-12-14 (Пн) | в результате только 2026-12-14, воскресенье отсечено |
| synthetic-join: лимит лага 14 дн. | USDRUB.CBR на 2025-12-31 (100); cb.f на 2026-01-09 (лаг 9 дн.), 2026-01-14 (лаг 14 дн.), 2026-01-15 (лаг 15 дн.) | 2026-01-09 и 2026-01-14 присутствуют; 2026-01-15 пропущен |
| synthetic-join: нет look-ahead | cb.f на 2026-01-05, первый USDRUB.CBR на 2026-01-06 | 2026-01-05 пропущен ([]) |
| synthetic-series: лог-z антисимметрия | 60 точек X = [1..60] (SYN:XAU_BRENT) и обратный ряд Y = 1 / X | z(X) === −z(Y) (до 0.01), z(10 * X) === z(X) |
| synthetic-series: лог-z vs линейный z | ряд 1..60 на SYN:ZCYC_10Y2Y (allowsNegative: true) | zScore = 1.69 (линейный); на SYN:XAU_BRENT — z(ln 60) (~+1.37, строго ≠ 1.69) |
| formatChartUnitValue | (0.224, "", 3), (1234.567, "", 3), (−3.55, "", 2), (−0.0004, "", 2) | "0.224", "1 234.567", "−3.55", "0.00" |
| buildLegendIndicators: ATR и точность | unit: "п.п.", atrPoint: { robustAtr: 0.14, atrPct: null } | элемент { label: "ATR п.п.", value: 0.14 } (не "ATR %") |
| buildLegendIndicators: точность оверлеев | unit: "г", pricePrecision: 3, EMA 20 = 0.224, RSI 14 = 54.12, ATR % = 2.15 | у EMA 20 precision: 3; у RSI 14 и ATR % precision отсутствует (рендер в 2 знака) |

### Пост-проверка на боевой data/invest.db (смок в браузере / curl)

1. `GET /api/chart?ticker=SYN:BRENT_RUB&tf=D` — понедельники 2026-12-14 и 2026-12-21 присутствуют;
   ни одной субботы/воскресенья в points; sampleCount за 5Y ~1250–1300 (а не ~1538).
2. `GET /api/market/ratios` — у SYN:XAU_BRENT и SYN:IMOEX_GOLD лог-z согласован с перцентилями;
   у SYN:ZCYC_10Y2Y линейный z не изменился.
3. Вкладка «График»:
   - SYN:ZCYC_10Y2Y → в легенде ATR п.п. (адекватное число, без сотен % у нуля и без `—` в
     минусе), отрицательные EMA 20 / SMA 50 с типографским `−`.
   - SYN:IMOEX_GOLD → EMA 20 / SMA 50 / SMA 200 в легенде с 3 знаками (0.224), RSI 14 и ATR % —
     с 2 знаками.
   - IMOEX → без регрессий (ATR %, 2 знака, прежние значения).

## ✅ Definition of Done (AGENTS.md §9)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (включая новый `synthetic-join.test.ts`, обновлённые
      `synthetic-series.test.ts` и `chart-synthetic.test.ts`, и тест `buildLegendIndicators`)
- [ ] `npm run build` — exit 0 (dist/ + dist/server/server.js, проверка .vue SFC)
- [ ] `wc -l` всех новых/изменённых файлов < 300, каждая функция < 80 строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] TD-49 подтверждён: `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` → 0
- [ ] `npm run docs:check` (при изменении числа тест-файлов — `npm run docs:sync`)
- [ ] `git status`: `server/screener-iss.ts` не затронут; реплика кодера завершается списком
      непроверенного и оставшихся рисков

## За скобками / оставшиеся риски

- **Панель «Сигналы»** (`src/shared/chart-signal-axes.ts` + `src/shared/indicators-pro.ts:155`):
  volRank по-прежнему ранжируется по atrPct, а trendAxis/volatilityAxis делят на sma200v и выводят
  ATR %. На SYN:ZCYC_10Y2Y это останется неточным в открытой панели «Сигналы» — вынесено за скобки
  текущего диффа (§6.7); если панель «Сигналы» используется на спредах/ставках, заведём отдельный
  мини-фикс.
- **Редкие рабочие субботы Мосбиржи** (переносы праздников РФ, ~1–2 дня/год): `isUtcWeekday` их
  отсекает — приемлемый компромисс ради полной очистки ~985 воскресных баров TradingView
  и корректных ISO-недель на W.
- `docs/ai/ARCHLEAD-MEMORY.md` обновить после ревью и приёмки обоих коммитов
  (`7aa2928..0a511f4` + этого refinement).
