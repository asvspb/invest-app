# План-ТЗ: кредитный риск облигации (Контур B) и радар системного стресса (Контур A)

- **Автор:** Architect & TechLead · **Дата:** 2026-12-23 · **База аудита:** `origin/master` @ `c795800`
- **Запрос:** `docs/ai/spec-request-default-probability.md`
- **Декомпозиция:** 2 независимых этапа, 4 атомарных коммита:
  - **Этап 1 (Контур B):** `1A` чистое ядро + `screener-routes` + тесты; `1B` UI «Рейтинг» + «Облигации».
  - **Этап 2 (Контур A):** `2A` чистое ядро + `GET /api/market/stress` + тесты; `2B` карточка на «Рынке».
- **Инварианты:** `0` npm-deps, `0` миграций SQLite, `0` новых внешних API, `TD-49` (`0` записей `SYN:%`), **0 правок watch-list и локального WIP** (`useBondCalculator.ts`, `server/bonds.ts`, `screener-bonds.ts`, `synthetic-series.ts`, `server/server.ts`, `server/screener-iss.ts`).

---

## Шаг 0 (обязательно перед КАЖДЫМ этапом)

1. Сверить `git log -10 --oneline`, `git status` (локальный WIP вроде `server/screener-iss.ts` не трогать; запрет `git add -A`/`git add .` — индексировать строго свои файлы поимённо).
2. Проверить `wc -l` затронутых файлов и сигнатуры `readMoneyMarket(db)` (`server/money-market.ts`) и `loadMarketRatiosSnapshot(db)` (`server/chart-synthetic.ts`).

---

## 🏗 Blast Radius и бюджеты строк (`< 300` стр. / функция `< 80` стр.)

| Этап | Файл | Было (`c795800`) | План (макс.) | Назначение |
|---|---|---:|---:|---|
| 1A | `src/shared/credit-stress.ts` (**NEW**) | — | ≤ 235 | Интерполяция КБД, G-spread, PD 1г/кум., спецтипы, флаги, обогащение скринера |
| 1A | `src/shared/screener-types.ts` | 225 | ≤ 235 | `creditStress?: BondCreditStress` в `ScreenerItem` |
| 1A | `server/screener-routes.ts` | 126 | ≤ 150 | Подмешивание `creditStress` для `corp_bonds`/`ofz`/`replacement` из `readMoneyMarket` |
| 1A | `src/shared/__tests__/credit-stress.test.ts` (**NEW**) | — | ≤ 260 | Golden-кейсы `B1–B12` |
| 1B | `src/app/components/BondCreditStressPanel.vue` (**NEW**) | — | ≤ 130 | Общая панель (G-spread, PD 1г/кум., пресеты `R=20/40/60%`, флаги, дисклеймер) |
| 1B | `src/app/components/BondCreditStressCard.vue` (**NEW**) | — | ≤ 95 | Обёртка для «Облигаций» (кеш `/api/money-market/implied` + `AbortController`) |
| 1B | `src/app/components/ScreenerTable.vue` | 240 | ≤ 260 | +1 колонка `G-спред` строго для `corp_bonds` (`columnCount: 17`), маркер флагов, tooltip |
| 1B | `src/app/components/useScreener.ts` | 261 | ≤ 270 | Сортировка `"gspread"` (`SORT_DESC_FIRST`) |
| 1B | `src/app/components/ScreenerScoreDrawer.vue` | 93 | ≤ 108 | Вставка `<BondCreditStressPanel>` при `item.creditStress` |
| 1B | `src/app/components/BondCalculator.vue` | 252 | ≤ 260 | Вставка `<BondCreditStressCard>` под `<BondInfoCard>` |
| 1B | `src/styles/screener.css` | 249 | ≤ 278 | Стили `.credit-stress-*`, `.scr-gspread-*` |
| 2A | `src/shared/systemic-stress.ts` (**NEW**) | — | ≤ 235 | 5 осей системного стресса, Δ20д КБД, 3-дн. медиана `LIQ_SPREAD`, светофор |
| 2A | `server/market-stress.ts` (**NEW**) | — | ≤ 125 | `loadSystemicStressSnapshot(db)` + `GET /api/market/stress` |
| 2A | `server/chart-synthetic.ts` | 151 | ≤ 156 | Вызов `registerMarketStressRoute(app, db)` из `registerMarketRatiosRoute` |
| 2A | `src/shared/__tests__/systemic-stress.test.ts` (**NEW**) | — | ≤ 240 | Golden-кейсы `A1–A7` |
| 2A | `server/__tests__/market-stress.test.ts` (**NEW**) | — | ≤ 120 | HTTP-тест `/api/market/stress` на in-memory SQLite + `TD-49` (`A8–A9`) |
| 2B | `src/app/components/MarketStressRadarCard.vue` (**NEW**) | — | ≤ 165 | Карточка «Радар системного стресса» на «Рынке» (5 осей, клик на «График», дисклеймер) |
| 2B | `src/app/components/MarketDashboard.vue` | 212 | ≤ 220 | Вставка `<MarketStressRadarCard :refresh-tick="ratiosTick" />` над `MarketRatiosCard` |
| 2B | `src/styles/data-workspace.css` | 232 | ≤ 262 | Стили `.stress-radar-*` |

