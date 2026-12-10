# ТЗ: Мониторинг и двухступенчатый рейтинг инструментов — Этап 1 (ОФЗ, Фонды БПИФ, Замещающие облигации, Золото + вкладка «Рейтинг»)

- **Дата:** 2026-12-10
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Родмап:** `docs/plan-instrument-screener.md`
- **Базовый срез:** `origin/master` `39a5590` (48 тест-файлов / 478 тестов).
- **Цель Этапа 1:** реализовать ядро двухступенчатого отбора (`Knock-Out Gates` → скоринг `0–100`, грейды `A / B / C / REJECT`), серверный агрегатор MOEX ISS + ЦБ РФ и новую вкладку UI **«Рейтинг»** (в разделе «Данные») для 4 базовых сегментов, покрывающих 100 % классов Плана v2.4: **ОФЗ**, **Фонды (БПИФ)**, **Замещающие/валютные облигации**, **Золото**.

---

## Шаг 0 (обязательный, до первой правки кода)

Перед началом работ кодер обязан сверить локальный `HEAD` и фактический бюджет строк плотных файлов:

```bash
git log --oneline -5
wc -l index.html src/main.ts src/app/mount.ts server/server.ts \
      server/bonds.ts server/portfolio-prices.ts \
      src/shared/bond-board.ts src/shared/metals-channels.ts
```

Контроль на старте:
1. `index.html` (`282` стр. на `39a5590` — запас всего **17 строк** до лимита `300`!): новая кнопка в сайдбаре и панель `#screener-root` обязаны уложиться в **`≤ 12` строк** (`≤ 294` итого), без единого `id`, кроме стандартной тройки вкладки (`tab-screener`, `panel-screener`, `screener-root`).
2. `src/shared/types.ts` (`288` стр.) и `src/shared/advisor-portfolio.ts` (`297` стр.) — **НЕ ТРОГАТЬ** (`0` правок).
3. `package.json` — **НЕ ТРОГАТЬ** (новых зависимостей нет).

---

## 🏗 Архитектурный разбор & Blast Radius

### Переиспользование существующих модулей
- `server/http.ts`: `fetchWithTimeout`, `isRecord` — единый HTTP-клиент с `AbortController`.
- `server/key-rate-state.ts`: `getCachedKeyRate()` — актуальная ключевая ставка ЦБ на сервере.
- `server/cbr-parse.ts`: `parseCbrXml`, `parseCbrMetallXml` — курсы валют (`USD`, `EUR`, `CNY`) и учётная цена золота ЦБ (`Au`, ₽/г).
- `src/shared/bond-dates.ts`: `parseIsoDate` — расчёт дней/лет до погашения без `Date.now()` в ядре.
- `src/shared/metals-channels.ts`: параметры банковских/ОМС/биржевых спредов для сравнения каналов владения золотом.
- `src/app/mount.ts` (`mountChartView` как эталон): отложенная загрузка (`import("./components/ScreenerView.vue")`) только при первом переходе на вкладку `screener`.
- `src/ui/tabs.ts`: `activateTab("bonds")` / `activateTab("portfolio")` и `src/app/components/portfolio-handoff.ts` — быстрый переход к покупке/анализу выбранного тикера.

### Карта новых и изменяемых файлов (все строго `< 300` строк)

