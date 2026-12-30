# ТЗ: Этап R1 — Point-in-Time витрина 10 якорных факторов RMLI, таргеты избыточной доходности и Purged Walk-Forward харнесс

- **Статус:** Проект ТЗ (готов к запуску кодера после подтверждения владельцем вопросов `В2`, `В3`, `В4`, `В5` из `docs/plan-rmli.md` §6; дефолты ТЗ соответствуют рекомендованным вариантам `2а / 3а / 4а / 5а`)
- **Роль-автор:** Principal Architect & TechLead *(локальный архитектурный прогон по запросу владельца)*
- **Дата:** 2026-12-30
- **Базовый коммит (`origin/master`):** `d3214a4`
- **Связанные документы:** `AGENTS.md`, `docs/plan-rmli.md`, `docs/data-sources.md`, `docs/roadmap-macro-intermarket.md`, `docs/tech-debt.md`
- **Декомпозиция:** 2 атомарных коммита (`R1A` — чистое математическое и статистическое ядро + тесты; `R1B` — SQLite Point-in-Time таблица `macro_vintage_obs`, серверный сборщик витрины, REST API, исследовательский CLI-раннер + тесты и `docs:sync`)
- **Жёсткие инварианты:** `0` новых npm-зависимостей, `0` новых автоматических внешних HTTP-скрейперов в рантайме, `TD-49` (`0` записей расчётных/синтетических рядов в `chart_candles_daily` / `chart_feed_meta`), **строго `0` look-ahead bias**, каждый новый/изменённый файл **`< 300` строк**, каждая функция **`< 80` строк**, `0` `as any` / `@ts-ignore` / `alert()` / `v-html` / тихих `.catch(() => {})`, нейтральный статистический тон (`0` торговых глаголов — проверяется regex-замком), **`0` касаний watch-list** (`server/server.ts`, `ChartView.vue`, `useChartRender.ts`, `useChartDrawings.ts`).

---

## 0. Шаг 0 кодера (обязательно ДО написания кода)

1. Сверить `git log -5 --oneline` и `git status --short` (чужой локальный WIP не затрагивать; `git add -A` и `git add .` запрещены — индексировать строго свои файлы поимённо).
2. Проверить последний занятый номер техдолга: `grep -oE "TD-[0-9]+" docs/tech-debt.md | sort -t- -k2 -n | tail -5` (на срезе `d3214a4` занят `TD-72`, для новых осознанных упрощений брать первый свободный `TD-73+`).
3. Проверить фактический размер затрагиваемых файлов (`wc -l server/db.ts server/chart-synthetic.ts`): на срезе `d3214a4` — `server/db.ts` (`89`), `server/chart-synthetic.ts` (`159`).

---

## 1. 🏗 Архитектурный разбор & Blast Radius

**Задача Этапа R1:** создать строго каузальный (Point-in-Time, 0 утечек из будущего) фундамент данных и статистической проверки гипотез RMLI для **10 якорных факторов** и **6 целевых рынков** (+ диагностическая пара ротации `Экспорт / Внутренний спрос`) на горизонтах `21`, `63` и `126` торговых дней, не раздувая существующие модули и переиспользуя уже загруженные в SQLite ряды `market_history_daily`, `chart_candles_daily`, `ruonia_daily` и `cbr_fx_history_daily`.