---

## 📋 Этап 1 — Контур B: кредитный риск облигации (`1A` + `1B`)

### Коммит 1A — `src/shared/credit-stress.ts` + `screener-routes.ts` + тесты

1. **Константы `src/shared/credit-stress.ts`:**
   - `DEFAULT_RECOVERY_RATE = 0.40`, `RECOVERY_PRESETS = [0.20, 0.40, 0.60]`, кламп `R ∈ [0, 0.95]`.
   - `GSPREAD_WARN_BPS = 600`, `GSPREAD_HIGH_BPS = 1000`.
   - Дюрационная защита цены: `PRICE_HIGH_PCT = 70` при `T ≤ 3.0` л.; `PRICE_WARN_PCT = 85` при `T ≤ 2.5` л.
   - Ликвидность: `LOW_VOLUME_RUB = 1_000_000`, `WIDE_BOOK_SPREAD_BPS = 100`, `STALE_TRADE_DAYS = 7`, `MAX_HORIZON_YEARS = 30`.
   - `CREDIT_STRESS_DISCLAIMER_RU`: `"Риск-нейтральная оценка рынка из кредитного спреда над ОФЗ: включает премии за ликвидность и риск, не является истинной вероятностью дефолта."`

2. **Чистые функции (псевдокод):**
   - `interpolateZcyc(points, tenorYears)`: отфильтровать валидные `tenorYears > 0 && ytmPercent > 0`, отсортировать; на краях (`< min` / `> max`) — плоский кламп с `clamped: true`; внутри — линейная интерполяция `round2`.
   - `impliedAnnualPdFromSpread(spreadPct, recoveryRate = 0.40)`: нечисло → `null`; `spreadPct <= 0` → `0`; иначе `round4(clamp((spreadPct / 100) / (1 - clamp(R, 0, 0.95)), 0, 1))`.
   - `impliedCumulativePd(annualPd, horizonYears)`: при `annualPd === null` или `horizonYears === null || horizonYears <= 0` → `null`; иначе `T = min(horizonYears, 30)`, `round4(clamp(1 - (1 - p)^T, 0, 1))`.
   - `evaluateBondCreditStress(input)`:
     - **Отсечение спецтипов ДО вычитания КБД:** `kind === "ofz"` («ОФЗ — суверенный бенчмарк КБД»); `faceUnit ∉ {"RUB", "SUR"}` или `kind === "fx"` («Валютная / замещающая: рублёвая КБД неприменима»); `isFloaterBondType(bondType)` из `./floater-model` («Флоатер: YTM MOEX условна»); `bondType` содержит `"индексируем"` («Линкер: реальная доходность несопоставима с номинальной КБД»); `yieldPercent === null || yieldPercent <= 0` («Нет рыночной YTM»). Во всех случаях → `applicable: false, severity: "na", gSpreadBps: null, impliedAnnualPd: null`.
     - **Горизонт и привязка КБД:** если `offerDate > asOfDate` и (`!maturityDate` или `offerDate < maturityDate`), `effDate = offerDate` + `info`-флаг `offer_horizon`; `horizonYears = max(0, diffDays(effDate, asOfDate) / 365.25)`; `zcycTenor = durationYears > 0 ? durationYears : horizonYears`. Если `zcycTenor <= 0` или нет точек КБД → `applicable: false`.
     - **Спред и PD:** `gSpreadPp = round2(ytm - zcyc.ytm)`, `gSpreadBps = Math.round((ytm - zcyc.ytm) * 100)`, `pd1y`, `pdCum`.
     - **Флаги стресса:** `gSpreadBps > 1000` (`high: extreme_spread`) / `> 600` (`warn: wide_spread`); `pricePercent > 0 && pricePercent < 70 && T <= 3.0` (`high: deep_discount`) / `< 85 && T <= 2.5` (`warn: moderate_discount`); `hasAmortization` (`info: amortization_note`); `!marketClosed && dailyVolumeRub < 1_000_000` (`warn: low_liquidity`); `spreadBps > 100` (`warn: wide_orderbook`); `lastTradeDate` старше `7` кал. дн. (`warn: stale_quote`).
     - **`severity`:** любой `high` → `"high"`; иначе любой `warn` → `"elevated"`; иначе `"calm"`.
   - `enrichScreenerBondsCreditStress(response, rawRows, zcycPoints, zcycAsOf)`: матчит `response.items` с `rawRows` по `secid`, проставляет `creditStress` всем `corp_bonds` (включая `REJECT`!), а `ofz`/`replacement` — компактный `applicable: false`. Грейды/баллы `A/B/C/REJECT` не меняются.

