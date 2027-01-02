# ТЗ-1 — Legislative Watch: законодательный слой (актуализация рев. 2)

> **Статус:** ТЗ для кодера (первое в связке «Законодательный слой → Календарь событий РФ», решение владельца 2027-01-02).
> **Коммит-база:** `origin/master` `54e63f5` (сверить `git log -3` перед стартом).
> **Роль и формат:** `docs/ai/architect.md`, эталон `docs/ai/example-spec.md`, SSOT — `AGENTS.md` (при конфликте главнее `AGENTS.md`).
> **Преемственность:** заменяет черновик от 16.10.2026; проектируется как прямой поставщик данных для ТЗ-2 (`docs/ai/spec-event-calendar-ru.md`) без последующей переделки схемы и контрактов.

---

## 🏗 Архитектурный разбор & Blast Radius

### Проблема и принцип

Законодательные изменения (НДФЛ, ИИС-3, ЛДВ, отраслевые пошлины/налоги, правила для квалинвесторов и ЗПИФ) сейчас живут в markdown-инбоксе (`docs/legislation-watch-inbox.md`) и разрозненных константах. Между тем у законопроекта есть жизненный цикл за месяцы до вступления в силу — это единственный слой, где будущее изменение правил известно с датой.

Принцип **двухфазности**:
1. Пока законопроект движется (`introduced` → `first_reading` → `second_reading` → `passed`) — вероятностная оценка (`probability ∈ [0, 1]`); на поздней стадии (`passed`/`signed`) с высокой вероятностью секторный светофор получает **pre-red** до вступления в силу.
2. С момента подписания (`signed`) и вступления в силу (`in_force`) — детерминированный факт: запись попадает в «Книгу прогнозов» (`forecasts`, `source='legislation'`, `metric='event'`), в «Календарь событий» (ТЗ-2), а при наличии налоговых/расчётных `impact_rules` генерирует явную задачу `ruleUpdateTask` для кодера (**никогда не автоправку констант**).

Автоматический парсинг СОЗД/pravo.gov.ru в ТЗ-1 **намеренно не делаем** (нет официального стабильного API, правовые тексты требуют человеческой верификации) — сначала живой ручной контур с API и компактным UI-дровером.

### Актуализация против черновика 16.10.2026 (проверено по `54e63f5`)

1. **Секторный справочник (`src/shared/sector-rules.ts`):** содержит **8 ключей**: `energy`, `it`, `oilgas`, `metals`, `consumer`, `finance`, `chemicals`, `realestate`. В инбоксе `LW-001` стояли несуществующие `banks, funds` → исправляем при переносе на `finance` (для ЗПИФ используется `impact_rules = 'zipif_tax'`, а не фейковый сектор).
2. **`TD-25` закрыт 04.12.2026 (`docs/tech-debt.md`):** шкала 363-ФЗ подтверждена двумя независимыми источниками, а проценты по вкладам разделены с общей шкалой в `src/shared/advisor-tax.ts`. Примечания `LW-001` в инбоксе устарели и обновляются в рамках ТЗ-1.
3. **Статус 363-ФЗ на 2027-01-02:** закон подписан `2026-11-30`, `effective_date = '2027-01-01'` уже наступила — запись `LW-001` переносится с фиксацией перехода `signed (2026-11-30) → in_force (2027-01-01)`.
4. **Защита записи (`server/write-access.ts`, TD-13 + `write-session`):** все мутации `POST/PATCH/DELETE /api/legislation*` обязаны идти через `requireWriteAccess`; чтение `GET /api/legislation*` открыто без авторизации (данные публичные).
5. **Оценка перевода вкладок «Банк» и «Облигации» на шкалу НДФЛ 2027 (ответ на §0 постановки):**
   - **Вкладка «Банк» (`src/shared/deposit.ts` → `calculateTax` → `applyProgressiveTax`):** по п. 1.1 ст. 224 и ст. 214.2 НК РФ (зафиксировано при закрытии `TD-25` 04.12.2026) проценты по банковским вкладам облагаются по **отдельной пассивной шкале 13 % до 2,4 млн ₽ / 15 % свыше 2,4 млн ₽** (363-ФЗ 5-ступенчатую шкалу 18/20/22 % на вклады не распространяет). Перевод «Банка» на 13–22 % **не требуется и был бы ошибкой**; в ТЗ-1 достаточно поправить устаревшую заметку в `docs/legislation-watch-inbox.md`.
   - **Вкладка «Облигации» (рублёвые, `src/shared/bonds-v2.ts`):** сейчас вызывает `applyProgressiveTax` (13/15 % для всех лет), тогда как валютные/замещающие (`src/shared/bond-fx-tax.ts`) ветвятся по `year >= 2027 ? applyProgressiveTax2027 : applyProgressiveTax`. **Решение: перевод расчётного ядра «Облигаций» НЕ входит в ТЗ-1.** По инварианту ТЗ-1 §4, изменение расчётных формул и golden-тестов (`bonds-v2.test.ts`, `tax.test.ts`) всегда оформляется **отдельной задачей с ручной сверкой НК ст. 224 п. 1.1** (разделение базы ЦБ/купонов vs общей базы). ТЗ-1 лишь автоматически выдаёт для `LW-001` сигнал `ruleUpdateTask` о расхождении.

