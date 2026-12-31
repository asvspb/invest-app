# ТЗ: Этап R3 системы RMLI — UI-дашборд в «Рынке», аудит-логгер `source="rmli_v1"` в Книгу прогнозов и закрытие P2-хвостов R2

- **Дата:** 2026-12-30
- **Роль-автор:** Architect & TechLead
- **Базовый коммит:** `f97e71a` (`R2B`, 195 тест-файлов / 1903 теста, 18 таблиц SQLite, 66 API-роутов, 12 табов)
- **SSOT-план:** `docs/plan-rmli.md` (решения владельца: `1а`, `2а`, `3а`, `4а`, `5а`, `urals_rub` = вариант `б`)
- **Зависимость от seed винтажей:** **НЕ блокируется.** Весь код, UI, снапшоттер и тесты R3 обязаны корректно работать как при `vintageSeeded === false` (graceful деградация / баннер / `abstain`), так и при `vintageSeeded === true` (автоматическая активация после загрузки seed без правок кода).
- **Новые npm-зависимости:** **0.**
- **Новые таблицы / миграции SQLite:** **0** (используются существующие `forecasts` и `observations`).
- **Порядок коммитов:** строго **2 атомарных коммита** — `R3A` (ядро + P2-фиксы R2 + серверный снапшоттер + тесты) и `R3B` (UI «Рынок» + CSS + метки Книги прогнозов + `docs:sync`).

---

## Шаг 0. Pre-flight кодера (обязательно до правок)

1. Убедиться, что рабочая ветка основана на `f97e71a` (`git status` чист от сторонних правок; **неотслеживаемые файлы GLI `docs/plan-gli.md` и `docs/ai/spec-gli-stage1.md` НЕ трогать, НЕ удалять и НЕ добавлять в коммит**).
2. Коммиты делать **только именным `git add <files>`** (`git add -A` / `git add .` запрещены).
3. Перед каждым коммитом проверять `wc -l` по всем новым и изменённым файлам: **каждый файл строго `< 300` строк**, **каждая функция строго `< 80` строк**.
4. **Анти-скоуп (`+0` строк в следующих файлах):**
   - `src/app/components/MarketDashboard.vue` (`221L`) — не редактируется, оборачивается в `MarketWorkspace.vue`;
   - `src/app/components/ForecastBook.vue` (`244L`) и `src/app/components/useForecastBook.ts` (`255L`) — новый источник и метрики подхватываются автоматически через `forecast-labels.ts` и `FORECAST_METRICS`;
   - `server/forecastRoutes.ts` (`231L`), `server/score.ts` (`66L`), `server/server.ts` (`280L`);
   - `src/shared/rmli-stats.ts` (`265L`), `src/shared/rmli-targets.ts` (`210L`);
   - `docs/plan-gli.md`, `docs/ai/spec-gli-stage1.md` (GLI идёт только после полного закрытия `R1→R4`).

---

## 1. Карта изменений и бюджет строк

### Коммит `R3A`
`feat(rmli): R3A fix R2 P2 tails, rmli-view-model, weekly rmli_v1 Forecast Book snapshot and POST /api/rmli/snapshot`

| Файл | Статус | Бюджет строк | Назначение |
|---|---|---|---|
| `src/shared/rmli-model-types.ts` | изменён (`149L`) | `≤ 156L` | Добавить `activeBlocks: number; totalBlocks: number;` в `RmliMacroState` |
| `src/shared/rmli-macro-state.ts` | изменён (`131L`) | `≤ 142L` | P2-1: `activeFactors` = число не-`null` в `factorZScores`, `totalFactors = 10`, `activeBlocks / totalBlocks` = из `6` |
| `src/shared/rmli-calibration.ts` | изменён (`247L`) | `247L` | P2-2: строка 139 — `directionalHitRate: hits / rows.length` (`0` при `hits === 0` и `rows.length > 0`) |
| `src/shared/__tests__/rmli-models.test.ts` | изменён (`278L`) | `≤ 292L` | Регрессии на оба P2-фикса R2 (следить за `< 300L`) |
| `src/shared/types.ts` | изменён (`258L`) | `≤ 266L` | Добавить 6 метрик `rmli_*` в `FORECAST_METRICS` |
| `src/shared/rmli-view-model.ts` | **новый** | `≤ 220L` | Чистая презентационная логика UI + построитель драфтов для Книги прогнозов + `RMLI_UI_STRINGS_FOR_AUDIT` |
| `server/rmli-snapshot.ts` | **новый** | `≤ 175L` | Локальные наблюдения `rmli_local` (0 HTTP, `TD-49 = 0`) + идемпотентная недельная запись `source="rmli_v1"` в `forecasts` |
| `server/rmli-routes.ts` | изменён (`124L`) | `≤ 158L` | `POST /api/rmli/snapshot` (`requireWriteAccess` первым middleware, валидация `horizon`) |
| `server/snapshots.ts` | изменён (`253L`) | `≤ 264L` | Еженедельный авто-вызов `captureRmliForecastSnapshot(getDb())` внутри `run()` в `try/catch` |
| `src/shared/__tests__/rmli-view-model.test.ts` | **новый** | `≤ 180L` | Тесты `RM-T19`, `RM-T20` + regex-замок нейтрального тона `RM-T7` |
| `server/__tests__/rmli-snapshot.test.ts` | **новый** | `≤ 215L` | Тесты `RM-T21`, `RM-T22`, `RM-T23` на `:memory:` SQLite + интеграция со `scoreForecast` |