| Файл | Действие | Бюджет строк | Ответственность |
|---|---|---:|---|
| `src/shared/screener-types.ts` | новый | `< 140` | Типы групп, грейдов (`A/B/C/REJECT`), сырых строк ISS, причин `Knock-Out`, слагаемых балла `ScoreBreakdownItem`, карточек `ScreenerItem` и ответа `/api/screener` |
| `src/shared/screener-registry.ts` | новый | `< 180` | Версионируемый паспорт БПИФов (`TER`, категория, ориентир СЧА, инфраструктура РФ) и кредитных тиров эмитентов замещающих бондов (`AAA / AA / WATCH`) с `REGISTRY_AS_OF` (`// shortcut: TD-44`) |
| `src/shared/screener-bonds.ts` | новый | `< 220` | Чистые `Knock-Out` правила и скоринг `0–100` для **ОФЗ (`ofz`)** и **Замещающих облигаций (`replacement`)** |
| `src/shared/screener-funds-gold.ts` | новый | `< 210` | Чистые `Knock-Out` правила и скоринг `0–100` для **Фондов БПИФ (`funds`)** и **Инструментов золота (`gold`)** |
| `server/screener-iss.ts` | новый | `< 230` | Загрузчик досок MOEX ISS (`TQOB`, `TQCB`/`TQOY`, `TQTF`, `CETS` `GLDRUB_TOM`) + курсы/золото ЦБ; TTL-кеш `15 мин`, `in-flight` дедупликация промисов, `stale`-fallback |
| `server/screener-routes.ts` | новый | `< 130` | `GET /api/screener?group=ofz\|funds\|replacement\|gold&horizon=4&refresh=0\|1` |
| `server/server.ts` | изменить | `< 255` | Импорт и вызов `registerScreenerRoutes(app)` перед 404-хендлером `/api` (`+2` строки) |
| `src/app/components/useScreener.ts` | новый | `< 180` | Состояние экрана: активная группа, `horizonYears` (`1..15`, дефолт `4`), переключатель `showRejected` (дефолт `false`), подкатегория фондов, выбранный инструмент для модалки/дровера расчёта |
| `src/app/components/ScreenerTable.vue` | новый | `< 190` | Таблица выживших лидеров (`A/B/C`) и опциональный блок отсеянных (`REJECT` с бейджами причин), кнопка «Показать вычисление» |
| `src/app/components/ScreenerScoreDrawer.vue` | новый | `< 140` | Боковой дровер (`AppDrawer`) с полной расшифровкой гейтов `Knock-Out`, формулой баллов `0–100` и тегами источников (`[факт: MOEX ISS]`, `[паспорт]`, `[модель]`) |
| `src/app/components/ScreenerView.vue` | новый | `< 175` | Корневой экран вкладки «Рейтинг»: шапка со счётчиком «Надёжных: N · Отсеяно слабых: M», тумблер отсеянных, горизонт `H`, вкладки групп |
| `src/styles/screener.css` | новый | `< 180` | Стили бейджей грейдов `A / B / C / REJECT`, полосы баллов, карточек сводки и адаптивной таблицы |
| `src/app/mount.ts` | изменить | `< 175` | Отложенный `mountScreenerView()` по образцу `mountChartView()` |
| `src/main.ts` | изменить | `< 62` | Импорт `./styles/screener.css` и вызов `mountScreenerView()` |
| `index.html` | изменить | **`≤ 295`** | Кнопка `#tab-screener` («Рейтинг» в секции «Данные» после «Рынок») и `<section ... id="panel-screener" ...><div id="screener-root"></div></section>` |
| `src/shared/__tests__/screener-stage1.test.ts` | новый | `< 260` | TDD unit-тесты правил отсева и рейтинга по 4 сегментам (`16+` кейсов) |
| `docs/tech-debt.md` | изменить | — | Запись `TD-44` по статическому квартальному паспорту `TER` / кредитных тиров |

---

## 📋 Детальное ТЗ (контракты и алгоритмы псевдокодом)

### 1. Контракты типов (`src/shared/screener-types.ts`)

