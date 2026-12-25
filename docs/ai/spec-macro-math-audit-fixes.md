# ТЗ: Закрытие находок математического аудита M1–M5.2 (`P1` ×3, `P2` ×2, `P3` ×2)

- **Статус:** Готово к реализации (1 поимённый коммит)
- **Роль-автор:** Architect & TechLead
- **Базовый коммит (`origin/master`):** `6121b92` (2026-12-24, после приёмки Этапов M1–M5.2)
- **Основание:** Независимый математический аудит модулей M1–M5.2 с проверкой на живой `data/invest.db` (срез `2026-12-24`)
- **Инварианты:** `0` новых npm-зависимостей, `0` миграций SQLite, `0` новых HTTP-запросов, `TD-49` (`0` записей `SYN:*` в БД), **строго `0` look-ahead bias** (на `D` и на `W`), все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch(() => {})`, **не трогать `src/shared/__tests__/macro-regime-series.test.ts` (`299/300`)**, поимённый `git add`.

---

## 0. Шаг 0 кодера (обязательно до старта)

1. Сверить `git log --oneline -5` (ожидается `6121b92`).
2. Сверить `wc -l`:
   - `src/shared/forecast-calibration.ts` (`170`), `src/shared/market-breadth.ts` (`248`), `server/market-macro-regime.ts` (`73`);
   - `server/macro-passport.ts` (`279`), `src/shared/macro-passport.ts` (`197`);
   - `src/shared/macro-regime-series.ts` (`223`), `src/shared/equity-risk-premium.ts` (`219`), `src/shared/real-yield-breakeven.ts` (`155`);
   - `src/shared/__tests__/macro-passport.test.ts` (`199`), `server/__tests__/macro-m5.test.ts` (`266`), `src/shared/__tests__/macro-regime-series.test.ts` (`299` — НЕ ТРОГАТЬ!).

---

## 1. Состав исправлений

### [P1 #1] Смещение знака `direction` на `+0.20 п.п.` в `buildMarketImpliedForecast`
- **Файл:** `src/shared/forecast-calibration.ts:64-67`
- **Проблема:** `predicted = round2(input.ru01yYtmPct - RU01Y_TERM_PREMIUM_PP)`, но `resolveDirection` вызывается от неочищенного `input.ru01yYtmPct - input.keyRatePct`. Мёртвая зона `±0.25 п.п.` сдвигается в `[−0.45, +0.05]`; на живой БД (`КС = 14.00%`, `RU01Y = 14.36%` → `predicted = 14.16%`, `+0.16 п.п.`) ставится ошибочный `direction: "up"` вместо `"flat"`.
- **Фикс:** `resolveDirection(predicted - input.keyRatePct)`.

### [P1 #2] Полная история `breadthCollapse` в макро-бэктесте M4 (устранение неоднородности IS / OOS)
- **Файлы:** `src/shared/market-breadth.ts:215-248`, `server/market-macro-regime.ts:43`
- **Проблема:** `computeMarketBreadth` всегда обрезает `history = points.slice(-252)`, из-за чего в `loadMacroRegimeSeries` 88.4% истории (включая кризисы 2014/2020/2022/2024 и 100% IS) работают без `breadthCollapse`, а последний год OOS — с ним.
- **Фикс:**
  - В `computeMarketBreadth(imoex, constituents, totalUniverse, historyLimit: number | null = BREADTH_HISTORY_POINTS)`: если `historyLimit === null`, возвращать полный `points`, иначе `points.slice(-historyLimit)` (все остальные потребители сохраняют дефолт `252` без изменений).
  - В `server/market-macro-regime.ts` передавать `null` 4-м аргументом: `computeMarketBreadth(imoex, constituents, MOEX_CROSS_SECTION_UNIVERSE.length, null)`.
  - Обновить устаревший комментарий в `src/shared/macro-regime-series.ts:175-176` (и поправить битую строку комментария `:74`).
- **Важно (продуктовый вывод):** после фикса на полной истории `--macro-ab` честнее режет `MaxDD`, но может снижать медианный `Net` на ранних V-отскоках. `useMacroRegimeFilter` **остаётся `false` по умолчанию** (осознанный защитный риск-редуктор, не генератор альфы).

### [P1 #3] Сжатие 5-летнего окна ERP до ~2.1 лет в `server/macro-passport.ts`
- **Файл:** `server/macro-passport.ts:43`
- **Проблема:** `TAIL_VALUATION = 800` после вычета 252 баров шага `computeImpliedDivYieldSeries` оставляет `525` точек (~2.1 года, только режим высоких ставок 2024–2026) вместо полного 5Y-окна (`n = 1249` на вкладке «Рынок»), сдвигая перцентиль на `+7.5 п.п.` и `P90` на `6.01 п.п.`.
- **Фикс:** поднять `TAIL_VALUATION` с `800` до **`1900`** (синхронно с `TAIL_PERCENTILE = 1900`: `1260 + 252 +` запас на календарь).

### [P2 #4] Каузальный поиск `lookupMacroRegime` на недельном ТФ (`W`)
- **Файл:** `src/shared/macro-regime-series.ts:208-223`
- **Проблема:** `aggregateDailyCandles(..., "W")` датирует недельный бар **понедельником** (ISO Monday), тогда как `close` бара — пятница той же недели (`Monday + 4`), а исполнение сделки — `open` следующего понедельника (`Monday + 7`). Текущий `lookupMacroRegime` ищет назад от понедельника (`Monday .. Monday - 7`), теряя события вт–пт текущей недели (лишний лаг 4 торговых дня).
- **Фикс:** при `tf === "W"` сканировать назад от конца календарной недели бара **`Monday + 6` до `Monday - 3`** (`for (let offset = 6; offset >= -3; offset -= 1)`): возвращается последняя торговая дата этой недели (обычно пятница `Monday + 4` или четверг на праздничной неделе, либо конец предыдущей при полностью нерабочей неделе). Любая дата `>= Monday + 7` недоступна → **строго `0` look-ahead bias**.

### [P2 #5] Корректный смысл `stress.score` в Макро-паспорте (`N/5` напряжённых осей)
- **Файлы:** `server/macro-passport.ts:160`, `src/shared/macro-passport.ts:182`
- **Проблема:** `score` считал `status !== "na"` (всегда `5` при наличии данных, выдавая `Стресс: спокойный (5)` / `высокий (5)`).
- **Фикс:**
  - В `server/macro-passport.ts:160`: `score: axes.filter((axis) => axis.status !== "calm" && axis.status !== "na").length` (реальное число напряжённых осей `0..5`).
  - В `src/shared/macro-passport.ts:182`: форматировать как ``Стресс: ${STRESS_SHORT_RU[passport.stress.level]} (${passport.stress.score}/5)`` (сохраняет полную обратную совместимость `parseMacroPassport` со старыми JSON).

### [P3] Безопасное математическое укрепление (в рамках того же диффа)
1. **Защита `liquidityStress` от залипания при остановке `RUSFAR`** (`src/shared/macro-regime-series.ts:152-159`): требовать актуальность текущего бара (`spreads[i] !== null && spreads[i] !== undefined`) и ограничить поиск 3 непустых спредов окном `k >= Math.max(0, i - LIQUIDITY_MAX_LOOKBACK)` (`LIQUIDITY_MAX_LOOKBACK = 10`).
2. **Сортировка входа в чистых функциях** (`src/shared/equity-risk-premium.ts:131`, `src/shared/market-breadth.ts:89`): отсортировать `imoexPoints` в `computeImpliedDivYieldSeries` и `valid` в `buildConstituentState` по `date.localeCompare` — чистые функции не должны молча зависеть от `ORDER BY` SQLite.
3. **Матчинг ОФЗ-ИН с КБД по дюрации Маколея** (`src/shared/real-yield-breakeven.ts:90`): в `toLinkerQuote` использовать `row.durationYears` (когда `!== null && Number.isFinite(...) && > 0`), иначе `years` — 1:1 с `src/shared/credit-stress.ts:193` (убирает смещение `0.15–0.30 п.п.` на длинных линкерах при наклонной КБД).

> **Осознанно оставлено без изменения:** формула `divYield12m` через `MCFTR / IMOEX` (P3 #1a) — документированное свойство индексной аппроксимации (переход на `TTM Dividends / Price` требует внешнего календаря дивидендов всех бумаг IMOEX и выходит за рамки скоупа).

---

## 2. Таблица файлов и бюджетов строк

**Сообщение коммита:** `fix(macro): resolve M1-M5.2 math audit findings (implied direction, full breadth history, 5Y ERP passport, weekly lookup, stress score)`

| Файл | Бюджет | Изменения |
|---|---:|---|
| `src/shared/forecast-calibration.ts` (`170`) | `≤ 172` | P1 #1: `resolveDirection(predicted - input.keyRatePct)` |
| `src/shared/market-breadth.ts` (`248`) | `≤ 258` | P1 #2: `historyLimit: number \| null = BREADTH_HISTORY_POINTS`; P3: сортировка `valid` в `buildConstituentState` |
| `server/market-macro-regime.ts` (`73`) | `≤ 76` | P1 #2: `computeMarketBreadth(..., null)` |
| `server/macro-passport.ts` (`279`) | `≤ 284` | P1 #3: `TAIL_VALUATION = 1900`; P2 #5: `score` = число осей `status !== "calm" && !== "na"` |
| `src/shared/macro-passport.ts` (`197`) | `≤ 200` | P2 #5: формат `(${passport.stress.score}/5)` |
| `src/shared/macro-regime-series.ts` (`223`) | `≤ 242` | P2 #4: недельный `lookupMacroRegime` `[+6..-3]`; P3: анти-залипание `liquidityStress`; фикс комментариев `:74` и `:175-176` |
| `src/shared/equity-risk-premium.ts` (`219`) | `≤ 222` | P3: сортировка `imoexPoints` по дате |
| `src/shared/real-yield-breakeven.ts` (`155`) | `≤ 160` | P3: приоритет `row.durationYears` перед `years` в `toLinkerQuote` |
| `src/shared/__tests__/macro-math-audit.test.ts` (**новый**) | `≤ 210` | Golden-тесты `MA1–MA7` на все 3 P1, 2 P2 и 3 P3 (без касания `macro-regime-series.test.ts` `299/300`!) |
| `src/shared/__tests__/macro-passport.test.ts` (`199`) | `≤ 208` | Обновить проверку `(${score}/5)` и добавить кейс `14.36% vs 14.00% → flat` |
| `server/__tests__/macro-m5.test.ts` (`266`) | `≤ 295` | Тест 5Y-окна ERP (`> 1000` баров) и `stress.score` (`0..5` напряжённых осей) в `captureMacroPassport` |
| `src/shared/__tests__/market-valuation.test.ts` (если нужно) | `+5` | Проверить/актуализировать эталон при непустом `durationYears` в фикстуре ОФЗ-ИН |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` |

