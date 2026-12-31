# ТЗ: Этап R4 системы RMLI — MOEX ISS синхронизация (`RUSFARCNY`/`RVI`/`IMOEXF`/`YIELD`), инкрементальный отбор до 36 факторов, `MacroPassport v2`, справочный Black–Litterman мост в «Советник» и закрытие `TD-73`/`TD-75` + 3 P2-хвостов R3

- **Дата:** 2026-12-30
- **Роль-автор:** Architect & TechLead
- **Базовый коммит:** `f1d4e9f` (`R3B`, 197 тест-файлов / 1920 тестов, 18 таблиц SQLite, 67 API-маршрутов, 12 табов)
- **SSOT-план:** `docs/plan-rmli.md` §4.3, §5 (решения владельца: `1а`, `2а`, `3а`, `4а` — `RUSFARCNY` carry, `5а`, `urals_rub` = вариант `б`)
- **Зависимость от seed винтажей:** **НЕ блокируется.** Синхронизация MOEX ISS, закрытие `TD-73`/`TD-75`, `MacroPassport v2`, инкрементальный отбор и мост Black–Litterman работают и тестируются независимо от загрузки 4 месячных винтажей; дополнительные винтажные кандидаты из 26 изящно пропускаются при отсутствии данных.
- **Новые npm-зависимости:** **0.**
- **Изменение схемы SQLite:** **+1 таблица `rmli_iss_daily`** (`CREATE TABLE IF NOT EXISTS` в `server/rmli-schema.ts`, итого таблиц `18 → 19`). Таблицы `market_history_daily` и `chart_candles_daily` **НЕ затрагиваются** (`TD-49 = 0` сохранён полностью).
- **Порядок коммитов:** строго **2 атомарных коммита** (каждый коммит обязан собираться и проходить `typecheck` самостоятельно!) — `R4A` (данные ISS, закрытие `TD-73`/`TD-75`, инкрементальный отбор 36 факторов + CLI, `MacroPassport v2` + серверные/ядерные тесты) и `R4B` (справочный Black–Litterman мост в «Советнике», закрытие 3 P2-хвостов R3 + UI-тесты + `docs:sync`).

---

## Шаг 0. Pre-flight кодера (обязательно до правок)

1. Рабочая ветка на `f1d4e9f` (или на коммите с сохранённым `docs/ai/spec-rmli-stage4.md`). **Неотслеживаемые файлы GLI (`docs/plan-gli.md`, `docs/ai/spec-gli-stage1.md`) НЕ трогать, НЕ удалять и НЕ коммитить.**
2. Коммиты строго **именным `git add <files>`** (`git add -A` / `git add .` запрещены). **Оба коммита `R4A` и `R4B` должны быть самодостаточны для `pnpm typecheck && pnpm typecheck:node && pnpm build`** (не переносить импорты новых `.vue`-файлов в `R4A`!).
3. Перед каждым коммитом проверять `wc -l` по всем новым и изменённым файлам: **каждый файл строго `< 300` строк**, **каждая функция строго `< 80` строк**.
4. **Анти-скоуп (`+0` строк в следующих файлах):**
   - `src/app/components/useAdvisor.ts` (`298L` — watch-list!), `src/app/components/useAdvisorGates.ts` (`292L` — watch-list!);
   - `server/portfolio-store.ts` (`295L`), `server/portfolio-rebalance-confirm.ts` (`291L`);
   - `server/market-history.ts` (`206L`), `server/server.ts` (`280L`);
   - `src/app/components/MarketDashboard.vue` (`221L`), `src/app/components/ForecastBook.vue` (`244L`), `src/app/components/PortfolioPolicyHistory.vue` (`174L`), `src/app/components/PortfolioPlanPanel.vue` (`133L`);
   - `src/shared/rmli-models.ts` / `rmli-ridge.ts` (`221L`) / `rmli-calibration.ts` (`249L`) — ядро Core-10 не ломается;
   - `docs/plan-gli.md`, `docs/ai/spec-gli-stage1.md`.
## 1. Карта изменений и бюджет строк

### Коммит `R4A`
`feat(rmli): R4A MOEX ISS sync (RUSFARCNY/RVI/IMOEXF/YIELD), close TD-73/TD-75, incremental 36-factor screening and MacroPassport v2`

