# ТЗ: Этап G3 — Панель мониторинга GLI (XAU/USD) во вкладке «Драгметаллы», еженедельный аудит `source="gli_v1"` в Книге прогнозов против Polymarket/WGC и закрытие P2-хвостов кэша G2

- **Статус:** Готово к реализации
- **Роль-автор:** Principal Architect & TechLead *(локальный прогон, не удалённый архлидер — `AGENTS.md §10`)*
- **Дата:** 2027-01-01
- **Базовый коммит (`origin/master`):** **`16e14e7`** (`207` тест-файлов / `2005` тестов, `19` таблиц SQLite, `71` API-маршрут, `12` вкладок)
- **Предшествующий этап:** `docs/ai/spec-gli-stage2.md` (`3055e8e..16e14e7` — принят с архитектурным waiver по холодному расчёту `≤ 3.0 с` → **`TD-77`**)
- **Связанные документы:** `AGENTS.md`, `docs/plan-gli.md` (§5 Этап G3, утверждённое решение владельца **`В4 = 4а`**), `docs/tech-debt.md`
- **Декомпозиция:** **2 атомарных self-green коммита** (каждый проходит `typecheck`, `typecheck:node`, `test`, `build`, `docs:check`):
  - **`G3A`** — фиксация **`TD-77`**, закрытие 2 P2 кэша в `server/gli-dataset.ts` (TTL 5 мин + контрольная сумма значений), метрика `"xauusd"` в `FORECAST_METRICS`, чистая view-model и генератор драфтов `src/shared/gli-view-model.ts`, серверный снапшоттер и аудит против `Polymarket`/`WGC` в `server/gli-snapshot.ts`, маршруты `POST /api/gli/snapshot` и `GET /api/gli/book-audit`, фоновый вызов + отложенный прогрев кэша при старте в `server/snapshots.ts`, тесты `GL-T21..GL-T26` + `pnpm docs:sync`;
  - **`G3B`** — подрежим `MetalsWorkspace.vue` (`Калькулятор и каналы` | `Мониторинг GLI (XAU/USD)`) с `<KeepAlive>` и хэш-алиасом `#gli`, композабл `useGliPanel.ts`, компоненты `GliPanel.vue` / `GliContoursCard.vue` / `GliHorizonCard.vue`, подписи `forecast-labels.ts`, стили `gli-panel.css` (dark + light + `390px`), `pnpm docs:sync`.
- **Жёсткие инварианты:**
  - `0` новых npm-зависимостей, `0` миграций/таблиц SQLite (переиспользуются `forecasts` и `observations`), `0` новых секретов в `.env`, `0` сетевых вызовов в снапшоттере (`TD-49 = 0`);
  - каждый файл **`< 300` строк**, каждая функция **`< 80` строк**, `0` `as any` / `@ts-ignore` / `@ts-expect-error` / `alert()` / `v-html` / тихих `.catch(() => {})`;
  - **строгий EN+RU regex-замок нейтрального тона (`GLI_TONE_BANNED_RE`)** на всех строках UI (`0` `BUY/SELL/покупать/продавать/лонг/шорт`);
  - **anti-scope (`+0` строк в watch-list и соседних контурах):** `MetalsCalculator.vue` (`288/300`), `useMetalsCalculator.ts`, `ForecastBook.vue`, `useForecastBook.ts`, `server/forecastRoutes.ts`, `server/score.ts`, `server/server.ts` (`280/300`), `gli-core.test.ts` (`299/300`), `rmli-transforms.ts` (`295/300`), `gli-ensemble.ts` (`292/300`), `gli-factors.ts` (`285/300`), `gli-horizons.ts` (`285/300`), `rmli-view-model.ts` (`285/300`), `rmli-calibration.ts` (`280/300`), `ChartView.vue` / `useChartRender.ts` (плашка на «Графике» — Этап G4).

---

## 0. Шаг 0 кодера (обязательно ДО первой правки)

