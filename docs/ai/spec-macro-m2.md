# ТЗ: Этап M2 — Внутренняя ширина рынка РФ (`Market Breadth`) и `SYN:EXPORT_DOMESTIC`

- **Статус:** Готово к реализации (2 поимённых коммита: A + B)
- **Роль-автор:** Architect & TechLead
- **Базовый коммит (`origin/master`):** `505a6bd` (2026-12-24, после закрытия Этапа M1 и микро-фикса `c5a56fe`)
- **Связанные документы:** `AGENTS.md`, `docs/roadmap-macro-intermarket.md` (§3 Этап M2, §5), `docs/ai/spec-macro-m1.md`
- **Инварианты:** `0` новых npm-зависимостей, `0` новых внешних API, `0` миграций SQLite, `TD-49` (0 записей синтетики/ширины в `chart_candles_daily` / `chart_feed_meta`), `seriesKind: "line"`, все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch(() => {})`, нейтральный тон (0 торговых глаголов — работает regex-замок), поимённый `git add`, **полный `pnpm test` строго ДО Коммита A**.

---

## 0. Шаг 0 кодера (обязательно до старта)

1. Сверить `git log --oneline -5` (ожидается `505a6bd`).
2. Проверить свободный ID в `docs/tech-debt.md`: `grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`.
3. Сверить размеры (`wc -l`):
   - `src/shared/synthetic-specs.ts` (`231`), `src/shared/synthetic-join.ts` (`109`), `src/shared/synthetic-series.ts` (`294` — watch-list, разгружаем в этом ТЗ!), `src/shared/synthetic-guide.ts` (`175`);
   - `server/chart-synthetic.ts` (`153`), `server/server.ts` (`280` — НЕ ТРОГАТЬ!);
   - `src/app/components/MarketDashboard.vue` (`215`), `src/styles/data-workspace.css` (`242` — НЕ ТРОГАТЬ!).

---

## 1. Архитектурные решения и Blast Radius

1. **Формула `SYN:EXPORT_DOMESTIC` — без дрейфа от даты старта (drawings-safe):**
   - **Ноги (5 живых секторных индексов MOEX, уже в `MOEX_INDEX_TICKERS`):**
     - экспортёры (числитель, `numeratorCount: 2`): `MOEXOG`, `MOEXMM`;
     - внутренний контур (знаменатель, 3 ноги): `MOEXFN`, `MOEXEU`, `MOEXCN`.
     *(Примечание: `MOEXTL` не публикуется с `19.03.2026`, не используется; `MOEXIT` намеренно не включается ради полной 5-летней базы и чистоты сравнения сырьевого экспорта с внутренним спросом.)*
   - **Операция `op: "basket_ratio"`, `scale: 100`:**
     - `value(t) = (geomMean(values[0..k-1]) / geomMean(values[k..n-1])) * scale`, где `k = spec.numeratorCount` (`2`), `geomMean(xs) = exp(mean(ln(x)))` (для всех `x > 0`, иначе `null`).
     - **Почему геометрическое среднее, а не ребейз к `t = 0`:** каждый сектор имеет строго равный лог-вес (`50%` в экспорте, `33.3%` во внутреннем контуре независимо от шкалы пунктов `MOEXEU` vs `MOEXFN`), значение на дату `t` инвариантно к глубине истории `t = 0` (дозагрузка прошлых лет не ломает уровни `P10/P50/P90` и сохранённые рисунки `chart_drawings`).
   - **Разгрузка watch-list `src/shared/synthetic-series.ts` (`294 → ~270`):** перенести `evalSyntheticOp` (включая новую ветку `basket_ratio`) в `src/shared/synthetic-join.ts` (`109 → ~155`).
2. **Чистое ядро ширины рынка РФ (`src/shared/market-breadth.ts`):**
   - Корзина: 25 бумаг `MOEX_CROSS_SECTION_UNIVERSE` (`<SECID>.TQBR`) из `src/shared/chart-cross-section-universe.ts` + ось торговых дней `IMOEX`.
   - Порог достаточности покрытия: `MIN_BREADTH_CONSTITUENTS = 10` (если на дату `d` по метрике доступно `< 10` бумаг — метрика `null`, статус `"insufficient"`).
   - Для каждой бумаги по её хронологическому ряду `close > 0` считаются: `SMA 50`, `SMA 200`, предыдущее закрытие `prevClose`, `max/min` за `252` торговых дня (включая `d`, строго при `≥ 252` точках; если `max === min` — плоский ряд не засчитывается ни в `NH`, ни в `NL`).
   - Выравнивание по дате `d` оси `IMOEX`: **строгий exact match на дату `d`** (общий календарь MOEX TQBR; отсутствующая в день `d` бумага не входит в знаменатель `eligible` этого дня — `0` look-ahead bias).
   - **Метрики на день `d`:**
     - `pctAboveSma200`, `sma200Eligible` (`0..100`, 1 знак после запятой; `null` при `< 10`);
     - `pctAboveSma50`, `sma50Eligible` (`0..100`, 1 знак после запятой; `null` при `< 10`);
     - `advances`, `declines`, `unchanged`, кумулятивная `adLine` (старт `0`; при `advances + declines + unchanged >= 10` прибавляется `advances - declines`);
     - `newHighs52w`, `newLows52w`, `hlEligible`;
     - `imoexPos60dPct`: `percentileMidRank(imoexWindow60, imoexClose)` из `src/shared/indicators.ts` (строго при `≥ 60` точках `IMOEX`, иначе `null`).
   - **Детерминированный детектор статуса/дивергенции (0 торговых рекомендаций):**
     - `insufficient`: `pctAboveSma50 === null || imoexPos60dPct === null || activeCount < 10`;
     - `bearish_divergence` («Узкое ралли · дивергенция»): `imoexPos60dPct >= 90 && pctAboveSma50 < 40`;
     - `bullish_divergence` («Расширение под давлением · дивергенция»): `imoexPos60dPct <= 10 && pctAboveSma50 > 60`;
     - `aligned_strong` («Широкое укрепление»): `pctAboveSma50 >= 60 && (pctAboveSma200 === null || pctAboveSma200 >= 50)`;
     - `aligned_weak` («Широкое ослабление»): `pctAboveSma50 <= 40 && (pctAboveSma200 === null || pctAboveSma200 <= 50)`;
     - `neutral` («Смешанная ширина»): всё остальное.
   - В ответе API возвращать `latest` + хвост `history` до `252` последних торговых дней (готовый фундамент для M4, компактный JSON).
3. **Защита холодного старта (`server/market-breadth.ts`):**
   - `GET /api/market/breadth` (`Cache-Control: no-store`) читает `IMOEX` и 25 тикеров TQBR **исключительно из SQLite** (`readDailyCandles` + `readFeedMeta`) — отвечает мгновенно (`0` синхронных HTTP-вызовов к MOEX ISS!).
   - Если часть тикеров отсутствует или устарела (`status !== "ok"`, старше `BREADTH_TTL_MS = 60 * 60 * 1000`, либо `tradeDayLag > 0` и старше `20 * 60 * 1000`, либо передан `?refresh=true`/`refresh=1`), запускается **ограниченный фоновый прогрев**:
     - singleton-очередь, **не более `MAX_CONCURRENT_WARM = 2`** параллельных `loadChartSeries(db, ticker)`;
     - пауза между шагами `WARM_STEP_DELAY_MS = 350` мс (без шторма ISS);
     - кулдаун повторного автозапуска `WARM_COOLDOWN_MS = 5 * 60 * 1000` (обходит только явный `refresh=true`/`1`);
     - все ошибки внутри фона перехватываются с `console.warn` (0 `UnhandledPromiseRejection`);
     - для тестов: инъектируемый `loader` / опция `triggerWarmup?: boolean` + `resetBreadthWarmupForTest()`.
   - Регистрация роута — 1 строкой в `server/chart-synthetic.ts` (`registerMarketRatiosRoute` → `registerMarketBreadthRoute(app, db)`), **`server/server.ts` (`280`) не трогать**.

---

## 2. Коммит A — Ядро ширины, сервер с ограниченным прогревом и `SYN:EXPORT_DOMESTIC`

**Сообщение коммита:** `feat(macro): M2 market breadth core/API with bounded warmup and SYN:EXPORT_DOMESTIC`

### 2.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/shared/synthetic-specs.ts` (`231`) | `≤ 262` | `legs: readonly string[]`, расширить `SyntheticOp` на `"basket_ratio"`, опциональное `numeratorCount?: number`, добавить `SYN:EXPORT_DOMESTIC` (`["MOEXOG", "MOEXMM", "MOEXFN", "MOEXEU", "MOEXCN"]`, `numeratorCount: 2`, `scale: 100`, `precision: 2`, `allowsNegative: false`, `unitHint: "индекс (геом. ×100)"`) |
| `src/shared/synthetic-join.ts` (`109`) | `≤ 165` | Перенести `evalSyntheticOp` из `synthetic-series.ts` + ветка `basket_ratio` (геом. среднее через `Math.exp(mean(Math.log))`, проверка всех ног `> 0` и `0 < k < values.length`) |
| `src/shared/synthetic-series.ts` (`294`, watch-list!) | **`≤ 275`** | Удалить локальную `evalSyntheticOp`, импортировать из `./synthetic-join` (чистое снижение объёма!) |
| `src/shared/synthetic-guide-m2.ts` (**новый**) | `≤ 65` | `SYNTHETIC_M2_GUIDES` — полная памятка для `SYN:EXPORT_DOMESTIC` (`summary > 30`, `up/down/flat >= 2`, `caveat`, 0 торговых рекомендаций) |
| `src/shared/synthetic-guide.ts` (`175`) | `≤ 180` | Импорт и спред `...SYNTHETIC_M2_GUIDES` |
| `src/shared/market-breadth.ts` (**новый**) | `≤ 250` | Чистое ядро ширины: `BreadthPoint`, `BreadthStatus`, `BreadthLatest`, `MarketBreadthSnapshot`, `BREADTH_GUIDE_TEXT`, `computeMarketBreadth(imoex, constituents, totalUniverse)` |
| `server/market-breadth.ts` (**новый**) | `≤ 210` | `loadMarketBreadthSnapshot(db, opts)`, `warmBreadthUniverse` (`MAX_CONCURRENT_WARM = 2`, `WARM_STEP_DELAY_MS = 350`, `WARM_COOLDOWN_MS = 5 * 60_000`), `registerMarketBreadthRoute(app, db)` (`GET /api/market/breadth`, `Cache-Control: no-store`), `resetBreadthWarmupForTest` |
| `server/chart-synthetic.ts` (`153`) | `≤ 158` | Импорт и вызов `registerMarketBreadthRoute(app, db)` внутри `registerMarketRatiosRoute` |
| `src/shared/__tests__/market-breadth.test.ts` (**новый**) | `≤ 240` | Golden-тесты `B1–B6` (ширина + regex-замок тона) и `ED1–ED3` (`SYN:EXPORT_DOMESTIC`) |
| `server/__tests__/market-breadth.test.ts` (**новый**) | `≤ 190` | Тесты `MB1–MB3` (холодный старт без ожидания сети, полный расчёт из SQLite + `no-store` + `TD-49`, ограничение конкурентности `<= 2`) |
| `src/shared/__tests__/synthetic-guide.test.ts` (`65`) | `≤ 72` | Обновить проверку длины `SYNTHETIC_SPECS`: `9 → 10` и ассерт на `SYN:EXPORT_DOMESTIC` |
| `server/__tests__/market-stress.test.ts` | `+12` | **Обязательно в Коммите A:** добавить 5 ног `MOEXOG`, `MOEXMM`, `MOEXFN`, `MOEXEU`, `MOEXCN` в `LEGS` и `legValue` (чтобы Коммит A был 100% self-green!) |

