# ТЗ: рыночные индикаторы ожиданий по КС ЦБ и ликвидности (`SYN:KS_EXPECT_1Y`, `SYN:LIQ_SPREAD`)

- **Автор:** Architect & TechLead
- **Дата:** 2026-12-23
- **База аудита:** `origin/master` @ `0e4bfe8` (после `ca8e41e` + `0d3c466`)
- **Исходный запрос:** `docs/ai/spec-request-keyrate-indicators.md`
- **Связанные документы:** `docs/plan-synthetic-ratios.md`, `docs/ai/spec-synthetic-guide-ui.md`, `docs/synthetic-ratios-guide.md`
- **План поставки:** 2 атомарных коммита (**A** — чистое ядро + SSOT-гайды + тесты; **B** — UI-отображение `levelLabel` + заголовок карточки + документация).
- **Новые зависимости / БД / внешние API:** `0` npm-зависимостей, `0` миграций SQLite, `0` новых HTTP-источников, `0` записей в `chart_candles_daily` (инвариант `TD-49`).

---

## Шаг 0 (обязательно для исполнителя до правок)

1. Сверить локальный `HEAD`:
   - `git log -10 --oneline` (убедиться, что `ca8e41e`, `0d3c466`, `0e4bfe8` в истории).
   - `wc -l src/shared/synthetic-specs.ts src/shared/synthetic-series.ts src/shared/synthetic-guide.ts src/app/components/MarketRatiosCard.vue src/app/components/ChartSyntheticBadge.vue src/styles/data-workspace.css server/chart-synthetic.ts server/__tests__/chart-synthetic.test.ts`
   - `grep -rn "SYN:\|SYNTHETIC_SPECS\|toHaveLength(4)" src/ server/` — проверить, не захардкожено ли число `4` в других тестах/модулях (на `0e4bfe8` найдено единственное место: `server/__tests__/chart-synthetic.test.ts:101`).
2. **Git-гигиена:** никогда не использовать `git add -A` / `git add .` — индексировать строго свои файлы поимённо.

---

## 🏗 Архитектурный разбор & Blast Radius

### Что работает автоматически (0 правок)

Вся инфраструктура `SYN:*` уже построена декларативно от `SYNTHETIC_SPECS` и `SYNTHETIC_GUIDES`:

- `server/chart-synthetic.ts` (`151` стр.): `loadSyntheticChartSeries` и `loadMarketRatiosSnapshot` читают `SYNTHETIC_SPECS`, дедуплицируют уникальные ноги (`RU01Y`, `KEYRATE`, `RUSFAR` уже поддержаны в `server/chart-cbr.ts` и `server/chart-moex.ts`), собирают ряд на лету (`TD-49`).
- `server/chart-drawings.ts`: `isSyntheticNegativeAllowed(ticker)` динамически проверяет `allowsNegative === true` → рисунки с `price <= 0` разрешатся для обоих новых тикеров автоматически.
- `src/app/components/chart-tickers.ts`, `chart-instrument-info.ts`, `ChartToolbar.vue`, `ChartView.vue`, `ChartFloatingLegend.vue`, `useChartData.ts`, `useChartQuotes.ts`, `SyntheticGuideBody.vue`, `MarketDashboard.vue`: работают динамически через `SYNTHETIC_SPECS` / `getSyntheticSpec` / `getSyntheticGuide` / `unit === "п.п."` → **не трогать**.
- **Watch-list (`useChartDrawings.ts`, `useChartRender.ts`, `useChartData.ts`, `server/server.ts`, `chart-workspace.css`):** `0` правок.

### Затронутые файлы и бюджеты строк (`AGENTS.md` §6.1: `< 300` стр., функция `< 80` стр.)