```text
type ScreenerGroup = "ofz" | "funds" | "replacement" | "gold"
  // На Этапе 2 расширяется до: | "equities" | "indices" | "corp_bonds"

type ScreenerGrade = "A" | "B" | "C" | "REJECT"
type ProvenanceTag = "fact_iss" | "fact_cbr" | "passport" | "model"

interface ScoreBreakdownItem {
  key: string
  labelRu: string
  points: number        // фактически начислено (0..maxPoints)
  maxPoints: number     // вес критерия (сумма maxPoints по классу = 100)
  actualRu: string      // например: "YTM 15,82 % (+1,82 п.п. к КС 14,0 %)"
  provenance: ProvenanceTag
}

interface ScreenerItem {
  secid: string
  isin: string | null
  shortName: string
  group: ScreenerGroup
  subCategoryRu: string // например: "ОФЗ-ПД", "БПИФ денежного рынка", "Замещающая USD", "Спот MOEX"
  grade: ScreenerGrade
  score: number         // 0 для REJECT, иначе целое 0..100
  passedGates: boolean
  rejectReasonsRu: string[]
  // Ключевые витринные метрики (null, если неприменимо к классу):
  yieldOrTerPercent: number | null  // для бондов YTM %, для фондов/золота TER %
  durationYears: number | null
  maturityDate: string | null
  lotCostRub: number | null
  dailyVolumeRub: number | null
  spreadBps: number | null          // bid-ask спред в б.п. (null если стакан закрыт)
  currency: "RUB" | "USD" | "EUR" | "CNY"
  iis3Eligible: boolean
  ldvEligible: boolean
  breakdown: ScoreBreakdownItem[]
}

interface ScreenerResponse {
  group: ScreenerGroup
  asOf: string
  stale: boolean
  keyRatePercent: number
  horizonYears: number
  counts: { total: number; gradeA: number; gradeB: number; gradeC: number; rejected: number }
  items: ScreenerItem[] // отсортированы: сначала passed (по убыванию score, затем по обороту), в конце REJECT
}
```

Единая шкала грейдов для `passedGates === true`:
- `score >= 75` → `"A"`
- `score >= 55` → `"B"`
- `score < 55` → `"C"`
- при `passedGates === false` → `grade = "REJECT"`, `score = 0`, `breakdown = []`.

---

### 2. Паспортный реестр (`src/shared/screener-registry.ts`)

- Константа `REGISTRY_AS_OF = "2026-12-10"`.
- Маркер `// shortcut: TD-44 — MOEX ISS не отдаёт TER/СЧА БПИФов и кредитные рейтинги эмитентов; храним квартальный паспортный реестр → docs/tech-debt.md`.
- **`FUND_PASSPORTS: Record<string, FundPassport>`** — минимум 16–20 реальных тикеров `TQTF`:
  - Денежный рынок (`category: "money_market"`, лимит `maxTerPercent = 0.50`): `LQDT`, `SBMM`, `AKMM`, `TMON`, `BCSD` (и минимум 1–2 реальных фонда с `TER > 0.50` для наглядной демонстрации работы сита в UI).
  - Золото (`category: "gold"`, лимит `maxTerPercent = 1.00`): `GOLD`, `SBGD`, `TGLD`, `AKGD`.
  - Облигации / Акции РФ (`category: "bonds" | "equities"`, лимит `maxTerPercent = 1.00`): `SBGB`, `OBLG`, `TBRU`, `SBMX`, `TMOS`, `EQMX`, `DIVD` (+ пара дорогих активных БПИФов с `TER 1.5–2.5 %`, которые уйдут в `REJECT`).
  - Поля паспорта: `secid`, `category`, `terPercent`, `aumBillionRub`, `ruInfrastructure: boolean`, `benchmarkRu`.
- **`ISSUER_CREDIT_PASSPORTS`** (по префиксу `SECID` / ключевому слову `SHORTNAME` / `ISIN`):
  - Тир `"AAA"`: Газпром Капитал (`RU000A105...` / `ГазКЗ-*` / `ГазпромК`), Лукойл, НОВАТЭК, ФосАгро, ГМК Норникель, Сбер, Роснефть, РЖД.
  - Тир `"AA"`: Совкомфлот, Металлоинвест, Полюс, Алроса, МТС.
  - Флаг `isSubordinatedPattern(shortName, secid)`: отлавливает субординированные и вечные выпуски (`СУБ`, `perp`, `БЗО`, `-Б-` вечные).

---