1. Сверить `git log -5 --oneline` (`16e14e7` или коммит этого ТЗ поверх него) и `git status --short`. Никакого `git add -A` / `git add .` — индексировать строго свои файлы поимённо.
2. Сверить последний номер в `docs/tech-debt.md`: занят `TD-76` → использовать **`TD-77`** для оформления утверждённого перф-waiver холодного расчёта G2 (`~2.8 с ≤ 3.0 с`).
3. Сверить размеры затрагиваемых файлов (`wc -l`): `server/gli-dataset.ts` (`270`), `server/gli-routes.ts` (`71`), `server/snapshots.ts` (`271`), `src/shared/types.ts` (`266`), `src/app/components/forecast-labels.ts` (`68`), `src/app/mount.ts` (`171`), `src/ui/tab-hash.ts` (`31`), `src/main.ts` (`86`).
4. **Переиспользование (`AGENTS.md §6.7`):** импортировать `logReturnToPct`, `formatExcessPct`, `formatProbPct`, `bipolarPosition`, `formatPctValue`, `computeRangeBarGeometry` из `src/shared/rmli-view-model.ts` и `shouldCreateMarketImpliedSnapshot`, `summarizeScoresBySource` из `src/shared/forecast-calibration.ts` — без дублирования.

---

## 1. 🏗 Архитектурный разбор, решение по перф-waiver G2 & Blast Radius

### 1.1. Архитектурное решение по перф-waiver G2 (комбинация Вариантов 1 + 3)

1. **Утверждён waiver по холодному старту (`TD-77`):** холодный `GET /api/gli/forecast` `≤ 3.0 с` (факт `2.8 с` против исходных `360 с`), холодный `GET /api/gli/dataset-status` `≤ 250 мс` (факт `0.20–0.23 с`), тёплый кэш `< 5 мс` (`4–5 мс`). Файлы watch-list `rmli-calibration.ts` (`280/300`) и `gli-ensemble.ts` (`292/300`) **не трогаются**.
2. **Асинхронный прогрев кэша после старта (`server/snapshots.ts`):** однократный `setTimeout(..., 1500).unref()` при старте планировщика вызывает `captureGliForecastSnapshot(getDb(), 20)`, прогревая `WeakMap`-кэш в фоне через 1.5 с после подъёма Express — первый заход пользователя в UI попадает сразу в тёплый кэш `4–5 мс`, а в `useGliPanel.ts` выставляется `FETCH_TIMEOUT_MS = 30_000` мс для ручного `?refresh=1`.
3. **Закрытие 2 P2 кэша `server/gli-dataset.ts`:** добавить `TTL = 5 * 60_000` в `statusCache`/`featuresCache` и дополнить SQL-ключ `gliDatasetStateKey` агрегатом `ROUND(COALESCE(SUM(value), 0), 4)` (`< 0.3 мс`), чтобы `UPSERT`-ревизия значения без смены `COUNT(*)` / `MAX(available_at)` немедленно сбрасывала кэши.

### 1.2. Карта файлов и бюджеты строк (`AGENTS.md §6.1`: `< 300` строк/файл, `< 80` строк/функция)