| Коммит | Путь файла | Было (`d3214a4`) | Бюджет (макс.) | Назначение |
|---|---|---:|---:|---|
| **R1A** | `src/shared/rmli-types.ts` (**NEW**) | — | `≤ 185` | Контракты рынков, горизонтов, 10 якорных факторов, Point-in-Time винтажей, структурных режимов РФ и отчёта скрининга |
| **R1A** | `src/shared/rmli-transforms.ts` (**NEW**) | — | `≤ 220` | Строгий Point-in-Time `as-of` join по `availableAt` с `maxValidAgeDays` (`0` искусственного заполнения), стационарные трансформации $I(0)$ и каузальный робастный `MAD Z-score` |
| **R1A** | `src/shared/rmli-targets.ts` (**NEW**) | — | `≤ 210` | Форвардные лог-избыточные доходности $y_{t,h}^{(m)}$ по 6 рынкам (+ `export_vs_domestic`), учёт лага ЦБ `+1` раб. день, наивные бенчмарки (`Zero Excess`, `Trailing Carry`) |
| **R1A** | `src/shared/rmli-stats.ts` (**NEW**) | — | `≤ 265` | Корреляции Пирсона и Спирмена (`Rank IC`), дисперсия `HAC Newey–West` ($L=h$), эффективная выборка $N_{\text{eff}}$, стационарный блочный бутстрэп ($B=h$), `BH/BY-FDR` и генератор `Purged Walk-Forward` |
| **R1A** | `src/shared/__tests__/rmli-core.test.ts` (**NEW**) | — | `≤ 280` | Golden-кейсы `RM-T1..RM-T7` + regex-замок нейтрального тона |
| **R1B** | `server/rmli-schema.ts` (**NEW**) | — | `≤ 80` | DDL Point-in-Time таблицы `macro_vintage_obs` и CRUD-хелперы чтения/записи винтажей с поддержкой `revision_seq` |
| **R1B** | `server/db.ts` | `89` | `≤ 93` | Подключение `applyRmliSchema(db)` при инициализации БД (`+2` строки) |
| **R1B** | `server/rmli-dataset.ts` (**NEW**) | — | `≤ 250` | Локальная сборка матрицы 10 якорных факторов и таргетов из SQLite (`0` синхронных HTTP-запросов, `TD-49 = 0`), диагностика полноты по 5 режимам РФ |
| **R1B** | `server/rmli-routes.ts` (**NEW**) | — | `≤ 165` | `GET /api/rmli/dataset-status` и защищённый `POST /api/rmli/vintage` (`requireWriteAccess`) |
| **R1B** | `server/chart-synthetic.ts` | `159` | `≤ 163` | Регистрация `registerRmliRoutes(app, db)` внутри `registerMarketRatiosRoute` (`server/server.ts` **`+0` строк!**) |
| **R1B** | `scripts/rmli-research-report.ts` (**NEW**) | — | `≤ 210` | Воспроизводимый CLI-скрипт прогона статистического скрининга 10 факторов на локальной `data/invest.db` (таблица `Rank IC / HAC t / N_eff / Block-p / BY-FDR q`) |
| **R1B** | `server/__tests__/rmli-routes.test.ts` (**NEW**) | — | `≤ 210` | Интеграционные тесты `RM-T8..RM-T10` на `:memory:` SQLite (Point-in-Time ревизии, `401/403` write-gate, `TD-49 = 0`) |
| **R1B** | `docs/tech-debt.md` | `667` | `+12` | Запись осознанного упрощения `TD-73` (прокси кредитного спреда через лог-отношение TR-индексов до подключения ежедневного ряда `YIELD` индексов) |
| **R1B** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | Автообновление счётчиков таблиц/маршрутов/тестов через `pnpm docs:sync` |

**Сущностей в задаче:** 9 новых компактных модулей + 2 микро-врезки по 2 строки (`server/db.ts`, `server/chart-synthetic.ts`), `0` изменений UI на Этапе R1.

---

## 2. 📋 Детальное ТЗ — Коммит R1A (Чистое математическое ядро)

**Сообщение коммита:** `feat(rmli): R1A point-in-time transforms, excess-return targets and purged HAC/FDR stats core`

### 2.1. `src/shared/rmli-types.ts` (NEW, `≤ 185` строк)

1. Зафиксировать идентификаторы и константы:
   - `RMLI_HORIZONS = [21, 63, 126] as const` (`RmliHorizonDays`: 1М, 3М, 6М).
   - `RMLI_MARKETS = ["imoex_tr", "ofz_tr", "cny_rub", "xau_rub", "corp_credit", "money_market"] as const` (`RmliMarketId`) + опциональный диагностический таргет ротации `"export_vs_domestic"`.
   - `RMLI_CORE10_IDS = ["ofz_10y", "ofz_slope_10y2y", "rate_expect_1y", "ruonia_spread", "infl_expect", "cny_rub_mom", "fx_exporter_sales", "urals_rub", "m2x_yoy", "corp_gspread"] as const` (`RmliCoreFactorId`).
   - Структурные режимы РФ (`RmliRegimePeriodId`):
     - `"pre_covid_2016_2019"` (`2016-01-01..2019-12-31`),
     - `"covid_liquidity_2020_2021"` (`2020-01-01..2021-12-31`),
     - `"sanctions_break_2022"` (`2022-01-01..2022-12-31`, включая цензурируемое окно закрытия торгов `CENSORED_BREAK_START = "2022-02-21"`, `CENSORED_BREAK_END = "2022-05-31"`),
     - `"adaptation_2023_2024"` (`2023-01-01..2024-12-31`),
     - `"high_rates_2025_2026"` (`2025-01-01..2026-12-31`),
     - сводный срез валидации `"post_2022"` (`>= 2023-01-01`).
   - `RMLI_DISCLAIMER_RU`: строго нейтральная статистическая формулировка без инвестиционных рекомендаций и торговых глаголов (`покупать`, `продавать`, `шортить`, `входить`, `фиксировать`).