### Коммит `R3B`
`feat(rmli): R3B MarketWorkspace sub-tab with KeepAlive, RmliPanel/RmliMarketCard UI, Forecast Book labels and docs:sync`

| Файл | Статус | Бюджет строк | Назначение |
|---|---|---|---|
| `src/app/components/useRmliPanel.ts` | **новый** | `≤ 125L` | Композабл: загрузка `GET /api/rmli/forecast?horizon=...`, `AbortController` + таймаут `12_000` мс, ручной снапшот `POST /api/rmli/snapshot` с обработкой `401/403` |
| `src/app/components/RmliMarketCard.vue` | **новый** | `≤ 160L` | Карточка 1 рынка/диагностики: бейдж статуса, excess `%`, полоса `[P10..P90]` с риской `0%`, `P(выше ФДМ)`, топ-3 драйвера, причины `abstain`, компактная строка OOS-аудита post-2022 |
| `src/app/components/RmliPanel.vue` | **новый** | `≤ 195L` | Экран «Прогноз RMLI (1–6М)»: горизонт `1М/3М/6М`, «Обновить», «Зафиксировать в Книгу», баннер `!vintageSeeded`, Уровень 1 (`RMLI_t ∈ [-100,+100]` + 6 плиток `A–F` + `Факторов: X / 10 · Блоков: Y / 6`), 6 карточек рынков + 7-я диагностическая `Экспортёры vs Внутренний спрос`, дисклеймер |
| `src/app/components/MarketWorkspace.vue` | **новый** | `≤ 60L` | Обёртка вкладки «Рынок» по образцу `BondsWorkspace.vue`: `.data-seg-group` (`Обзор рынка` \| `Прогноз RMLI (1–6М)`) + `<KeepAlive>` + `tab:subtab` (`#rmli`) |
| `src/app/mount.ts` | изменён (`171L`) | `171L` | В `mountMarketDashboard()` заменить `MarketDashboard` → `MarketWorkspace` (`+1/-1`) |
| `src/ui/tab-hash.ts` | изменён (`30L`) | `31L` | Алиас хэша `rmli: { tab: "market", subtab: "rmli" }` |
| `src/app/components/forecast-labels.ts` | изменён (`57L`) | `≤ 74L` | Метка `rmli_v1`, 6 меток `rmli_*`, группа `"RMLI (избыточная доходность)"` |
| `src/styles/rmli-panel.css` | **новый** | `≤ 190L` | Стили строго на CSS-токенах (dark + light), адаптивная сетка до `390px` (1 колонка, zero horizontal overflow) |
| `src/main.ts` | изменён (`85L`) | `86L` | Импорт `"./styles/rmli-panel.css"` |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | синхронизированы | — | Обновить через `pnpm docs:sync` (проверить `pnpm docs:check`) |

---

## 2. Детальная спецификация Коммита `R3A`

### 2.1. Закрытие двух P2-хвостов R2

1. **P2-1 — честные счётчики факторов и блоков (`rmli-model-types.ts`, `rmli-macro-state.ts`):**
   - В `RmliMacroState` (`src/shared/rmli-model-types.ts`) добавить поля:
     ```ts
     activeBlocks: number;
     totalBlocks: number;
     ```
   - В `computeRmliMacroState` (`src/shared/rmli-macro-state.ts`):
     - `activeFactors`: количество ключей в `factorZScores`, у которых значение `!== null && Number.isFinite(v)`;
     - `totalFactors`: `RMLI_CORE10_SPECS.length` (всегда `10`);
     - `activeBlocks`: количество блоков (из 6 `RMLI_BLOCKS`), у которых блок-среднее `!== null`;
     - `totalBlocks`: `RMLI_BLOCKS.length` (всегда `6`).
   - В `src/shared/__tests__/rmli-models.test.ts` проверить: при 6 ежедневных и 0 винтажных факторах `totalFactors === 10`, `activeFactors === 6`, `totalBlocks === 6`, `activeBlocks <= 6`; при всех 10 факторах `activeFactors === 10`, `activeBlocks === 6`.