| Коммит | Файл | Было (`0e4bfe8`) | План (макс.) | Назначение |
|---|---|---:|---:|---|
| A | `src/shared/synthetic-specs.ts` | 107 | ≤ 185 | `SyntheticLevelZone`, `+2` спеки (`SYN:KS_EXPECT_1Y`, `SYN:LIQ_SPREAD`) |
| A | `src/shared/synthetic-series.ts` | 269 | ≤ 284 | `levelLabel?: string` в `SyntheticStatsPayload` + `resolveLevelLabel` |
| A | `src/shared/synthetic-guide-rates.ts` (**NEW**) | — | ≤ 175 | Гайды `↑/↓/→` для 3 ставочных спредов (`ZCYC_10Y2Y`, `KS_EXPECT_1Y`, `LIQ_SPREAD`) |
| A | `src/shared/synthetic-guide.ts` | 219 | ≤ 180 | Сплит: 3 сырьевых/акционных гайда + слияние с `SYNTHETIC_RATE_GUIDES` |
| A | `src/shared/__tests__/synthetic-series.test.ts` | 199 | ≤ 265 | Кейсы `K12–K15` (формулы, `levelZones`, exact-join защита, `< 60` точек) |
| A | `src/shared/__tests__/synthetic-guide.test.ts` | 54 | ≤ 65 | Явная проверка наличия 6 тикеров (1-к-1 + тон уже покрывают все `SYNTHETIC_SPECS`) |
| A | `server/__tests__/chart-synthetic.test.ts` | 158 | ≤ 185 | Обновить `S4` (`4 → 6`, засев `RU01Y`/`KEYRATE`/`RUSFAR`, проверка `levelLabel`) + `S5` (`SYN:LIQ_SPREAD`) |
| B | `src/app/components/MarketRatiosCard.vue` | 194 | ≤ 210 | Заголовок, skeleton `:rows="6"`, вывод `row.levelLabel` под бейджем и в `rowTitle` |
| B | `src/app/components/ChartSyntheticBadge.vue` | 37 | ≤ 45 | Строка `Уровень: …` в `tooltipText` при наличии `levelLabel` |
| B | `src/styles/data-workspace.css` | 225 | ≤ 235 | Стиль `.market-ratio-level` (тёмная/светлая тема, перенос на `390px`) |
| B | `docs/synthetic-ratios-guide.md` | 106 | ≤ 175 | Разделы `5`, `6` + 2 строки сводной матрицы боковика |
| B | `AGENTS.md`, `README.md`, `docs/project-state.md` | — | auto | Синхронизация счётчиков через `npm run docs:sync` |

### Ключевые архитектурные решения

1. **Строгий `exact` join для `KEYRATE` (без `asOfLegs`):**
   - `KEYRATE` публикуется ЦБ на каждый рабочий день (`1 255/1 255` для `RU01Y`, `1 237/1 237` для `RUSFAR`, `missed = 0` на 5Y-базе).
   - **Почему НЕ `asOfLegs`:** в понедельник вступления новой КС в силу (шаг `±100..200 б.п.`), если `RUSFAR`/`RU01Y` уже обновились, а кеш `KEYRATE` ещё на пятнице, `asOf` породил бы ложный пик спреда на `±1..2 п.п.`. Строгий `exact` join безопасно держит последнюю согласованную дату до обновления обеих ног.
2. **Семантика режима (`5Y`-перцентиль + декларативные `п.п.`-зоны):**
   - `regime` (`extreme_low | low | normal | high | extreme_high | insufficient`) и `regimeLabel` остаются едиными 5Y-перцентильными по всей таблице `MarketRatiosCard` (полная согласованность с колонкой `Перцентиль`).
   - Опциональное поле `levelZones` в `SyntheticSpec` задаёт экономические пороги в `п.п.` и вычисляет аддитивное `levelLabel?: string` в `SyntheticStatsPayload`.
   - Для 4 существующих тикеров `levelZones` не задаётся → `levelLabel` остаётся `undefined` (0 изменений существующего контракта и тестов).
3. **Разгрузка `synthetic-guide.ts` без циклических импортов:**
   - `synthetic-guide-rates.ts` экспортирует чистый объект `SYNTHETIC_RATE_GUIDES` (`as const` без импорта из `synthetic-guide.ts`).
   - `synthetic-guide.ts` импортирует `SYNTHETIC_RATE_GUIDES` и собирает типизированный `SYNTHETIC_GUIDES: Readonly<Record<string, SyntheticGuide>>` — строгий TS проверяет структуру всех записей при сборке без цикла импортов.
4. **Anti-scope (НЕ делать в этой задаче):**
   - Не добавлять `1MRUSFAR`/`3MRUSFAR`, `ROISfix`, реальную КС (`KEYRATE − ИПЦ`), новые внешние API или таблицы SQLite.
   - Не менять `MarketDashboard.vue`, `server/chart-synthetic.ts`, `SyntheticGuideBody.vue`, `ChartFloatingLegend.vue`, файлы watch-list.
   - Не добавлять `levelZones` задним числом к `SYN:ZCYC_10Y2Y` (отдельное решение владельца, §6.7).