2. Описать контракты:
   - `VintageObservation`: `{ seriesId: string; obsDate: string; pubDate: string; availableAt: string; revisionSeq: number; value: number; source: string }`.
   - `RmliTransformKind`: `"level" | "diff_21d" | "diff_63d" | "log_ret_21d" | "log_ret_63d"`.
   - `RmliFactorSpec`: `{ id: RmliCoreFactorId; block: "A" | "B" | "C" | "D" | "E" | "F"; labelRu: string; polarity: 1 | -1; maxValidAgeDays: number; transforms: readonly RmliTransformKind[]; frequency: "daily" | "weekly" | "monthly" }` + декларативный реестр `RMLI_CORE10_SPECS`.
   - `PurgedFold`: `{ foldIndex: number; trainIndices: number[]; testIndices: number[]; purgedCount: number; embargoedCount: number }`.
   - `FactorScreenRow`: `{ factorId: string; transform: RmliTransformKind; market: RmliMarketId; horizonDays: RmliHorizonDays; regime: "full" | "post_2022"; sampleN: number; effectiveN: number; pearsonR: number | null; spearmanIc: number | null; hacTStat: number | null; hacPValue: number | null; blockPermPValue: number | null; bhFdrQ: number | null; byFdrQ: number | null; passesFdr10: boolean }`.

### 2.2. `src/shared/rmli-transforms.ts` (NEW, `≤ 220` строк)

1. **Point-in-Time проекция винтажей (`projectVintageAsOf`):**
   - Вход: массив `VintageObservation[]` одного ряда, мастер-ось торговых дат `axisDates: readonly string[]` (`YYYY-MM-DD`, по возрастанию), `maxValidAgeDays: number`, режим отсечки `cutoffMode: "close_same_day" | "strictly_prior_day"`.
   - Псевдокод:
     - для каждой торговой даты `d` определить момент закрытия `cutoffIso`: если `"strictly_prior_day"` (ряды ЦБ РФ и внешние сырьевые котировки), то рассматриваются только записи с `availableAt.slice(0, 10) < d`; если `"close_same_day"` (биржевые индексы закрытия MOEX или вечерние релизы с явным ISO-временем до `18:50 MSK`), то `availableAt <= d + "T18:50:00+03:00"` (или `availableAt.slice(0, 10) <= d` для чисто дневных MOEX-рядов);
     - среди всех доступных на момент `cutoffIso` наблюдений выбрать запись с **максимальным `obsDate`**, а при совпадающем `obsDate` — с **максимальным `revisionSeq`** (последняя опубликованная к моменту `d` ревизия, более поздние ревизии с `availableAt > cutoffIso` невидимы!);
     - вычислить возраст наблюдения `ageDays = calendarDays(d, chosen.availableAt.slice(0, 10))` (или от `obsDate` для дневных рядов); если `ageDays > maxValidAgeDays` → вернуть `null` (**Требование №1: никакого бесконечного forward-fill протухших данных**).
2. **Стационарные пред-трансформации (`applyStationaryTransform`):**
   - По выровненному ряду `values: ReadonlyArray<number | null>` на оси `axisDates`:
     - `"level"` → `values[t]`;
     - `"diff_21d"` / `"diff_63d"` → если `values[t]` и `values[t - k]` оба конечны, `values[t] - values[t - k]`, иначе `null`;
     - `"log_ret_21d"` / `"log_ret_63d"` → если оба конечны и `> 0`, `Math.log(values[t] / values[t - k])`, иначе `null`.
   - Если дата `axisDates[t]` попадает в цензурируемое окно структурного разлома (`2022-02-21..2022-05-31`) при флаге `censorBreak2022 = true` → признак на этих датах маскируется в `null`, чтобы экстремальный технический простой биржи не искажал обучение.
3. **Каузальная робастная нормализация (`computeCausalRobustZ`):**
   - Константы: `ROBUST_Z_WINDOW = 504`, `ROBUST_Z_MIN_OBS = 126`, `MAD_NORMAL_SCALE = 1.4826`, `ROBUST_Z_CLIP = 3.5`, `MAD_EPS = 1e-9`.
   - Для каждого индекса `t`: собрать непустые значения `values[s]` строго на прошлом/текущем окне `max(0, t - window + 1) <= s <= t`; если число валидных точек `< minObs` или `values[t] === null` → `null`.
   - Вычислить медиану `med` и `mad = median(|x - med|)`; если `mad <= MAD_EPS` (ступенчатый ряд на плато, например `KEYRATE` без изменений полгода), fallback-масштаб `iqrScale = (Q75 - Q25) / 1.349`, а если и он `<= MAD_EPS` → вернуть `0` (отклонения от плато нет, деление на ноль исключено).
   - Вернуть `clip((values[t] - med) / (1.4826 * mad), -3.5, +3.5)`.