### Совместимость с ТЗ-2 («Календарь событий»)

Чтобы ТЗ-2 потреблял `legislative_watch` напрямую без миграций и переписывания ТЗ-1, закладываем сразу:
- стабильный код `code` (`LW-001`), поля `effective_date`, `stage_date`, `date_unconfirmed` (0|1), `importance` (`high|med|low`), `source_name`, `impact_tickers` (CSV нормализованных тикеров, напр. `SBER.TQBR,VTBR.TQBR`), `impact_sectors`, `impact_rules`;
- чистую функцию-проектор `projectLegislationToCalendarItems(row)` в `src/shared/legislation-rules.ts`, возвращающую готовые календарные элементы (`effective_date` и актуальную дату стадии) в едином формате даты `YYYY-MM-DD` (`Europe/Moscow`).

### Blast Radius и лимиты строк (проверено на `54e63f5`)

| Файл | Сейчас | План | Роль |
|---|---:|---|---|
| `src/shared/legislation-types.ts` | новый | ~110L | Контракты `LegislativeRow`, `LegislativeImpact`, `LegislativeHorizonItem`, `LegislativeCalendarProjection` (не раздуваем `types.ts`, который уже 268L) |
| `src/shared/legislation-rules.ts` | новый | ~190L | Справочники стадий/категорий/правил, валидаторы, чистые `mapLegislationToImpact`, `projectLegislationToCalendarItems`, `computeLastUpdatedDays` |
| `src/shared/sector-types.ts` | 51L | ~62L | +`legislativeHorizon?: LegislativeHorizonItem[]` в `SectorSnapshot` |
| `src/shared/sector-rules.ts` | 171L | ~190L | +опц. `legislativePreRed?: { title: string; stage: string }` в `TrafficLightInput` |
| `server/legislation-schema.ts` | новый | ~65L | Идемпотентный DDL `legislative_watch` + `legislative_stage_history` + индексы |
| `server/db.ts` | 92L | ~95L | +вызов `applyLegislationSchema(db)` в `initDb()` |
| `server/legislation-store.ts` | новый | ~210L | CRUD + транзакционный перевод стадии + запись в `legislative_stage_history` + идемпотентная вставка в `forecasts` при `signed` |
| `server/legislationRoutes.ts` | новый | ~195L | REST `/api/legislation*`, валидация, `GET` с `lastUpdatedDays`/`staleData` |
| `server/sector-payload.ts` | 89L | ~130L | Подмешивание `legislativeHorizon` и правила pre-red в `buildTrafficLightPayload` |
| `server/sectorRoutes.ts` | 220L | ~228L | Добавить `legislationStale` / `legislationLastUpdatedDays` в ответ `GET /api/sector/traffic-light` |
| `server/server.ts` | 281L | ~285L | +`app.use("/api/legislation", requireWriteAccess)` и `registerLegislationRoutes(app)` (**watch-list, строго ≤ +4L!**) |
| `src/app/components/SectorTrafficLight.vue` | 212L | ~255L | Отображение чипов `legislativeHorizon`, бейджа устаревания ручного ревью (> 10 дн.) и кнопки «+ Законопроект» |
| `src/app/components/useSectorTrafficLight.ts` | 228L | ~248L | Чтение `legislationStale` + проброс reload после сохранения в дровере |
| `src/app/components/LegislationDrawer.vue` | новый | ~230L | Компактный дровер просмотра/создания/перевода стадии законопроектов (через `apiRequestJson`) |
| `scripts/seed-legislation-lw001.mjs` | новый | ~70L | Идемпотентный CLI-сид LW-001 (`--db <path>`, без автозапуска на проде; см. правило деструктивных/записывающих скриптов) |
| `docs/legislation-watch-inbox.md` | 31L | ~35L | Актуализация заметок (TD-25 закрыт, `finance`, `in_force`, пометка о переносе в БД) |
| `src/shared/__tests__/legislation-rules.test.ts` | новый | ~200L | Юнит-тесты чистого ядра (кейсы L1–L10) |
| `server/__tests__/legislation-routes.test.ts` | новый | ~220L | Интеграционные тесты на in-memory SQLite (API, pre-red, forecasts, auth) |