---

## 📋 Детальное ТЗ

### Коммит A — чистое ядро, SSOT-гайды, тесты

#### A1. `src/shared/synthetic-specs.ts`

1. Добавить интерфейс `SyntheticLevelZone`:
   - `lt?: number` — строго меньше порога (`value < lt`);
   - `lte?: number` — не больше порога (`value <= lte`);
   - если оба не заданы — завершающая зона («всё, что выше предыдущих порогов»);
   - `label: string` — короткая нейтральная диагностическая подпись (0 торговых рекомендаций).
2. Добавить в `SyntheticSpec` опциональное поле `levelZones?: readonly SyntheticLevelZone[]`.
3. Добавить в конец `SYNTHETIC_SPECS` (индексы 4 и 5, итого `6` записей) две спецификации:
   - **`SYN:KS_EXPECT_1Y`:**
     - `label`: `"Ожидание рынка по КС (1Y ОФЗ − КС)"`
     - `shortLabel`: `"Ожидание КС (1Y)"`
     - `formulaText`: `"RU01Y − KEYRATE"`
     - `legs`: `["RU01Y", "KEYRATE"]` (без `asOfLegs`!)
     - `op`: `"spread"`, `unit`: `"п.п."`, `unitHint`: `"п.п."`, `precision`: `2`, `allowsNegative`: `true`
     - `description` (> 60 символов для `chart-instrument-info.test.ts`): разница между доходностью 1-летних ОФЗ (КБД ЦБ) и ключевой ставкой ЦБ РФ; отражает закладываемую долговым рынком траекторию КС на горизонте 6–12 месяцев с учётом небольшой срочной премии.
     - `regimeNotes`:
       - `low`: `"1Y ОФЗ заметно ниже КС: рынок закладывает цикл снижения ставки ЦБ."`
       - `normal`: `"Спред 1Y ОФЗ к КС в пределах исторического диапазона (режим паузы/плато)."`
       - `high`: `"1Y ОФЗ существенно выше КС: рынок закладывает риск ужесточения ДКП."`
     - `levelZones` (порядок проверки сверху вниз, именованные константы порогов вверху модуля — `AGENTS.md` §6.4):
       - `KS_EXPECT_CUT_LT = -0.5` → `"Ожидание снижения КС"`
       - `KS_EXPECT_PAUSE_LTE = 0.8` → `"Ожидание паузы КС"`
       - иначе → `"Риск повышения КС"`
   - **`SYN:LIQ_SPREAD`:**
     - `label`: `"Спред ликвидности (RUSFAR − КС)"`
     - `shortLabel`: `"Ликвидность (RUSFAR−КС)"`
     - `formulaText`: `"RUSFAR − KEYRATE"`
     - `legs`: `["RUSFAR", "KEYRATE"]` (без `asOfLegs`!)
     - `op`: `"spread"`, `unit`: `"п.п."`, `unitHint`: `"п.п."`, `precision`: `2`, `allowsNegative`: `true`
     - `description` (> 60 символов): разница между ставкой обеспеченных overnight-денег на МосБирже (`RUSFAR`) и ключевой ставкой ЦБ РФ; показывает баланс свободной рублёвой ликвидности в банковской системе и трансмиссию решений ЦБ.
     - `regimeNotes`:
       - `low`: `"RUSFAR заметно ниже КС: выраженный профицит рублёвой ликвидности на межбанке."`
       - `normal`: `"Спред RUSFAR к КС в пределах исторического диапазона."`
       - `high`: `"RUSFAR выше КС: сжатие рублёвой ликвидности или ожидание повышения ставки."`
     - `levelZones` (именованные константы порогов вверху модуля):
       - `LIQ_SURPLUS_LT = -0.1` → `"Профицит ликвидности"`
       - `LIQ_NEUTRAL_LTE = 0.15` → `"Баланс ликвидности"`
       - иначе → `"Дефицит ликвидности"`

#### A2. `src/shared/synthetic-series.ts`