### 2.3. `src/shared/rmli-targets.ts` (NEW, `≤ 210` строк)

1. **Форвардные лог-избыточные доходности (`computeForwardExcessTargets`):**
   - На мастер-оси `axisDates` для каждого горизонта `h ∈ {21, 63, 126}` в точке `t` (при `t + h < axisDates.length`):
     - `cashLogRet = ln(cashTr[t + h] / cashTr[t])` (где `cashTr` — `RUSFARIND`, а на раннем участке до `2018-01-09` — синтетический индекс капитализации `ruonia_daily` с шагом `1 + ratePct / 100 * dtDays / 365`);
     - `imoex_tr`: `ln(mcftr[t + h] / mcftr[t]) - cashLogRet`;
     - `ofz_tr`: `ln(ofzTr[t + h] / ofzTr[t]) - cashLogRet` (поддержать `RGBITR` с прозрачным fallback на `RUGBITR3Y` и явным полем `proxyUsed: "RGBITR" | "RUGBITR3Y"`);
     - `cny_rub`: `ln(cnyRub[t + h] / cnyRub[t]) + cnyCarryLogRet - cashLogRet` (при `cnyCarrySeries` — накопленная `RUSFARCNY`, при отсутствии — `0` с флагом `carryIncluded: false`);
     - `xau_rub`: `ln(goldRub[t + h] / goldRub[t]) - cashLogRet` (для `cbr:gold` обязательно применить сдвиг публикации `+1` торговый день через логику `alignCbrToMarketDates`: ценой золота, известной на закрытии `t`, считается публикация ЦБ на `t` или строго предшествующая для сигналов, а для реализуемой доходности лота $[t, t+h]$ — пара согласованных дат без заглядывания в завтрашний фиксинг!);
     - `corp_credit`: **чистый кредитный excess return** `ln(corpTr[t + h] / corpTr[t]) - ln(ofz3yTr[t + h] / ofz3yTr[t])`;
     - `money_market`: сюрприз ставки `cashLogRet - (h / 252) * ln(1 + spotMoneyRatePct[t] / 100)`;
     - диагностическая пара `export_vs_domestic`: `ln(exportDomestic[t + h] / exportDomestic[t])`.
   - Для `t >= axisDates.length - h` таргет строго равен `null` (будущее ещё не наступило).
2. **Базовые наивные ориентиры (`computeBaselinePredictions`):**
   - `zeroExcess`: константа `0` (эквивалент «держать 100% в ФДМ `RUSFARIND`» — главный экономический бенчмарк §4.4);
   - `historicalMean`: каузальное среднее `y` строго по завершённым к дате `t` окнам `s <= t - h`;
   - `trailingMomentum`: прошлый реализованный `y` за предыдущие `h` дней (`[t - h, t]`) с коэффициентом сжатия.

### 2.4. `src/shared/rmli-stats.ts` (NEW, `≤ 265` строк)

1. **Корреляции и HAC Newey–West (`computeHacRegressionStat`):**
   - Отфильтровать пары `(x_k, y_k)` без `null`. Если `n < 30` → вернуть `null`-метрики.
   - Вычислить линейную корреляцию Пирсона `pearsonR` и ранговую корреляцию Спирмена `spearmanIc` (со средними рангами при совпадениях `ties`).
   - Оценить наклон OLS $\hat{\beta}$ центрированного `y` на центрированный `x` и ряд произведений остатков $u_k = (x_k - \bar{x}) \hat{e}_k$, где $\hat{e}_k = (y_k - \bar{y}) - \hat{\beta}(x_k - \bar{x})$.
   - Оценка дисперсии Newey–West с барлеттовскими весами при ширине лага $L = \min(h, \lfloor n / 3 \rfloor)$:
     $$\hat{S}_{NW} = \sum_{k=1}^n u_k^2 + 2 \sum_{\ell=1}^{L} \left(1 - \frac{\ell}{L + 1}\right) \sum_{k=\ell+1}^n u_k u_{k-\ell}, \qquad \operatorname{SE}_{HAC}(\hat{\beta}) = \frac{\sqrt{\max(\hat{S}_{NW}, 10^{-18})}}{\sum_{k=1}^n (x_k - \bar{x})^2}$$
   - Вычислить эффективный размер выборки Бретертона:
     $$N_{\text{eff}} = \operatorname{ clamp }\!\left(\frac{n}{1 + 2\sum_{\ell=1}^{L}(1 - \ell/n)\max(0,\, \hat{\rho}_x(\ell)\hat{\rho}_y(\ell))},\; 4,\; n\right)$$
   - Двустороннее `hacPValue` считать по нормальному приближению / t-аппроксимации со степенями свободы $\nu = \max(3, N_{\text{eff}} - 2)$ (чистая регуляризованная неполная бета-функция или точная аппроксимация Корниша–Фишера без внешних пакетов).