### 2.2. Проверочные golden-кейсы Коммита A

- **ED1 (`SYN:EXPORT_DOMESTIC` база):** `MOEXOG=8000, MOEXMM=2000, MOEXFN=4000, MOEXEU=2000, MOEXCN=8000` → `sqrt(16e6) / cbrt(64e9) * 100 = 100.00`.
- **ED2 (равные лог-веса):** `MOEXOG=16000, MOEXMM=1000` при прежнем знаменателе → ровно `100.00`; удвоение `MOEXEU` (`2000 → 4000`) → `100 / cbrt(2) = 79.37005...` (`"79.37"`).
- **ED3 (невалидная нога):** любая из 5 ног `<= 0` или отсутствует на дату → точка отбрасывается.
- **B1 (широкий рост):** 10 бумаг × 210 дней (7 растущих, 3 падающих) + растущий `IMOEX` → `pctAboveSma50 = 70`, `pctAboveSma200 = 70`, `advances = 7`, `declines = 3`, `adLine = 836`, `status = "aligned_strong"`.
- **B2 (медвежья дивергенция):** `IMOEX` на 60-дневном максимуме (`imoexPos60dPct >= 90`), только 3 из 10 бумаг выше `SMA50` (`30% < 40%`) → `status = "bearish_divergence"`.
- **B3 (бычья дивергенция):** `IMOEX` на 60-дневном минимуме (`imoexPos60dPct <= 10`), 7 из 10 бумаг выше `SMA50` (`70% > 60%`) → `status = "bullish_divergence"`.
- **B4 (`52W H/L` + плоский ряд):** 260 дней: 6 на 252-дн. макс., 3 на 252-дн. мин., 1 плоская (`close = 100`) → `newHighs52w = 6`, `newLows52w = 3`, `hlEligible = 10`.
- **B5 (малое покрытие):** 9 бумаг (`< 10`) → `pctAboveSma50 = null`, `pctAboveSma200 = null`, `status = "insufficient"`.
- **B6 (regex-замок тона):** все тексты `market-breadth.ts` (статусы, описания, `BREADTH_GUIDE_TEXT`) проходят regex-замок без торговых глаголов.
- **MB1–MB3 (сервер):** пустая БД → мгновенный `200`, `loadedTickers = 0`, `warming = true`, `0` синхронных HTTP; прогретая БД (12 бумаг × 260 дн.) → `200`, `Cache-Control: no-store`, `history.length <= 252`, `TD-49` = `0`; мок-прогрев держит `maxActive <= 2`.