2. **P2-2 — `directionalHitRate` при нулевых попаданиях (`rmli-calibration.ts`):**
   - На строке `139` (`src/shared/rmli-calibration.ts`), где ветка `rows.length === 0` уже вернула `null` выше (строка `120`), заменить условную проверку `hits > 0 ? ... : null` на безусловное `hits / rows.length` (уточнить по точному выражению в файле: при `rows.length > 0` и `hits === 0` возвращается строго число `0`, не `null`).
   - Добавить тест в `src/shared/__tests__/rmli-models.test.ts`: на непустом наборе OOS-строк, где знак всех предсказаний противоположен факту (`hits === 0`), `directionalHitRate === 0` (`!== null`).

---

### 2.2. Расширение `FORECAST_METRICS` (`src/shared/types.ts`)

Добавить в `FORECAST_METRICS` ровно **6 метрик** (без `money_market`, т.к. его таргет — сюрприз ставки `ΔRUONIA`, а не отношение уровней wealth-индексов; документировано явно):

```ts
"rmli_imoex_tr",
"rmli_ofz_tr",
"rmli_cny_rub",
"rmli_xau_rub",
"rmli_corp_credit",
"rmli_export_domestic",
```

### 2.3. Чистая view-model и генератор драфтов (`src/shared/rmli-view-model.ts`)

Архитектурное правило (TS 7 blind spot): `pnpm typecheck` не проверяет `<script setup>` в `.vue` из-за `vue-shim.d.ts`. Поэтому вся логика форматирования, конвертации log → %, геометрии интервальной полосы, локализованных подписей и расчёта драфтов Книги прогнозов выносится в чистый типизированный `src/shared/rmli-view-model.ts` и покрывается `tsc` + `vitest`.

Обязательные экспорты:

1. **Конвертация и форматирование:**
   - `logReturnToPct(logVal: number | null): number | null` → `logVal === null || !Number.isFinite(logVal) ? null : (Math.exp(logVal) - 1) * 100`.
   - `formatExcessPct(logVal: number | null, digits = 1): string` → `"—"` при null, иначе со знаком (`"+4.2%"`, `"−1.8%"`, `"0.0%"`; использовать типографский минус `"−"` или `"-"` консистентно с остальным UI).
   - `formatProbPct(p: number | null): string` → `"—"` при null, иначе `Math.round(p * 100) + "%"`.
   - `formatHorizonLabel(h: RmliHorizon): string`: `21 → "1 мес. (21 дн.)"`, `63 → "3 мес. (63 дн.)"`, `126 → "6 мес. (126 дн.)"`.

2. **Нейтральные словари и аудит-массив (RM-T7):**
   - `RMLI_MARKET_LABELS`: читаемые русские названия для всех 6 рынков (`imoex_tr`, `ofz_tr`, `cny_rub`, `xau_rub`, `corp_credit`, `money_market`) + 7-й диагностической карточки `export_domestic` (`"Экспортёры vs Внутренний спрос"`).
   - `RMLI_BLOCK_LABELS`: названия 6 блоков A..F (Ставка и ликвидность, Инфляция и ожидания, Внешний сектор, Кредит и спред, Валюта и кэрри, Риск и импульс — согласовать с ID блоков в `rmli-macro-state.ts`).
   - `RMLI_STATUS_LABELS`: строго нейтральный словарь без торговых глаголов:
     - `above_cash: "Выше ФДМ"`
     - `below_cash: "Ниже ФДМ"`
     - `abstain: "Нет сигнала (Не знаю)"`
   - `RMLI_ABSTAIN_REASON_LABELS`: понятные русские пояснения для всех кодов из `RmliAbstainReason` (мало данных / слабая уверенность / широкий интервал / не пройден OOS-гейт / нет винтажей).
   - `RMLI_UI_TEXT`: единый объект всех статических UI-строк панели (§6.6 AGENTS.md), включая `RMLI_DISCLAIMER_RU` (переиспользовать из `rmli-model-types.ts`, не дублировать).
   - `RMLI_UI_STRINGS_FOR_AUDIT`: readonly string[]: плоский список всех строковых значений словарей + `RMLI_UI_TEXT` — проверяется в RM-T19 тем же regex-замком запрещённых торговых глаголов (`купить|продать|рекомендуем|шорт|лонг|...`), что и в RM-T7.