1. Реэкспортировать `type SyntheticLevelZone` из `./synthetic-specs`.
2. Добавить опциональное поле `levelLabel?: string` в `SyntheticStatsPayload`.
3. Добавить чистую функцию `resolveLevelLabel(spec, value)` (псевдокод):
   ```
   если !spec.levelZones || !Number.isFinite(value) → return undefined
   для каждой zone в spec.levelZones:
     если zone.lt !== undefined && value < zone.lt → return zone.label
     если zone.lte !== undefined && value <= zone.lte → return zone.label
     если zone.lt === undefined && zone.lte === undefined → return zone.label
   return undefined
   ```
4. В `computeSyntheticStats(spec, dailyPoints)`:
   - если `!last`: вернуть `insufficientStats` (без `levelLabel`);
   - вычислить `levelLabel = resolveLevelLabel(spec, last.close)`;
   - если `sampleCount < SYNTHETIC_MIN_STATS_POINTS`: вернуть `insufficientStats(...)` с `...(levelLabel ? { levelLabel } : {})` — абсолютный уровень в `п.п.` информативен даже при короткой истории;
   - в основном возврате добавить `...(levelLabel ? { levelLabel } : {})`.

#### A3. `src/shared/synthetic-guide-rates.ts` (**NEW**) и `src/shared/synthetic-guide.ts`

1. Перенести запись `"SYN:ZCYC_10Y2Y"` из `synthetic-guide.ts` в `synthetic-guide-rates.ts` в объект `SYNTHETIC_RATE_GUIDES` (без изменений смысла).
2. Добавить в `SYNTHETIC_RATE_GUIDES` две полные памятки строго в структуре `SyntheticGuide` (`summary > 30`, **ровно ≥ 2 именованных сценария** в каждом из `up` / `down` / `flat`, обязательный `caveat`, 0 запрещённых рекомендательных слов из regex-замка):
   - **`SYN:KS_EXPECT_1Y`:**
     - `summary`: спред `RU01Y − KEYRATE` в п.п.; отражает ожидания долгового рынка по траектории КС на 6–12 мес. с учётом срочной премии коротких ОФЗ (`~0,3–0,5 п.п.`). Уровни: `< −0,5 п.п.` — ожидание снижения, `−0,5..+0,8 п.п.` — пауза, `> +0,8 п.п.` — риск повышения.
     - `upHeading`: `"Рынок закладывает более жёсткую КС"`
       - `up[0]` («Переоценка вверх по 1Y ОФЗ»): рост `RU01Y` при неизменной `KEYRATE` — рынок закладывает цикл повышения КС или отказ от скорого снижения.
       - `up[1]` («Скепсис к смягчению ДКП»): `KEYRATE` снижена, но `RU01Y` падает медленнее — рынок оценивает смягчение как преждевременное или временное.
     - `downHeading`: `"Рынок закладывает снижение КС или факт повышения свершился"`
       - `down[0]` («Опережающее падение 1Y ОФЗ»): снижение `RU01Y` ниже `KEYRATE` — долговой рынок заранее отыгрывает цикл снижения ставки до заседаний ЦБ.
       - `down[1]` («Схлопывание спреда после шага ЦБ»): повышение `KEYRATE` догоняет уже выросшие доходности `RU01Y` — ожидание реализовано, спред сжимается к `0`.
     - `flatHeading`: `"Устойчивая пауза или синхронная траектория"`
       - `flat[0]` («Плато ДКП»): обе ноги неподвижны в коридоре `0..+0,6 п.п.` — рынок не ждёт изменений КС в ближайшие месяцы.
       - `flat[1]` («Синхронный шаг ЦБ и кривой»): `RU01Y` и `KEYRATE` движутся в одном темпе — регулятор реализует уже заложенную рынком траекторию.
     - `caveat`: короткие ОФЗ включают срочную премию `~0,3–0,5 п.п.`, поэтому слабоположительный спред (`0..+0,6 п.п.`) соответствует нейтральной паузе, а не автоматическому ожиданию повышения.
   - **`SYN:LIQ_SPREAD`:**
     - `summary`: спред `RUSFAR − KEYRATE` в п.п.; сопоставляет стоимость overnight-репо с ЦК на МосБирже с официальной КС ЦБ. Уровни: `< −0,10 п.п.` — профицит ликвидности, `−0,10..+0,15 п.п.` — нейтральный баланс, `> +0,15 п.п.` — дефицит или ожидание повышения КС.
     - `upHeading`: `"Сжатие рублёвой ликвидности или ожидание роста КС"`
       - `up[0]` («Локальный дефицит рублей»): выход спреда из минуса в плюс на налоговых выплатах, оттоке наличности или крупных аукционах ОФЗ — свободной ликвидности банков меньше спроса.
       - `up[1]` («Позиционирование перед заседанием ЦБ»): казначейства заранее поднимают стоимость короткого фондирования в ожидании повышения КС.
     - `downHeading`: `"Приток ликвидности или ожидание снижения КС"`
       - `down[0]` («Избыток средств на корсчетах»): уход спреда глубже в минус (`−0,25..−0,50 п.п.`) на бюджетных расходах и притоке свободных рублей в банковскую систему.
       - `down[1]` («Ожидание смягчения ДКП»): участники денежного рынка закладывают снижение КС на ближайшем заседании.
     - `flatHeading`: `"Стабильный межбанк или полная трансмиссия КС"`
       - `flat[0]` («Спокойный структурный коридор»): обе ноги стоят, спред стабильно держится около `−0,40..−0,10 п.п.` — сбалансированный профицит ликвидности без стресса.
       - `flat[1]` («Полная трансмиссия решения ЦБ»): `KEYRATE` делает ступеньку вверх или вниз, а `RUSFAR` в тот же день повторяет шаг, оставляя спред в привычном коридоре — канал ДКП работает без сбоев.
     - `caveat`: краткосрочные однодневные всплески в конце месяца или налоговый период (`25–28` числа) обычно носят календарный характер; о смене режима ликвидности говорит удержание спреда выше `+0,15 п.п.` в течение нескольких сессий подряд.