**Anti-scope (НЕ трогать):** `server/bonds.ts` (293L), `server/portfolio-store.ts` (296L), `server/snapshots.ts` (293L), `src/shared/advisor-tax.ts` (297L), `src/shared/bonds-v2.ts`, `src/shared/tax.ts`, `src/shared/types.ts` (268L), `index.html` (284L), `spec-sector-monitor.md`.
**Новых npm-зависимостей:** 0.

---

## 📋 Детальное ТЗ

### 1. Схема БД (`server/legislation-schema.ts`, вызов из `server/db.ts`)

Две таблицы (идемпотентно через `CREATE TABLE IF NOT EXISTS`):

```sql
CREATE TABLE IF NOT EXISTS legislative_watch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE,                         -- напр. 'LW-001' (опционально)
  title TEXT NOT NULL,
  source_name TEXT,                         -- напр. '363-ФЗ / СОЗД'
  source_url TEXT NOT NULL,                 -- только http(s)://
  stage TEXT NOT NULL,                      -- см. LEGAL_STAGES
  stage_date TEXT NOT NULL,                 -- YYYY-MM-DD (Europe/Moscow)
  probability REAL,                         -- NULL | 0..1
  effective_date TEXT,                      -- YYYY-MM-DD, обязательна при signed|in_force
  date_unconfirmed INTEGER NOT NULL DEFAULT 0, -- 0|1 (совместимость с Календарём ТЗ-2)
  importance TEXT NOT NULL DEFAULT 'high',  -- 'high'|'med'|'low'
  impact_sectors TEXT,                      -- CSV ключей из SECTOR_WATCHLIST
  impact_tickers TEXT,                      -- CSV нормализованных тикеров (SBER.TQBR, ...)
  impact_rules TEXT,                        -- CSV ключей из LEGAL_RULE_KEYS
  notes TEXT,
  created_at TEXT NOT NULL,                 -- ISO UTC
  updated_at TEXT NOT NULL                  -- ISO UTC
);
CREATE INDEX IF NOT EXISTS idx_leg_stage ON legislative_watch(stage, stage_date);
CREATE INDEX IF NOT EXISTS idx_leg_effective ON legislative_watch(effective_date);

CREATE TABLE IF NOT EXISTS legislative_stage_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  legislation_id INTEGER NOT NULL,
  from_stage TEXT,                          -- NULL при создании
  to_stage TEXT NOT NULL,
  stage_date TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_leg_hist_lid ON legislative_stage_history(legislation_id, id);
```

### 2. Типы и чистая логика (`src/shared/legislation-types.ts`, `src/shared/legislation-rules.ts`)

1. **Константы-справочники (именованные, вверху `legislation-rules.ts`):**
   - `LEGAL_STAGES = ["introduced", "first_reading", "second_reading", "passed", "signed", "in_force", "rejected"] as const`
   - `LEGAL_IMPORTANCE = ["high", "med", "low"] as const`
   - `PRE_RED_STAGES = new Set(["passed", "signed"])`
   - `PRE_RED_MIN_PROBABILITY = 0.7`
   - `LEGISLATION_STALE_DAYS = 10`
   - `LEGAL_CATEGORIES` (4 класса, актуализированные правила):
     - `tax`: `["ndfl_rate", "ndfl_scale_2027", "iis3", "ldv_min_period", "deposit_tax", "zipif_tax"]`
     - `sectoral`: `["export_duty", "windfall_tax", "tariffs"]`
     - `instruments`: `["margin_rules", "qualified_investor", "precious_metals"]`
     - `infrastructure`: `["depository", "sanctions", "transfer_limits"]`
   - `TAX_RULE_KEYS`: все ключи из категории `tax`.