3. **Геометрия интервальной полосы [P10 .. P90]:**
   - `computeRangeBarGeometry(p10Log, pointLog, p90Log, scalePct = 20)`:
     - переводит `p10`, `point`, `p90` в проценты через `logReturnToPct`;
     - клампит в симметричную шкалу `[-scalePct, +scalePct]` (по умолчанию ±20%, динамически расширяет `bound = Math.max(scalePct, Math.ceil(maxAbs / 5) * 5)` чтобы полоса не обрезалась);
     - возвращает `{ leftPct, widthPct, pointPct, zeroPct: 50, clippedLow, clippedHigh }` в процентах `[0..100]` для CSS-позиционирования. При `null` возвращает `null`.

4. **Построитель драфтов для Книги прогнозов (`buildRmliForecastDrafts`):**
   - **Контракт соответствия `server/score.ts` (lines 50–63):**
     - `scoreForecast` берёт `actual` из `observations` на `target_date` и `baselineAtMadeAt` на `made_at.slice(0, 10)`;
     - вычисляет `moved = actual - baselineAtMadeAt`;
     - `actualDirection = moved > 0 ? "up" : moved < 0 ? "down" : "flat"`;
     - `directionHit = actualDirection === forecast.direction`, `outcome = directionHit ? 1 : 0`, `brier = (forecast.probability - outcome) ** 2`.
   - **Критическое правило полярности и инварианта знака:**
     - Для каждой из 6 ratio-метрик (см. §2.4) передаётся актуальный уровень относительного богатства `baseline = R_m(asOf) > 0`, такой что `log(R_m(t + h) / R_m(t))` совпадает с таргетом избыточной доходности `y_{t,h}` (или диагностического индекса SYN:EXPORT_DOMESTIC).
     - Если `forecast.pointExcessLog === null` или `!Number.isFinite(baseline)` или `baseline <= 0` — метрика пропускается (не пишется в `forecasts`).
     - `predictedValue = round4(baseline * Math.exp(forecast.pointExcessLog))` → гарантирует точное совпадение знака: `actual > baseline ⇔ y_{t_0, h} > 0`.
   - **Маппинг статуса → (direction, probability):**
     - `status === "above_cash"` → `direction = "up"`, `probability = round4(probAboveCash)` (строго `> 0.5`);
     - `status === "below_cash"` → `direction = "down"`, `probability = round4(1 - probAboveCash)` (вероятность предсказанного направления down, а НЕ сырой probAboveCash, иначе Brier штрафует правильный прогноз down!);
     - `status === "abstain"` → `direction = null`, `probability = null` (точечный predictedValue всё равно фиксируется для аудита absError/pctError, но не портит directionHit/brier ложными "flat"-промахами).
   - **Маппинг календарного горизонта** (`addDaysIso(asOf, calDays)`):
     - `21 → +30 календарных дней` (`author = "rmli:h21"`);
     - `63 → +91 календарный день` (`author = "rmli:h63"`);
     - `126 → +182 календарных дня` (`author = "rmli:h126"`).
   - `source = "rmli_v1"`, `targetDate = addDaysIso(asOf, calDays)`, `notes`: компактная сводка (например, `RMLI=${rmliScore}; status=${status}; P10=${...}; P90=${...}; gate=${oosGatePassed ? "pass" : "hold"}`, длина ≤ 200 символов, без PII).

### 2.4. Серверный снапшоттер (`server/rmli-snapshot.ts`)

Ключевые инварианты: **ноль сетевых запросов (TD-49 = 0)** — работает исключительно по локальным таблицам SQLite (`market_history_daily`, `macro_vintage_obs`, `forecasts`, `observations`) через уже существующий серверный конвейер R2 (переиспользовать `buildRmliForecastPayload` / сборщик данных из `server/rmli-routes.ts` или вынести общий helper загрузки без дублирования).