3. В `src/shared/synthetic-guide.ts`: импортировать `SYNTHETIC_RATE_GUIDES` из `./synthetic-guide-rates` и собрать `SYNTHETIC_GUIDES: Readonly<Record<string, SyntheticGuide>> = { ...SYNTHETIC_RATIO_GUIDES, ...SYNTHETIC_RATE_GUIDES }`.

#### A4. Тесты

1. `src/shared/__tests__/synthetic-series.test.ts`:
   - расширить `whitelist checks and negative flag`: `isSyntheticTicker` и `isSyntheticNegativeAllowed` для `SYN:KS_EXPECT_1Y` и `SYN:LIQ_SPREAD` → `true`;
   - добавить тесты `K12`–`K15` (см. раздел «🧪 Проверочные кейсы» ниже).
2. `src/shared/__tests__/synthetic-guide.test.ts`:
   - проверить, что `SYNTHETIC_SPECS` содержит `6` записей, включая `SYN:KS_EXPECT_1Y` и `SYN:LIQ_SPREAD`; существующие циклы автоматически прогонят 1-к-1 покрытие, `summary > 30`, `≥ 2` сценария на направление и regex-замок тона.
3. `server/__tests__/chart-synthetic.test.ts`:
   - `S4`: засеять также `RU01Y` (`14.46`), `KEYRATE` (`14.00`), `RUSFAR` (`13.82`); проверить `body.items` длины `6`, значения `+0.46` / `−0.18` и соответствующие `levelLabel`, при сохранении проверки missing-leg fallback для `SYN:XAU_BRENT`;
   - `S5`: добавить проверку `POST /api/chart/drawings` с `price: -0.18` для `SYN:LIQ_SPREAD` (`status === 201`).

---

### Коммит B — UI-отображение `levelLabel`, карточка «Рынок» и документация

#### B1. `src/app/components/MarketRatiosCard.vue`

1. Обновить заголовок секции: `<h3>Макро-рацио и индикаторы КС (5 лет)</h3>`.
2. Обновить скелетон: `<SkeletonBlock variant="table" :rows="6" />`.
3. В ячейке «Режим» (`<td>` после `Z-score`) под `<span class="ratio-badge">` добавить опциональную подстроку:
   - если `row.levelLabel` задан → `<span class="market-ratio-level">{{ row.levelLabel }}</span>`.
4. В `rowTitle(row)`: если `row.levelLabel` задан, добавить строку `Уровень: ${row.levelLabel}` между `meta` и `regimeNote`.

#### B2. `src/app/components/ChartSyntheticBadge.vue`