### 3. Алгоритм Ступени 1 и 2 для ОФЗ и Замещающих (`src/shared/screener-bonds.ts`)

#### 3.1. ОФЗ (`evaluateOfzCandidates(rawRows, { asOfDate, keyRatePercent, horizonYears })`)
**Knock-Out сито (любое условие → `push(reason)` → `REJECT`):**
1. Тип бумаги — не фиксированный купон (переиспользовать критерий фикс-купона из `bond-board.ts`: отсечь флоатеры ОФЗ-ПК, линкеры ОФЗ-ИН и амортизируемые ОФЗ-АД с пометкой причины, например `"Плавающий/индексируемый купон или амортизация (не ОФЗ-ПД)"`).
2. `offerDate !== null` → `"Наличие оферты"`.
3. Срок до погашения `< 90` дней от `asOfDate` или некорректная `matDate` → `"До погашения менее 90 дней"`.
4. `yieldPercent <= 0 || yieldPercent > 35` → `"Некорректная или нерыночная доходность YTM"`.
5. Ликвидность: `dailyVolumeRub < 20_000_000` → `"Низкий дневной оборот (< 20 млн ₽)"`.
6. Спред стакана (если `bid > 0 && ask > 0`, т.е. торги открыты): `spreadBps = ((ask - bid) / mid) * 10_000 > 25` → `"Широкий спред стакана (> 25 б.п.)"`. *(Вне торговой сессии, когда `bid` или `ask` пусты, гейт спреда не валит бумагу, а помечает `spreadBps = null`).*

**Скоринг выживших ОФЗ (`0–100`):**
- **Доходность YTM (до `40` баллов):** линейная шкала `clamp((yieldPercent - (keyRatePercent - 3)) / 5, 0, 1) * 40` (при `YTM >= КС + 2 п.п.` → `40`, при `YTM <= КС - 3 п.п.` → `0`).
- **Ликвидность и стакан (до `30` баллов):** `20` баллов за оборот (`clamp(log10(dailyVolumeRub / 20_000_000) / log10(25), 0, 1) * 20`, максимум от `500 млн ₽/день`) + `10` баллов за спред (`spreadBps === null ? 6 : clamp((25 - spreadBps) / 22, 0, 1) * 10`).
- **Соответствие горизонту `H` и дисконт (до `30` баллов):** `20` баллов за близость дюрации к целевому окну `min(horizonYears, 4.5)` (`clamp(1 - abs(durationYears - targetDur) / 4, 0, 1) * 20`) + `10` баллов за дисконт тела к номиналу (`clamp((100 - pricePercent) / 25, 0, 1) * 10` — защита под ЛДВ и pull-to-par).

#### 3.2. Замещающие и квазивалютные облигации (`evaluateReplacementCandidates(...)`)
Вход: выпуски `TQCB` / `TQOY` с `FACEUNIT ∈ {"USD", "EUR", "CNY"}` + курсы ЦБ `fxRates`.
**Knock-Out сито:**
1. `listLevel > 2` → `"Уровень листинга ниже 2-го (3-й эшелон)"`.
2. `isSubordinatedPattern` или отсутствие `matDate` → `"Субординированный или бессрочный выпуск"`.
3. `offerDate !== null` → `"Наличие оферты"`.
4. Кредитный тир эмитента не `"AAA"` и не `"AA"` → `"Эмитент вне подтверждённого тира AAA/AA экспортёров"`.
5. Срок до погашения `< 90` дней → `"До погашения менее 90 дней"`.
6. Валютная доходность `yieldPercent < 1.0 || yieldPercent > 15.0` → `"Аномальная валютная YTM (вне коридора 1–15 %)"`.
7. `dailyVolumeRub < 5_000_000` → `"Низкий дневной оборот (< 5 млн ₽)"`.
8. Если стакан открыт и `spreadBps > 80` → `"Широкий спред стакана (> 80 б.п.)"`.