1. **Запись базовых наблюдений `captureRmliObservations(db, asOf, baselines)`:**
   - Вычисляет текущие значения 6 относительных индексов богатства `R_m(asOf)` строго согласованно с `src/shared/rmli-targets.ts`:
     - `rmli_imoex_tr`: `MCFTR(asOf) / CashTR(asOf)`
     - `rmli_ofz_tr`: `RGBITR(asOf) / CashTR(asOf)`
     - `rmli_cny_rub`: `CnyCarryTR(asOf) / CashTR(asOf)` (если `rmli-targets.ts` считает кумулятивный CNY+carry индекс — переиспользовать ту же формулу/хелпер, чтобы `log(R(t+h)/R(t)) === y_{t,h}`)
     - `rmli_xau_rub`: `GoldRubShifted(asOf) / CashTR(asOf)`
     - `rmli_corp_credit`: `RUCBTRAA3YNS(asOf) / RUGBITR3Y(asOf)`
     - `rmli_export_domestic`: значение SYN:EXPORT_DOMESTIC(asOf)
   - Записывает валидные (`> 0 && Number.isFinite`) значения в `observations` (`date = asOf`, `metric = "rmli_*"`, `value = round4(val)`, `source = "rmli_local"`) через `INSERT INTO observations (...) VALUES (...) ON CONFLICT(date, metric) DO UPDATE SET value = excluded.value, source = excluded.source`.
   - **Зачем ежедневно (при каждом запуске снапшота):** `scoreForecast` резолвит `target_date` и `baselineAtMadeAt` по `observations`. Ежедневная/регулярная запись `rmli_local` гарантирует, что через 30/91/182 дня прошлые прогнозы `source="rmli_v1"` автоматически оценятся в `GET /api/fc/score/by-source`!

2. **Недельная идемпотентная запись прогнозов `captureRmliForecastSnapshot(db, horizonDays = 63, nowIso = new Date().toISOString())`:**
   - Вызывает `captureRmliObservations(...)` (обновляет наблюдения даже если новые прогнозы на этой неделе уже созданы).
   - Строит драфты через `buildRmliForecastDrafts(...)` для запрошенного `horizonDays ∈ {21, 63, 126}`.
   - Проверяет идемпотентность по каждой паре `(metric, author)` с `source = 'rmli_v1'`:
     - переиспользовать `shouldCreateMarketImpliedSnapshot` из `src/shared/forecast-calibration.ts` (проверить её точную сигнатуру в файле): не чаще 1 раза в 7 календарных дней И запрет дубля с тем же `target_date` для той же (`source='rmli_v1'`, metric, author).
   - Вся пакетная вставка в `forecasts` выполняется внутри одной `db.transaction(...)` (атомарно).
   - Возвращает типизированный результат:
     ```ts
     export interface RmliSnapshotResult {
       asOf: string;
       horizonDays: RmliHorizon;
       observationsUpserted: number;
       createdCount: number;
       skippedCount: number;
       createdMetrics: string[];
     }
     ```

### 2.5. API-эндпоинт и планировщик (`server/rmli-routes.ts`, `server/snapshots.ts`)

1. **`POST /api/rmli/snapshot`** (`server/rmli-routes.ts`):
   - Первый middleware — строго `requireWriteAccess` (как на `POST /api/rmli/vintage`).
   - Валидация тела: `horizon` опционален, дефолт 63; допустимы только `21 | 63 | 126`, иначе `400 { error: "Invalid horizon: expected 21, 63 or 126" }`.
   - Вызывает `captureRmliForecastSnapshot(db, horizon)`.
   - HTTP-статус: `201` если `result.createdCount > 0`, иначе `200` (идемпотентный no-op на этой неделе). Заголовок `Cache-Control: no-store`.
   - Ошибки обрабатываются без утечки стектрейсов (`500 { error: "..." }`).
2. **Планировщик** (`server/snapshots.ts`):
   - Внутри `run()` сразу после `captureMarketImpliedForecast(getDb())` добавить вызов `captureRmliForecastSnapshot(getDb(), 63)` в отдельном `try { ... } catch (err) { console.warn("[rmli-snapshot]", err); }`.
   - Ошибка RMLI-снапшота никогда не должна ронять основной цикл снапшотов ЦБ/MOEX.

---

## 3. Детальная спецификация Коммита `R3B`

### 3.1. Подрежим во вкладке «Рынок» (`MarketWorkspace.vue`, `mount.ts`, `tab-hash.ts`)

По аналогии с `src/app/components/BondsWorkspace.vue` (51L):

1. `MarketWorkspace.vue` (≤ 60L) рендерит переключатель `.data-seg-group` с двумя кнопками:
   - `"Обзор рынка"` (sub = `"overview"`, по умолчанию активна);
   - `"Прогноз RMLI (1–6М)"` (sub = `"rmli"`).