**Гейт перед Коммитом A:** `pnpm run typecheck && pnpm run typecheck:node && pnpm test` — 100% зелёные!

---

## 3. Коммит B — UI-карточка `MarketBreadthCard.vue` на вкладке «Рынок» + docs

**Сообщение коммита:** `feat(market): M2 MarketBreadthCard on Market tab`

### 3.1. Файлы и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---|---|
| `src/app/components/MarketBreadthCard.vue` (**новый**) | `≤ 210` | Загрузка `GET /api/market/breadth` (`AbortController`, `FETCH_TIMEOUT_MS = 15_000`, `refreshTick` с `?refresh=true`); 4 KPI-плитки (`> SMA 200`, `> SMA 50`, `A/D день / линия`, `52W H/L + IMOEX 60д`); бейдж статуса дивергенции; кнопка `?` (аккордеон `BREADTH_GUIDE_TEXT`); переходы на «График» (`openChartTicker("SYN:EXPORT_DOMESTIC")` и `openChartTicker("IMOEX")`); при `warming: true` — статус «Прогрев кэша: N / 25 бумаг…» + ограниченный SWR-повтор (`[3000, 5000, 8000, 12000]` мс, отмена в `onUnmounted`); `0` `v-html` / `alert()` / тихих `.catch` |
| `src/app/components/MarketDashboard.vue` (`215`) | `≤ 222` | Импорт и размещение `<MarketBreadthCard :refresh-tick="ratiosTick" />` между `<MarketStressRadarCard>` и `<MarketRatiosCard>` |
| `src/styles/market-breadth.css` (**новый**) | `≤ 100` | Стили карточки, прогресс-баров, статус-бейджей и сетки (`repeat(auto-fit, minmax(150px, 1fr))` — `0` overflow на `390px`, обе темы через CSS-токены) |
| `src/main.ts` | `+1` | `import "./styles/market-breadth.css";` |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` |

### 3.2. Граничные случаи Коммита B

- Холодный старт (0–9 бумаг в SQLite, `warming: true`): карточка не висит в вечном скелетоне — показывает плашку прогрева `N / 25` и обновляется по мере догрузки (не более 4 авто-повторов; при уходе со страницы/размонтировании таймер и `AbortController` очищаются).
- Сетевая ошибка или таймаут `15s`: inline-сообщение об ошибке без поломки остальных секций «Рынка».
- Клик «Экспорт / Внутр. →» открывает вкладку «График» с `SYN:EXPORT_DOMESTIC`; в `MarketRatiosCard` автоматически появляется 10-я строка `SYN:EXPORT_DOMESTIC` со своей `?`-памяткой.
- `390px` и обе темы (`dark`/`light`): нет горизонтального скролла у карточки, контраст прогресс-баров и бейджей читаем в обеих темах.

---

## 4. Anti-scope (НЕ ТРОГАТЬ, `+0` строк)

- `server/server.ts` (`280/300`)
- `server/chart-feed.ts` (`282/300`), `server/chartRoutes.ts` (`171/300`), `server/chart-schema.ts`, `server/chart-store.ts`
- `src/app/components/useChartRender.ts` (`296/300`), `src/app/components/useChartDrawings.ts` (`299/300`), `src/app/components/ChartView.vue` (`295/300`)
- `src/app/components/MarketRatiosCard.vue` (`SYN:EXPORT_DOMESTIC` подтянется сам)
- `src/styles/data-workspace.css` (`242/300`), `src/styles/chart-workspace.css`
- Не строить отдельный график линии ширины в `ChartView` (это зона M4).

---

## 5. Definition of Done (`AGENTS.md` §9)

- [ ] `pnpm run typecheck` и `pnpm run typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные **до Коммита A** и **после Коммита B**
- [ ] `pnpm run build` — `dist/` + `dist/server/server.js` собраны
- [ ] `pnpm docs:sync` + `pnpm docs:check` — зелёные
- [ ] `wc -l` всех новых/изменённых файлов `< 300`, `src/shared/synthetic-series.ts ≤ 275`, все функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`
- [ ] Живой `curl`-смок:
  - `GET /api/market/breadth` возвращает `200`, `Cache-Control: no-store`, `loadedTickers`, `totalTickers = 25`, `latest` (`pctAboveSma200`, `pctAboveSma50`, `adLine`, `newHighs52w`, `newLows52w`, `status`), `history`;
  - `GET /api/market/ratios` возвращает **10** тикеров (включая `SYN:EXPORT_DOMESTIC` с `p10/p50/p90`);
  - `GET /api/chart?ticker=SYN:EXPORT_DOMESTIC&tf=D` возвращает валидный линейный ряд;
  - `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` === `0` (`TD-49`).
- [ ] Браузерный смок (обе темы `dark`/`light` + `390px`, `0` ошибок консоли):
  - «Рынок» → `MarketBreadthCard` (4 KPI, статус дивергенции, аккордеон `?`, переходы на `SYN:EXPORT_DOMESTIC` и `IMOEX`, `0` overflow карточки на `390px`);
  - «Рынок» → `MarketRatiosCard` (10 строк, памятка `?` для `SYN:EXPORT_DOMESTIC`);
  - «График» → `SYN:EXPORT_DOMESTIC` с линиями `P10/P50/P90` (без `0`).
- [ ] Ровно 2 поимённых коммита (A и B), без `git add -A` / `git add .`.
- [ ] В отчёте исполнителя — список пропущенного и оставшихся рисков.