1. В `tooltipText`: если `s.levelLabel` задан, включить строку `Уровень: ${s.levelLabel}` перед `regimeNote` (сам компактный текст бейджа в плашке легенды не удлинять, чтобы не провоцировать лишний перенос на `390px`).

#### B3. `src/styles/data-workspace.css`

1. Добавить класс `.market-ratio-level`: `display: block; margin-top: 0.15rem; font-size: 0.72rem; line-height: 1.25; color: var(--color-text-muted);` (использовать только существующие CSS-переменные, работает в тёмной и светлой темах).

#### B4. Документация

1. `docs/synthetic-ratios-guide.md`: обновить вводку (`4 → 6`), добавить разделы `## 5. SYN:KS_EXPECT_1Y` и `## 6. SYN:LIQ_SPREAD` (пороги `п.п.`, сценарии `↑ / ↓ / →`, оговорка) и 2 строки в «Сводную матрицу: как читать боковик (`→`)».
2. Выполнить `npm run docs:sync` (обновит счётчики в `AGENTS.md`, `README.md`, `docs/project-state.md`) и проверить `npm run docs:check`.

---

## 🛡 Граничные случаи & Защита архитектуры

- **Слепое пятно TS 7 в `.vue`:** вся логика выбора порога (`resolveLevelLabel`) живёт в чистом `src/shared/synthetic-series.ts` под строгим `tsc`; в `.vue` только прямой рендер опциональной строки `row.levelLabel`.
- **Ложный пик на заседании ЦБ:** отсутствие `asOfLegs` у обоих тикеров гарантирует, что при рассинхроне кеша `KEYRATE` и `RUSFAR`/`RU01Y` в день изменения ставки не будет сгенерирован искусственный скачок `±1..2 п.п.`.
- **Отрицательные значения и ноль:** `allowsNegative: true` отключает логарифмический `z-score` (используется линейный), обнуляет `changePct` (в легенде работает `changeAbs` в `п.п.`), разрешает рисунки `price <= 0`, `formatChartUnitValue(-0.001, "п.п.", 2)` даёт `"0.00 п.п."` без `"−0.00"`.
- **Инвариант `TD-49`:** `server/chart-synthetic.ts` не меняется; после живого открытия обоих тикеров на «Графике» и «Рынке» проверить `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` → строго `0`.
- **Безопасность / XSS / таймауты:** никаких `v-html`/`innerHTML`, `alert()`, новых `fetch` или секретов; существующий `FETCH_TIMEOUT_MS = 15_000` + `AbortController` в `MarketRatiosCard.vue` сохраняется.
- **Проверка `chart-instrument-info.test.ts`:** длина `description` у обоих тикеров строго `> 60` символов, иначе тест упадёт.

---

## 🧪 Проверочные кейсы (Golden Cases)

1. **`K12` — `SYN:KS_EXPECT_1Y` (живые числа `22.12.2026` + границы `levelZones`):**
   - Вход: `2026-12-21` (`RU01Y = 14.40`, `KEYRATE = 14.00`), `2026-12-22` (`RU01Y = 14.46`, `KEYRATE = 14.00`).
   - Ожидаемый ряд: `close = [0.40, 0.46]`, `open = high = low = close`.
   - `formatChartUnitValue(0.46, "п.п.", 2)` → `"0.46 п.п."` (без ведущего `+`).
   - `stats.changeAbs` → `+0.06` (`toBeCloseTo(0.06, 6)`), `stats.changePct` → `null`.
   - Границы `levelLabel` (на ряде из 1 или 60 точек):
     - `−0.51` → `"Ожидание снижения КС"`
     - `−0.50` → `"Ожидание паузы КС"`
     - `+0.46` → `"Ожидание паузы КС"`
     - `+0.80` → `"Ожидание паузы КС"`
     - `+0.81` → `"Риск повышения КС"`
2. **`K13` — `SYN:LIQ_SPREAD` (живые числа `22.12.2026` + границы `levelZones`):**
   - Вход: `2026-12-22` (`RUSFAR = 13.82`, `KEYRATE = 14.00`) → `close = −0.18`.
   - `formatChartUnitValue(-0.18, "п.п.", 2)` → `"−0.18 п.п."` (типографский минус `U+2212`).
   - Границы `levelLabel`:
     - `−0.18` → `"Профицит ликвидности"`
     - `−0.11` → `"Профицит ликвидности"`
     - `−0.10` → `"Баланс ликвидности"`
     - `0.00` → `"Баланс ликвидности"`
     - `+0.15` → `"Баланс ликвидности"`
     - `+0.16` → `"Дефицит ликвидности"`