| Файл | Статус | Бюджет строк | Назначение |
|---|---|---|---|
| `server/rmli-schema.ts` | изменён (`77L`) | `≤ 145L` | Таблица `rmli_iss_daily` + `upsertIssDailyBatch` / `readIssDailyMap`; расширить белый список `VINTAGE_ALLOWED_SERIES` опциональными макро-винтажами R4 |
| `server/rmli-iss-sync.ts` | **новый** | `≤ 220L` | Инкрементальная пагинируемая загрузка `RUSFARCNY`, `RVI`, `IMOEXF`, `YIELD:RUCBTRAA3YNS`, `YIELD:RUGBITR3Y` из MOEX ISS (`fetchWithTimeout`, in-flight dedup, 0 записей в `chart_candles_daily`/`market_history_daily`) |
| `server/rmli-series.ts` | изменён (`98L`) | `≤ 115L` | Обобщить `buildRuoniaCapitalizationIndex` → `buildRateCapitalizationIndex` (сохранить экспорт-алиас `buildRuoniaCapitalizationIndex`) для расчёта ACT/365 индекса капитализации `RUSFARCNY` |
| `server/rmli-dataset.ts` | изменён (`255L`) | `≤ 280L` | **Закрыть `TD-73`**: `corp_gspread` берёт `YIELD:RUCBTRAA3YNS − YIELD:RUGBITR3Y` из `rmli_iss_daily` (приоритет: винтаж `corp_gspread_pp` → `YIELD` из ISS → прокси fallback); **закрыть `TD-75` (часть 1)**: `buildTargetInputs` заполняет `cnyCarryIndex` из `RUSFARCNY` |
| `server/rmli-extended.ts` | **новый** | `≤ 160L` | Сборка сырых рядов 26 дополнительных кандидатов (10 локальных БД + 3 новых ISS + 13 опц. винтажей) строго `0` HTTP, `TD-49 = 0`, с as-of дисциплиной |
| `server/rmli-snapshot.ts` | изменён (`150L`) | `≤ 168L` | **Закрыть `TD-75` (часть 2)**: `computeRmliBaselines` умножает `cny_rub` baseline на `cnyCarryIndex[t]` при его наличии (сохраняя точное `log(R(t+h)/R(t)) === y_{t,h}`) |
| `server/rmli-forecast.ts` | изменён (`119L`) | `≤ 150L` | Экспорт `buildRmliPassportBlock(db)` (0 HTTP, использует WeakMap-кэш) |
| `server/rmli-routes.ts` | изменён (`148L`) | `≤ 178L` | `POST /api/rmli/sync-iss` (`requireWriteAccess` первым middleware, `no-store`, вызов `refreshRmliIssSeries` + `clearRmliForecastCache`) |
| `server/snapshots.ts` | изменён (`261L`) | `≤ 275L` | Суточный троттлинг (`≥ 20ч`) вызова `refreshRmliIssSeries(getDb())` внутри `run()` в `try/catch` |
| `src/shared/macro-passport.ts` | изменён (`198L`) | `≤ 245L` | `MacroPassport v2`: `MACRO_PASSPORT_VERSION = 2`, обратная совместимость `parseMacroPassport` для `version === 1` (`rmli: null`) и `version === 2`, опциональный `rmli: MacroPassportRmli \| null`, нейтральное дополнение `formatMacroPassportSummary` |
| `server/macro-passport.ts` | изменён (`281L`) | `≤ 288L` | `+5..7` строк: добавить `rmli: safeBlock("rmli", () => buildRmliPassportBlock(db))` (не превышать `290L`!) |
| `src/shared/rmli-incremental.ts` | **новый** | `≤ 245L` | Каталог 26 кандидатов (`RMLI_EXTENDED_SPECS`), строгий парный OOS-тест `evaluateIncrementalCandidate` (`ΔLogLoss_OOS`, `ΔBrier`, HAC Diebold–Mariano `t`/one-sided `p`, `BY-FDR`), допуск `admitted === true` только при значимом улучшении поверх Core-10 |
| `scripts/rmli-research-report.ts` | изменён (`218L`) | `≤ 270L` | Режим `--incremental`: печать markdown-таблицы инкрементального отбора (`Core-10 + cand` vs `Core-10`) с вердиктом `ADMIT / REJECT` |
| `docs/tech-debt.md` | изменён | — | Перевести **`TD-73`** и **`TD-75`** в статус **ЗАКРЫТО** |
| `src/shared/__tests__/rmli-incremental.test.ts` | **новый** | `≤ 190L` | Тесты `RM-T24`, `RM-T25` (инкрементальный отбор: сильный ортогональный сигнал `ADMIT`, белый шум `REJECT`, `BY-FDR` защита, `MacroPassport v1 + v2` обратная совместимость + regex-замок) |
| `server/__tests__/rmli-iss-sync.test.ts` | **новый** | `≤ 220L` | Тесты `RM-T26`, `RM-T27`, `RM-T28` (парсер ISS + `YIELD` + `IMOEXF`, `TD-73` спред в п.п., `TD-75` тождество `log(R(t+h)/R(t)) === y_{t,h}` с `RUSFARCNY`, `POST /api/rmli/sync-iss` 401/200, `captureMacroPassport` v2) |