2. Ниже `<KeepAlive>` рендерит `<MarketDashboard v-if="sub === 'overview'" />` и `<RmliPanel v-else />` — состояние обеих подвкладок сохраняется при переключении, лишних перезапросов нет.
3. Подписка на `window.addEventListener("tab:subtab", ...)` с очисткой в `onUnmounted`: при событии `{ tab: "market", subtab: "rmli" | "overview" }` переключает `sub`.
4. В `src/ui/tab-hash.ts` добавить алиас `rmli: { tab: "market", subtab: "rmli" }` (чтобы прямая ссылка `#rmli` открывала вкладку «Рынок» сразу в режиме RMLI).
5. В `src/app/mount.ts` в `mountMarketDashboard()` монтировать `MarketWorkspace` вместо `MarketDashboard`.
6. Новых табов в сайдбаре: **0** (решение владельца 1а).

### 3.2. Композабл `src/app/components/useRmliPanel.ts` (≤ 125L)

1. Реактивное состояние: `horizon = ref<RmliHorizon>(63)`, `data = ref<RmliForecastResponse | null>(null)`, `loading = ref(false)`, `error = ref<string | null>(null)`, `snapshotBusy = ref(false)`, `snapshotNote = ref<{ kind: "ok" | "info" | "err"; text: string } | null>(null)`.
2. `loadForecast(forceRefresh = false)`:
   - отменяет предыдущий in-flight запрос через `AbortController`;
   - ставит таймаут `FETCH_TIMEOUT_MS = 12_000`;
   - вызывает `GET /api/rmli/forecast?horizon=${horizon.value}${forceRefresh ? "&refresh=1" : ""}` (переиспользовать существующий клиентский helper apiRequestJson / fetch с сигналом, проверить импорты в `src/app/components/useMarketDashboard.ts` или `useForecastBook.ts`);
   - при ошибке записывает человекочитаемое сообщение в `error` (никаких `alert()` и тихих `.catch(() => {})`).
3. `captureSnapshot()`:
   - `POST /api/rmli/snapshot` с `{ horizon: horizon.value }` и `AbortController` (12_000 мс);
   - при `401` или `403` — информативный inline-баннер (kind: `"err"`): `"Запись доступна только локально или с токеном доступа (DATA_TOKEN)"` (никаких полей ввода токенов в UI — §7 AGENTS.md!);
   - при `201` — `"Зафиксировано прогнозов в Книгу: N (горизонт ...)"`;
   - при `200` (`createdCount === 0`) — `"На этой неделе снимок уже зафиксирован в Книге прогнозов"`.
4. Загрузка при `onMounted` и при смене `horizon`, отмена контроллера в `onUnmounted`.

### 3.3. Интерфейс `RmliPanel.vue` (≤ 195L) и `RmliMarketCard.vue` (≤ 160L)

Строгие правила Vue 3 / безопасности / дизайна:
- Запрещены пропсы с именем `onXxx` (правило 7421b7e — конфликтуют с Vue-эмитами); использовать `defineEmits`.
- Запрещены `v-html`, `innerHTML`, `alert()`, `confirm()`.
- Нулевые торговые глаголы во всём шаблоне (только нейтральный вероятностный язык из `rmli-view-model.ts`).
- Все цвета/фоны/бордеры — исключительно через существующие CSS-переменные темы (`styles.css` / `src/styles/market-valuation.css`), корректно в dark и light темах.

**Структура `RmliPanel.vue`:**
1. Верхняя панель управления:
   - Сегментный переключатель горизонта: `1 мес. (21) | 3 мес. (63, дефолт) | 6 мес. (126)`.
   - Метаданные `asOf` (дата расчёта), кнопка «Обновить» (`refresh=1`), кнопка «Зафиксировать в Книгу» (`captureSnapshot`).
   - Inline-уведомление `snapshotNote` (если есть) и состояние загрузки/ошибки (кнопка «Повторить»).
2. Информационный баннер при `!data.vintageSeeded`:
   - Показывается мягко (warning-токен), поясняет: `"Винтажные макроряды (M2X, инФОМ, продажи экспортёров, Urals) пока не загружены — расчёт опирается на ежедневные рыночные факторы, часть моделей переходит в статус «Нет сигнала»."`
3. Уровень 1 — Макросостояние `RMLI_t`:
   - Числовое значение `RMLI_t ∈ [−100, +100]` (или `"—"` при null), визуальная биполярная шкала от −100 до +100 с центральной риской 0.
   - Честный счётчик покрытия (после P2-1): `Факторов: {{ macroState.activeFactors }} / {{ macroState.totalFactors }} · Блоков: {{ macroState.activeBlocks }} / {{ macroState.totalBlocks }}`.
   - Сетка из 6 компактных плиток блоков A–F (название блока + z-оценка или `"—"`).