| Коммит | Путь файла | Было (`16e14e7`) | Бюджет (макс.) | Назначение |
|---|---|---:|---:|---|
| **G3A** | `docs/tech-debt.md` | `719` | `+16` | Запись **`TD-77`** (перф-waiver холодного старта G2 + смягчение кэшем и прогревом) |
| **G3A** | `server/gli-dataset.ts` | `270` | `≤ 280` | P2 G2: TTL `5 мин` для `statusCache`/`featuresCache` + `ROUND(COALESCE(SUM(value),0),4)` в `gliDatasetStateKey` |
| **G3A** | `src/shared/types.ts` | `266` | `≤ 269` | Добавить `"xauusd"` в `FORECAST_METRICS` |
| **G3A** | `src/shared/gli-view-model.ts` (**NEW**) | — | `≤ 235` | Чистая view-model панели GLI (`$`, `%`, детектор расхождения 3 контуров, драфт `source="gli_v1"`, аудит-строки `GLI_G3_UI_STRINGS_FOR_AUDIT`) |
| **G3A** | `server/gli-snapshot.ts` (**NEW**) | — | `≤ 190` | Подкачка хвоста `xauusd` в `observations` (`source="gli_local"`, `0` HTTP, `TD-49=0`), недельный снимок `gli_v1` (`h=20`) и сводка сравнения с `Polymarket` / `WGC` |
| **G3A** | `server/gli-routes.ts` | `71` | `≤ 130` | `POST /api/gli/snapshot` (`requireWriteAccess`) и `GET /api/gli/book-audit` (`no-store`) |
| **G3A** | `server/snapshots.ts` | `271` | `≤ 286` | Недельный вызов `captureGliForecastSnapshot(getDb(), 20)` в `run()` + отложенный стартовый прогрев `1500 мс` (`.unref()`) |
| **G3A** | `src/shared/__tests__/gli-view-model.test.ts` (**NEW**) | — | `≤ 190` | Golden-тесты `GL-T21..GL-T23` + regex-замок нейтрального тона |
| **G3A** | `server/__tests__/gli-snapshot.test.ts` (**NEW**) | — | `≤ 230` | Golden-тесты `GL-T24..GL-T26` на `:memory:` SQLite (связка со `scoreForecast` и `Polymarket`) |
| **G3A** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | `pnpm docs:sync` (снимок `G3A` обязан проходить `pnpm docs:check`) |
| **G3B** | `src/app/components/forecast-labels.ts` | `68` | `≤ 78` | Метка `xauusd`, источник `gli_v1` (`"GLI v1 (ансамбль золота)"`) и `wgc` |
| **G3B** | `src/app/components/useGliPanel.ts` (**NEW**) | — | `≤ 135` | Композабл: параллельная загрузка `forecast` + `book-audit`, таймаут `30_000` мс, раздельные `loadGen`/`snapshotGen`, мгновенная смена `1Д/5Д/20Д/63Д` |
| **G3B** | `src/app/components/GliContoursCard.vue` (**NEW**) | — | `≤ 165` | Индекс `GLI_t ∈ [-100,+100]`, зона, `XAU/USD`, 3 горизонтальных контура + статус согласованности/конфликта, 6 субиндексов, суверенная премия |
| **G3B** | `src/app/components/GliHorizonCard.vue` (**NEW**) | — | `≤ 180` | Выбранный горизонт: `[P10..P90]`, `P(>0)`, блок `HAR-RV-X` + `P(|Δ|>1.5·ATR20)`, чипы 4 каналов, вклады Шепли, `invalidationRu`, OOS-полоса `post-2022`, сравнение с `Polymarket`/`WGC` |
| **G3B** | `src/app/components/GliPanel.vue` (**NEW**) | — | `≤ 150` | Панель «Мониторинг золота GLI (XAU/USD)»: селектор горизонта, «Обновить», «Зафиксировать в Книгу», баннер `!vintagesSynced`, карточки + дисклеймер |
| **G3B** | `src/app/components/MetalsWorkspace.vue` (**NEW**) | — | `≤ 60` | Обёртка вкладки «Драгметаллы» по образцу `MarketWorkspace.vue` (`.data-seg-group` + `<KeepAlive>` + `tab:changed`) |
| **G3B** | `src/app/mount.ts` / `src/ui/tab-hash.ts` / `src/main.ts` | `171`/`31`/`86` | `171`/`32`/`87` | `MetalsCalculator → MetalsWorkspace`, алиас `#gli`, импорт `./styles/gli-panel.css` |
| **G3B** | `src/styles/gli-panel.css` (**NEW**) | — | `≤ 185` | Стили строго на CSS-токенах (dark + light), 1 колонка на `390px` без горизонтального скролла |
| **G3B** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | `pnpm docs:sync` (маршруты `71 → 73`, SFC `108 → 112`, тест-файлы `207 → 209`) |

---

## 2. 📋 Детальное ТЗ — Коммит G3A (View-model, снапшоттер `gli_v1`, аудит против Polymarket и P2 кэша)

