# ТЗ: Этап M3 — Премия за риск акций (`ERP РФ`) и Реальная доходность (`ОФЗ-ИН` / `Implied Breakeven`)

- **Статус:** Готово к реализации (2 поимённых коммита: A + B)
- **Роль-автор:** Architect & TechLead
- **Базовый коммит (`origin/master`):** `c55b4b0` (2026-12-24, после закрытия Этапа M2 `58de703` + `24e2a9f`)
- **Связанные документы:** `AGENTS.md`, `docs/roadmap-macro-intermarket.md` (§3 Этап M3, §5), `docs/ai/spec-macro-m2.md`
- **Инварианты:** `0` новых npm-зависимостей, `0` новых внешних API, `0` миграций SQLite, `TD-49` (0 записей расчётных рядов в `chart_candles_daily` / `chart_feed_meta`), все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch(() => {})`, нейтральный тон (0 торговых глаголов — работает regex-замок), поимённый `git add`, **полный `pnpm test` и `docs:check` строго ДО Коммита A**.

---

## 0. Шаг 0 кодера (обязательно до старта)

1. Сверить `git log --oneline -5` (ожидается `c55b4b0`).
2. Проверить свободный ID в `docs/tech-debt.md`: `grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`.
3. Сверить размеры (`wc -l`):
   - `server/chart-synthetic.ts` (`156`), `server/screener-routes.ts` (`149`), `server/server.ts` (`280` — НЕ ТРОГАТЬ!);
   - `src/shared/screener-types.ts` (`228`), `src/app/components/ScreenerRotationCard.vue` (`53`), `src/app/components/ScreenerView.vue` (`185`), `src/app/components/MarketDashboard.vue` (`218`);
   - `src/styles/screener.css` (`297` — НЕ ТРОГАТЬ!), `src/styles/data-workspace.css` (`242` — НЕ ТРОГАТЬ!).

---

## 1. Архитектурные решения и Blast Radius

1. **Историческая дивидендная доходность IMOEX без пробелов — из разрыва `MCFTR / IMOEX` (`0` новых источников):**
   - `sector_indicators` в `server/db.ts` хранит только секторный RS и маржу (без `P/E` и дивидендной доходности).
   - Полный многолетний ряд индекс-взвешенной валовой дивидендной доходности IMOEX уже содержится в `chart_candles_daily` (`MCFTR` + `IMOEX`): на каждый торговый день `i >= 252` (окно `TRADING_DAYS_12M = 252`):
     `divYield12m(i) = ((MCFTR[i] / MCFTR[i - 252]) / (IMOEX[i] / IMOEX[i - 252]) - 1) * 100`.
   - Отбрасывать нечисловые значения и явные выбросы (`< -1%` или `> 40%`), не подгонять искусственно; в UI явно указывать методику («валовая 12M из разрыва MCFTR/IMOEX, до НДФЛ»).
   - **Спреды ERP:**
     - `erpOfz5yPct(d) = divYield12m(d) - RU05Y(d)` (выравнивание `RU05Y` через `as-of` ≤ `14` кал. дней из-за расхождения календарей ЦБ и MOEX);
     - `erpRusfarPct(d) = divYield12m(d) - RUSFAR(d)` (exact join по календарю MOEX).
   - **5-летняя статистика ERP (переиспользуем существующие модули!):**
     - `percentileMidRank` (`src/shared/indicators.ts`), линейный `computeSampleZScore(values, last, false)` (`src/shared/synthetic-series.ts` — `useLog = false`, т.к. ERP может быть отрицательным!), `computeSyntheticQuantiles` (`src/shared/synthetic-quantiles.ts`), окно `1826` дн., `minPoints = 60`, `fullWindow = 504` (`shortWindow` маркер).
2. **Реальная ставка и вменённая инфляция (`Implied Breakeven`) из живых ОФЗ-ИН на `TQOB`:**
   - **Никакого `RUGBINFTR`:** индекс `RUGBINFTR` выражен в пунктах полной доходности. Берём `YIELD` (% годовых, реальная доходность) живых выпусков ОФЗ-ИН из уже существующего `loadOfzBoard(refresh)` (`server/screener-iss.ts`, TTL 15 мин).
   - Фильтр выпусков ОФЗ-ИН (`isOfzLinker`):
     - `(bondType ?? "").toLowerCase().includes("индексируемым") || /^SU52\d{3}RMFS\d$/i.test(secid)`;
     - остаточный срок `daysToMaturity(matDate, asOfDate) / 365.25` в диапазоне `[1.0, 12.0]` лет (отсекаем < 1 г. из-за 3-месячного лага индексации ИПЦ);
     - `Number.isFinite(yieldPercent) && yieldPercent > -10 && yieldPercent <= 25`;
     - ликвидность: при `!marketClosed` предпочитаем `dailyVolumeRub >= 5_000_000` (если ликвидных `0` или рынок закрыт — берём все валидные выпуски).
   - **Матчинг срочности и точная формула Фишера (переиспользуем `interpolateZcyc` из `src/shared/credit-stress.ts`!):**
     - Для каждого выпуска с сроком `T`: `nominal = interpolateZcyc(zcycPoints, T)?.ytmPercent ?? null`.
     - `breakevenPct = ((1 + nominal / 100) / (1 + realYield / 100) - 1) * 100` (точная формула Фишера обязательна при двузначных ставках РФ — разница с простым вычитанием ~0.5–0.8 п.п.!).
   - Агрегация: `medianRealYieldPct`, `medianBreakevenPct`, `benchmark` (выпуск со сроком ближе всего к `5` годам) + компактный список `linkers: OfzLinkerQuote[]`.
   - **Опциональная сверка с ИПЦ из `observations` / `forecasts`:** чтение последней записи по `metric IN ('cpi', 'inflation', 'cpi_yoy')` (`0` миграций; если записей нет — честно `null`, без захардкоженных цифр).
3. **Серверный роут `GET /api/market/valuation` + интеграция в «Рейтинг» без лишних запросов к ISS:**
   - Регистрация `registerMarketValuationRoute(app, db)` из `server/chart-synthetic.ts` (`server/server.ts` `280/300` НЕ ТРОГАЕМ!). `Cache-Control: no-store`.
   - Graceful degradation: `Promise.allSettled` между контуром ERP (`MCFTR/IMOEX/RU05Y/RUSFAR`) и контуром ОФЗ-ИН (`loadOfzBoard`) — падение одного не роняет другой.
   - В `GET /api/screener?group=indices` (`server/screener-routes.ts`): передаём уже загруженный `board.data.ofzRows` в `loadMarketValuationSnapshot(db, { refresh, preloadedOfzRows: board.data.ofzRows })` → `0` дублирующих запросов к `TQOB`, отдаём компактный `valuationContext` рядом с `rotationSignals`.

---

## 2. Коммит A — Чистое ядро (`real-yield` + `ERP`), сервер `GET /api/market/valuation`, проброс в `/api/screener` и тесты

**Сообщение коммита:** `feat(macro): M3 OFZ-IN real yield/breakeven and IMOEX ERP core + API`

### 2.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/shared/real-yield-breakeven.ts` (**новый**) | `≤ 155` | `OfzLinkerQuote`, `RealYieldSnapshot`, `isOfzLinker`, `computeFisherBreakeven(nominalPct, realPct)`, `computeRealYieldSnapshot(ofzRows, zcycPoints, asOfDate, cpiContext)` — переиспользует `interpolateZcyc` (`./credit-stress`) и `daysToMaturity` (`./screener-registry`) |
| `src/shared/equity-risk-premium.ts` (**новый**) | `≤ 220` | `ErpPoint`, `ErpRegime`, `ErpSnapshot`, `MarketValuationSnapshot`, `ValuationCompactSummary`, `VALUATION_GUIDE_TEXT`, `computeImpliedDivYieldSeries(mcftr, imoex)`, `computeErpSnapshot(mcftr, imoex, ru05y, rusfar)`, `toValuationSummary(snapshot)` — переиспользует `percentileMidRank`, `computeSampleZScore`, `computeSyntheticQuantiles` |
| `src/shared/screener-types.ts` (`228`) | `≤ 238` | Добавить опциональное поле `valuationContext?: ValuationCompactSummary \| null` в тип ответа скринера |
| `server/market-valuation.ts` (**новый**) | `≤ 185` | `loadMarketValuationSnapshot(db, opts)` (`Promise.allSettled`, `preloadedOfzRows?`, опциональное чтение ИПЦ из `observations`/`forecasts`), `registerMarketValuationRoute(app, db)` (`GET /api/market/valuation`, `Cache-Control: no-store`, `refresh=true/1`) |
| `server/chart-synthetic.ts` (`156`) | `≤ 162` | Импорт и вызов `registerMarketValuationRoute(app, db)` внутри `registerMarketRatiosRoute` |
| `server/screener-routes.ts` (`149`) | `≤ 165` | В ветке `group === "indices"` догрузить `valuationContext = toValuationSummary(...)` с передачей `board.data.ofzRows` (в `try/catch` с `console.warn`, чтобы сбой valuation не ронял `/api/screener`) |
| `src/shared/__tests__/market-valuation.test.ts` (**новый**) | `≤ 220` | Golden-тесты `BR1–BR3`, `ERP1–ERP4` (включая regex-замок нейтрального тона) |
| `server/__tests__/market-valuation.test.ts` (**новый**) | `≤ 180` | Тесты `MV1–MV3` (`GET /api/market/valuation`, `Cache-Control: no-store`, `TD-49 = 0`, деградация при падении `TQOB`, чтение ИПЦ из `observations`) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` по дереву Коммита A |

### 2.2. Проверочные golden-кейсы Коммита A

- **BR1 (Фишер + интерполяция КБД):** КБД `3Y=15.0%`, `5Y=16.0%`; ОФЗ-ИН со сроком `4.0` г., `yieldPercent=7.0%` → `nominalZcycPct = 15.50%`, `breakevenPct = ((1.155 / 1.07) - 1) * 100 = 7.94%` (`±0.01`).
- **BR2 (фильтры ОФЗ-ИН):** выпуск `< 1.0` г. и `FIXED_COUPON` отсечены; из 2 валидных (`6.5%`, `7.5%`) → `medianRealYieldPct = 7.00%`, `sampleCount = 2`, `benchmark` — ближайший к `5` годам.
- **BR3 (закрытый рынок / пустая КБД):** `marketClosed=true, dailyVolumeRub=0` включается; при пустой КБД `medianRealYieldPct` считается, `medianBreakevenPct = null`.
- **ERP1 (MCFTR/IMOEX):** за 252 дн. `IMOEX` `3000 → 3300` (`+10%`), `MCFTR` `6000 → 7260` (`+21%`) → `divYield12mPct = 10.00%`; при `RU05Y = 15.00%`, `RUSFAR = 16.50%` → `erpOfz5yPct = −5.00`, `erpRusfarPct = −6.50`.
- **ERP2 (5Y-статистика и `shortWindow`):** при `n = 100` (`60..503`) `percentile`, линейный `zScore`, `p10/p50/p90` заполнены и `shortWindow = true`; при `n = 59` → `null` и `regime = "insufficient"`.
- **ERP3 (`as-of` лаг `RU05Y`):** пропуск 4 кал. дня (≤ 14) берёт последнее значение `RU05Y`; пропуск > 14 дней точку отбрасывает.
- **ERP4 (regex-замок тона):** все тексты `real-yield-breakeven.ts` и `equity-risk-premium.ts` проходят regex-замок без торговых глаголов.
- **MV1–MV3 (сервер):** `200` + `no-store` + `TD-49 = 0`, падение `loadOfzBoard` оставляет `erp` рабочим, `observations(metric='cpi')` прокидывает `actualCpiPct`.

**Гейт перед Коммитом A:** `pnpm run typecheck && pnpm run typecheck:node && pnpm test && pnpm docs:check` — 100% зелёные!

---

## 3. Коммит B — UI «Рынок» (`MarketValuationCard.vue`) + контекст в «Рейтинг» (`ScreenerRotationCard.vue`) + docs

**Сообщение коммита:** `feat(market): M3 MarketValuationCard and valuation context in ScreenerRotationCard`

### 3.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/MarketValuationCard.vue` (**новый**) | `≤ 215` | Загрузка `GET /api/market/valuation` (`AbortController`, `FETCH_TIMEOUT_MS = 15_000`, `refreshTick` с `?refresh=true`, явная inline-ошибка при таймауте/сбое); 2 блока: (1) `ERP РФ` (`ERP к ОФЗ 5Y`, `PXX`, `zScore`, `ERP к RUSFAR`, `Див. доходность IMOEX 12M`, `RU05Y`, бейдж режима + `shortWindow`); (2) `Реальная ставка и Breakeven` (`ОФЗ-ИН медиана`, `Breakeven Фишера`, опц. ИПЦ из Книги, раскрываемая таблица выпусков `SU5200*`); кнопка `?` (нейтральная памятка `VALUATION_GUIDE_TEXT`); клик перехода на «График» `SYN:EQ_BOND_TR` и `RU05Y` |
| `src/app/components/MarketDashboard.vue` (`218`) | `≤ 224` | Импорт и размещение `<MarketValuationCard :refresh-tick="ratiosTick" />` после `<MarketBreadthCard>` и перед `<MarketRatiosCard>` |
| `src/app/components/ScreenerRotationCard.vue` (`53`) | `≤ 105` | Опциональный проп `valuation?: ValuationCompactSummary \| null`; компактная справочная полоса снизу карточки радара (`ERP к ОФЗ 5Y`, `PXX`, `Реальная ставка ОФЗ-ИН`, `Breakeven`) без вмешательства в 4 индикатора радара |
| `src/app/components/ScreenerView.vue` (`185`) | `≤ 188` | Прокинуть `:valuation="data.valuationContext"` в `<ScreenerRotationCard>` |
| `src/styles/market-valuation.css` (**новый**) | `≤ 110` | Стили `MarketValuationCard` и компактной строки `ScreenerRotationCard` (адаптив под `390px`, `0` overflow, обе темы через CSS-токены) |
| `src/main.ts` | `+1` | `import "./styles/market-valuation.css";` |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` по дереву Коммита B |

### 3.2. Граничные случаи Коммита B

- Таймаут `15s` или `5xx` от `/api/market/valuation`: карточка показывает inline-ошибку, не ломая остальные блоки «Рынка».
- Частичный ответ (например, `realYield.linkers.length === 0` или `erp.erpOfz5yPct === null`): пустой блок показывает честное «нет данных», второй блок отображается полностью.
- `ScreenerRotationCard` без `valuation` (`null`/`undefined`): справочная полоса скрыта, внешний вид радара не меняется.
- `390px` и обе темы (`dark`/`light`): таблица выпусков ОФЗ-ИН обёрнута в `.table-scroll`, у карточки `0` горизонтального overflow.

---

## 4. Anti-scope (НЕ ТРОГАТЬ, `+0` строк)

- `server/server.ts` (`280/300`)
- `server/db.ts`, `server/chart-schema.ts`, `server/chart-feed.ts` (`282/300`), `server/chartRoutes.ts` (`171/300`)
- `src/styles/screener.css` (`297/300`), `src/styles/data-workspace.css` (`242/300`), `src/styles/chart-workspace.css`
- `src/app/components/useChartRender.ts` (`296/300`), `src/app/components/useChartDrawings.ts` (`299/300`), `src/app/components/ChartView.vue` (`295/300`)
- `src/shared/regime-signals.ts` (4 правила «Радара перекладки» не меняем — `valuationContext` идёт строго как справочный слой рядом).
- Не добавлять тикеры `SYN:ERP_*` в `SYNTHETIC_SPECS` на этом этапе (сначала валидируем расчёт на «Рынке» и в «Рейтинге»).

---

## 5. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm run typecheck` и `pnpm run typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные **до Коммита A** и **после Коммита B**
- [ ] `pnpm run build` — `dist/` + `dist/server/server.js` собраны
- [ ] `pnpm docs:sync` + `pnpm docs:check` — зелёные на снимке A и на снимке B
- [ ] `wc -l` всех новых/изменённых файлов `< 300`, все функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`
- [ ] Живой `curl`-смок:
  - `GET /api/market/valuation` → `200`, `Cache-Control: no-store`, валидные `erp` (`divYield12mPct`, `erpOfz5yPct`, `erpRusfarPct`, `percentile`, `p10/p50/p90`) и `realYield` (`linkers` по `SU5200*`, `medianRealYieldPct`, `medianBreakevenPct`);
  - `GET /api/screener?group=indices` → `200`, содержит `rotationSignals` + `valuationContext`;
  - `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` === `0` (`TD-49`).
- [ ] Браузерный смок (обе темы `dark`/`light` + `390px`, `0` ошибок консоли):
  - «Рынок» → `MarketValuationCard`: блок ERP, блок ОФЗ-ИН/Breakeven, раскрытие списка выпусков, аккордеон `?`, переходы на `SYN:EQ_BOND_TR` / `RU05Y`, `0` overflow карточки на `390px`;
  - «Рейтинг» → вкладка «Индексы» → `ScreenerRotationCard` с компактной строкой `ERP / Реальная ставка / Breakeven`.
- [ ] Ровно 2 поимённых коммита (A и B), без `git add -A` / `git add .`.
- [ ] В отчёте исполнителя — список пропущенного и оставшихся рисков.