### Коммит `R4B`
`feat(rmli): R4B reference Black-Litterman Advisor bridge, close 3 R3 P2 tails and docs:sync`

| Файл | Статус | Бюджет строк | Назначение |
|---|---|---|---|
| `src/shared/rmli-bl-bridge.ts` | **новый** | `≤ 190L` | Чистая математика справочного Black–Litterman сдвига (`tau = 0.25`, кап `±3.0 п.п./год`, `0` сдвиг при `abstain` или `!gatePassed`, массив `RMLI_BL_UI_STRINGS_FOR_AUDIT` под замок `RM-T7`) |
| `src/shared/rmli-view-model.ts` | изменён (`285L`) | `285L` | **P2-3 R3**: в `formatExcessPct` заменить порог `5e-3` на `0.5 * 10 ** (-digits)` (`+0` строк!) |
| `src/app/components/useRmliPanel.ts` | изменён (`117L`) | `≤ 126L` | **P2-1 + P2-2 R3**: разделить `loadGen` и `snapshotGen` + `finally` сброс `loading`/`snapshotBusy`; убрать лишний `loadForecast()` в `watch(horizon)` (мгновенное переключение `1М/3М/6М` из уже загруженного `data.horizons`) |
| `src/app/components/AdvisorRmliBridgeCard.vue` | **новый** | `≤ 155L` | Ленивая сворачиваемая карточка `<details>` в «Советнике»: загрузка `GET /api/rmli/forecast` только при первом раскрытии (`AbortController`, `12_000` мс), таблица `Базовая μ → Сдвиг BL → Справочная μ_BL`, 0 автоизменения долей |
| `src/app/components/AdvisorCalculator.vue` | изменён (`271L`) | `≤ 278L` | Подключить `<AdvisorRmliBridgeCard :mu="mu" />` во вкладке `"gates"` (`+6` строк, `useAdvisor.ts` не тронут!) |
| `src/styles/rmli-panel.css` | изменён (`100L`) | `≤ 150L` | Токеновые стили `.adv-rmli-bl` (dark + light + горизонтальный скролл таблицы на `390px`) |
| `src/shared/__tests__/rmli-bl-bridge.test.ts` | **новый** | `≤ 160L` | Тесты `RM-T29`, `RM-T30` (BL-формула, кап `±3.0 п.п.`, `abstain`/`!gatePassed → 0`, regex-замок `RM-T7` по `RMLI_BL_UI_STRINGS_FOR_AUDIT`) |
| `src/shared/__tests__/rmli-view-model.test.ts` | изменён (`172L`) | `≤ 182L` | Регрессия P2-3 R3: `formatExcessPct(0.0002)` === `"0.0%"` и `formatExcessPct(-0.0002)` === `"0.0%"` |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | синхронизированы | — | Обновить через `pnpm docs:sync` (проверить `pnpm docs:check`) |

---

## 2. Детальная спецификация Коммита `R4A`

### 2.1. Таблица `rmli_iss_daily` и расширение винтажей (`server/rmli-schema.ts`)

1. В `applyRmliSchema(db)` добавить идемпотентную таблицу:
   ```sql
   CREATE TABLE IF NOT EXISTS rmli_iss_daily (
     series_id TEXT NOT NULL,
     trade_date TEXT NOT NULL,
     value REAL NOT NULL,
     source TEXT NOT NULL,
     fetched_at TEXT NOT NULL,
     PRIMARY KEY (series_id, trade_date)
   );
   CREATE INDEX IF NOT EXISTS idx_rmli_iss_series_date
     ON rmli_iss_daily (series_id, trade_date);
   ```