**Сообщение коммита:** `feat(gli): G3A gli-view-model, weekly gli_v1 Forecast Book snapshot, Polymarket gold audit and cache checksum/TTL`

### 2.1. Закрытие P2 кэша (`server/gli-dataset.ts`) и метрика `"xauusd"` (`src/shared/types.ts`)

1. В `server/gli-dataset.ts`:
   - Добавить `DATASET_CACHE_TTL_MS = 5 * 60_000` (`generatedAt: number` в записи `statusCache` и `featuresCache`).
   - В `gliDatasetStateKey(db)`: включить `ROUND(COALESCE(SUM(value), 0), 4)` в SQL-запрос по `macro_vintage_obs` (и `ROUND(COALESCE(SUM(close), 0), 2)` для `xauusd` в `chart_candles_daily`), чтобы любая ревизия значения на месте меняла ключ кэша.
2. В `src/shared/types.ts`: добавить `"xauusd"` в массив `FORECAST_METRICS`.
3. В `docs/tech-debt.md`: добавить запись **`TD-77`** (холодный старт `/api/gli/forecast` `~2.8 с ≤ 3.0 с` из-за $\mathcal{O}(P^2)$ `Math.exp` в `computeCalibratedProbUp`; закрыт операционно 5-мин `WeakMap`-кэшем и фоновым прогревом через `1.5 с` после старта в `snapshots.ts`).

### 2.2. Чистая view-model и генератор драфтов (`src/shared/gli-view-model.ts`, NEW, `≤ 235` строк)

Чтобы исключить слепое пятно `.vue` (`AGENTS.md §11`), вся логика форматирования, детекции конфликта контуров и сборки драфта выносится в чистый TS:

1. **Форматирование и геометрия:**
   - переиспользовать `logReturnToPct`, `formatExcessPct`, `formatProbPct`, `bipolarPosition`, `formatPctValue`, `computeRangeBarGeometry` из `./rmli-view-model`;
   - `formatUsdPrice(usd: number | null): string` → `"—"` при `null`, иначе `"3 596.7 $"` / `"3 597 $"`;
   - `formatGliHorizonLabel(h: GliHorizonDays): string`: `1 → "1 дн."`, `5 → "5 дн. (1 нед.)"`, `20 → "20 дн. (1 мес.)"`, `63 → "63 дн. (1 кв.)"`.
2. **Детектор согласованности / конфликта 3 контуров (`describeGliContourAlignment`):**
   - Анализирует `contours` (`market_short`, `intermarket_mid`, `macro_long`):
     - если среди контуров со статусом `!== "neutral_abstain"` одновременно есть `above_baseline` и `below_baseline` → `{ kind: "conflict", textRu: "Расхождение контуров: долгосрочный и краткосрочный горизонты направлены разнонаправленно" }`;
     - если активны `≥ 2` контура одного знака → `{ kind: "aligned", textRu: "Согласованный режим активных контуров" }`;
     - если активен ровно `1` контур (остальные `neutral_abstain`) → `{ kind: "single", textRu: "Активен 1 из 3 контуров; остальные контуры в нейтральном режиме («Не знаю»)" }`;
     - если все `3` в `neutral_abstain` → `{ kind: "abstain", textRu: "Все 3 контура в нейтральном режиме («Не знаю»)" }`.