---

## 3. Проверочные golden-кейсы (`macro-math-audit.test.ts`)

- **MA1 (P1 #1):** `ru01yYtmPct = 14.36`, `keyRatePct = 14.00` → `predicted_value = 14.16`, `direction = "flat"`; `ru01yYtmPct = 14.46` → `predicted_value = 14.26`, `direction = "up"`; `ru01yYtmPct = 13.94` → `predicted_value = 13.74`, `direction = "down"`.
- **MA2 (P1 #2):** `computeMarketBreadth` с 400 днями: при дефолтном вызове `history.length === 252`, при `historyLimit = null` → `history.length === 400`.
- **MA3 (P2 #4):** недельный бар с ключом `2026-03-09` (понедельник): событие стресса на среду `2026-03-11` / пятницу `2026-03-13` возвращается `lookupMacroRegime(idx, "2026-03-09", "W")`; событие на следующий понедельник `2026-03-16` (`+7`) строго НЕ возвращается.
- **MA4 (P3 #2):** 3 дня `RUSFAR - KEYRATE > 0.30`, затем 15 дней `RUSFAR` отсутствует → на день с отсутствующим `RUSFAR` строго `liquidityStress === false` (не залипает).
- **MA5 (P3 #1b):** несортированный вход `imoex` в `computeImpliedDivYieldSeries` и несортированные свечи бумаги в `computeMarketBreadth` дают тот же результат, что и отсортированный.
- **MA6 (P3 #3):** `computeRealYieldSnapshot` для ОФЗ-ИН с `yearsToMaturity ≈ 8`, `durationYears = 6.5` и наклонной КБД берёт номинал в точке `6.5`, а при `durationYears = null` — fallback на `yearsToMaturity`.
- **MA7 (P2 #5 + P1 #3, в `macro-m5.test.ts`):** `captureMacroPassport` на спокойных 5 осях даёт `stress.score === 0` (а не `5`), сводка содержит `(0/5)`; при `1300` барах `MCFTR/IMOEX/RU05Y` паспорт использует всё 5Y-окно (не 800-дневный хвост).

---

## 4. Операционная правка живой БД (выполнить владельцу / кодеру после выкатки, 1 строка SQL)

В живой `data/invest.db` запись `market_implied` `id = 10` (`2026-12-24`, `predicted_value = 14.16`, `КС = 14.00%`) была записана со старым `direction = 'up'`. После деплоя фикса выполнить 1 идемпотентную поправку:

```sql
UPDATE forecasts
SET direction = 'flat'
WHERE source = 'market_implied' AND metric = 'key_rate'
  AND predicted_value = 14.16 AND direction = 'up' AND target_date = '2027-12-24';
```

---

## 5. Definition of Done (AGENTS.md §9)

- [ ] `pnpm run typecheck` и `pnpm run typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая MA1–MA7)
- [ ] `pnpm run build` и `pnpm docs:sync && pnpm docs:check` — зелёные
- [ ] `wc -l` всех изменённых/новых файлов `< 300`, `macro-regime-series.test.ts` не тронут (`299/300`)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`
- [ ] Контрольный прогон на живой БД (read-only):
  - `npx tsx scripts/backtest-cross-section.ts --macro-ab` — зафиксировать честные цифры на полной истории ширины (`breadthCollapse > 800 дн.`, `MaxDD`, `Sortino`, `OOS Net`, `Blocked`);
  - `GET /api/portfolio/rebalance-plan` → `macroPassport.valuation` совпадает с `/api/market/valuation`, `stress.score` отражает число напряжённых осей (`N/5`);
  - `SELECT COUNT(*) FROM chart_candles_daily WHERE ticker LIKE 'SYN:%'` === `0`.
- [ ] Ровно 1 поимённый коммит (без `git add -A` / `git add .`).