3. **`server/screener-routes.ts`:** хелпер `readZcycSnapshot()` читает `readMoneyMarket(getDb())` в `try/catch` (при сбое — `[]`, не роняет `/api/screener`); для `corp_bonds`, `ofz`, `replacement` оборачивает результат `evaluate*Candidates` вызовом `enrichScreenerBondsCreditStress`.

### Коммит 1B — UI «Рейтинга» и «Облигаций»

1. **`BondCreditStressPanel.vue` (NEW):** локальный `R` с 3 кнопками `20% / 40% / 60%`, клиентский пересчёт `PD_1y` и `PD_cum` через `@shared/credit-stress`; `G-спред` (б.п. + `ZCYC(D)` + `(край кривой)` при `zcycClamped`), `PD 1 год`, `PD за T г.`, чипы флагов, обязательный `CREDIT_STRESS_DISCLAIMER_RU`. При `!applicable` — тихая строка `notApplicableReasonRu`.
2. **`BondCreditStressCard.vue` (NEW):** грузит `/api/money-market/implied` (`timeout 8s` + `AbortController` + очистка в `onUnmounted`, RAM-кеш 10 мин); определяет `kind` (`secid.startsWith("SU") ? "ofz" : RUB/SUR ? "corp" : "fx"`), считает `evaluateBondCreditStress` в `computed`, рендерит `<BondCreditStressPanel>`.
3. **`ScreenerTable.vue` + `useScreener.ts` + `ScreenerScoreDrawer.vue` + `BondCalculator.vue`:**
   - В `ScreenerTable.vue` строго при `group === "corp_bonds"` (`columnCount: 17`) добавить 1 компактную колонку `G-спред` (б.п., сортировка `"gspread"` `SORT_DESC_FIRST`, цвет по `severity`, в `title` — `G-спред`, `Implied PD (1г/T)`, флаги и дисклеймер).
   - В `ScreenerScoreDrawer.vue`: секция «Кредитный спред и риск-нейтральная PD» (`<BondCreditStressPanel>`).
   - В `BondCalculator.vue`: `<BondCreditStressCard>` сразу под `<BondInfoCard>`.

---

## 📋 Этап 2 — Контур A: «Радар системного стресса» (`2A` + `2B`)

### Коммит 2A — `src/shared/systemic-stress.ts` + `server/market-stress.ts` + тесты