3. **Построитель драфта для Книги прогнозов (`buildGliForecastDraft`):**
   - Вход: `{ payload: GliForecastPayload; horizon?: GliHorizonDays; madeAtIso?: string }` (дефолт `horizon = 20`).
   - Если `payload.asOf === null || payload.lastCloseUsd === null || !(payload.lastCloseUsd > 0)` или у выбранного горизонта `pointLog === null` → вернуть `null`.
   - Календарный сдвиг `target_date = addDaysIso(payload.asOf, calDays)`: `1 → 1`, `5 → 7`, `20 → 28`, `63 → 91` кал. дн.; `author = "gli:h" + horizon`, `source = "gli_v1"`, `metric = "xauusd"`.
   - **Точное согласование со `scoreForecast` (`server/score.ts:50–63`):**
     - `predicted_value = round2(payload.lastCloseUsd * Math.exp(hz.pointLog))` (`predicted_value > lastCloseUsd ⇔ pointLog > 0`);
     - `status === "above_baseline"` → `direction = "up"`, `probability = round4(hz.probUp)`;
     - `status === "below_baseline"` → `direction = "down"`, **`probability = round4(1 - hz.probUp)`** (вероятность предсказанного направления `down`, чтобы Brier корректно награждал верный прогноз снижения!);
     - `status === "neutral_abstain"` → `direction = null`, `probability = null` (фиксируется `predicted_value` для аудита `MAE` / `pctError` без искажения `Brier` и `directionHit`).
   - `notes`: компактный паспорт `GLI=${gliScore}; status=${hz.status}; vol=${annualVolPct}%; gate=${gatePassed ? "pass" : "hold"}` (`≤ 200` символов).
4. **Словари UI и аудит тона:**
   - `GLI_ABSTAIN_REASON_LABELS_RU`, `GLI_CHANNEL_LABELS_RU`, `GLI_UI_TEXT` + плоский массив `GLI_G3_UI_STRINGS_FOR_AUDIT` (проверяется `GLI_TONE_BANNED_RE` в `GL-T21`).

### 2.3. Серверный снапшоттер и сравнение с Polymarket/WGC (`server/gli-snapshot.ts`, NEW, `≤ 190` строк)

Строго локальный SQLite (`0` HTTP, `0` записей в `chart_candles_daily` — `TD-49 = 0`):

1. **`captureGliObservations(db, tailBars = 120): number`:**
   - Берёт последние `tailBars` свечей `readGoldAxis(db)` и одной транзакцией записывает их `close` в `observations` (`metric = 'xauusd'`, `as_of_date = c.date`, `value = round2(c.close)`, `source = 'gli_local'`) через `ON CONFLICT(metric, as_of_date, source) DO UPDATE SET value = excluded.value`.
   - Это гарантирует, что `scoreForecast` (`MAX_MATCH_DAYS = 7`) всегда находит точные `baselineAtMadeAt` и `actual` на `target_date`, даже если в день `target_date` сервер был выключен.
2. **`captureGliForecastSnapshot(db, horizonDays = 20, nowIso = new Date().toISOString())`:**
   - Вызывает `captureGliObservations(db)` и `payload = buildGliForecastPayload(db)`.
   - Защита свежести базовой точки: если `payload.asOf === null` или `Math.abs(diffCalendarDays(nowIso.slice(0, 10), payload.asOf)) > 7` → не создавать прогноз со сдвинутым `made_at` (`created: false`, `reason: "stale_gold_axis"`).
   - Проверяет недельную идемпотентность через `shouldCreateMarketImpliedSnapshot` по паре `(source = 'gli_v1', metric = 'xauusd', author = 'gli:h' + horizonDays)` (`≥ 7` дней + уникальный `target_date`).
   - Возвращает `{ asOf, horizonDays, observationsUpserted, created: boolean, targetDate: string | null }`.
3. **`buildGliBookComparison(db): GliBookComparisonPayload`:**
   - Читает из `forecasts` и `observations` завершённые и открытые записи по золоту:
     - сводку `SourceScoreSummary` (`summarizeScoresBySource`) для `gli_v1`, `polymarket` (только золотые контракты `author LIKE 'polymarket:%gold%'` или `notes LIKE '%Gold%'`) и `wgc` (`metric IN ('xauusd', 'gold', 'gold_rub') OR source = 'wgc'`);
     - список последних (до `5`) открытых контрактов `Polymarket` по золоту (`author`, `targetDate`, `probability`, `notes`) и последних записей `gli_v1` (`author`, `targetDate`, `predictedValue`, `direction`, `probability`), чтобы пользователь видел их рядом на одной карточке.