2. **Валидация и парсинг (чистые функции, без Express):**
   - `parseCsvList(raw)`: split по `,`, trim, отбросить пустые, дедуплицировать с сохранением порядка.
   - `validateLegislationInput(raw)`:
     - `title`: непустая строка `<= 400` символов;
     - `source_url`: строка `<= 500`, протокол строго `http:` или `https:` через `new URL(...)`;
     - `stage`: из `LEGAL_STAGES`;
     - `stage_date`: строгий `YYYY-MM-DD` (проверка календарной валидности, не `2027-02-31`);
     - `effective_date`: если `stage ∈ {signed, in_force}` — обязательна (`YYYY-MM-DD`); иначе `null | YYYY-MM-DD`;
     - `probability`: `null` или конечное число в `[0, 1]`; при `stage === 'signed'` или `'in_force'` и `probability === null` допускать дефолт `1.0`;
     - `importance`: из `LEGAL_IMPORTANCE` (дефолт `'high'`);
     - `date_unconfirmed`: boolean → `0 | 1` (дефолт `false`);
     - `impact_sectors`: каждый ключ обязан существовать в `SECTOR_WATCHLIST` (иначе `400` со списком допустимых);
     - `impact_tickers`: каждый элемент валидируется regex `/^[A-Z0-9._-]{1,20}$/i` и нормализуется `.toUpperCase()`;
     - `impact_rules`: каждый ключ обязан существовать в `LEGAL_RULE_KEYS` (иначе `400` со списком допустимых).
3. **Маппинг воздействия `mapLegislationToImpact(row: LegislativeRow): LegislativeImpact`:**
   ```
   Псевдокод:
   sectors = parseCsvList(row.impact_sectors)
   rules   = parseCsvList(row.impact_rules)
   prob    = row.probability ?? (row.stage in {signed, in_force} ? 1 : 0)

   sectorFlags = []
   if row.stage in {passed, signed} and prob >= PRE_RED_MIN_PROBABILITY and sectors.length > 0:
     for s in sectors:
       sectorFlags.push({ sector: s, level: "red", note: `${row.stage}: ${row.title}` })

   forecastBookEntry = (row.stage === "signed" && row.effective_date !== null)

   ruleUpdateTasks = []
   if row.stage === "in_force":
     for r in rules where r in TAX_RULE_KEYS:
       ruleUpdateTasks.push(`${r}: проверить/обновить расчётные константы по ТЗ (см. src/shared/tax.ts / bonds-v2.ts)`)

   return { sectorFlags, forecastBookEntry, ruleUpdateTasks }
   ```
   *Примечание:* для `stage === 'in_force'` сектор **не** красится в `pre-red` бесконечно (факт уже вступил в силу и отражён в рыночной цене/RS; для post-factum регуляторного шока есть ручной флаг `sector_events`).
4. **Проектор для Календаря ТЗ-2 `projectLegislationToCalendarItems(row: LegislativeRow): LegislativeCalendarProjection[]`:**
   ```
   Псевдокод:
   if row.stage === "rejected": return []
   items = []
   if row.effective_date:
     items.push({
       key: `leg:${row.id}:effective`,
       legislationId: row.id,
       code: row.code,
       date: row.effective_date,
       dateKind: "effective",
       title: row.title,
       stage: row.stage,
       status: row.stage === "in_force" ? "done" : "planned",
       unconfirmed: row.date_unconfirmed === 1 || !(row.stage in {signed, in_force}),
       importance: row.importance,
       sectors: parseCsvList(row.impact_sectors),
       tickers: parseCsvList(row.impact_tickers),
       rules: parseCsvList(row.impact_rules),
       sourceName: row.source_name ?? "Законодательство РФ",
       sourceUrl: row.source_url,
       probability: row.probability,
     })
   // Если effective_date ещё не известна (ранняя стадия), показываем stage_date как ориентир
   if !row.effective_date:
     items.push({ ... key: `leg:${row.id}:stage`, date: row.stage_date, dateKind: "stage",
                  status: "done", unconfirmed: true, ... })
   return items
   ```