3. **`K14` — Защита `exact` join в день смены КС:**
   - Вход `SYN:LIQ_SPREAD`: `RUSFAR = [{2026-12-18: 13.82}, {2026-12-21: 15.85}]`, `KEYRATE = [{2026-12-18: 14.00}]`.
   - Ожидаемый результат: ровно `1` точка `2026-12-18` (`−0.18`); дата `2026-12-21` **отброшена**, ложный `+1.85` не формируется.
4. **`K15` — Короткая история (`< 60` точек) и пустой ряд:**
   - `30` точек `SYN:KS_EXPECT_1Y` с последней `−0.75`: `regime = "insufficient"`, `percentile = null`, `zScore = null`, `shortWindow = true`, `levelLabel = "Ожидание снижения КС"`.
   - `0` точек (`[]`): `value = null`, `regime = "insufficient"`, `levelLabel = undefined`.
   - Для существующего `SYN:XAU_BRENT`: `levelLabel = undefined`.
5. **Живой смок после коммита B:**
   - `curl -s localhost:7777/api/market/ratios` → `6` элементов, у `SYN:KS_EXPECT_1Y` и `SYN:LIQ_SPREAD` заполнены `value`, `percentile`, `zScore`, `regimeLabel`, `levelLabel`.
   - `curl -s "localhost:7777/api/chart?ticker=SYN%3AKS_EXPECT_1Y&tf=D"` и `SYN%3ALIQ_SPREAD` → `200`, `seriesKind: "line"`, `unit: "п.п."`.
   - Браузер (тёмная + светлая тема + `390px`): «Рынок» показывает 6 строк в `MarketRatiosCard` с подписью `levelLabel` в «Режиме», открывается аккордеон `?` для обоих новых тикеров, клик по строке открывает тикер на «Графике», поповер `i` рендерит `SyntheticGuideBody`, `ChartSyntheticBadge` показывает tooltip с `Уровень: …`, `0` ошибок в консоли.
   - `sqlite3 data/invest.db "SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'"` → `0`.

---

## ✅ Definition of Done (целиком из `AGENTS.md` §9)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `npm test` — все тесты зелёные; для всех новых/изменённых функций в `src/shared/*` и `server/*` добавлены кейсы
- [ ] `npm run build` succeeds → `dist/` (фронт) + `dist/server/server.js` созданы
- [ ] `npm run docs:check` — exit 0 (после `npm run docs:sync`)
- [ ] dev-smoke: `pnpm dev` / `npm run dev` поднимает `:5173` и `:7777`; `GET /` = 200, `/api/market/ratios` и `/api/chart?ticker=SYN%3AKS_EXPECT_1Y` / `SYN%3ALIQ_SPREAD` отвечают (`npm start` и прод-сервер в текущем режиме не запускаются)
- [ ] `docker build .` — **не требуется** (dev-only)
- [ ] все калькуляторы не затронуты; на «Рынке» и «Графике» проверены обе темы + `390px` (0 ошибок консоли)
- [ ] в `index.html` нет новых id; компоненты проверены ручными кейсами
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0 (нет заглушек типов)
- [ ] все изменённые и новые файлы `< 300` строк, все функции `< 80` строк (`wc -l`)
- [ ] секреты только из `.env` и только на сервере; в git, `public/` и ответах `/api` их нет
- [ ] проверены ручные кейсы «входные числа → ожидаемые суммы» (`+0.46 п.п.`, `−0.18 п.п.`, границы зон)
- [ ] диф минимален: переиспользованы существующие хелперы/типы, ничего лишнего не написано (§6.7)
- [ ] все `shortcut:`-маркеры из диффа имеют записи в `docs/tech-debt.md` (§6.8)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков (что не сделано, что не проверено, где может сломаться)

---

## Приложение: патч `docs/ai/ARCHLEAD-MEMORY.md` (для коммита `chore(memory): ...` на локальной стороне)

Обновить шапку (`## Текущее состояние (2026-12-23)`):