2. **Стационарный блочный пермутационный тест (`stationaryBlockPermutationPValue`):**
   - Детерминированный PRNG `mulberry32(seed)` (никакого `Math.random()`, 100% воспроизводимость тестов!).
   - Число пермутаций `B_perm` (дефолт `400` в скрининге, настраивается): на каждой итерации генерируется блочно-переставленный ряд `y*` по схеме Политиса–Романо (с вероятностью $1 / h$ начинается новый случайный индекс старта, с вероятностью $1 - 1 / h$ продолжается следующий элемент по кольцу), считается $|\text{IC}(x, y^*)|$; возвращается $(1 + \#\{|\text{IC}^*| \ge |\text{IC}_{\text{obs}}|\}) / (B_{\text{perm}} + 1)$.
3. **Поправки множественного тестирования (`applyBhFdr` и `applyByFdr`):**
   - Для семейства из $M$ валидных $p$-значений отсортировать по возрастанию $p_{(1)} \le \dots \le p_{(M)}$:
     - Benjamini–Hochberg: $q_{(k)}^{BH} = \min_{m \ge k} \min\!\left(1,\, \frac{M}{m} p_{(m)}\right)$;
     - Benjamini–Yekutieli (устойчива к произвольной зависимости лагов/рынков): $q_{(k)}^{BY} = \min_{m \ge k} \min\!\left(1,\, \frac{M \cdot H_M}{m} p_{(m)}\right)$, где $H_M = \sum_{j=1}^M \frac{1}{j}$.
4. **Генератор фолдов без утечки перекрытия (`buildPurgedWalkForwardSplits`):**
   - Вход: `{ totalObs, horizonDays, minTrainObs, stepObs, embargoObs = 5, mode: "expanding" | "rolling" }`.
   - Для каждого тестового окна `[testStart, testEnd)`:
     - все обучающие индексы `s` перед тестом обязаны удовлетворять **`s + horizonDays <= testStart`** (`purgedCount` фиксирует число отрезанных пограничных точек `[testStart - horizonDays, testStart)`);
     - если в будущем добавляется K-fold режим с обучающими точками справа от теста, отрезать `s < testEnd + horizonDays + embargoObs`; в каузальном walk-forward обучающие точки справа от `testStart` отсутствуют всегда (`train < testStart - horizonDays`).

---

## 3. 📋 Детальное ТЗ — Коммит R1B (SQLite витрина винтажей, API, CLI-раннер)

**Сообщение коммита:** `feat(rmli): R1B macro_vintage_obs schema, dataset assembler, status/vintage API and research CLI`

### 3.1. `server/rmli-schema.ts` (NEW, `≤ 80` строк) + `server/db.ts` (`+2` строки)

1. В `server/rmli-schema.ts` объявить `applyRmliSchema(db)` с таблицей:
   - `CREATE TABLE IF NOT EXISTS macro_vintage_obs (series_id TEXT NOT NULL, obs_date TEXT NOT NULL, pub_date TEXT NOT NULL, available_at TEXT NOT NULL, revision_seq INTEGER NOT NULL DEFAULT 0, value REAL NOT NULL, source TEXT NOT NULL, PRIMARY KEY (series_id, obs_date, revision_seq))`
   - индекс `CREATE INDEX IF NOT EXISTS idx_macro_vintage_avail ON macro_vintage_obs (series_id, available_at)`.
   - Чистые функции доступа к БД: `upsertVintageBatch(db, rows)` (в транзакции `INSERT OR REPLACE`), `readVintageSeries(db, seriesId)`, `listVintageCoverage(db)`.
2. Валидация при записи: `obs_date` и `pub_date` — `YYYY-MM-DD`, `available_at` — валидный ISO (`YYYY-MM-DD` или полный ISO-timestamp), **`available_at.slice(0, 10) >= obs_date`** (запрет записи макро-факта с датой публикации раньше самого отчётного периода!), `Number.isFinite(value)`, `revision_seq` — целое `>= 0`, `series_id` — только из разрешённого белого списка `ALLOWED_VINTAGE_SERIES_IDS`.
3. В `server/db.ts` вызвать `applyRmliSchema(db)` рядом с `ensureCbrFxHistorySchema(db)`.

### 3.2. `server/rmli-dataset.ts` (NEW, `≤ 250` строк)

1. Сборка данных **строго из локального SQLite** (`0` сетевых вызовов в момент чтения, мгновенный детерминированный ответ, `0` записей в `chart_candles_daily` — `TD-49`):
   - мастер-ось торговых дней: даты `MCFTR` / `IMOEX` из `market_history_daily` / `chart_candles_daily`;
   - существующие ежедневные ряды: `RU01Y`, `RU02Y`, `RU05Y`, `RU10Y`, `KEYRATE`, `RUSFAR`, `CNYRUB.CETS`, `cb.f`, `USDRUB.CBR`, секторы `MOEXOG..MOEXCN` (из `chart_candles_daily`), `RUSFARIND`, `RUGBITR3Y`, `RUCBTRAA3YNS`, `MCFTR`, `cbr:gold` (из `market_history_daily`), `RGBITR` (из `chart_candles_daily`, при пустом — прозрачный fallback `RUGBITR3Y`), `ruonia_daily`, `cbr_fx_history_daily` (`CNY`);
   - винтажные ряды из `macro_vintage_obs`: `m2x_yoy`, `infl_exp_pop`, `fx_exporter_sales`, `urals_usd` (+ опционально `breakeven_5y` и `corp_gspread_pp`, если накоплены).
2. Правила гигиены `as-of` при сборке 10 якорных факторов:
   - все ряды ЦБ РФ (`KEYRATE`, `RU01Y..RU10Y`, `ruonia_daily`, `USDRUB.CBR`, `cbr_fx:CNY`, `cbr:gold`) и внешняя нефть `cb.f` соединяются с торговой осью MOEX строго в режиме **`"strictly_prior_day"`** (`obsDate < tradeDate`), исключая внутридневное заглядывание в вечерний фиксинг;
   - винтажные месячные ряды `macro_vintage_obs` соединяются через `projectVintageAsOf` по полю `available_at` с `maxValidAgeDays` из `RMLI_CORE10_SPECS` (нет свежей публикации → `null`, фактор временно исключается без подстановки нулей или средних);
   - для фактора `#10 corp_gspread`: если в `macro_vintage_obs` пока нет прямого ряда `YIELD`-спреда, строить ежедневный каузальный прокси из относительного индекса полной доходности `ln(RUCBTRAA3YNS / RUGBITR3Y)` с маркером `// shortcut: TD-73 → docs/tech-debt.md` и явной записью `TD-73` в `docs/tech-debt.md`.
3. Функция `buildRmliDatasetStatus(db)`: возвращает срез `asOf`, число торговых дней по каждому из 5 исторических режимов РФ, по каждому из 10 факторов и 6 рынков — `available: boolean`, `firstDate`, `lastDate`, `obsCount`, `missingPctPost2022`, `sourceNote`.

### 3.3. `server/rmli-routes.ts` (NEW, `≤ 165` строк) + `server/chart-synthetic.ts` (`+2` строки)

1. Маршруты в `registerRmliRoutes(app, db)`:
   - `GET /api/rmli/dataset-status` — открытый read-only маршрут (`Cache-Control: no-store`), возвращает `buildRmliDatasetStatus(db)` + `disclaimer: RMLI_DISCLAIMER_RU`; при ошибке чтения БД возвращает `500` с безопасным `{ error: "rmli_dataset_error" }` и логированием контекста в `console.error`.
   - `POST /api/rmli/vintage` — **первым middleware обязательно стоит `requireWriteAccess`** (`401`/`403` без валидного `DATA_TOKEN`/сессии или вне loopback). Принимает `{ items: VintageObservation[] }` (лимит батча `MAX_VINTAGE_BATCH = 2000`), валидирует каждую запись (при любой ошибке схемы — `400` с индексом и причиной, без частичной записи), сохраняет транзакцией `upsertVintageBatch` и возвращает `201 { upserted: items.length }`.
2. Вызвать `registerRmliRoutes(app, db)` из `registerMarketRatiosRoute` в `server/chart-synthetic.ts` (`server/server.ts` не трогать!).

### 3.4. `scripts/rmli-research-report.ts` (NEW, `≤ 210` строк)

1. Запускается командой `npx tsx scripts/rmli-research-report.ts` (read-only открытие `data/invest.db`, при отсутствии файла БД — понятное сообщение и `exit 0` без падения).
2. Прогоняет скрининг 10 якорных факторов × стационарные трансформации × 6 рынков × 3 горизонта (`21, 63, 126`) отдельно на срезах `"full"` и `"post_2022"`.
3. Печатает сводную markdown-таблицу: число доступных факторов, `N`, `N_eff`, `Spearman Rank IC`, `HAC t-stat`, `Block-Perm p`, `BY-FDR q`, флаг прохождения `q <= 0.10`, а также базовую OOS-ошибку (`MAE`) наивного прогноза `Zero Excess (100% RUSFARIND)` по `Purged Walk-Forward`.

---

## 4. 🛡 Граничные случаи & Защита архитектуры

- **0 Look-Ahead Bias на ревизиях макростатистики:** если отчёт за октябрь (`obs_date = "2026-10-31"`) впервые опубликован `available_at = "2026-11-29"` со значением `9.8`, а затем пересмотрен `available_at = "2026-12-28"` (`revision_seq = 1`) до `9.6`, то на любую торговую дату `2026-11-30..2026-12-27` модель обязана видеть `9.8`, до `2026-11-29` — видеть сентябрьский выпуск, и только с `2026-12-28` — видеть ревизию `9.6`.
- **Граница Purged Walk-Forward:** на горизонте `h = 126` последние `126` точек перед началом `testStart` имеют `y_{s,126}`, зависящий от цен внутри тестового окна. Генератор `buildPurgedWalkForwardSplits` обязан гарантировать `trainIdx + h <= testStart` для **каждого** индекса `trainIdx`.
- **Плато ступенчатых рядов (`MAD = 0`):** при неизменной ключевой ставке более полугода `MAD` приращений равен `0`; `computeCausalRobustZ` обязан корректно деградировать через `IQR` → `0` без `NaN` и `±Infinity`.
- **Частичное отсутствие винтажей в свежей БД:** если таблица `macro_vintage_obs` ещё пуста (до импорта 4 месячных рядов), `buildRmliDatasetStatus` и `rmli-research-report.ts` не падают, честно маркируют 4 винтажных фактора `available: false` и рассчитывают статистику по 6 уже присутствующим в SQLite ежедневным факторам ЦБ/MOEX.
- **Защита `TD-49` и `watch-list`:** ни один расчётный ряд RMLI не записывается в `chart_candles_daily` или `chart_feed_meta`; файлы `server/server.ts` (`280/300`), `ChartView.vue`, `useChartRender.ts` имеют дифф ровно `0` строк.
- **Синхронизация авто-документации (`AGENTS.md §13`):** добавление таблицы `macro_vintage_obs`, 2 маршрутов `/api/rmli/*` и 2 тест-файлов изменит детерминированные счётчики — перед Коммитом `R1B` кодер обязан запустить `pnpm docs:sync` и убедиться, что `pnpm docs:check` зелёный.

---

## 5. 🧪 Проверочные golden-кейсы (обязательны в `vitest`)

| ID | Что проверяет | Входные данные | Ожидаемый результат |
|---|---|---|---|
| **RM-T1** | Point-in-Time ревизии и запрет взгляда в будущее (`projectVintageAsOf`) | Ось `["2026-11-28", "2026-11-30", "2026-12-28"]`; сентябрьский винтаж `(obs="2026-09-30", avail="2026-10-30", rev=0, val=10.2)`, октябрьский `(obs="2026-10-31", avail="2026-11-29", rev=0, val=9.8)` и его ревизия `(obs="2026-10-31", avail="2026-12-28", rev=1, val=9.6)` | На `2026-11-28` → `10.2`; на `2026-11-30` → `9.8` (ревизия `9.6` из будущего скрыта!); на `2026-12-28` → `9.6` |
| **RM-T2** | Истечение срока годности без forward-fill (`maxValidAgeDays`) | Винтаж с `availableAt = "2026-01-15"`, `maxValidAgeDays = 45`, даты оси `"2026-02-20"` (36 дн.) и `"2026-03-10"` (54 дн.) | На `"2026-02-20"` → значение винтажа; на `"2026-03-10"` → строго `null` |
| **RM-T3** | Робастный `MAD Z-score` против выброса 2022 г. и плато `MAD = 0` | Окно 150 точек $x \in \{-1, 0, +1\}$ + один шок `+100` на индексе 80; второй тест — 150 одинаковых нулей | Выброс `+100` клипуется в `+3.5` и **не** обнуляет `Z-score` последующих обычных отклонений `+1` (`Z > 0.6`); на плато из нулей → строго `0` без `NaN`/`Infinity` |
| **RM-T4** | Форвардные `Log Excess Returns` 6 рынков и чистый кредит (`computeForwardExcessTargets`) | На участке $h=21$: `MCFTR` $100 \to 105$, `RUSFARIND` $100 \to 101.5$, `RUCBTRAA3YNS` $100 \to 102.0$, `RUGBITR3Y` $100 \to 101.2$; хвост последних 21 дат | `imoex_tr` $= \ln(1.05) - \ln(1.015) \approx +0.03390$; `corp_credit` $= \ln(1.02) - \ln(1.012) \approx +0.00787$; на последних 21 датах все таргеты `=== null` |
| **RM-T5** | `Purged Walk-Forward` (`buildPurgedWalkForwardSplits`) | `totalObs = 600`, `horizonDays = 126`, `minTrainObs = 252`, `stepObs = 63` | В каждом сгенерированном фолде `Math.max(...fold.trainIndices) + 126 <= Math.min(...fold.testIndices)` и `fold.purgedCount === 126` |
| **RM-T6** | Защита `HAC Newey–West` + блочного бутстрэпа от перекрывающегося шума ($h=63$) | Сгенерированные `mulberry32(42)` независимые случайные блуждания для `X` и цен `P` ($N = 500$), перекрывающийся таргет $y_{t,63} = \ln(P_{t+63}/P_t)$ | `effectiveN < 25` (при $N=500$!), `blockPermPValue > 0.10`, после `applyByFdr` `passesFdr10 === false` |
| **RM-T7** | Regex-замок нейтрального тона | Все экспортируемые русскоязычные строки `RMLI_DISCLAIMER_RU` и `labelRu` из `rmli-types.ts` | `0` совпадений с `/\b(покупай|покупать|продавай|продавать|шортить|входить|фиксировать|рекомендаци[яи]\s+к)\b/i` |
| **RM-T8** | API `GET /api/rmli/dataset-status` и инвариант `TD-49` | `:memory:` SQLite с заполненными базовыми рядами `MCFTR`, `RUSFARIND`, `RU10Y`, `RU02Y`, `KEYRATE` | `HTTP 200`, `Cache-Control: no-store`, корректные `obsCount > 0`, в `chart_candles_daily` `0` новых строк `RMLI*`/`SYN:*` |
| **RM-T9** | Защита записи `POST /api/rmli/vintage` (`requireWriteAccess` + схема) | (а) запрос без токена при заданном `DATA_TOKEN`; (б) запрос с `available_at < obs_date` (`obs_date="2026-11-30"`, `available_at="2026-11-15"`); (в) валидный батч с токеном | (а) `401`; (б) `400` и `0` строк в `macro_vintage_obs`; (в) `201 { upserted: 2 }` |
| **RM-T10** | Идемпотентность ревизий в SQLite | Запись `rev=0` (`val=11.9`) и `rev=1` (`val=11.7`) для `series_id="m2x_yoy"`, повторный `POST` того же `rev=1` | Обе ревизии хранятся без дублей (`COUNT(*) = 2`), повторный `POST` обновляет запись идемпотентно |

---

## 6. ✅ Definition of Done (обязательно для кодера, `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `pnpm test` — все зелёные; добавлены `rmli-core.test.ts` и `rmli-routes.test.ts` (`RM-T1..RM-T10`)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/rmli/dataset-status` = 200 (`Cache-Control: no-store`), `npx tsx scripts/rmli-research-report.ts` отрабатывает без ошибок
- [ ] `docker build .` — **не требуется** (dev-only); только по явной задаче о деплое
- [ ] существующие экраны («Рынок», «График», «Книга прогнозов») открываются без ошибок консоли
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты только из серверного `.env`; `POST /api/rmli/vintage` закрыт `requireWriteAccess`
- [ ] расчётная логика проверена ручными числовыми кейсами (`RM-T1..RM-T6`: входные числа → ожидаемые суммы/ряды)
- [ ] диф минимален (`AGENTS.md` §6.7), все файлы `< 300` строк, все функции `< 80` строк; маркер `shortcut: TD-73` записан в `docs/tech-debt.md`
- [ ] документация синхронна: выполнен `pnpm docs:sync`, `pnpm docs:check` зелёный
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