**Скоринг выживших Замещающих (`0–100`):**
- **Кредитное качество (до `35` баллов):** `"AAA" → 35`, `"AA" → 24`.
- **Валютная YTM (до `30` баллов):** `clamp((yieldPercent - 3) / 7, 0, 1) * 30` (максимум около `10 %` в валюте без ухода в дистресс).
- **Гранулярность лота в рублях под гейт `G8` (до `20` баллов):** `lotCostRub = (pricePercent / 100) * faceValue * fxRate * lotSize`; если `lotCostRub <= 20_000 ₽` (мелкие `100 $` / `1 000 ¥`) → `20`, если `<= 110_000 ₽` (`1 000 $`) → `12`, иначе `4`.
- **Ликвидность и спред (до `15` баллов):** оборот `5..100 млн ₽` (`0..10` баллов) + спред (`0..5` баллов).

---

### 4. Алгоритм для Фондов БПИФ и Золота (`src/shared/screener-funds-gold.ts`)

#### 4.1. Фонды БПИФ (`evaluateFundCandidates(rawTqtfRows, passports)`)
**Knock-Out сито:**
1. Тикер отсутствует в `FUND_PASSPORTS` → `"Нет подтверждённого паспорта TER и инфраструктуры (TD-44)"`.
2. `!passport.ruInfrastructure` → `"Инфраструктурный риск (иностранный контур)"`.
3. Превышен потолок комиссии УК для категории (`0.50 %` для `money_market`, `1.00 %` для `gold | bonds | equities`) → `"Высокая комиссия УК TER (X % > лимита Y %)"`.
4. `passport.aumBillionRub < 5` → `"Малый размер СЧА (< 5 млрд ₽)"`.
5. `dailyVolumeRub < 20_000_000` → `"Низкий дневной оборот (< 20 млн ₽)"`.
6. Если стакан открыт и `spreadBps > 25` → `"Широкий биржевой спред (> 25 б.п.)"`.

**Скоринг выживших Фондов (`0–100`):**
- **Экономичность `TER` (до `45` баллов):** `clamp(1 - passport.terPercent / maxTerForCategory, 0, 1) * 45` (чем ниже `TER`, тем выше балл).
- **Ликвидность и стакан маркетмейкера (до `35` баллов):** оборот `20 млн..1 млрд ₽` (`0..22` баллов) + узость спреда (`0..13` баллов, при закрытом стакане нейтральные `8` баллов).
- **Масштаб СЧА и доступность лота (до `20` баллов):** СЧА `5..100+ млрд ₽` (`0..12` баллов) + цена лота `<= 2 000 ₽` (`8` баллов, иначе плавное снижение до `2`).

#### 4.2. Золото — сравнение инструментов владения на горизонте `H` (`evaluateGoldCandidates(...)`)
В витрину `gold` собираются в едином формате:
1. Биржевой спот `GLDRUB_TOM` (`CETS`);
2. Все золотые БПИФы с доски `TQTF` (из той же выборки);
3. Золотая облигация `GOLD01` (Селигдар, если котируется на `TQCB`) с явным тегом погашения `2028-03-31`;
4. Справочные небиржевые каналы из `metals-channels.ts` (ОМС и банковские монеты/слитки со стандартным спредом банка `5–8 %`) — они **обязательно** проходят через сито и наглядно попадают в **`REJECT`** с причиной `"Высокий round-trip спред канала (> 2,0 %)"` и `"Недоступно на ИИС-3"`.

**Скоринг выживших инструментов Золота (`0–100`):**
- **Полная стоимость владения на горизонте `H` (`TCO = roundTripSpreadPct + terPct * H`, до `45` баллов):** `clamp(1 - tcoPct / 4.5, 0, 1) * 45` (на коротком горизонте выигрывает БПИФ с минимальным `TER` / `GLDRUB_TOM`, на длинном `H >= 4` видна цена ежегодного `TER` против разового спреда `GLDRUB_TOM`).
- **Налоговый контур ИИС-3 + ЛДВ (до `30` баллов):** совместимость с ИИС-3 (`20` баллов) + прозрачность ЛДВ 3+ года без валютно-имущественных оговорок БПИФа (`10` баллов).
- **Ликвидность и отсутствие риска ролловера (до `25` баллов):** оборот (`0..15`) + отсутствие погашения раньше `asOfYear + H` (`10` баллов; у бумаг с погашением внутри `H` снимается штраф за реинвест-ролловер).