1. **5 объективных осей (без псевдо-«% дефолта РФ» и без чёрного ящика `0–100`):**
   Статус каждой оси: `"calm" | "elevated" | "high" | "critical" | "na"`, поля `actualRu`, `detailRu`, `chartTicker`:
   - **Ось 1 — Стресс кривой КБД (`zcyc_curve`, `SYN:ZCYC_10Y2Y`):** `max(RU02Y, RU10Y)`, наклон `10Y−2Y`, сдвиг за 20 торг. дней `Δ20d = max(Δ20d(RU02Y), Δ20d(RU10Y))`:
     - `critical`: `max ≥ 20 %` ИЛИ `Δ20d ≥ +2.5 п.п.` ИЛИ `10Y−2Y ≤ −3.5 п.п.`;
     - `high`: `max ≥ 17 %` ИЛИ `Δ20d ≥ +1.5 п.п.` ИЛИ `10Y−2Y ≤ −2.0 п.п.`;
     - `elevated`: `max ≥ 14.5 %` ИЛИ `Δ20d ≥ +0.8 п.п.` ИЛИ `10Y−2Y < 0 п.п.`; иначе `calm`.
   - **Ось 2 — Ожидания по КС и эффективность ДКП (`ks_policy`, `SYN:KS_EXPECT_1Y`):** `KS_EXPECT_1Y`, `KEYRATE`, проверка «ставка растёт, но длинный долг не успокаивается»:
     - `critical`: `KS_EXPECT_1Y > +2.5 п.п.` ИЛИ (`Δ20d(KEYRATE) ≥ +1.0` И `Δ20d(RU10Y) ≥ +1.0`);
     - `high`: `KS_EXPECT_1Y > +1.5 п.п.` ИЛИ `KEYRATE ≥ 18 %`;
     - `elevated`: `KS_EXPECT_1Y > +0.8 п.п.` ИЛИ `KEYRATE ≥ 15 %`; иначе `calm`.
   - **Ось 3 — Ликвидность межбанка (`money_liquidity`, `SYN:LIQ_SPREAD`):** **медиана последних 3 сессий `SYN:LIQ_SPREAD`** (защита от 1-дневного налогового пика): `critical > +0.80`, `high > +0.35`, `elevated > +0.15`, иначе `calm`.
   - **Ось 4 — Экспортно-бюджетный запас (`export_fiscal`, `SYN:BRENT_RUB`):** 5Y-перцентиль `SYN:BRENT_RUB`: `critical < P5`, `high < P10`, `elevated < P25`, иначе `calm`.
   - **Ось 5 — Бегство в защиту (`flight_to_safety`, `SYN:XAU_BRENT` / `SYN:IMOEX_GOLD`):**
     - `critical`: `XAU_BRENT > P95` И `IMOEX_GOLD < P5`;
     - `high`: `XAU_BRENT > P90` ИЛИ `IMOEX_GOLD < P10`;
     - `elevated`: `XAU_BRENT > P75` ИЛИ `IMOEX_GOLD < P25`; иначе `calm`.
2. **Агрегация `overallLevel`:** `< 3` осей не-`na` → `"na"`; `≥ 1 critical` ИЛИ `≥ 3 high` → `"critical"`; `≥ 1 high` ИЛИ `≥ 3 elevated` → `"high"`; `≥ 1 elevated` → `"elevated"`; иначе `"calm"`. Нейтральный тон (покрыть regex-замком!). Дисклеймер `SYSTEMIC_STRESS_DISCLAIMER_RU`: `"Сводный индикатор рыночного напряжения по кривой ОФЗ, ставкам ЦБ и макро-рацио. Не является оценкой вероятности суверенного дефолта или инвестиционной рекомендацией."`
3. **`server/market-stress.ts` (NEW) + `server/chart-synthetic.ts`:** `loadSystemicStressSnapshot(db, { refresh })` переиспользует `loadMarketRatiosSnapshot(db, { refresh })` + читает хвост `25` точек `RU02Y`/`RU10Y`/`KEYRATE`/`RUSFAR` из `readDailyCandles` (`0` записей в БД, `TD-49`). Эндпоинт `GET /api/market/stress` (`Cache-Control: no-store`, `502` при ошибке) регистрируется вызовом из `registerMarketRatiosRoute` в `server/chart-synthetic.ts`.

### Коммит 2B — карточка «Радар системного стресса» на «Рынке»

1. **`MarketStressRadarCard.vue` (NEW):** `GET /api/market/stress` (`timeout 15s`, `AbortController`, явный `timedOut`, реакция на `refreshTick`); общий бейдж светофора + 5 кликабельных строк-осей (переход по `openChartTicker(axis.chartTicker)`) + дисклеймер.
2. **`MarketDashboard.vue`:** вставить `<MarketStressRadarCard :refresh-tick="ratiosTick" />` сразу над `<MarketRatiosCard>`.
3. **`src/styles/data-workspace.css`:** `.stress-radar-*` на существующих токенах (обе темы + `390px`).

---

## 🛡 Граничные случаи & Защита архитектуры