### 2.4. Маршруты и планировщик (`server/gli-routes.ts`, `server/snapshots.ts`)

1. В `server/gli-routes.ts`:
   - `POST /api/gli/snapshot` (`requireWriteAccess` строго первым middleware, `Cache-Control: no-store`): валидирует `horizon` (опционально, дефолт `20`, допустимы `1 | 5 | 20 | 63`, иначе `400`), вызывает `captureGliForecastSnapshot(database, horizon)`, возвращает `201` при `created === true`, иначе `200`.
   - `GET /api/gli/book-audit` (`Cache-Control: no-store`, открытое чтение) → `buildGliBookComparison(database)`.
2. В `server/snapshots.ts`:
   - В `run()` после блока `captureRmliForecastSnapshot` добавить изолированный `try { captureGliForecastSnapshot(getDb(), 20); } catch (err) { console.warn("[gli-snapshot]", (err as Error).message); }` *(на первом синхронном проходе при старте пропустить синхронный холодный расчёт через флаг `gliBootWarmed`, запустив его через `setTimeout(..., 1500).unref()`, чтобы не задерживать старт сервера на `2.8 с`)*.

---

## 3. 📋 Детальное ТЗ — Коммит G3B (Панель мониторинга GLI во вкладке «Драгметаллы»)

**Сообщение коммита:** `feat(gli): G3B MetalsWorkspace sub-tab, GliPanel/Contours/Horizon UI, Forecast Book labels and docs:sync`

### 3.1. Подрежим во вкладке «Драгметаллы» (`MetalsWorkspace.vue`, `mount.ts`, `tab-hash.ts`)

1. `MetalsWorkspace.vue` (`≤ 60` строк, строго по образцу `MarketWorkspace.vue`):
   - Переключатель `.data-seg-group` (`role="tablist"`): `Калькулятор и каналы` (`calculator`, по умолчанию) | `Мониторинг GLI (XAU/USD)` (`gli`);
   - `<KeepAlive>` оборачивает `<MetalsCalculator v-if="activeSubTab === 'calculator'" />` и `<GliPanel v-else />`;
   - подписка на `consumeTabSubtab("metals")` и `tab:changed` (`MetalsCalculator.vue` **`+0` строк!**).
2. В `src/app/mount.ts`: в `mountMetalsCalculator()` монтировать `MetalsWorkspace` вместо `MetalsCalculator` (`+1/-1`).
3. В `src/ui/tab-hash.ts`: добавить алиас `gli: { tab: "metals", subtab: "gli" }` (переход по `#gli` открывает «Драгметаллы» сразу на панели `GLI`).

### 3.2. Композабл и компоненты панели (`useGliPanel.ts`, `GliPanel.vue`, `GliContoursCard.vue`, `GliHorizonCard.vue`)

1. `useGliPanel.ts` (`≤ 135` строк):
   - состояние: `horizon = ref<GliHorizonDays>(20)`, `data`, `bookAudit`, `loading`, `error`, `snapshotBusy`, `snapshotNote`;
   - `FETCH_TIMEOUT_MS = 30_000`; раздельные счётчики поколений `loadGen` и `snapshotGen` с гарантированным сбросом `loading`/`snapshotBusy` в `finally`;
   - переключение горизонта `1Д / 5Д / 20Д / 63Д` переключает `data.horizons[horizon]` мгновенно на клиенте (`0` лишних HTTP-запросов!);
   - `captureSnapshot()` вызывает `POST /api/gli/snapshot` с захваченным до `await` горизонтом, корректно обрабатывает `401/403` (текст про вход для записи), `201`, `200` (уже зафиксировано на этой неделе) и обновляет `bookAudit`.