---

### 5. Серверный слой (`server/screener-iss.ts` и `server/screener-routes.ts`)

1. Все URL к MOEX ISS — строго `http://iss.moex.com/iss/...` (HTTP, с `iss.meta=off&iss.only=securities,marketdata`), через `fetchWithTimeout`.
   - `TQOB`: `/engines/stock/markets/bonds/boards/TQOB/securities.json`
   - `TQCB` и `TQOY` (валютные торги в рублях/валюте): `/engines/stock/markets/bonds/boards/TQCB/securities.json` и `.../TQOY/securities.json`
   - `TQTF`: `/engines/stock/markets/shares/boards/TQTF/securities.json`
   - `CETS` (`GLDRUB_TOM`): `/engines/currency/markets/selt/boards/CETS/securities/GLDRUB_TOM.json`
2. **Кеширование и защита от гонок (`TD-1` не плодим!):**
   - `SCREENER_TTL_MS = 15 * 60_000` (15 минут).
   - Для каждого ключа доски хранить `{ data, ts, inFlight?: Promise<...> }`: если одновременно пришли 2 запроса (или `?refresh=1`), второй ждёт существующий `inFlight`.
   - При сетевом сбое / 5xx от MOEX ISS: если есть старый снимок в кеше — вернуть его с `stale: true`; если кеш пуст — вернуть `HTTP 503` `{ error: "MOEX ISS временно недоступен" }` (без падения процесса!).
   - Вне торговых часов или в выходные дни, когда `VALTODAY === 0`, сервер берёт резервный оборот из `PREVWAPRICE * PREVVOLUME` либо из локальной таблицы `market_history_daily` (если по тикеру есть история в SQLite), чтобы в субботу/воскресенье весь рынок не улетал в `REJECT` из-за `VALTODAY = 0`! **(Критичный граничный случай!)**
3. **Роут `GET /api/screener`:**
   - Query-параметры: `group` (`ofz | funds | replacement | gold`, иначе `HTTP 400`), `horizon` (`1..20`, дефолт `4`), `refresh` (`"1"` / `"true"`).
   - Чтение публичное (не закрыто `requireWriteAccess`, секреты и `PROFILE_*` не читаются и не возвращаются).

---

### 6. Фронтенд — вкладка «Рейтинг» (`ScreenerView.vue`, `ScreenerTable.vue`, `ScreenerScoreDrawer.vue`)

1. **Навигация (`index.html`, `src/app/mount.ts`, `src/main.ts`):**
   - В `index.html` в группе «Данные» сразу под кнопкой «Рынок» добавить компактную кнопку `id="tab-screener"` (`data-tab="screener"`, `data-group="data"`, `data-group-label="Данные"`, `data-title="Рейтинг"`, текст «Рейтинг») и в `<main>` секцию `id="panel-screener"` (`data-tab="screener"`, `data-layout="wide"`, `hidden`) с `<div id="screener-root"></div>`. Проверить `wc -l index.html < 300`!
   - В `src/app/mount.ts` добавить `mountScreenerView()` с ленивым `import("./components/ScreenerView.vue")` при открытии вкладки `screener`.