Экспортировать upsertIssDailyBatch(db, seriesId, source, points) (одной транзакцией, INSERT OR REPLACE) и readIssDailyMap(db, seriesId): Map<string, number>.
В белый список VINTAGE_ALLOWED_SERIES добавить 13 опциональных серий R4 из docs/plan-rmli.md §4.3:
"cpi_weekly", "cpi_saar", "corp_price_exp", "cbr_bci", "minfin_fx_ops", "oil_gas_rev", "budget_deficit", "ofz_auctions", "credit_impulse_corp", "credit_impulse_ret", "bank_liquidity", "dep_top10_cbr", "npl_share".
2.2. Синхронизация MOEX ISS (server/rmli-iss-sync.ts)
Реестр 5 рядов (константа RMLI_ISS_SERIES):
RUSFARCNY: engines/stock/markets/index/securities/RUSFARCNY.json, колонка CLOSE, source = "moex_iss:RUSFARCNY" (% годовых, ставка юаневого репо);
RVI: engines/stock/markets/index/securities/RVI.json, колонка CLOSE, source = "moex_iss:RVI";
IMOEXF: engines/futures/markets/forts/securities/IMOEXF.json, колонка CLOSE, source = "moex_iss:IMOEXF" (вечный фьючерс на IMOEX);
YIELD:RUCBTRAA3YNS: engines/stock/markets/index/securities/RUCBTRAA3YNS.json, колонка YIELD, source = "moex_iss:YIELD:RUCBTRAA3YNS" (% годовых);
YIELD:RUGBITR3Y: engines/stock/markets/index/securities/RUGBITR3Y.json, колонка YIELD, source = "moex_iss:YIELD:RUGBITR3Y" (% годовых).
Парсер parseIssHistoryColumn(raw, columnName) (чистая экспортируемая функция для юнит-тестов):
читает TRADEDATE и запрошенную колонку (CLOSE или YIELD), отбрасывает null / NaN / !Number.isFinite / <= 0 (кроме RUSFARCNY, где ставка теоретически может быть 0 — для RUSFARCNY допускать value >= -5 && value <= 100).
Инкрементальная загрузка refreshRmliIssSeries(db, options?: { full?: boolean; fetcher?: typeof fetchWithTimeout }):
пагинация start = 0, 100, ... (макс. MAX_PAGES = 40, защита от бесконечного цикла);
инкрементальный старт MAX(trade_date) + 1 день (если пусто — HISTORY_START = "2018-01-01");
защита fetchWithTimeout (переиспользовать из server/http.ts);
in-flight Promise-дедупликация (параллельные вызовы разделяют один промис);
ошибки по отдельным рядам перехватываются, логируются через console.warn и возвращаются в { synced: Record<string, number>, failed: string[] } (один недоступный тикер не роняет остальные).
Эндпоинт POST /api/rmli/sync-iss (server/rmli-routes.ts):
первый middleware — строго requireWriteAccess;
вызывает refreshRmliIssSeries(database, { full: req.body?.full === true }), затем clearRmliForecastCache(database);
возвращает 200 с Cache-Control: no-store и JSON { synced, failed }.
Фоновый вызов в server/snapshots.ts:
с суточным троттлингом (lastRmliIssSyncMs, не чаще 1 раза в 20 часов) вызывает void refreshRmliIssSeries(getDb()).catch((err) => console.warn("[rmli-iss-sync]", (err as Error).message)) внутри run().
2.3. Закрытие TD-73 и TD-75 (server/rmli-dataset.ts, server/rmli-snapshot.ts, server/rmli-series.ts)
Закрытие TD-73 (истинный кредитный спред в п.п.):
В server/rmli-dataset.ts для spec.id === "corp_gspread" выстроить каскад приоритетов:
Если есть винтажи corp_gspread_pp в macro_vintage_obs → projectVintageAsOf(..., 15, "strictly_prior_day");
Иначе если в rmli_iss_daily есть оба ряда YIELD:RUCBTRAA3YNS и YIELD:RUGBITR3Y → combineDiff(projectDailyAsOf(yieldCorp, axis, "close_same_day", age), projectDailyAsOf(yieldOfz, axis, "close_same_day", age)) (истинный спред в п.п.);
Иначе (пустой rmli_iss_daily до первой синхронизации) → существующий fallback buildCorpGspreadProxy (ln(TR/TR)).
Снять маркер // shortcut: TD-73, в docs/tech-debt.md перевести TD-73 в статус ЗАКРЫТО.
Закрытие TD-75 (единый RUSFARCNY carry в таргете и базовой линии снапшоттера):
В server/rmli-series.ts переименовать внутреннюю реализацию buildRuoniaCapitalizationIndex в универсальную buildRateCapitalizationIndex(rateByDate: SeriesMap): SeriesMap (ACT/365, старт 100, шаг 1 + (ratePct / 100) * (dtDays / 365)), оставив export const buildRuoniaCapitalizationIndex = buildRateCapitalizationIndex.
В server/rmli-dataset.ts в buildTargetInputs(db, axis):
читать rusfarCny = readIssDailyMap(db, "RUSFARCNY");
если rusfarCny.size > 0, заполнять cnyCarryIndex: projectDailyAsOf(buildRateCapitalizationIndex(rusfarCny), axis, "close_same_day") (иначе undefined).
В server/rmli-snapshot.ts в computeRmliBaselines(db):
для cny_rub: если input.cnyCarryIndex?.[t] конечен и > 0, считать baseline строго как (cnyRub[t] * (cnyCarryIndex[t] / 100)) / cashTr[t] (эквивалентно cnyRub * cnyCarryIndex / cashTr с точностью до постоянного множителя, который сокращается в R(t+h)/R(t)!), иначе cnyRub[t] / cashTr[t].
Инвариант (проверяется в RM-T27): Math.log(R_cny(t + h) / R_cny(t)) обязан с точностью 1e-9 равняться таргету computeForwardExcessTargets(input, h).targets.cny_rub[t]!
Снять маркер // shortcut: TD-75, в docs/tech-debt.md перевести TD-75 в статус ЗАКРЫТО.
2.4. Расширение до 36 факторов и строгий инкрементальный отбор (src/shared/rmli-incremental.ts, server/rmli-extended.ts, scripts/rmli-research-report.ts)
Каталог 26 дополнительных кандидатов (RMLI_EXTENDED_SPECS в src/shared/rmli-incremental.ts):
10 локальных из БД (уже есть, 0 внешних сайтов):
key_rate (KEYRATE), ofz_5y (RU05Y), ofz_in_real_yield (breakeven_5y винтаж), cny_rub_vol21 (21д реализованная волатильность лог-доходностей CNYRUB.CETS), brent_rub (SYN:BRENT_RUB или BRENT × USDRUB), breadth_sma50 (доля 25 бумаг IMOEX > SMA50), breadth_sma200 (> SMA200), imoex_vol21 (21д волатильность IMOEX), erp_proxy ((MCFTR/IMOEX 1Y div-yield proxy) − RU05Y), gold_mom (cbr:gold со сдвигом +1 день).
3 новых из rmli_iss_daily:
rvi_level (RVI, close_same_day), imoexf_basis (ln(IMOEXF / IMOEX), close_same_day), rusfar_cny_level (RUSFARCNY, close_same_day).
13 опциональных винтажей из macro_vintage_obs (strictly_prior_day): перечисленные в §2.1 (cpi_weekly..npl_share).
Итого: 10 якорных (RMLI_CORE10_SPECS) + 26 дополнительных (RMLI_EXTENDED_SPECS) = 36 факторов.
Правило server/rmli-extended.ts: строго локальное чтение SQLite (0 HTTP, TD-49 = 0); отсутствующие в БД ряды возвращают массив null и пропускаются без ошибок.
Строгий тест добавленной информации evaluateIncrementalCandidate(...) (src/shared/rmli-incremental.ts):
Для пары (market, horizon, candidateCol):
Прогоняет каузальный Purged Walk-Forward (evaluateMarketHorizonModel, H_half = 504, цензура 2022) на Core-10 и на Core-10 + [candidateCol].
Собирает общее пересечение OOS-точек post-2022 (axisDates[t] >= RMLI_POST_2022_START), где обе модели выдали конечную probAboveCash (парное сравнение на одних и тех же датах!).
Считает по каждой точке бинарный лог-лосс (клип p ∈ [1e-4, 1 - 1e-4], исход o = y > 0 ? 1 : 0):
L(p, o) = -(o * ln(p) + (1 - o) * ln(1 - p)),
разность потерь d_t = L_ext(t) - L_core(t) (отрицательное d_t = улучшение!), и разность Brier ΔBrier = mean(B_ext - B_core).
По ряду d_t считает HAC Diebold–Mariano t-статистику (Newey–West дисперсия с лагом L = horizon - 1, бартлетт-веса — переиспользовать/согласовать с rmli-stats.ts), эффективный объём выборки nEff и одностороннее p-значение для H_1: E[d_t] < 0 (pOneSided = normalCdf(dmT)).
Групповая функция applyIncrementalAdmission(rows, fdrAlpha = 0.10) применяет applyByFdr (переиспользовать из src/shared/rmli-stats.ts!) и ставит:
```ts
admitted = deltaLogLoss < -0.005 && deltaBrier < 0 && byQ <= fdrAlpha && nEff >= 6;
```