2. `GliContoursCard.vue` (`≤ 165` строк):
   - шапка сводки: индекс `GLI_t` (`−100 … +100`) с биполярным индикатором, нейтральный бейдж зоны (`zoneLabelRu`), текущее закрытие `XAU/USD` и дата `asOf`;
   - плашка согласованности 3 контуров (`describeGliContourAlignment`: подсвечивает в т.ч. конфликт контуров);
   - 3 горизонтальные строки контуров (`market_short · 5д`, `intermarket_mid · 20д`, `macro_long · 20д`): статус, допущенные факторы (`ust_slope_10y2y` или `—`), `DM t`, `BSS`, `Гейт`;
   - сетка 6 субиндексов (`dollar_pressure .. positioning_cot`) и индикатор **«Суверенная премия золота»** (`zScore`, серия баров `ewmaStreakBars`, статус прогрева `warmupComplete`).
3. `GliHorizonCard.vue` (`≤ 180` строк):
   - направленный блок выбранного горизонта: статус, ожидаемое отклонение `%`, интервальная полоса `[P10..P90]` с нулевой риской, `P(> 0)`, причины `abstain`;
   - **вторая ось — волатильность `HAR-RV / HAR-RV-X`:** прогноз годовой вол. `%`, режим (`Сжатие / Нормальный / Расширение`), вероятность крупного хода `P(|Δ| > 1.5·ATR20)`;
   - **чипы окупаемости 4 каналов золота** (`Биржа 0.1%`, `БПИФ 1.0%`, `ОМС 1.5%`, `Слитки 6.0%`: покрывает / не покрывает ожидаемый ход);
   - **вклады Шепли** (`topDrivers`) + плашка условия отмены сценария (`invalidationRu`) + компактная строка OOS-аудита `post-2022` (`DM t`, `RMSE-доля`, `BSS`, `Net Ann`, `Покрытие 80%`);
   - компактный блок **«Аудит в Книге прогнозов: GLI v1 vs Polymarket / WGC»** (сравнение `Всего / Оценено / MAE / Brier` и открытых контрактов золота).
4. `forecast-labels.ts` (`≤ 78` строк) и `gli-panel.css` (`≤ 185` строк):
   - подписи `xauusd`, `gli_v1`, `wgc`; стили строго на токенах `var(--color-*)` / `var(--bg-*)` (обе темы, `390px` без горизонтального переполнения).

---

## 4. 🛡 Граничные случаи & Защита архитектуры

- **Инвариант полярности `Brier` при `below_baseline`:** если `status === "below_baseline"` и `probUp = 0.406`, в `forecasts.direction` пишется `"down"`, а в `forecasts.probability` — строго **`1 - 0.406 = 0.594`** (вероятность реализации предсказанного направления `down`), иначе `scoreForecast` оштрафует точный прогноз снижения!
- **Защита от устаревшей оси `xauusd`:** если свечи `xauusd` в БД старше `7` календарных дней от `nowIso`, `captureGliForecastSnapshot` обновляет `observations`, но пропускает вставку в `forecasts` (`reason: "stale_gold_axis"`), исключая прогнозы без базовой точки `baselineAtMadeAt`.
- **Пустая БД / несинхронизированные винтажи:** при `vintagesSynced === false` `GliPanel.vue` показывает спокойный информационный баннер (без красной аварии), все карточки рендерятся с `"—"` и статусом `neutral_abstain` без ошибок консоли.

---

## 5. 🧪 Проверочные golden-кейсы (обязательны в `vitest`, `0` живой сети)