2. **Интерфейс `ScreenerView.vue`:**
   - Шапка: заголовок «Мониторинг и рейтинг надёжности», статус свежести (`asOf`, КС ЦБ, бейдж `устаревшие данные` при `stale`), кнопка «Обновить».
   - Панель управления:
     - 4 сегментированные подвкладки: `ОФЗ`, `Фонды (БПИФ)`, `Замещающие`, `Золото`;
     - для вкладки `Фонды` — быстрый фильтр категории (`Все | Денежный рынок | Золото | Облигации | Акции`);
     - компактный выбор горизонта `H` (`1..10` лет, дефолт `4` года);
     - чекбокс/переключатель **«Показать отсеянные (`REJECT`: M)»** (по умолчанию **выключен** — пользователь сразу видит только чистый список надёжных бумаг!).
   - Сводная плашка над таблицей: `Прошли отбор: X (Грейд A: a · Грейд B: b · Грейд C: c) · Отсеяно слабых: M`.
3. **Таблица `ScreenerTable.vue` и дровер `ScreenerScoreDrawer.vue`:**
   - Бейдж грейда никогда не кодируется «только цветом»: буквенно-текстовая метка `A · Лидер`, `B · Надёжный`, `C · Ниже среднего`, `REJECT · Отсев`.
   - По клику на балл или кнопку «Расчёт» открывается `ScreenerScoreDrawer.vue` (на базе `src/app/components/ui/AppDrawer.vue`) с полным списком пройденных/проваленных гейтов и таблицей слагаемых `points / maxPoints` + `actualRu` + тег источника.

---

## 🛡 Граничные случаи & Защита архитектуры

1. **Суббота / воскресенье / утренний аукцион MOEX (`VALTODAY = 0`, пустой стакан `BID/OFFER = null`):**
   - Для оборота использовать `max(VALTODAY, fallbackPrevDayVolumeRub)` (или `ADV` из `market_history_daily`, если `VALTODAY === 0`), чтобы в выходной день ликвидные ОФЗ и `LQDT` не отсеивались как «нулевой оборот».
   - При `BID === null || OFFER === null || BID <= 0 || OFFER <= 0 || OFFER < BID` полагать `spreadBps = null` (не делить на ноль и не валить гейт спреда вне сессии).
2. **Аномальные значения ISS (`YIELD = null`, `DURATION = 0`, `PRICE = 0`, `FACEVALUE = 0`, отрицательный спред):**
   - Все парсеры чисел санитизируют `NaN / Infinity / null`; бумага с нулевой ценой или нулевым номиналом безопасно получает `REJECT` (`"Нет рыночной котировки"`), без падения всего списка.
3. **Безопасность и приватность (`AGENTS.md §7`):**
   - Никаких `v-html`, `innerHTML`, `alert()`. Все строки `SHORTNAME` из внешнего MOEX ISS рендерятся исключительно текстовой интерполяцией Vue `{{ item.shortName }}`.
   - Никаких `onXxx`-пропов во Vue-компонентах — только `defineEmits` и `v-model`.

---

## 🧪 Проверочные кейсы (TDD — сначала тесты в `screener-stage1.test.ts`, затем код)