Инвариант безопасности: evaluateIncrementalCandidate не меняет боевую модель Core-10 автоматически — выводит научный вердикт ADMIT / REJECT для осознанного решения и отсечения шума.
CLI-режим --incremental (scripts/rmli-research-report.ts):
npx tsx scripts/rmli-research-report.ts --incremental прогоняет доступные кандидаты из 26 поверх Core-10 и печатает markdown-таблицу (market, horizon, candidate, nPaired, nEff, ΔLogLoss, ΔBrier, DM t, p, BY q, ADMIT/REJECT).
2.5. MacroPassport v2 (src/shared/macro-passport.ts, server/macro-passport.ts, server/rmli-forecast.ts)
В src/shared/macro-passport.ts:
export const MACRO_PASSPORT_VERSION = 2 as const;
Добавить интерфейс MacroPassportRmli:
```ts
export interface MacroPassportRmli {
  asOf: string;
  rmliScore: number | null;
  regimeLabelRu: string;
  activeFactors: number;
  totalFactors: number;
  vintageSeeded: boolean;
  horizon63Status: Record<string, "above_cash" | "below_cash" | "abstain">;
}
```

В MacroPassport добавить version: 1 | 2 (новые захватываются с version: 2) и rmli: MacroPassportRmli | null.
parseMacroPassport(raw) — строгая обратная совместимость:
если obj.version === 1 → валидный паспорт с version: 1, rmli: null (все исторические политики в БД читаются без потерь!);
если obj.version === 2 → валидный паспорт с version: 2 и нормализованным rmli (или null);
любая другая версия → null.
В formatMacroPassportSummary(passport): если passport.rmli && passport.rmli.rmliScore !== null, добавить сегмент RMLI ${fmtSigned(passport.rmli.rmliScore, "")} (например RMLI +14 — строго нейтральный текст, существующий regex-замок в macro-passport.test.ts обязан остаться зелёным!).
В server/rmli-forecast.ts:
Экспортировать buildRmliPassportBlock(db): MacroPassportRmli — берёт кэшированный buildRmliForecastPayload(db) (0 HTTP, TD-49 = 0), извлекает asOf, macroState.rmliScore, regimeLabelRu, activeFactors, totalFactors, datasetSummary.vintageSeeded, и словарь статусов 6 рынков на горизонте 63.
В server/macro-passport.ts (281L → ≤ 288L):
Импортировать buildRmliPassportBlock из ./rmli-forecast, добавить единственную строку rmli: safeBlock("rmli", () => buildRmliPassportBlock(db)) в captureMacroPassport.
3. Детальная спецификация Коммита R4B
3.1. Закрытие всех 3 P2-хвостов R3
P2-1 (src/app/components/useRmliPanel.ts) — устранить гонку общего generation:
Разделить счётчики: let loadGen = 0; (только для loadForecast) и let snapshotGen = 0; (только для captureSnapshot).
Обернуть оба вызова в try { ... } finally { if (reqGen === loadGen) loading.value = false; } (и аналогично if (reqGen === snapshotGen) snapshotBusy.value = false;). При пересечении «Зафиксировать в Книгу» со сменой горизонта ни один флаг больше не может залипнуть в true.
P2-2 (src/app/components/useRmliPanel.ts) — убрать лишний сетевой запрос при смене горизонта:
GET /api/rmli/forecast уже возвращает все 3 горизонта (21, 63, 126) в data.value.horizons.
В watch(horizon, ...) оставить только snapshotNote.value = null; (если data.value === null, тогда вызвать void loadForecast(); если данные уже загружены — переключение 1М / 3М / 6М происходит мгновенно без HTTP-запроса и без мигания loading).
P2-3 (src/shared/rmli-view-model.ts) — порог нуля в formatExcessPct:
Заменить if (Math.abs(pct) < 5e-3) return "0.0%"; на const zeroTol = 0.5 * Math.pow(10, -digits); if (Math.abs(pct) < zeroTol) return ${(0).toFixed(digits)}%; — при digits = 1 значения ±0.02% форматируются как "0.0%" (никогда "+0.0%" или "−0.0%").
3.2. Справочный Black–Litterman мост в «Советник» (src/shared/rmli-bl-bridge.ts, AdvisorRmliBridgeCard.vue, AdvisorCalculator.vue)
Чистая математика (src/shared/rmli-bl-bridge.ts, ≤ 190L):
Константы:
BL_DEFAULT_HORIZON: RmliHorizonDays = 126 (6 мес. — ближайший к стратегическому горизонту Советника);
BL_TAU = 0.25 (консервативное сжатие к базовой модели portfolio-mu.ts);
MAX_BL_SHIFT_ANNUAL = 0.03 (жёсткий кап ±3.0 п.п./год);
TRADING_DAYS_YEAR = 252.
Карта соответствия классов активов Советника (AssetClassId) к рынкам RMLI:
index_equities → imoex_tr
ofz → ofz_tr
corporate_bonds → corp_credit (пояснение: спред корп. долга к ОФЗ)
replacement_bonds → cny_rub (пояснение: валютный контур CNY/RUB)
gold → xau_rub
money_market, bank_deposits → якорь (deltaMuAnnual = 0, reasonRu = "Якорный класс (без сдвига)").
Функция computeRmliBlBridge(mu: MuByClass, payload: RmliForecastPayload, horizon: RmliHorizonDays = 126):
для каждого отображаемого класса активов:
если forecast.status === "abstain" или !forecast.oosPost2022.gatePassed или forecast.pointExcessLog === null или forecast.probAboveCash === null:
applied = false, deltaMuAnnual = 0, muAdjustedGross = mu[id].muGross, reasonRu — причина (например "Нет сигнала (Не знаю)" или "OOS-гейт 2023+ не пройден").
иначе:
confidence = clamp((Math.max(p, 1 - p) - 0.5) * 2, 0, 1);
viewAnnual = (Math.exp(pointExcessLog) - 1) * (TRADING_DAYS_YEAR / horizon);
shrinkWeight = (BL_TAU * confidence) / (1 + BL_TAU * confidence);
rawShift = shrinkWeight * viewAnnual;
deltaMuAnnual = clamp(rawShift, -MAX_BL_SHIFT_ANNUAL, MAX_BL_SHIFT_ANNUAL);
applied = true, muAdjustedGross = mu[id].muGross + deltaMuAnnual, capped = Math.abs(rawShift) > MAX_BL_SHIFT_ANNUAL.
Экспортировать RMLI_BL_UI_TEXT и плоский RMLI_BL_UI_STRINGS_FOR_AUDIT (проверяется тем же regex-замком RMLI_TONE_BANNED_RE из rmli-view-model.ts — 0 торговых глаголов!).
Жёсткий инвариант: модуль чисто информационный — allocation / веса портфеля Советника не меняются.
Компонент src/app/components/AdvisorRmliBridgeCard.vue (≤ 155L):
Пропсы: { mu: MuByClass } (без onXxx-пропсов!).
Рендерится как сворачиваемый <details class="adv-rmli-bl" @toggle="onToggle"> с заголовком "Справочный макро-сдвиг RMLI (Black–Litterman)".
Ленивая загрузка: запрос GET /api/rmli/forecast (apiFetchRaw, timeoutMs: 12_000) запускается только при первом раскрытии <details> (если пользователь не открывает — 0 лишних запросов при работе в Советнике).
Внутри:
дата среза asOf, RMLI_t, статус vintageSeeded (если false — короткое пояснение);
компактная таблица по классам активов: Класс | Базовая μ | Сдвиг BL (п.п.) | Справочная μ_BL | Статус RMLI;
явная нейтральная сноска: "Справочный расчёт (τ = 0.25, кап ±3.0 п.п./год). Целевые доли портфеля и гейты G1–G8 автоматически не изменяются."
Подключается в src/app/components/AdvisorCalculator.vue (+6 строк, 271L → ≤ 278L) в секции вкладки "gates" сразу после <AdvisorGatesPanel ... /> и перед .adv-policy-block.
4. Обязательные тесты (Golden Cases)
RM-T24 (src/shared/__tests__/rmli-incremental.test.ts):
Синтетический ряд Core-10 + два кандидата: (a) сильный ортогональный предиктор будущего y и (b) детерминированный псевдослучайный шум:
сильный предиктор даёт deltaLogLoss < -0.005, deltaBrier < 0, byQ <= 0.10 → admitted === true;
шум даёт deltaLogLoss >= 0 или byQ > 0.10 → admitted === false.
RM-T25 (src/shared/__tests__/rmli-incremental.test.ts):
MacroPassport v1 + v2 обратная совместимость:
JSON версии version: 1 (без поля rmli) парсится parseMacroPassport без ошибок с version === 1, rmli === null;
JSON версии version: 2 с rmli: { rmliScore: 24, ... } парсится с version === 2 и formatMacroPassportSummary содержит "RMLI +24" при 0 совпадений с regex-замком запрещённых глаголов;
чужая версия version: 99 → null.
RM-T26 (server/__tests__/rmli-iss-sync.test.ts):
parseIssHistoryColumn корректно парсит CLOSE (RUSFARCNY, RVI, IMOEXF) и YIELD (RUCBTRAA3YNS, RUGBITR3Y), фильтрует null/NaN.
refreshRmliIssSeries с мок-fetcher пишет в rmli_iss_daily, повторный запуск инкрементальный, 0 записей в chart_candles_daily и market_history_daily (TD-49 = 0).
POST /api/rmli/sync-iss: без токена → 401, с токеном → 200 (no-store).
RM-T27 (server/__tests__/rmli-iss-sync.test.ts) — закрытие TD-73 и TD-75:
При наличии YIELD:RUCBTRAA3YNS = 18.5 и YIELD:RUGBITR3Y = 15.2 в rmli_iss_daily фактор corp_gspread равен точно 3.3 п.п. (не ln(TR/TR) прокси!).
При наличии RUSFARCNY = 7.3% в rmli_iss_daily buildTargetInputs заполняет cnyCarryIndex, а Math.log(R_cny(t + h) / R_cny(t)) из computeRmliBaselines совпадает с computeForwardExcessTargets(...).targets.cny_rub[t] с точностью 1e-9.
RM-T28 (server/__tests__/rmli-iss-sync.test.ts):
captureMacroPassport(db) на :memory: SQLite возвращает version === 2, заполняет rmli (или null на пустой БД без падений), 0 внешних HTTP-запросов (fetch шпионится).
RM-T29 (src/shared/__tests__/rmli-bl-bridge.test.ts):
Точный численный кейс computeRmliBlBridge:
imoex_tr: status = "above_cash", gatePassed = true, probAboveCash = 0.75 (c = 0.5), horizon = 126, pointExcessLog = Math.log(1.05) (viewAnnual = 0.10):
w_bl = (0.25 * 0.5) / (1 + 0.125) = 1/9 ≈ 0.111111, deltaMuAnnual ≈ +0.011111 (+1.11 п.п.), capped === false;
экстремальный pointExcessLog = Math.log(1.5) → deltaMuAnnual === +0.03 (жёсткий кап ±3.0 п.п., capped === true);
status = "abstain" ИЛИ gatePassed = false → deltaMuAnnual === 0, applied === false;
money_market и bank_deposits → deltaMuAnnual === 0.
RM-T30 (src/shared/__tests__/rmli-bl-bridge.test.ts + rmli-view-model.test.ts):
Regex-замок RMLI_TONE_BANNED_RE по RMLI_BL_UI_STRINGS_FOR_AUDIT: 0 совпадений.
Регрессия P2-3 R3: formatExcessPct(0.0002) === "0.0%", formatExcessPct(-0.0002) === "0.0%", formatExcessPct(0.001) === "+0.1%".
5. Definition of Done (AGENTS.md §9)