4. Уровень 2 — Прогнозы рынков (6 карточек) + 7-я диагностическая карточка (решение 3а):
   - Адаптивная сетка (`grid-template-columns: repeat(auto-fit, minmax(300px, 1fr))`, на ≤ 480px строго `1fr`, `min-width: 0` у карточек).
   - 6 основных карточек (`imoex_tr`, `ofz_tr`, `cny_rub`, `xau_rub`, `corp_credit`, `money_market`).
   - Отдельный подзаголовок «Диагностический спред (относительный фактор)» и 7-я карточка Экспортёры vs Внутренний спрос (`export_domestic` / SYN:EXPORT_DOMESTIC) с тем же компонентом `RmliMarketCard.vue` (явно помечена бейджем `"Диагностика"`).
5. Подвал:
   - Нейтральный дисклеймер `RMLI_DISCLAIMER_RU` (мелкий muted-текст).

**Структура `RmliMarketCard.vue`:**
1. Заголовок рынка + нейтральный бейдж статуса (Выше ФДМ / Ниже ФДМ / Нет сигнала (Не знаю)).
2. Главная строка:
   - Ожидаемая избыточная доходность к ФДМ: `formatExcessPct(pointExcessLog)`;
   - Вероятность `P(выше ФДМ)`: `formatProbPct(probAboveCash)`.
3. Визуальная полоса Split Conformal `[P10 .. P90]` с центральной риской 0%, заливкой интервала и точкой `point`, плюс числовые подписи `P10` и `P90` в %.
4. Если `status === "abstain"` — компактный список причин из `abstainReasons` (через `RMLI_ABSTAIN_REASON_LABELS`).
5. Топ-3 драйвера фактора (название фактора + знак вклада).
6. Компактная полоса пост-2022 OOS-аудита (`oosMetrics`): бейдж гейта (`OOS 2023+: пройден / на проверке`), BSS, Net Ann %, Напр. %, Покрытие 80%, N_eff (если `gateReason` не пуст — title/подпись).

### 3.4. Интеграция в Книгу прогнозов (`src/app/components/forecast-labels.ts`)

1. В `SOURCE_LABELS` добавить: `rmli_v1: "RMLI v1 (макро-модель)"`.
2. В `FORECAST_LABELS` добавить 6 ключей `rmli_imoex_tr`, `rmli_ofz_tr`, `rmli_cny_rub`, `rmli_xau_rub`, `rmli_corp_credit`, `rmli_export_domestic` с понятными русскими названиями (например `"RMLI: Акции (MCFTR / ФДМ)"` и т.д.).
3. В `FORECAST_GROUPS` добавить группу `"RMLI (избыточная доходность)"` с этими 6 ключами.
4. `ForecastBook.vue` и `GET /api/fc/score/by-source` должны показать новый источник RMLI v1 (макро-модель) **без единой правки** в `ForecastBook.vue`, `useForecastBook.ts` и `server/forecastRoutes.ts`.

---

## 4. Обязательные тесты (Golden Cases)

Все тесты должны проверять конкретные расчётные числа и инварианты, без подгонки под баги:

1. **Регрессии P2** в `src/shared/__tests__/rmli-models.test.ts`:
   - `activeFactors / totalFactors = 6 / 10` при 6 ежедневных и 0 винтажных факторах (`totalBlocks === 6`), `10 / 10` при полном наборе.
   - `directionalHitRate === 0` (не null) при `rows.length > 0` и `hits === 0`.
2. **RM-T19** (`src/shared/__tests__/rmli-view-model.test.ts`):
   - `logReturnToPct(Math.log(1.1)) ≈ 10.0`, `logReturnToPct(0) === 0`, `logReturnToPct(null) === null`.
   - `computeRangeBarGeometry`: для `p10 = -0.05, point = 0.03, p90 = 0.10` проверяет `0 <= leftPct < pointPct < leftPct + widthPct <= 100` и `zeroPct === 50`; для широких интервалов проверяет расширение шкалы без NaN.
   - Regex-замок нейтрального тона (RM-T7) по всем строкам `RMLI_UI_STRINGS_FOR_AUDIT`: 0 совпадений с запрещёнными торговыми глаголами/призывами.
3. **RM-T20** (`src/shared/__tests__/rmli-view-model.test.ts`): `buildRmliForecastDrafts`:
   - `above_cash` (baseline = 2.0, pointExcessLog = ln(1.05), probAboveCash = 0.72) → `predictedValue === 2.1`, `direction === "up"`, `probability === 0.72`.
   - `below_cash` (baseline = 2.0, pointExcessLog = ln(0.95), probAboveCash = 0.25) → `predictedValue === 1.9`, `direction === "down"`, `probability === 0.75` (1 − 0.25, проверка правильной полярности Brier!).
   - `abstain` (baseline = 2.0, pointExcessLog = 0.01, probAboveCash = 0.52) → `predictedValue === 2.0201`, `direction === null`, `probability === null`.
   - `pointExcessLog === null` или `money_market` → в драфты не попадает.
   - Проверка календарных сдвигов: 21 → +30d, 63 → +91d, 126 → +182d.