| № | Сегмент / Кейс | Входные параметры фикстуры | Ожидаемый результат |
|---|---|---|---|
| 1 | ОФЗ-ПД эталон (напр. `SU26242RMFS6`) | Фикс-купон, `offerDate: null`, погашение `2029-08-29`, `asOf: "2026-12-10"`, `YTM = 15.8 %`, КС `14 %`, `duration = 2.4 г.`, `H = 4`, `price = 88.5 %`, оборот `450 млн ₽`, спред `6 б.п.` | `passedGates = true`, `grade = "A"`, `score >= 80`, `sum(breakdown.points) === score` |
| 2 | ОФЗ флоатер / линкер / с офертой | Не фикс-купон или `offerDate: "2027-06-15"` при `YTM = 18 %` и обороте `900 млн ₽` | `passedGates = false`, `grade = "REJECT"`, `score = 0`, `rejectReasonsRu.length >= 1` |
| 3 | ОФЗ неликвид / широкий спред | Фикс-купон, оборот `8 млн ₽`, спред `45 б.п.` | `grade = "REJECT"`, в `rejectReasonsRu` присутствуют обе причины (оборот и спред) |
| 4 | ОФЗ в выходной день (`bid/ask = null`) | Эталон из кейса 1, но `bid = null, ask = null` | `passedGates = true` (гейт спреда не срабатывает ложно), `spreadBps = null` |
| 5 | БПИФ ФДМ лидер (`LQDT`) | `TER = 0.29 %` (лимит `0.50 %`), СЧА `300 млрд ₽`, оборот `4 млрд ₽`, спред `2 б.п.`, лот `~1.8 ₽` | `passedGates = true`, `grade = "A"`, `score >= 75` |
| 6 | Дорогой БПИФ ФДМ / Акций | ФДМ с `TER = 0.75 %` ИЛИ фонд акций с `TER = 2.10 %` | `grade = "REJECT"`, причина содержит `"TER"` |
| 7 | Неизвестный тикер `TQTF` вне паспорта | `secid = "UNKN"`, оборот `100 млн ₽` | `grade = "REJECT"`, причина указывает на отсутствие паспорта (`TD-44`) |
| 8 | Замещающая `AAA` мелкий лот vs тяжёлый лот | Два выпуска `AAA`, `USD = 100 ₽`, `YTM = 7.8 %`, оборот `40 млн ₽`: выпуск 1 (`faceValue = 100 $`), выпуск 2 (`faceValue = 1000 $`) | Оба `passedGates = true`, но `score(100 $) > score(1000 $)` минимум на `7` баллов за гранулярность лота |
| 9 | Замещающая с дистресс-YTM или 3-м эшелоном | `YTM = 22 %` в USD ИЛИ `listLevel = 3` ИЛИ суборд `БЗО` | `grade = "REJECT"`, `score = 0` |
| 10 | Золото: `GLDRUB_TOM` и `GOLD` vs ОМС/монеты (`H = 4` vs `H = 1`) | Спот `GLDRUB_TOM` (спред `0.15 %`, `TER = 0 %`), БПИФ (`TER = 0.66 %`, спред `0.12 %`), ОМС банка (спред `6.0 %`) | ОМС → `grade = "REJECT"`; `GLDRUB_TOM` и БПИФ → `passedGates = true`; при росте `H` с `1` до `8` лет преимущество `GLDRUB_TOM` по слагаемому `TCO` монотонно растёт |

---

## Definition of Done (`AGENTS.md §9`)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `npm test` — все тесты зелёные (включая `screener-stage1.test.ts` с 10+ кейсами из таблицы выше)
- [ ] `npm run build` succeeds → `dist/` (фронт) + `dist/server/server.js` созданы
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/screener?group=ofz`, `funds`, `replacement`, `gold` отвечают валидным JSON (и `HTTP 400` на неизвестный `group`)
- [ ] `docker build .` — **не требуется** (dev-only с 02.12.2026)
- [ ] все калькуляторы, «Советник» и новая вкладка «Рейтинг» работают; дровер «Показать вычисление» в «Рейтинге» открывается и показывает гейты + слагаемые балла
- [ ] в `index.html` нет id, кроме корней монтирования и стандартной пары новой вкладки (`tab-screener` / `panel-screener` / `screener-root`), размер `index.html < 300` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0 (нет заглушек типов)
- [ ] все новые и изменённые файлы **`< 300` строк**, все функции **`< 80` строк**; `0` пропов `onXxx` в `.vue`; `0` `v-html` / `innerHTML` / `alert()`
- [ ] секреты только из `.env` и только на сервере; в git, `public/` и ответах `/api/screener` их нет
- [ ] для расчётной логики скоринга — проверены числовые кейсы «входные числа → ожидаемые баллы/грейды»
- [ ] диф минимален: переиспользованы `http.ts`, `cbr-parse.ts`, `key-rate-state.ts`, `bond-dates.ts`, `metals-channels.ts`, `AppDrawer.vue` (§6.7)
- [ ] маркер `shortcut: TD-44` в `screener-registry.ts` имеет запись в `docs/tech-debt.md` (§6.8)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков
