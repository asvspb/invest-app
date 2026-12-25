# ТЗ: Этап M5 — Мост «Макро → Портфель и Книга прогнозов» (M5.1 + M5.2)

- **Статус:** Готово к реализации (2 поимённых коммита: A + B)
- **Роль-автор:** Architect & TechLead
- **Базовый коммит (`origin/master`):** `03e75b2` (2026-12-24, после закрытия Этапа M4 `953dc29` + `9aa176d`)
- **Связанные документы:** `AGENTS.md`, `docs/roadmap-macro-intermarket.md` (§3 Этап M5, §5), `docs/data-sources.md` (§5, §5.6)
- **Инварианты:** `0` новых npm-зависимостей, `0` новых внешних API, **1 идемпотентная колонка** (`policy_versions.macro_passport_json`), `TD-49` (`0` записей синтетики в `chart_candles_daily` / `chart_feed_meta`), **строго `0` синхронных HTTP-вызовов** при захвате макро-паспорта и при фиксации `market_implied`, макро-паспорт **не меняет** веса портфеля / ордера / гейты `G1–G8`, все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch(() => {})`, нейтральный тон (0 торговых глаголов — работает regex-замок), поимённый `git add`, **полный `pnpm test` и `docs:check` строго ДО Коммита A**.

> **Подэтап M5.3 (глобальные стресс-якоря `VIX`, `US10Y − US02Y`) осознанно НЕ входит в это ТЗ:** по правилу `docs/data-sources.md §5.6` он запускается только после 3 месяцев ручного наблюдения в `observations`/`forecasts`.

---

## 0. Шаг 0 кодера (обязательно до старта)

1. Сверить `git log --oneline -5` (ожидается `03e75b2`).
2. Проверить свободный ID в `docs/tech-debt.md`: `grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`.
3. Сверить размеры (`wc -l`):
   - `server/portfolio-schema.ts` (`78`), `server/portfolio-store.ts` (`294` — максимум `+1` строка!), `server/portfolio-routes.ts` (`236`), `server/portfolio-rebalance-confirm.ts` (`274`), `server/forecastRoutes.ts` (`203`), `server/snapshots.ts` (`246`), `server/server.ts` (`280` — НЕ ТРОГАТЬ!);
   - `src/app/components/PortfolioPolicyHistory.vue` (`147`), `src/app/components/PortfolioPlanPanel.vue` (`125`), `src/app/components/usePortfolioPlan.ts` (`148`), `src/app/components/ForecastBook.vue` (`207`), `src/app/components/useForecastBook.ts` (`227`), `src/app/components/forecast-labels.ts` (`44`);
   - Watch-list (НЕ ТРОГАТЬ): `useAdvisorGates.ts` (`291`), `usePortfolio.ts` (`282`), `PortfolioView.vue` (`271`), `portfolio-workspace.css` (`293`).

---

## 1. Архитектурные решения и Blast Radius

### 1.1. M5.1 — Макро-паспорт в политиках «Портфеля» (`policy_versions`) и плане ребалансировки

1. **Контракт и нейтральный форматер (`src/shared/macro-passport.ts`, новый):**
   - `MacroPassport` (`version: 1`, `capturedAt`, `asOf`, `stress`, `rotation`, `valuation`, `breadth`):
     - `stress`: `{ level, score, headline, zcycSlope10y2yPp, ksExpect1yPp, liqSpreadPp } | null`
     - `rotation`: `{ verdict, labelRu, scoreCount, ofz3to5yYtmPct } | null`
     - `valuation`: `{ erpSpread5yPp, erpRegime, dividendYield12mPct } | null`
     - `breadth`: `{ status, pctAboveSma50, pctAboveSma200, loadedTickers } | null`
   - `parseMacroPassport(raw: string | null | undefined): MacroPassport | null` — безопасный `JSON.parse` + проверка `version === 1`; никогда не бросает исключений на `null` / старых политиках / битом JSON.
   - `formatMacroPassportSummary(passport: MacroPassport | null): string` — компактная однострочная сводка (например: `Стресс: умеренный (2) · КБД −0,85 п.п. · Ротация: ФДМ/ОФЗ · ERP −5,5 п.п. · Ширина >50: 44%`); 0 торговых глаголов (regex-замок).
   - `MACRO_PASSPORT_NOTE_RU`: `"Снимок макро-среды на момент среза. Фиксируется автоматически для ретроспективного аудита решений и не меняет веса портфеля."`
2. **Локальный захват паспорта без сети (`server/macro-passport.ts`, новый):**
   - `captureMacroPassport(db: Database.Database, nowIso?: string): MacroPassport`:
     - Читает базовые ряды **строго из локального SQLite** (`readDailyCandles` — `0` HTTP-запросов, `TD-49 = 0`), переиспользуя существующие чистые функции:
       - `stress` — `computeSyntheticDailySeries` + `evaluate*Axis` + `assembleSystemicStress` по локальным хвостам (`RU02Y`, `RU10Y`, `KEYRATE`, `RUSFAR`, `cb.f`, `USDRUB.CBR`, `GLDRUB_TOM`/`XAU`, `IMOEX`);
       - `rotation` — `computeRotationSignals` по локальным `KEYRATE`, `RUSFAR`, `IMOEX`, `MCFTR` и `ytmOfz3to5y` как среднее последних значений `RU03Y`/`RU05Y` (или доступной ноги);
       - `valuation` — `computeErpSnapshot` по локальным `MCFTR`, `IMOEX`, `RU05Y`, `RUSFAR`;
       - `breadth` — `computeMarketBreadth` по 25 тикерам `MOEX_CROSS_SECTION_UNIVERSE` + `IMOEX`.
     - Каждый из 4 блоков независим и деградирует в `null` при отсутствии данных в БД; на пустой `:memory:` БД возвращает валидный `MacroPassport` с `null`-блоками и никогда не падает.
   - `attachPolicyMacroPassport(db, policyId, passport): PolicyRow` — обновляет `policy_versions.macro_passport_json` и возвращает строку (оставляет `server/portfolio-store.ts` на `295/300` — только `+1` строка в интерфейсе `PolicyRow`!).
3. **Идемпотентная колонка БД (`server/portfolio-schema.ts`):**
   - Добавить `macro_passport_json TEXT` в `CREATE TABLE IF NOT EXISTS policy_versions (...)`.
   - В `applyPortfolioSchema(db)` проверить `PRAGMA table_info(policy_versions)` и выполнить `ALTER TABLE policy_versions ADD COLUMN macro_passport_json TEXT`, если колонка отсутствует на существующей БД.
4. **Интеграция в роуты «Портфеля»:**
   - `POST /api/portfolio/policies` (`server/portfolio-routes.ts`): после `approvePolicy` в `try/catch` (`console.warn`, не роняем утверждение политики!) вызывать `attachPolicyMacroPassport(db, policy.id, captureMacroPassport(db))`.
   - `GET /api/portfolio/rebalance-plan` (`server/portfolio-rebalance-confirm.ts`): приложить `macroPassport` (best-effort `try/catch → null`) и `macroPassportNoteRu` в JSON-ответ, не изменяя расчёт ордеров и `gatesAfter`.

### 1.2. M5.2 — Рыночные ожидания (`source="market_implied"`) и скоринг по источникам в «Книге прогнозов»

1. **Чистое ядро калибровки (`src/shared/forecast-calibration.ts`, новый):**
   - Константы: `MARKET_IMPLIED_SOURCE = "market_implied"`, `MARKET_IMPLIED_AUTHOR = "cbr-zcyc:ru01y"`, `MARKET_IMPLIED_HORIZON_DAYS = 365`, `MARKET_IMPLIED_MIN_CADENCE_DAYS = 7`, `DIRECTION_FLAT_BAND_PP = 0.25`.
   - `buildMarketImpliedForecast({ asOf, ru01yYtmPct, keyRatePct, nowIso })`:
     - Переиспользует `TERM_PREMIUM_PP[1]` (`0.2` п.п.) из `implied-money-rate.ts` → `predicted_value = round2(ru01yYtmPct - 0.2)`.
     - `metric: "key_rate"` (совпадает с ежедневными фактами `observations.metric = 'key_rate'` от `snapshotCbr()` → автоматический скоринг по наступлении `target_date`!).
     - `target_date = addDaysUtc(asOf, 365)`, `horizon_days = 365`, `probability: null` (кривая ОФЗ даёт точечное ожидание, а не вероятность события — честный `brier: null`).
     - `direction`: при `keyRatePct !== null` → `"up"` если `diff > 0.25`, `"down"` если `diff < -0.25`, иначе `"flat"`; при `keyRatePct === null` → `null`.
     - `notes`: `"КБД ОФЗ 1Y X% − премия 0.20 п.п. = Y% (КС на YYYY-MM-DD: Z%)"`.
   - `shouldCreateMarketImpliedSnapshot(lastMadeAtIso, nowIso, existingTargetDates, targetDate)`:
     - Возвращает `false`, если от `lastMadeAtIso` прошло `< 7` календарных дней ИЛИ запись с таким `target_date` уже есть (защита от засорения `forecasts` ежечасным `startSnapshots()`).
   - `summarizeScoresBySource(scored: readonly ScoredForecast[]): SourceScoreSummary[]`:
     - Группирует по `forecast.source`: `source`, `totalCount`, `evaluatedCount`, `mae` (среднее `|absError|`), `meanBias` (среднее знаковое `absError = actual - predicted`), `directionHitPct`, `directionSample`, `avgBrier`, `brierSample`.
     - Сортировка: `evaluatedCount DESC`, затем `mae ASC` (`null` в конце), затем `source ASC`.
2. **Серверный снимок и роуты (`server/market-implied-snapshot.ts` + `server/snapshots.ts` + `server/forecastRoutes.ts`):**
   - `captureMarketImpliedForecast(db, nowIso?)`: читает `readMoneyMarket(db)` (1Y) и последнюю `KEYRATE` (`readDailyCandles(db, "KEYRATE")`, fallback на последнюю `observations` `metric='key_rate'`), проверяет идемпотентность (`>= 7` дн. и уникальность `target_date`), пишет строку `source = "market_implied"` в `forecasts`. Строго `0` HTTP-вызовов.
   - `server/snapshots.ts`: вызов `captureMarketImpliedForecast(getDb())` внутри `run()` (в `try/catch`, `console.warn`).
   - `server/forecastRoutes.ts`:
     - `GET /api/fc/score` — контракт не меняется (возвращает `ScoredForecast[]`).
     - `GET /api/fc/score/by-source` (`Cache-Control: no-store`) — `{ sources: SourceScoreSummary[], totalEvaluated: number }`.
     - `POST /api/fc/market-implied/snapshot` (защищён существующим `app.use("/api/fc", requireWriteAccess)` в `server/server.ts`) — ручная фиксация среза с соблюдением недельной идемпотентности (`201` при создании, `200` при `created: false`).

---

## 2. Коммит A — Чистое ядро M5.1/M5.2, миграция колонки, серверные роуты и тесты

**Сообщение коммита:** `feat(macro): M5 policy/rebalance macro passport, market_implied calibration snapshot and source scoring`

### 2.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/shared/macro-passport.ts` (**новый**) | `≤ 155` | `MacroPassport` (v1), `MACRO_PASSPORT_NOTE_RU`, `parseMacroPassport`, `formatMacroPassportSummary` |
| `src/shared/forecast-calibration.ts` (**новый**) | `≤ 150` | `buildMarketImpliedForecast`, `shouldCreateMarketImpliedSnapshot`, `summarizeScoresBySource`, константы |
| `server/portfolio-schema.ts` (`78`) | `≤ 98` | Колонка `macro_passport_json TEXT` в `policy_versions` + идемпотентный `ALTER TABLE` в `applyPortfolioSchema` |
| `server/portfolio-store.ts` (`294`) | **`≤ 296`** | Только `macro_passport_json?: string \| null` в `PolicyRow` (`+1` строка) |
| `server/macro-passport.ts` (**новый**) | `≤ 170` | `captureMacroPassport(db)` (0 HTTP, `TD-49 = 0`, graceful degradation) + `attachPolicyMacroPassport(db, policyId, passport)` |
| `server/portfolio-routes.ts` (`236`) | `≤ 252` | Best-effort `captureMacroPassport` + `attachPolicyMacroPassport` в `POST /api/portfolio/policies` |
| `server/portfolio-rebalance-confirm.ts` (`274`) | `≤ 286` | `macroPassport` и `macroPassportNoteRu` в ответе `buildRebalanceResponse` (read-only, best-effort) |
| `server/market-implied-snapshot.ts` (**новый**) | `≤ 110` | `captureMarketImpliedForecast(db, nowIso?)` (из `readMoneyMarket` + `KEYRATE`, недельная идемпотентность, 0 HTTP) |
| `server/snapshots.ts` (`246`) | `≤ 254` | Вызов `captureMarketImpliedForecast(getDb())` в `run()` с `try/catch` |
| `server/forecastRoutes.ts` (`203`) | `≤ 238` | `GET /api/fc/score/by-source` (`no-store`) + `POST /api/fc/market-implied/snapshot` |
| `src/shared/__tests__/macro-passport.test.ts` (**новый**) | `≤ 190` | Тесты `MP1–MP3` (парсинг, сводка, regex-замок тона), `FC1–FC4` (implied расчёт/направление, 7-дневная идемпотентность, `summarizeScoresBySource`) |
| `server/__tests__/macro-m5.test.ts` (**новый**) | `≤ 220` | Тесты `SRV-MP1..2` (миграция старой таблицы, `POST /api/portfolio/policies`, `TD-49 = 0`, пустая БД) и `SRV-FC1..2` (идемпотентный snapshot, `/api/fc/score/by-source`) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` по дереву Коммита A |

### 2.2. Проверочные golden-кейсы Коммита A

- **MP1–MP3:** `parseMacroPassport(null)` и битый JSON → `null`; валидный v1 → структурированный объект; `formatMacroPassportSummary` возвращает нейтральную строку (regex-замок без торговых глаголов зелёный).
- **FC1:** `ru01yYtmPct = 15.20`, `keyRatePct = 16.00`, `asOf = "2026-12-24"` → `predicted_value = 15.00`, `direction = "down"`, `probability = null`, `target_date = "2027-12-24"`; при `diff = 0.20` (`|diff| <= 0.25`) → `direction = "flat"`.
- **FC2:** `shouldCreateMarketImpliedSnapshot`: через 3 дня → `false`; через 7 дней и новой `target_date` → `true`; при совпадении `target_date` → `false`.
- **FC3–FC4 (`summarizeScoresBySource`):** 3 источника (`market_implied`, `cbr_survey`, `manual`) с известными `actual`/`predicted`/`direction`/`brier` → точные `mae`, `meanBias`, `directionHitPct`, `avgBrier` и сортировка по `evaluatedCount DESC, mae ASC`.
- **SRV-MP1:** БД с таблицей `policy_versions` **без** `macro_passport_json` → `applyPortfolioSchema(db)` добавляет колонку без потери строк; повторный вызов идемпотентен; `POST /api/portfolio/policies` сохраняет валидный `macro_passport_json`, `TD-49 = 0`.
- **SRV-FC1–FC2:** `POST /api/fc/market-implied/snapshot` первый раз → `201` (`created: true`, `source === "market_implied"`), повторно → `200` (`created: false`); `GET /api/fc/score/by-source` возвращает сводку по источникам с `Cache-Control: no-store`.

**Гейт перед Коммитом A:** `pnpm run typecheck && pnpm run typecheck:node && pnpm test && pnpm docs:check` — 100% зелёные!

---

## 3. Коммит B — UI Макро-паспорт в «Портфеле» + Сравнение источников в «Книге прогнозов» + docs

**Сообщение коммита:** `feat(ui): M5 macro passport in Portfolio policy/rebalance and source calibration in Forecast Book`

### 3.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/PortfolioPolicyHistory.vue` (`147`) | `≤ 185` | Отображение компактной строки макро-паспорта у политик с `macro_passport_json` + блок «Макро-фон при утверждении» в модалке активации политики |
| `src/app/components/usePortfolioPlan.ts` (`148`) | `≤ 158` | Опциональные поля `macroPassport?: MacroPassport \| null` и `macroPassportNoteRu?: string` в `RebalancePlan` |
| `src/app/components/PortfolioPlanPanel.vue` (`125`) | `≤ 155` | Компактная справочная полоса «Макро-фон среза» над таблицей ордеров плана ребалансировки (если `plan.macroPassport` заполнен) |
| `src/app/components/forecast-labels.ts` (`44`) | `≤ 62` | `SOURCE_LABELS` (`market_implied`, `cbr_survey`, `polymarket`, `metaculus`, `manual`) и хелпер `sourceLabel(source)` |
| `src/app/components/useForecastBook.ts` (`227`) | `≤ 258` | `snapshotBusy` и `captureMarketImplied()` (`POST /api/fc/market-implied/snapshot` с таймаутом и обработкой 401/403/сетевых ошибок) |
| `src/app/components/ForecastBook.vue` (`207`) | `≤ 262` | `sourceLabel` в таблице прогнозов; кнопка «Зафиксировать ОФЗ 1Y» с toast-откликом; во вкладке «Скоринг» — сводная таблица «Точность по источникам» через `summarizeScoresBySource(scored)` |
| `src/styles/portfolio.css` (`166`) | `≤ 198` | Стили `.pf-policy-macro` и `.pf-plan-macro` (обе темы через токены, `390px`) |
| `src/styles/data-workspace.css` (`242`) | `≤ 268` | Стили блока `.fc-source-summary` в «Книге прогнозов» (обе темы, `390px`) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` по дереву Коммита B |

### 3.2. Граничные случаи Коммита B

- Старые политики в `policy_versions` с `macro_passport_json = null` отображаются без пустых строк и без ошибок консоли.
- Кнопка «Зафиксировать ОФЗ 1Y» при повторном нажатии в ту же неделю показывает информативный toast («Ориентир ОФЗ 1Y уже зафиксирован на этой неделе»), при `401/403` — понятное сообщение об открытии write-сессии.
- Во вкладке «Скоринг» при 0 оценённых прогнозов сводная таблица источников не показывает мусор/NaN (корректные `—` или скрыта при `scored.length === 0`).
- `390px` и обе темы (`dark`/`light`): все новые блоки читаемы, `0` горизонтального overflow.

---

## 4. Anti-scope (НЕ ТРОГАТЬ, `+0` строк)

- `server/server.ts` (`280/300`)
- `src/app/components/useAdvisorGates.ts` (`291/300`), `src/app/components/usePortfolio.ts` (`282/300`), `src/app/components/PortfolioView.vue` (`271/300`), `src/styles/portfolio-workspace.css` (`293/300`)
- `src/shared/__tests__/macro-regime-series.test.ts` (`299/300`)
- Расчётная логика весов, ордеров ребалансировки (`src/shared/portfolio-rebalance*.ts`) и гейтов `G1–G8` (`src/shared/portfolio-gates*.ts`).
- Подэтап **M5.3** (`^VIX`, `US10Y − US02Y`) — отложен до истечения 3 месяцев ручного наблюдения (`docs/data-sources.md §5.6`).

---

## 5. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm run typecheck` и `pnpm run typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные **до Коммита A** и **после Коммита B**
- [ ] `pnpm run build` — `dist/` + `dist/server/server.js` собраны
- [ ] `pnpm docs:sync` + `pnpm docs:check` — зелёные на снимке A и на снимке B
- [ ] `wc -l` всех новых/изменённых файлов `< 300`, все функции `< 80` строк (`server/portfolio-store.ts ≤ 296`)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`
- [ ] Живой `curl`-смок на стенде (без мутации боевых портфельных политик без нужды — проверку записи политик прогонять на копии БД или с последующей очисткой тестового среза, если требуется):
  - `GET /api/portfolio/rebalance-plan` (при наличии активной политики) → `macroPassport` в ответе;
  - `GET /api/fc/score/by-source` → `200`, `Cache-Control: no-store`, валидный `{ sources, totalEvaluated }`;
  - `POST /api/fc/market-implied/snapshot` (1-й вызов `201 created: true`, повторный `200 created: false`);
  - `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` === `0` (`TD-49`).
- [ ] Браузерный смок (обе темы `dark`/`light` + `390px`, `0` ошибок консоли):
  - «Портфель» → история политик и вкладка плана ребалансировки: отображается макро-паспорт (без падения на старых политиках без паспорта);
  - «Книга прогнозов» → список прогнозов (`Рынок ОФЗ (implied)`), кнопка «Зафиксировать ОФЗ 1Y», вкладка «Скоринг» → таблица «Точность по источникам».
- [ ] Ровно 2 поимённых коммита (A и B), без `git add -A` / `git add .`.
- [ ] В отчёте исполнителя — результаты живого смока + список пропущенного и оставшихся рисков.