5. **Свежесть ручного контура `computeLastUpdatedDays(rows, todayIso)`:**
   - Берёт максимум из `updated_at.slice(0, 10)` и `stage_date` по всем записям; если записей нет → `null`; возвращает `Math.max(0, daysBetween(maxDate, todayIso))` и `staleData = days === null || days > LEGISLATION_STALE_DAYS`.

### 3. Хранилище и REST API (`server/legislation-store.ts`, `server/legislationRoutes.ts`)

Все маршруты `POST/PATCH/DELETE` защищены `app.use("/api/legislation", requireWriteAccess)` в `server/server.ts`.

| Метод и путь | Поведение |
|---|---|
| `GET /api/legislation?stage=&sector=&ticker=` | Список записей с вычисленным `impact`, отсортированный по `effective_date ASC NULLS LAST, stage_date DESC`. Ответ: `{ items, lastUpdatedDays, staleData, categories }`. Фильтры валидируются (неизвестный `stage`/`sector` → `400`). `Cache-Control: no-store`. |
| `GET /api/legislation/:id` | Одна запись + `impact` + `history` из `legislative_stage_history` (`404` если нет). |
| `POST /api/legislation` | Создание (или обновление при переданном `id`) с валидацией §2. Внутри `db.transaction`: запись в `legislative_watch` + запись в `legislative_stage_history` (`from_stage = null` при создании) + если `stage === 'signed'` — идемпотентная запись в `forecasts` (`source='legislation'`, `metric='event'`, `author='leg:' + id`, `predicted_value=1`, `probability`, `target_date=effective_date`, `notes=title`; если такая запись `source='legislation' AND author='leg:'+id` уже есть — обновлять `probability`/`target_date`, не плодить дубли!). Возвращает `201` (или `200` при update) `{ item, impact }`. |
| `POST /api/legislation/:id/stage` | Перевод стадии `{ stage, stage_date, effective_date?, probability?, date_unconfirmed?, note? }`. Проверка валидности (`signed`/`in_force` требуют `effective_date` — из тела или уже сохранённую в строке). В транзакции: обновление строки, вставка в `legislative_stage_history`, при `signed` — идемпотентная запись в `forecasts`. Возвращает `200 { item, impact }`. |
| `DELETE /api/legislation/:id` | Удаление ошибочной записи (`204`, `404` если нет; также чистит `legislative_stage_history`). Для отклонённых законопроектов используется стадия `rejected`, не `DELETE`. |

### 4. Врезка в светофор (`src/shared/sector-rules.ts`, `server/sector-payload.ts`, `server/sectorRoutes.ts`)

1. `src/shared/sector-rules.ts`: в `TrafficLightInput` добавить опц. `legislativePreRed?: { title: string; stage: string } | null`. Если `row.regulatory_flag !== 1` и `legislativePreRed` задан → `color = "red"`, `provisional = false`, причина `"законодательный pre-red (${stage}): ${title}"`, `reminder` как у портфельного `red`.
2. `server/sector-payload.ts`:
   - Загрузить активные записи `legislative_watch` (`stage NOT IN ('rejected', 'in_force')`).
   - Для каждого сектора сформировать `legislativeHorizon: LegislativeHorizonItem[]` (`id`, `code`, `title`, `stage`, `probability`, `effective_date`, `date_unconfirmed`, `source_url`).
   - Если в горизонте есть запись с `mapLegislationToImpact(row).sectorFlags` для данного сектора → передать первую как `legislativePreRed` в `trafficLight(...)`.
3. `server/sectorRoutes.ts`: ответ `GET /api/sector/traffic-light` обратно-совместимо дополняется полями `legislationStale: boolean` и `legislationLastUpdatedDays: number | null`.

### 5. UI-интеграция и перенос LW-001 (`SectorTrafficLight.vue`, `LegislationDrawer.vue`, `scripts/seed-legislation-lw001.mjs`)