| ID | Файл теста | Что проверяет | Входные данные → Ожидаемый результат |
|---|---|---|---|
| **GL-T21** | `gli-view-model.test.ts` | EN+RU regex-замок тона G3 и форматирование | Все строки `GLI_G3_UI_STRINGS_FOR_AUDIT` дают `0` совпадений с `GLI_TONE_BANNED_RE`; `formatExcessPct(-0.01156)` → `"−1.2%"`, `±0.0001` → `"0.0%"` |
| **GL-T22** | `gli-view-model.test.ts` | Детектор конфликта 3 контуров (`describeGliContourAlignment`) | `macro_long = above_baseline` + `market_short = below_baseline` → `kind === "conflict"`; 1 активный + 2 `neutral_abstain` → `kind === "single"`; все 3 `neutral_abstain` → `kind === "abstain"` |
| **GL-T23** | `gli-view-model.test.ts` | Генератор драфта `buildGliForecastDraft` (знак + полярность `Brier`) | `lastCloseUsd = 3600`, `h = 20`: (а) `below_baseline`, `pointLog = -0.02`, `probUp = 0.40` → `predicted_value = 3528.72`, `direction = "down"`, **`probability = 0.60`**; (б) `neutral_abstain` → `direction = null, probability = null`, `predicted_value` конечен |
| **GL-T24** | `gli-snapshot.test.ts` | Полный цикл `captureGliForecastSnapshot` → `scoreForecast` (`server/score.ts`) | Снимок `h = 20` на `asOf = 2026-11-01` (`3600 $`, `below_baseline`, `probUp = 0.40`), факт `2026-11-29` (`3500 $`) в `observations` → `scoreForecast` даёт `directionHit === true` и **`brier = (0.60 - 1)^2 = 0.16`** (а не `0.36`!), недельная идемпотентность (`2-й` вызов → `created: false`) |
| **GL-T25** | `gli-snapshot.test.ts` | Сравнение `buildGliBookComparison` (`gli_v1` vs `Polymarket` gold + `WGC`) и защита свежести `> 7` дн. | В `:memory:` БД лежат оценённый `gli_v1`, золотой контракт `polymarket:will-gold-gc-hit-...`, незолотой `polymarket:will-crude-oil-...` и `wgc` → в `polymarketGold` попадает только золотой контракт (`oil` отфильтрован!); при `nowIso > asOf + 10 дн.` вставка в `forecasts` пропускается |
| **GL-T26** | `gli-snapshot.test.ts` | HTTP `POST /api/gli/snapshot` (`401/400/201/200`), `GET /api/gli/book-audit`, P2 checksum кэша и `TD-49 = 0` | Без токена `401`, невалидный `horizon: 99` → `400`, валидный → `201` затем `200`; `UPSERT` нового `value` того же `obs_date` без смены `COUNT/MAX` меняет `gliDatasetStateKey`; `chart_candles_daily` неизменна |

---

## 6. ✅ Definition of Done (обязательно для кодера, `AGENTS.md §9`)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (на снимке `G3A` и на `G3B`)
- [ ] `pnpm test` — все зелёные (`209` тест-файлов, включая `gli-view-model.test.ts` и `gli-snapshot.test.ts`, кейсы `GL-T21..GL-T26`)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/gli/forecast` = 200 (`< 5 мс` после стартового прогрева), `GET /api/gli/book-audit` = 200
- [ ] `docker build .` — **не требуется** (dev-only)
- [ ] браузерный смок `.vue` (TS 7 слеп к шаблонам): вкладка «Драгметаллы» переключает `Калькулятор и каналы` ↔ `Мониторинг GLI (XAU/USD)`, хэш `#gli` открывает панель напрямую, смена `1Д/5Д/20Д/63Д` работает без сетевых запросов, «Зафиксировать в Книгу» корректно отрабатывает, «Книга прогнозов» отображает `GLI v1 (ансамбль золота)`; обе темы (dark/light) и ширина `390px` без горизонтального overflow и ошибок консоли
- [ ] `grep -rn "as any\|@ts-ignore\|@ts-expect-error" src/ server/` → 0
- [ ] секреты только из серверного `.env`; `POST /api/gli/snapshot` закрыт `requireWriteAccess`
- [ ] расчётная логика проверена числовыми кейсами (`GL-T22..GL-T25`: полярность `Brier`, конфликт контуров, фильтрация золотых контрактов `Polymarket`)
- [ ] диф минимален (`AGENTS.md §6.7`): все файлы `< 300` строк, все функции `< 80` строк; запись `TD-77` в `docs/tech-debt.md`; весь anti-scope (`MetalsCalculator.vue`, `ForecastBook.vue`, watch-list G2) `+0` строк
- [ ] документация синхронна: `pnpm docs:sync` выполнен в обоих коммитах, `pnpm docs:check` зелёный
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