```markdown
- **Текущая фаза:**
  - **Индикаторы ожиданий по КС ЦБ и ликвидности (`docs/ai/spec-keyrate-indicators.md`, база `0e4bfe8`, 2 коммита `A+B`, 0 deps / 0 миграций / 0 новых API):** **ТЗ ВЫПУЩЕНО.** Расширение `SYNTHETIC_SPECS` `4 → 6` (`SYN:KS_EXPECT_1Y = RU01Y − KEYRATE`, `SYN:LIQ_SPREAD = RUSFAR − KEYRATE`, строгий `exact` join без `asOfLegs` во избежание ложного пика `±1..2 п.п.` в день смены КС), опциональные пороги `levelZones` → `levelLabel` под 5Y-бейджем в `MarketRatiosCard.vue` и tooltip `ChartSyntheticBadge.vue`, сплит `synthetic-guide.ts` (`219` стр.) → `synthetic-guide-rates.ts` без циклических импортов под бюджет `< 300`. Следующий в очереди после реализации — `docs/ai/spec-request-default-probability.md`.
  - **Синтетические макро-рацио — UI-памятки `↑ / ↓ / →` (`ca8e41e` A + `0d3c466` B, база `8eeb5b5`, 2026-12-23):** **ПРИНЯТО (0 блокеров — оба коммита прочитаны построчно из GitHub).** `synthetic-guide.ts` (`219`), `SyntheticGuideBody.vue` (`60`), `ChartFloatingLegend.vue` (`178`), `MarketRatiosCard.vue` (`194`, явный `timedOut`), `data-workspace.css` (`225`), `chart-indicators.css` (`115`), P2-ассерт в `chart-instrument-info.test.ts` + `synthetic-guide.test.ts` (`54`, 1-к-1 и regex-замок тона). Единственный неблокирующий P2-хвост: `hasMeta` в `SyntheticGuideBody.vue:21` не `computed`.
- **Синхронизация с `origin/master`:** последний сверенный `origin/master` (по GitHub): **`0e4bfe8`** (`2026-12-23`, watch-list без изменений: `useChartDrawings.ts = 299/300`, `useChartRender.ts = 282/300`, `useChartData.ts = 282/300`, `server/server.ts = 280/300`, `src/styles/chart-drawings.css = 276/300`, плюс `src/shared/synthetic-series.ts = 269/300`).
```

Добавить 2 верхние записи в `## Журнал решений`:

```markdown
- **2026-12-23 — Выпущено ТЗ «Индикаторы ожиданий по КС ЦБ и ликвидности» (`docs/ai/spec-keyrate-indicators.md`, база `0e4bfe8`, 2 коммита `A+B`).**
  `spec-synthetic-guide-ui.md` уже смержен (`ca8e41e`+`0d3c466`), поэтому `SYN:KS_EXPECT_1Y` (`RU01Y − KEYRATE`) и `SYN:LIQ_SPREAD` (`RUSFAR − KEYRATE`) оформлены отдельным 2-коммитным ТЗ до `spec-request-default-probability.md`. Закрыты 3 архитектурные ловушки до кодинга: (1) `synthetic-guide.ts` уже `219/300` → сплит 3 ставочных гайдов в `src/shared/synthetic-guide-rates.ts` без цикла импортов; (2) `KEYRATE` строго `exact` join без `asOfLegs`, чтобы не плодить ложный всплеск спреда в понедельник смены КС при отставании кеша; (3) единый 5Y-перцентильный бейдж сохранён, а экономические пороги в `п.п.` (`levelZones` → `levelLabel`) добавлены аддитивно тихой подстрокой в `MarketRatiosCard.vue` и в tooltip `ChartSyntheticBadge.vue`. Выявлен захардкоженный `toHaveLength(4)` в `server/__tests__/chart-synthetic.test.ts:101`.
- **2026-12-23 — Приняты `ca8e41e` + `0d3c466` (`docs/ai/spec-synthetic-guide-ui.md`, 0 блокеров).**
  Построчная проверка из GitHub подтвердила соблюдение бюджетов (`max 225/300`), `timedOut` в `MarketRatiosCard.vue`, 1-к-1 + regex-замок тона в `synthetic-guide.test.ts` и P2-ассерт в `chart-instrument-info.test.ts`. Оставлен 1 неблокирующий P2 (`hasMeta` в `SyntheticGuideBody.vue:21` → `computed` при будущем касании).
```