Оба коммита R4A и R4B самодостаточны (каждый проходит typecheck, typecheck:node, build).

pnpm typecheck и pnpm typecheck:node — exit 0.

pnpm test — все тесты зелёные (включая RM-T24..T30 и существующие macro-passport.test.ts).

pnpm build — exit 0.

pnpm docs:sync && pnpm docs:check — актуальны (AGENTS.md, README.md, docs/project-state.md, в docs/tech-debt.md закрыты TD-73 и TD-75).

grep -rn "as any\|@ts-ignore" src/ server/ — 0 совпадений.

grep -rn "v-html\|innerHTML\|alert(" src/app/components/AdvisorRmliBridgeCard.vue src/app/components/useRmliPanel.ts — 0 совпадений.

wc -l всех новых и изменённых файлов — строго < 300 строк (особое внимание: server/macro-passport.ts ≤ 288L, server/rmli-dataset.ts ≤ 280L, src/shared/rmli-view-model.ts = 285L), все функции < 80 строк.

Анти-скоуп (useAdvisor.ts, useAdvisorGates.ts, portfolio-store.ts, portfolio-rebalance-confirm.ts, market-history.ts, server.ts, MarketDashboard.vue, ForecastBook.vue, PortfolioPolicyHistory.vue, docs/plan-gli.md, docs/ai/spec-gli-stage1.md) — +0 строк.