1. `SectorTrafficLight.vue`:
   - В шапке светофора: если `legislationStale`, показать ненавязчивый бейдж «Законы: ревью > 10 дн.» (только текст, без `v-html`) и кнопку «Законы / + Запись» для открытия `LegislationDrawer`.
   - В строке сектора (под причинами): если `item.legislativeHorizon?.length`, вывести компактные чипы `[стадия · effective_date · title]` с ссылкой `target="_blank" rel="noopener noreferrer"` (только для проверенных `http(s)` URL).
2. `LegislationDrawer.vue`:
   - Список текущих записей `GET /api/legislation` + фильтр по стадии + форма добавления (`POST /api/legislation`) + быстрый перевод стадии (`POST /api/legislation/:id/stage`) + отображение `ruleUpdateTasks` при `in_force`.
   - Все строки вынесены в `const UI_TEXT = { ... }`. Никакого `alert()`, `v-html`, `innerHTML`, `on*`-пропов (только `defineEmits`).
   - При ответе `401/403` от `requireWriteAccess` — понятное inline-сообщение «Откройте сессию записи в сайдбаре».
3. **Перенос LW-001:**
   - Обновить `docs/legislation-watch-inbox.md`: указать закрытие `TD-25` (04.12.2026), исправить `impact_sectors` → `finance`, обновить статус на `in_force` (`2027-01-01`), явно указать, что «Банк» по ст. 214.2 уже на 13/15 %, а перевод рублёвых «Облигаций» — отдельная задача.
   - `scripts/seed-legislation-lw001.mjs`: принимает `--db <path>` (дефолт `data/invest.db`), идемпотентно (`WHERE code = 'LW-001'`) заносит `LW-001` (`stage = 'in_force'`, `stage_date = '2027-01-01'`, `effective_date = '2027-01-01'`, `probability = 1.0`, `impact_sectors = 'finance'`, `impact_rules = 'ndfl_rate,ndfl_scale_2027,deposit_tax,zipif_tax'`) и две строки истории (`signed 2026-11-30` → `in_force 2027-01-01`). Требует `--confirm-apply` при записи в не-тестовую БД (правило `INC-002`).

### 6. План поимённых коммитов

1. **`feat(legislation): pure rules, types, calendar projection and unit tests`** — `src/shared/legislation-types.ts`, `src/shared/legislation-rules.ts`, `src/shared/sector-types.ts`, `src/shared/sector-rules.ts`, `src/shared/__tests__/legislation-rules.test.ts`.
2. **`feat(legislation): sqlite schema, REST API, sector pre-red and forecast sync`** — `server/legislation-schema.ts`, `server/db.ts`, `server/legislation-store.ts`, `server/legislationRoutes.ts`, `server/sector-payload.ts`, `server/sectorRoutes.ts`, `server/server.ts`, `server/__tests__/legislation-routes.test.ts`.
3. **`feat(legislation): traffic-light UI, drawer, LW-001 seed and inbox update`** — `src/app/components/LegislationDrawer.vue`, `src/app/components/SectorTrafficLight.vue`, `src/app/components/useSectorTrafficLight.ts`, `scripts/seed-legislation-lw001.mjs`, `docs/legislation-watch-inbox.md`, `pnpm docs:sync`.

---

## 🛡 Граничные случаи & Защита архитектуры

- **XSS/URL-инъекции:** `source_url` принимается только с `http:`/`https:`; в UI запрещены `v-html` и `innerHTML`; ссылки всегда с `rel="noopener noreferrer"`.
- **Граница записи:** `app.use("/api/legislation", requireWriteAccess)` регистрируется до `registerLegislationRoutes(app)`; чтение (`GET`) остаётся публичным, мутации требуют `DATA_TOKEN` Bearer, cookie+CSRF или loopback.
- **Идемпотентность `forecasts`:** повторный перевод/обновление записи со `stage='signed'` обновляет существующий прогноз `source='legislation' AND author='leg:<id>'`, не создавая дублей и не искажая Brier-скоринг.
- **Пустая таблица / сбой:** пустая `legislative_watch` не роняет `/api/sector/traffic-light` (`legislativeHorizon: []`, `legislationStale: true`, `legislationLastUpdatedDays: null`).
- **Лимиты §6 AGENTS.md:** ни один файл не превышает 300 строк, ни одна функция — 80 строк; `as any` / `@ts-ignore` = 0; нет тихих `.catch(() => {})`.
- **Слепое пятно TS 7 (`.vue`):** вся валидация, сортировка и форматирование вынесены в `.ts` (`legislation-rules.ts` / `useSectorTrafficLight.ts`); после сборки обязателен ручной смок открытия/закрытия `LegislationDrawer` в обеих темах и на 390 px.