- **Слепое пятно TS 7 в `.vue`:** вся математика — в `src/shared/credit-stress.ts` и `src/shared/systemic-stress.ts` под `tsc`.
- **Ложные тревоги:** ценовой дисконт защищён сроком (`T ≤ 2.5 / 3.0 г.`); `LIQ_SPREAD` сглажен 3-дн. медианой; ОФЗ/флоатеры/линкеры/валютные жёстко отсечены от рублёвой КБД.
- **Отказоустойчивость:** пустая КБД не роняет `/api/screener`; отказ 1–2 осей в `/api/market/stress` → `na` по оси без падения карточки; все `fetch` с таймаутом и `AbortController`.
- **Безопасность:** `0` `v-html`/`innerHTML`/`alert()`, `0` секретов, `TD-49` (`0` `SYN:%` в БД), `0` правок watch-list и локального WIP.

---

## 🧪 Проверочные кейсы (Golden Cases)

- **Этап 1 (`credit-stress.test.ts`, `B1–B12`):**
  - `B1` КБД `[1:14.46, 2:14.20, 3:14.00, 5:13.80, 10:13.50]`: `D=2.5 → 14.10% (clamped:false)`, `D=0.4 → 14.46% (clamped:true)`, `D=12 → 13.50% (clamped:true)`, пустой → `null`.
  - `B2` Корпорат `YTM=18.00%`, `ZCYC(2.0)=14.20%`, `T=2.0`, `price=96%`, `R=0.40`: `gSpreadBps=380`, `PD_1y=0.0633`, `PD_cum=0.1226`, `severity="calm"`.
  - `B3` Смена `R` для `+3.80 п.п.`: `R=0.20 → 0.0475`, `R=0.60 → 0.0950`.
  - `B4` Отрицательный спред `YTM=13.50%` vs `14.20%` → `gSpreadBps=-70`, `PD_1y=0`, `PD_cum=0`.
  - `B5` ВДО `YTM=26%` (`+1180 б.п.`), `price=68%`, `T=1.5` (547/365.25 л.), `vol=300k` → `PD_1y=0.1967`, `PD_cum=0.2796`, флаги `extreme_spread + deep_discount + low_liquidity`, `severity="high"`. *(Эталон уточнён архлидером 23.12.2026: было 0.2797 — опечатка.)*
  - `B6` Длинный фикс `price=65%`, `T=10`, `gSpreadBps=180` → **0** ценовых флагов, `severity="calm"`.
  - `B7` Кап `PD ≤ 1.0`: спред `+70 п.п.` при `R=0.40` → `PD_1y=1`, `PD_cum=1`.
  - `B8` Спецтипы (`ofz`, `USD`, флоатер, линкер, `YTM=null`) → `applicable=false, severity="na"`.
  - `B9` Оферта короче погашения → `horizonYears` до оферты + `info`-флаг `offer_horizon`.
  - `B10` `T=0` → `PD_cum=null` без `NaN`; `marketClosed=true, vol=0` → без `low_liquidity`.
  - `B11` `enrichScreenerBondsCreditStress` заполняет `creditStress` и у `REJECT`, не меняя `score`/`grade`/`counts`.
  - `B12` `lastTradeDate` старше 7 дн. → `stale_quote`; `spreadBps=140` → `wide_orderbook`.
- **Этап 2 (`systemic-stress.test.ts` + `market-stress.test.ts`, `A1–A9`):**
  - `A1` Все 5 осей `calm` → `overallLevel="calm"`.
  - `A2` Срез «декабрь 2026» (`10Y−2Y = −0.4`, `KS_EXPECT_1Y = +0.46`, `LIQ_SPREAD = −0.18`) → `overallLevel="elevated"`.
  - `A3` 3-дн. медиана `[−0.20, −0.15, +0.90]` → `−0.15` → `calm` (защита от 1-дневного налогового пика).
  - `A4` Урок 1998: `Δ20d(KEYRATE)=+2.0` И `Δ20d(RU10Y)=+1.4` → `ks_policy="critical"` → `overallLevel="critical"`.
  - `A5` Агрегация `3 elevated → high` и `3 high → critical`.
  - `A6` `2` оси `na` → считается по 3; `3` оси `na` (`< 3` живых) → `overallLevel="na"`.
  - `A7` Regex-замок: `0` торговых рекомендаций во всех подписях и дисклеймере.
  - `A8/A9` HTTP `GET /api/market/stress` → `200`, 5 осей, `overallLevel`, и `TD-49` (`0` строк `SYN:%` в БД).