4. **RM-T21** (`server/__tests__/rmli-snapshot.test.ts`): на `:memory:` SQLite с синтетической историей `market_history_daily` и `macro_vintage_obs`:
   - `captureRmliForecastSnapshot(db, 63, "2026-06-01T10:00:00Z")` создаёт записи `observations` (`source = "rmli_local"`) и `forecasts` (`source = "rmli_v1"`, `author = "rmli:h63"`), **0 внешних HTTP-запросов** (globalThis.fetch шпионится и не вызывается).
   - Повторный вызов в ту же неделю (`"2026-06-04T10:00:00Z"`) → `createdCount === 0`, дублей в forecasts нет.
   - Вызов через 8 дней (`"2026-06-09T10:00:00Z"`) → создаёт новую порцию (`createdCount > 0`).
   - Запись будущего наблюдения на `target_date` в `observations` + вызов `scoreForecast` (`server/score.ts`) подтверждает: для `below_cash` при реальном снижении `R_m(target_date) < baseline` → `directionHit === true` и `brier === (1 - probAboveCash - 1) ** 2` (< 0.25); для `abstain` → `absError` вычисляется, `directionHit === null`, `brier === null`.
5. **RM-T22** (`server/__tests__/rmli-snapshot.test.ts`): проверка Express-роута `POST /api/rmli/snapshot` (в стиле существующих роут-тестов в `server/__tests__/`):
   - без токена (при установленном DATA_TOKEN и не-loopback или через requireWriteAccess) → 401/403;
   - с валидным доступом и `{ horizon: 99 }` → 400;
   - с валидным доступом и `{ horizon: 63 }` → 201 с `createdCount > 0`, повторный вызов → 200 с `createdCount === 0`.
6. **RM-T23** (`server/__tests__/rmli-snapshot.test.ts`): при полностью пустой таблице `macro_vintage_obs` (сценарий до загрузки seed владельца) `captureRmliForecastSnapshot` не падает, observations не содержат NaN, а прогнозы с abstain пишутся с `direction: null`, `probability: null` (или пропускаются при `pointExcessLog === null`).

---

## 5. Definition of Done (`AGENTS.md §9`)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (проверить оба, не полагаться на vitest!).
- [ ] `pnpm test` — все тесты зелёные (включая RM-T19..T23 и 2 регрессии P2).
- [ ] `pnpm build` — exit 0 (SFC `.vue` компилируются без ошибок и предупреждений).
- [ ] `pnpm docs:sync && pnpm docs:check` — актуальны (`AGENTS.md`, `README.md`, `docs/project-state.md`).
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` — 0 совпадений.
- [ ] `grep -rn "v-html\|innerHTML\|alert(" src/app/components/Rmli*.vue src/app/components/MarketWorkspace.vue src/app/components/useRmliPanel.ts` — 0 совпадений.
- [ ] `wc -l` всех новых и изменённых файлов — строго < 300 строк, все функции < 80 строк.
- [ ] Файлы из анти-скоупа (`MarketDashboard.vue`, `ForecastBook.vue`, `useForecastBook.ts`, `server/forecastRoutes.ts`, `server/server.ts`, `docs/plan-gli.md`, `docs/ai/spec-gli-stage1.md`) не затронуты (git diff = 0).
- [ ] Живой smoke на dev-сервере (:5173 + :7777):
  - Открыть вкладку «Рынок» → переключить Обзор рынка ↔ Прогноз RMLI (1–6М) → проверить `#rmli` прямой переход.
  - Проверить переключение горизонтов 1М / 3М / 6М, счётчик `Факторов: X / 10 · Блоков: Y / 6`, наличие 6 карточек рынков + 7-й диагностической карточки Экспортёры vs Внутренний спрос, баннер `!vintageSeeded` (если seed ещё не залит).
  - Проверить обе темы (dark + light) и мобильную ширину 390px (1 колонка, нет горизонтального скролла).
  - Нажать «Зафиксировать в Книгу» (или вызвать `POST /api/rmli/snapshot`), убедиться в 201 → повторно 200, и проверить отображение источника RMLI v1 (макро-модель) в Книге прогнозов и в `GET /api/fc/score/by-source`.
- [ ] В отчёте исполнителя — обязательный список пропущенного и оставшихся рисков (§9 AGENTS.md).