---

## 🧪 Проверочные кейсы

| ID | Вход / шаг | Ожидаемый результат |
|---|---|---|
| L1 | `POST /api/legislation` (`stage='introduced'`, `stage_date='2027-01-10'`, `impact_sectors='metals'`, `probability=0.4`) | `201`; в `GET /api/sector/traffic-light` у `metals` появляется строка в `legislativeHorizon`, цвет сектора НЕ меняется |
| L2 | `POST /api/legislation/:id/stage` → `stage='passed'`, `probability=0.8`, `stage_date='2027-02-01'` | `200`; `mapLegislationToImpact` возвращает `sectorFlags: [{sector:'metals', level:'red'}]`; светофор `metals` → `red`, `provisional: false` немедленно |
| L3 | `POST /api/legislation/:id/stage` → `stage='signed'`, `effective_date='2027-07-01'`, `probability=0.95` | `200`; в `forecasts` создана ровно 1 запись `source='legislation'`, `metric='event'`, `author='leg:<id>'`, `target_date='2027-07-01'`; повторный POST не создаёт дубль |
| L4 | `LW-001`: `stage='in_force'`, `effective_date='2027-01-01'`, `impact_sectors='finance'`, `impact_rules='ndfl_rate,ndfl_scale_2027,deposit_tax,zipif_tax'` | `impact.sectorFlags` пуст (не держит вечный pre-red); `impact.ruleUpdateTasks.length === 4`; `projectLegislationToCalendarItems` даёт 1 элемент `date='2027-01-01'`, `status='done'`, `unconfirmed=false` |
| L5 | `POST /api/legislation` с `stage='foo'` или `impact_sectors='banks'` | `400` со списком допустимых стадий / секторов `SECTOR_WATCHLIST` |
| L6 | `POST /api/legislation` с `stage='signed'` без `effective_date` или `probability=1.5` или `source_url='javascript:alert(1)'` | `400` |
| L7 | `computeLastUpdatedDays` при последнем обновлении 12 дней назад | `lastUpdatedDays = 12`, `staleData = true` в `/api/legislation` и `legislationStale = true` в `/api/sector/traffic-light` |
| L8 | Неавторизованный `POST /api/legislation` (при заданном `DATA_TOKEN`) | `401 write_forbidden`; при этом `GET /api/legislation` → `200` |
| L9 | `seed-legislation-lw001.mjs --db /tmp/test.db --confirm-apply` запущен дважды | 1 запись `LW-001` в `legislative_watch`, 2 строки в `legislative_stage_history`, 0 дублей |

---

## DoD (из `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая `legislation-rules.test.ts`, `legislation-routes.test.ts` и `docs-freshness`)
- [ ] `pnpm docs:sync` + `pnpm docs:check` — exit 0 (таблицы SQLite +2, маршруты +5 отражены в авто-блоке)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] dev-smoke: `GET /api/legislation`, `GET /api/sector/traffic-light`, создание/перевод стадии под сессией, проверка `LegislationDrawer` в светлой/тёмной темах и на `390px`
- [ ] все новые и изменённые файлы `< 300` строк, функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты не попадают в `/api`, логи и клиентский бандл
- [ ] диф минимален (§6.7), anti-scope не затронут
- [ ] все `shortcut:`-маркеры (если появились) имеют записи в `docs/tech-debt.md` (§6.8)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков

---

## Риски и вне рамок ТЗ-1

- **Вне ТЗ-1:** перевод рублёвых «Облигаций» (`src/shared/bonds-v2.ts`) на версионированную шкалу НДФЛ 2027 (отдельная задача после сверки ст. 224 п. 1.1 НК РФ); автоматический парсер СОЗД/pravo.gov.ru (только после ≥ 3 месяцев живого ручного контура); LLM-классификация законопроектов; глобальное законодательство.
- **Риски:** (1) ручной контур деградирует без еженедельного ревью владельца (смягчено бейджем `staleData > 10 дн.`); (2) `server/server.ts` после `+4L` подойдёт к `285/300` — перед ТЗ-2 учитывать остаток 15 строк.