---

## ✅ Definition of Done (целиком из `AGENTS.md` §9 — после КАЖДОГО этапа)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (`B1–B12` на Этапе 1, `A1–A9` на Этапе 2)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js`
- [ ] `npm run docs:check` — exit 0 (после `npm run docs:sync`)
- [ ] dev-smoke: `GET /` = 200; `/api/screener?group=corp_bonds` и `/api/market/stress` отвечают; браузер (тёмная + светлая тема + `390px`, `0` ошибок консоли): колонка `G-спред` + сортировка + дровер с `R=20/40/60%`, карточка в «Облигациях» на корпорате и на спецтипах, «Радар стресса» на «Рынке» + клик на «График»
- [ ] `docker build .` — не требуется (dev-only)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] все новые/изменённые файлы `< 300` строк, функции `< 80` строк (`wc -l`)
- [ ] `TD-49`: `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` → `0`
- [ ] watch-list (`useBondCalculator.ts`, `server/bonds.ts`, `screener-bonds.ts`, `synthetic-series.ts`, `server/server.ts`) и WIP `server/screener-iss.ts` не затронуты
- [ ] секреты только из `.env` на сервере; в git, `public/` и `/api` их нет
- [ ] диф минимален (§6.7); все `shortcut:`-маркеры занесены в `docs/tech-debt.md` (§6.8)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков

---

## Приложение: патч `docs/ai/ARCHLEAD-MEMORY.md`

В `## Текущее состояние (2026-12-23)` добавить (верхним пунктом фазы):

```markdown
- **Индикаторы вероятности дефолта и системного стресса (`docs/plan-default-probability.md`, база `c795800`, 2 этапа / 4 коммита `1A+1B` и `2A+2B`, 0 deps / 0 миграций / 0 новых API):** **ПЛАН-ТЗ ВЫПУЩЕН.** Этап 1 (Контур B — кредитный риск облигации): `src/shared/credit-stress.ts` (интерполяция КБД, `G-spread`, риск-нейтральные `PD_1y`/`PD_cum`, `R=20/40/60%`, отсечение ОФЗ/FX/флоатеров/линкеров, дюрационная защита цены), обогащение в `server/screener-routes.ts`, колонка `G-спред` в `ScreenerTable.vue` (только `corp_bonds`), `BondCreditStressPanel.vue` + `BondCreditStressCard.vue`. Этап 2 (Контур A — «Радар системного стресса»): `src/shared/systemic-stress.ts` (5 прозрачных осей с переиспользованием всех 6 `SYN:*` + `Δ20d` КБД + 3-дн. медиана `LIQ_SPREAD`), `GET /api/market/stress` в `server/market-stress.ts` (регистрация через `chart-synthetic.ts`), `MarketStressRadarCard.vue` на «Рынке». Watch-list (`useBondCalculator`, `server/bonds`, `screener-bonds`, `synthetic-series`, `server/server`) и локальный WIP `screener-iss.ts` не затрагиваются (`+0`).
```

В `## Журнал решений` добавить верхнюю запись:

```markdown
- **2026-12-23 — Выпущен 2-этапный план-ТЗ «Кредитный риск облигации и радар системного стресса» (`docs/plan-default-probability.md`, база `c795800`, 4 коммита `1A+1B` / `2A+2B`).**
  Контур B (Этап 1: `G-spread`, риск-нейтральная `PD_1y`/`PD_cum`, флаги стресса в «Рейтинге» и «Облигациях») и Контур A (Этап 2: 5-осевой светофор системного стресса на «Рынке» поверх 6 `SYN:*` + `Δ20d` КБД) разведены по разным слоям и независимы. Главные защиты до кодинга: (1) `0` правок watch-list (`useBondCalculator 296`, `server/bonds 292`, `screener-bonds 287`, `synthetic-series 284`, `server/server 280`) и WIP `screener-iss.ts`; (2) жёсткое отсечение ОФЗ/валютных/флоатеров/линкеров от рублёвой КБД и дюрационная защита ценовых порогов (`T ≤ 2.5/3.0 г.`); (3) 3-дневная медиана `SYN:LIQ_SPREAD` от однодневных налоговых пиков; (4) `0` изменений скоринга `A/B/C/REJECT` и `0` псевдо-точных «% дефолта РФ».
```