Живой smoke на dev-сервере (:5173 + :7777):
POST /api/rmli/sync-iss с DATA_TOKEN → убедиться, что rmli_iss_daily заполнилась RUSFARCNY, RVI, IMOEXF, YIELD:RUCBTRAA3YNS, YIELD:RUGBITR3Y (0 записей в chart_candles_daily).
npx tsx scripts/rmli-research-report.ts --incremental — печатает таблицу без ошибок.
Во вкладке «Рынок → Прогноз RMLI»: переключение 1М / 3М / 6М происходит мгновенно без сетевого запроса и мигания loading; клик «Зафиксировать в Книгу» + быстрая смена горизонта не блокирует кнопку (P2-1 закрыт).
Во вкладке «Советник → Гейты G1–G8»: раскрыть «Справочный макро-сдвиг RMLI (Black–Litterman)» в dark и light темах и на 390px — ленивая загрузка работает, таблица без overflow, доли портфеля не меняются; при утверждении тестовой политики (или проверке captureMacroPassport) паспорт сохраняется с version: 2 и блоком rmli, а старые v1-политики в «Истории политик» отображаются без регрессий.

В отчёте исполнителя — обязательный список пропущенного и оставшихся рисков (§9 AGENTS.md).
---

Память `ARCHLEAD-MEMORY.md` обновлена. После закрытия `R4A` + `R4B` (и приёмки R4) вся система **RMLI (`R1–R4`)** будет завершена, и можно переходить к **GLI**.
