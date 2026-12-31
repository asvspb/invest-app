# ТЗ: Этап G1 — Факторное ядро золота GLI (XAU/USD), HAC-тест Дибольда–Мариано против Gold-AR, винтажи FRED/CFTC и исследовательский CLI

- **Статус:** Проект ТЗ (готов к запуску кодера после согласования вопросов `В1–В5` из `docs/plan-gli.md` §6; по умолчанию опирается на рекомендованные решения `1а / 2а / 3а / 5а` и общее винтажное/статистическое ядро Этапа R1 `docs/ai/spec-rmli-stage1.md`)
- **Роль-автор:** Principal Architect & TechLead *(локальный архитектурный прогон по запросу владельца)*
- **Дата:** 2026-12-31
- **Базовый коммит (`origin/master`):** `d3214a4`
- **Связанные документы:** `AGENTS.md`, `docs/plan-gli.md`, `docs/plan-rmli.md`, `docs/ai/spec-rmli-stage1.md`, `docs/data-sources.md`, `docs/tech-debt.md`
- **Декомпозиция:** 2 атомарных коммита:
  - **`G1A`** — чистое факторное и волатильностное ядро золота (`gli-types.ts`, `gli-factors.ts`, `gli-bench.ts`) + юнит-тесты `GL-T1..GL-T7` с regex-замком нейтрального тона;
  - **`G1B`** — Point-in-Time загрузчик публичных рядов `FRED` и `CFTC COT` в `macro_vintage_obs`, локальный сборщик датасета золота с буфером синхронизации закрытий, `GET /api/gli/dataset-status`, CLI-раннер рейтинга топ-20 индикаторов `scripts/gli-research-report.ts` + тесты `GL-T8..GL-T10` и `docs:sync`.
- **Жёсткие инварианты:** `0` новых npm-зависимостей, `0` новых обязательных секретов в `.env`, `TD-49` (`0` записей синтетики/макро-рядов в `chart_candles_daily` и `chart_feed_meta`), **строго `0` look-ahead bias** (особенно лаг публикации `COT` вторник → пятница и буфер исполнения `open[t+1]`), каждый файл **`< 300` строк**, каждая функция **`< 80` строк**, `0` `as any` / `@ts-ignore` / `alert()` / `v-html` / тихих `.catch(() => {})`, **строгий запрет императивов `BUY / SELL / STRONG BUY / покупать / продавать`** (regex-замок), **`0` касаний watch-list** (`server/server.ts`, `ChartView.vue`, `useChartRender.ts`, `useChartDrawings.ts`).

---

## 0. Шаг 0 кодера (обязательно ДО старта)

1. Сверить `git log -5 --oneline` и `git status --short` (поимённый `git add`, чужой WIP не затрагивать).
2. Проверить, влит ли в дерево **Этап R1** (`src/shared/rmli-transforms.ts`, `src/shared/rmli-stats.ts`, `server/rmli-schema.ts`):
   - если **R1 уже влит** (сценарий `В1 = 1а`) — напрямую импортировать `projectVintageAsOf`, `computeCausalRobustZ`, `computeHacRegressionStat`, `stationaryBlockPermutationPValue`, `applyByFdr`, `buildPurgedWalkForwardSplits` и таблицу `macro_vintage_obs` (**дублирование функций = реджект на ревью по `AGENTS.md §6.7`**);
   - если владелец выбрал запуск **G1 до R1** (`В1 = 1б`) — реализовать указанные общие модули строго по контрактам `docs/ai/spec-rmli-stage1.md` §2.2, §2.4, §3.1, чтобы последующий R1 переиспользовал их 1-в-1.
3. Проверить последний занятый `TD-*` в `docs/tech-debt.md` (`grep -oE "TD-[0-9]+" docs/tech-debt.md | sort -t- -k2 -n | tail -5`) и размеры `server/chart-synthetic.ts` (`159`), `docs/data-sources.md` (`100`).

---

## 1. 🏗 Архитектурный разбор & Blast Radius

**Задача Этапа G1:** реализовать очищенную от мультиколлинеарности и структурных ловушек 2022–2026 гг. базу опережающих факторов спотового золота `XAU/USD`, модель волатильности `HAR-RV` и строгий эконометрический шлюз отбора факторов против собственной истории золота (`Gold-AR/HAR` + HAC-тест Дибольда–Мариано), не выдумывая ни одной цифры (§10) и опираясь на уже хранимые в SQLite дневные свечи `xauusd`, `dx.f`, `xagusd`, `xptusd`, `hg.f`, `cb.f`, `cl.f`, `btc.v` + винтажи `FRED` и `CFTC COT`.

| Коммит | Путь файла | Было (`d3214a4`) | Бюджет (макс.) | Назначение |
|---|---|---:|---:|---|
| **G1A** | `src/shared/rmli-stats.ts` | `263` | `≤ 265` | Расширение типа параметра `horizonDays: RmliHorizonDays` → `horizonDays: number` в `computeHacRegressionStat` (`+0` строк, 100 % обратная совместимость для горизонтов GLI `1 / 5 / 20 / 63`) |
| **G1A** | `src/shared/gli-types.ts` (**NEW**) | — | `≤ 185` | Контракты 3 контуров (`1–5д / 5–20д / 20–63д`), 6 факторных блоков, 5 нейтральных зон `GLI`, паспортов кандидатов и порога окупаемости каналов `metals-channels` |
| **G1A** | `src/shared/gli-factors.ts` (**NEW**) | — | `≤ 245` | Ортогонализация `FX` к `DXY`, асимметричный шарнир `TIPS` + трекер суверенной премии, `Net Fed Liquidity`, `COT 3Y Stochastic Percentile`, `HAR-RV` прогноз волатильности золота |
| **G1A** | `src/shared/gli-bench.ts` (**NEW**) | — | `≤ 205` | Ценовой авторегрессионный бенчмарк `Gold-AR/HAR`, HAC-тест Дибольда–Мариано (`computeDieboldMarianoHac`) и проверка покрытия спредов каналов золота |
| **G1A** | `src/shared/__tests__/gli-core.test.ts` (**NEW**) | — | `≤ 280` | Golden-кейсы `GL-T1..GL-T7` + строгий EN/RU regex-замок нейтрального тона |
| **G1B** | `server/gli-fred-cftc.ts` (**NEW**) | — | `≤ 245` | Вежливый загрузчик публичных бесключевых CSV `FRED` (`DFII10`, `T10YIE`, `DGS2`, `DGS10`, `WALCL`, `WTREGEN`, `RRPONTSYD`, `VIXCLS`, `SOFR`) и JSON `CFTC COT` (`088691`) в `macro_vintage_obs` со строгим `available_at` |
| **G1B** | `server/gli-dataset.ts` (**NEW**) | — | `≤ 235` | Сборка матрицы признаков и execution-aligned таргетов `xauusd` (`open[t+1] → close[t+1+h]`) строго из локального SQLite (`0` синхронных HTTP, `TD-49 = 0`) |
| **G1B** | `server/rmli-routes.ts` | `107` | `≤ 120` | Добавление винтажных `series_id` золота (`wgc_cb_tonnes`, `gld_holdings_tonnes`, `sge_premium_usd`, `fred_*`, `cftc_gold_*`) в `ALLOWED_VINTAGE_SERIES_IDS` для единого ручного импорта через `POST /api/rmli/vintage` |
| **G1B** | `server/gli-routes.ts` (**NEW**) | — | `≤ 150` | `GET /api/gli/dataset-status` и защищённый триггер `POST /api/gli/sync-vintages` (`requireWriteAccess`) |
| **G1B** | `server/chart-synthetic.ts` | `159` | `≤ 165` | Вызов `registerGliRoutes(app, db)` внутри `registerMarketRatiosRoute` (`server/server.ts` **`+0` строк!**) |
| **G1B** | `scripts/gli-research-report.ts` (**NEW**) | — | `≤ 220` | CLI-раннер: честный расчёт рейтинга топ-20 кандидатов, лагов/горизонтов, матрицы корреляций блоков и теста Дибольда–Мариано на реальной БД |
| **G1B** | `server/__tests__/gli-routes.test.ts` (**NEW**) | — | `≤ 200` | Тесты `GL-T8..GL-T10` (парсеры FRED/CFTC, защита пятничного `available_at` для COT, `401/403` write-gate, `TD-49 = 0`) |
| **G1B** | `docs/data-sources.md`, `docs/tech-debt.md` | `100` / `667` | `+16` / `+12` | Регистрация `FRED Public CSV` и `CFTC Public Reporting` в реестре источников + запись `TD-74` (замена мёртвого `GOFO` и proxy `MOVE` при отсутствии `^MOVE`) |
| **G1B** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | Автосинхронизация `pnpm docs:sync` |

---

## 2. 📋 Детальное ТЗ — Коммит G1A (Факторное ядро золота и тест Дибольда–Мариано)

**Сообщение коммита:** `feat(gli): G1A orthogonal gold factors, HAR volatility, channel hurdles and Diebold-Mariano HAC benchmark`

### 2.1. `src/shared/gli-types.ts` (NEW, `≤ 185` строк)

1. Зафиксировать контуры, горизонты и блоки:
   - `GLI_CONTOURS = ["market_short", "intermarket_mid", "macro_long"] as const`:
     - `"market_short"` → горизонты `1` и `5` торг. дней;
     - `"intermarket_mid"` → горизонты `5` и `20` торг. дней;
     - `"macro_long"` → горизонты `20` и `63` торг. дня.
   - `GLI_HORIZONS = [1, 5, 20, 63] as const` (`GliHorizonDays`).
   - `GLI_SUBINDICES = ["dollar_pressure", "real_yield_pressure", "liquidity_pulse", "risk_vol_regime", "physical_sovereign", "positioning_cot"] as const` (`GliSubindexId` — 6 прозрачных субиндексов §5).
   - **5 нейтральных зон интерпретации `GLI` $\in [-100, +100]$ (вместо запрещённых `STRONG BUY..STRONG SELL`):**
     - `strong_support` (`[+60, +100]`): `"Сильная поддержка факторов"`;
     - `moderate_support` (`(+20, +60)`): `"Умеренная поддержка факторов"`;
     - `neutral_abstain` (`[-20, +20]` или `abstain = true`): `"Нейтральная зона / нет статистического преимущества"`;
     - `moderate_pressure` (`(-60, -20)`): `"Умеренное давление факторов"`;
     - `strong_pressure` (`[-100, -60]`): `"Сильное давление факторов"`.
   - `GLI_DISCLAIMER_RU`: нейтральное пояснение (статистическая оценка баланса макро- и межрыночных факторов для `XAU/USD`, не торговая рекомендация).
2. Описать контракты:
   - `GliCandidateSpec`: `{ id: string; subindex: GliSubindexId; contour: GliContourId; labelRu: string; polarity: 1 | -1; sourceKind: "sqlite_candle" | "fred_vintage" | "cftc_vintage" | "manual_vintage" | "derived"; maxValidAgeDays: number }` (реестр минимум 20 реальных неколлинеарных кандидатов из Блоков A–F, без мёртвого `GOFO` и без дубля `Nom − Real` поверх `Breakeven`).
   - `GliCandidateEvalRow`: `{ candidateId: string; subindex: GliSubindexId; horizonDays: GliHorizonDays; regime: "full" | "post_2022"; sampleN: number; effectiveN: number; spearmanIc: number | null; hacTStat: number | null; oosRmseRatioVsAr: number | null; dmHacStat: number | null; dmPValue: number | null; byFdrQ: number | null; falseSignalRatePct: number | null; beatsGoldAr: boolean }`.
   - `GoldChannelHurdleCheck`: сопоставление ожидаемой амплитуды хода $|\hat{y}_{t,h}|$ с полными round-trip издержками каналов `METALS_CHANNEL_DEFAULTS` из `src/shared/metals-channels.ts` (`exchange`, `fund`, `oms`, `bars`).

### 2.2. `src/shared/gli-factors.ts` (NEW, `≤ 245` строк)

Все функции чистые, строго каузальные (на шаге `t` читают только индексы `<= t`):

1. **Ортогонализация валютных пар к `DXY` (`computeOrthogonalFxResidual`):**
   - На скользящем окне `W = 252` (мин. `60` точек) оценить каузальный наклон $\hat{\gamma}_t = \operatorname{cov}_{\le t}(\Delta_k \ln \text{FX}, \Delta_k \ln \text{DXY}) / (\operatorname{var}_{\le t}(\Delta_k \ln \text{DXY}) + \varepsilon)$ и вернуть чистый остаток $e_t = \Delta_k \ln \text{FX}_t - \hat{\gamma}_t \Delta_k \ln \text{DXY}_t$ (отделяет азиатское давление `USD/CNH` и кэрри-шок иены `USD/JPY` от общего движения доллара).
2. **Асимметричный импульс реальной ставки `TIPS` и трекер суверенной премии (`computeRealYieldFeatures`):**
   - Для приращения реальной доходности $\Delta_k r_t^{\text{TIPS}}$ (`k = 20` дн., п.п.) вернуть две раздельные ноги:
     - `easingImpulse = Math.max(0, -deltaTipsPp)` (снижение реальной ставки — положительный драйвер золота);
     - `tighteningDrag = Math.max(0, deltaTipsPp)` (рост реальной ставки — отдельно оцениваемый тормоз, проверочно меньший по модулю после 2022 г.).
   - Вычислить **индекс суверенной/дедолларизационной премии (`sovereignDivergenceZ`)**: каузальный EWMA-остаток (полураспад `126` дн.) между фактическим $\Delta_{63}\ln(\text{XAUUSD}_t)$ и классическим вкладом `TIPS + DXY`, нормированный через `computeCausalRobustZ` — диагностирует режим структурного спроса центробанков вместо ложного сигнала «переоценённости».
3. **Тождество чистой ликвидности ФРС (`computeNetFedLiquidityPulse`):**
   - Привести `WALCL` (млн $), `WTREGEN` / `TGA` (млн $ или млрд $ — явная константа нормализации единиц FRED!) и `RRPONTSYD` (млрд $ $\times 1000 \to$ млн $) к **единой шкале млн долларов США**! *(Критическая ловушка FRED: `WALCL` и `WTREGEN` публикуются в **миллионах $**, а `RRPONTSYD` — в **миллиардах $**; вычитание без умножения `RRPONTSYD * 1000` искажает формулу в 1000 раз!)*
   - Вычислить $L_t^{\text{Fed}} = \text{WALCL}_t - \text{TGA}_t - 1000 \cdot \text{RRPONTSYD}_t$ и её 20-дневное (4-недельное) и 63-дневное лог-приращение.
4. **Нелинейный индекс позиционирования `COT` (`computeCotCrowdingFeatures`):**
   - По доле чистой позиции `netPctOi = (managedMoneyLong - managedMoneyShort) / openInterest` на каузальном 3-летнем окне (`756` торг. дней $\approx 156$ недель, мин. `252` дня) вычислить стохастический индекс:
     $$\text{COTIndex}_t = 100 \cdot \frac{\text{netPctOi}_t - \min_{W}(\text{netPctOi})}{\max_{W}(\text{netPctOi}) - \min_{W}(\text{netPctOi}) + \varepsilon}$$
   - Выделить контр-трендовые индикаторы экстремальной перегруженности: `crowdedLong = max(0, COTIndex - 85) / 15` и `washedOutShort = max(0, 15 - COTIndex) / 15`.
5. **Волатильность `HAR-RV` Корси для золота (`computeGoldHarVolatility`):**
   - По дневным OHLC-барам `xauusd` вычислить дневную оценку дисперсии Паркинсона $\sigma_{P,t}^2 = \frac{1}{4\ln 2}(\ln(H_t / L_t))^2$ (с fallback на $(\Delta\ln C_t)^2$ для плоских баров).
   - Собрать три компоненты Корси: дневную $\hat{v}_t^{(1)}$, недельную $\hat{v}_t^{(5)}$ и месячную $\hat{v}_t^{(20)}$ (в годовом выражении $\times \sqrt{252}$), оценить каузальный линейный прогноз $\hat{\sigma}_{t,h}$ на горизонт `h` и вероятность значимого хода $P(|\Delta \ln P_{t,h}| > \theta)$ для порога $\theta = 1.5 \cdot \hat{v}_t^{(20)} \sqrt{h / 252}$.

### 2.3. `src/shared/gli-bench.ts` (NEW, `≤ 205` строк)

1. **Execution-Aligned таргет золота (`computeGoldExecutionTargets`):**
   - Для каждого индекса `t` и горизонта `h ∈ {1, 5, 20, 63}`: если доступны `candles[t + 1].open > 0` и `candles[t + 1 + h].close > 0`, вернуть `Math.log(candles[t + 1 + h].close / candles[t + 1].open)`, иначе `null`. (Полностью исключает фантомный лаг несинхронности закрытий США/Лондона/Азии!).
2. **Базовая модель по прошлой цене самого золота (`evaluateGoldPriceOnlyBaseline`):**
   - На фолдах `buildPurgedWalkForwardSplits` обучить каузальную Ridge-регрессию ($\lambda = 10$) только на 4 собственных лагах цены золота ($\Delta_1\ln P_t, \Delta_5\ln P_t, \Delta_{20}\ln P_t, \Delta_{63}\ln P_t$) и сравнить её с расширенной моделью `Gold_lags + Candidate_Z` на тех же OOS-точках.
3. **HAC-тест Дибольда–Мариано (`computeDieboldMarianoHac`):**
   - По вектору разности квадратичных (или абсолютных) OOS-потерь $d_k = e_{0,k}^2 - e_{1,k}^2$ (где $e_0$ — ошибка базовой `Gold-AR`, $e_1$ — ошибка модели с кандидатом; $d_k > 0$ означает преимущество кандидата!) вычислить среднее $\bar{d}$ и Newey–West HAC стандартную ошибку $\operatorname{SE}_{HAC}(\bar{d})$ с шириной окна $L = h$:
     $$\text{DM}_{HAC} = \frac{\bar{d}}{\operatorname{SE}_{HAC}(\bar{d})}$$
   - Вернуть `dmHacStat`, одностороннее `dmPValue` ($H_1: \bar{d} > 0$ — кандидат действительно улучшает прогноз сверх истории самого золота!), отношение `oosRmseRatioVsAr = RMSE_1 / RMSE_0` и долю ложных направленных сигналов `falseSignalRatePct` вне нейтральной зоны.
4. **Проверка окупаемости каналов покупки (`evaluateGoldChannelHurdles`):**
   - Переиспользовать `METALS_CHANNEL_DEFAULTS` (`src/shared/metals-channels.ts`): сопоставить модуль ожидаемого хода (в %) с полным спредом входа-выхода для `exchange` (`0.10 %`), `fund` (`1.00 %`), `oms` (`3.00 %`) и `bars` (`6.00 %`).

---

## 3. 📋 Детальное ТЗ — Коммит G1B (Винтажи FRED/CFTC, сборщик БД, API и CLI)

**Сообщение коммита:** `feat(gli): G1B point-in-time FRED/CFTC loaders, dataset assembler, status API and top-20 research CLI`

### 3.1. `server/gli-fred-cftc.ts` (NEW, `≤ 245` строк)

1. **Бесключевой парсер и загрузчик `FRED Public CSV` (`fetchFredPublicCsvSeries`):**
   - URL: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=<SERIES_ID>` (если в окружении задан `process.env.FRED_API_KEY`, допустимо использовать JSON-эндпоинт без логирования URL с ключом; по умолчанию работает публичный CSV — **`0` секретов**).
   - Поддерживаемый белый список `FRED_GLI_SPECS`:
     - дневные (`pubLagDays = 1` раб. день): `DFII10` (10Y TIPS), `T10YIE` (10Y Breakeven), `DGS2` (US 2Y), `DGS10` (US 10Y), `VIXCLS` (VIX), `SOFR`, `RRPONTSYD` (ON RRP, млрд $);
     - недельные (релиз H.4.1 в четверг вечером → `available_at` = пятница `obs_date + 2` кал. дня): `WALCL` (баланс ФРС, млн $), `WTREGEN` (TGA, млн $).
   - Строки со значением `.` или пустые пропускаются (никакой интерполяции выходных США!). Таймаут через `fetchWithTimeout` (`12_000` мс), пауза вежливости `1_500` мс между сериями.
2. **Бесключевой парсер и загрузчик `CFTC Disaggregated COT` (`fetchCftcGoldCotSeries`):**
   - Официальный публичный Socrata JSON API CFTC: контракт `088691` (GOLD - COMMODITY EXCHANGE INC.), поля `report_date_as_yyyy_mm_dd`, `open_interest_all`, `m_money_positions_long_all`, `m_money_positions_short_all`, `prod_merc_positions_long_all`, `prod_merc_positions_short_all`.
   - **Жёсткое правило `available_at` для COT:** `obs_date` = вторник `report_date_as_yyyy_mm_dd`, а `pub_date` = пятница (`obs_date + 3` кал. дня). Поскольку релиз выходит в пятницу в `15:30 ET` (`22:30–23:30 MSK`), в дневной модели без утечки данные становятся доступны к открытию следующей сессии: **`available_at = addDaysIso(obs_date, 4)`**! Таким образом, на барах вторника, среды, четверга и пятницы модель гарантированно читает отчёт прошлой недели (`0` look-ahead bias).

### 3.2. `server/gli-dataset.ts` (NEW, `≤ 235` строк) + `server/gli-routes.ts` (NEW, `≤ 150` строк)

1. `server/gli-dataset.ts` читает **только локальную SQLite** (`0` внешних HTTP на `GET`):
   - свечи `xauusd`, `dx.f`, `xagusd`, `xptusd`, `hg.f`, `cb.f`, `cl.f`, `btc.v` из `chart_candles_daily`;
   - структурные наблюдения `usd_share_reserves` (`IMF COFER`) и `us_debt` из `observations`;
   - винтажи `FRED` и `CFTC COT` из `macro_vintage_obs` через `projectVintageAsOf`.
   - Если `macro_vintage_obs` ещё не синхронизирована, сборщик не падает и возвращает готовые межрыночные и рыночные признаки по 8 тикерам `chart_candles_daily`, честно помечая винтажные блоки `available: false`.
2. `server/gli-routes.ts`:
   - `GET /api/gli/dataset-status` (`Cache-Control: no-store`): сводка покрытия всех 6 блоков `GLI`, глубина истории `xauusd`, число доступных факторов из реестра кандидатов, статус свежести винтажей `FRED`/`CFTC` и `disclaimer: GLI_DISCLAIMER_RU`;
   - `POST /api/gli/sync-vintages` — **строго под `requireWriteAccess`** + in-flight дедупликация: запускает обновление `FRED` и `CFTC` в `macro_vintage_obs` с изоляцией ошибок по каждому ряду (`Promise.allSettled` — падение одного ряда не отменяет остальные) и возвращает `{ syncedSeries, failedSeries }`.
   - Регистрация одной строкой в `server/chart-synthetic.ts` (`server/server.ts` не трогать!).

### 3.3. `scripts/gli-research-report.ts` (NEW, `≤ 220` строк)

1. Запуск: `npx tsx scripts/gli-research-report.ts` (поддерживает флаг `--sync` для предварительной докачки `FRED/CFTC`, без флага работает 100 % офлайн по локальной `data/invest.db`).
2. Формирует артефакты §9 исходного исследования **строго по реальным расчётам на БД (0 выдуманных чисел)**:
   - рейтинг до 20 лучших кандидатов по `Diebold–Mariano HAC t-stat` и `Spearman Rank IC` на горизонтах `1д / 5д / 20д / 63д` с поправкой `BY-FDR`;
   - сравнение устойчивости `pre-2022` vs `post-2022` (наглядно проверяет гипотезу асимметрии `TIPS` и суверенной премии!);
   - матрицу корреляций 6 ортогонализованных субиндексов и точность прогноза волатильности `HAR-RV`.

---

## 4. 🛡 Граничные случаи & Защита архитектуры

- **Единицы измерения FRED (`млн $` vs `млрд $`):** в `computeNetFedLiquidityPulse` масштабирование `RRPONTSYD * 1000` покрывается отдельным golden-тестом; при отсутствии хотя бы одной из 3 компонент (`WALCL`, `TGA`, `RRP`) на дату `t` чистая ликвидность равна `null` (никакого вычитания нуля вместо пропавшего `TGA`!).
- **Пятничный барьер `COT`:** вторник–пятница текущей недели никогда не видят `COT` за текущий вторник (`available_at = obs_date + 4` кал. дня).
- **Отсутствие `MOVE` в бесплатном FRED (`TD-74`):** при отсутствии винтажа `MOVE` фактор облигационной волатильности строится как каузальная 20-дневная реализованная волатильность приращений `DGS10` ($\text{sd}_{20}(\Delta \text{DGS10}) \cdot \sqrt{252}$), с маркером `// shortcut: TD-74 → docs/tech-debt.md`.
- **Защита квот и секретов:** ключи `FRED_API_KEY` (если заданы в окружении) никогда не попадают в `console.*` или ответы `/api/gli/*`; `chart_candles_daily` не модифицируется (`TD-49 = 0`); `server/server.ts`, `ChartView.vue`, `useChartRender.ts` не затрагиваются (`+0` строк).

---

## 5. 🧪 Проверочные golden-кейсы (обязательны в `vitest`)

| ID | Что проверяет | Входные данные | Ожидаемый результат |
|---|---|---|---|
| **GL-T1** | Единство единиц `Net Fed Liquidity` (`млн $` vs `млрд $`) и защита от частичного `null` | `WALCL = 7_000_000` (млн $), `TGA = 800_000` (млн $), `ON_RRP = 500` (млрд $); второй шаг — `TGA = null` | Шаг 1: $7\,000\,000 - 800\,000 - 500\times 1000 = \mathbf{5\,700\,000}$ млн $ ($5.7$ трлн $); Шаг 2: строго `null` |
| **GL-T2** | Асимметричный шарнир `TIPS` (`computeRealYieldFeatures`) | `deltaTipsPp = -0.35` п.п. (смягчение) и `deltaTipsPp = +0.40` п.п. (ужесточение) | Смягчение: `easingImpulse = 0.35`, `tighteningDrag = 0`; ужесточение: `easingImpulse = 0`, `tighteningDrag = 0.40` |
| **GL-T3** | Ортогонализация `USD/CNH` к `DXY` (`computeOrthogonalFxResidual`) | Искусственный ряд $\Delta\ln\text{USDCNH}_t = 0.5\cdot\Delta\ln\text{DXY}_t + \eta_t$, на последнем баре $\Delta\ln\text{DXY} = +0.02$, $\eta_T = +0.015$ | Остаток $e_T \approx +0.015$ ($\pm 10^{-3}$), корреляция ряда остатков с $\Delta\ln\text{DXY}$ на окне $\approx 0$ |
| **GL-T4** | Нелинейный `COT Crowding Index` и отсутствие деления на ноль | 300 точек `netPctOi` в диапазоне `[-0.10, +0.30]`, текущее значение `+0.28` | `COTIndex = 95.0`, `crowdedLong = (95 - 85)/15 = 0.6667`, `washedOutShort = 0` |
| **GL-T5** | Execution-Aligned таргет `open[t+1] → close[t+1+h]` (защита от фантомного лага закрытий) | Свечи `t=0` (`close=2600`), `t=1` (`open=2620, close=2630`), `t=2` (`open=2630, close=2672.4`), `h = 1` | Скачок `2600 → 2620` между `close[0]` и `open[1]` **не** входит в таргет дня `0`: $y_{0,1}^{\text{exec}} = \ln(2672.4 / 2620) = \ln(1.02) \approx \mathbf{0.0198026}$ |
| **GL-T6** | HAC-тест Дибольда–Мариано против `Gold-AR` (`computeDieboldMarianoHac`) | (а) Фактор с истинным опережением $y_{t,5} = 0.6 X_t + \epsilon$; (б) независимый белый шум `mulberry32(7)` | (а) `oosRmseRatioVsAr < 0.90`, `dmHacStat > 2.0`, `beatsGoldAr === true`; (б) `beatsGoldAr === false` |
| **GL-T7** | EN + RU regex-замок нейтрального тона и пороги каналов `metals-channels` | Все подписи зон `GLI`, `GLI_DISCLAIMER_RU`, `labelRu`; ожидаемый ход `+1.2 %` против спредов каналов | `0` совпадений с `/\b(strong\s+buy|strong\s+sell|buy|sell|покупай|покупать|продавай|продавать|шортить)\b/i`; ход `1.2 %` покрывает `exchange (0.1 %)` и `fund (1.0 %)`, но не покрывает `oms (3.0 %)` и `bars (6.0 %)` |
| **GL-T8** | Защита лага публикации `CFTC COT` (вторник → пятница после закрытия) | Срез CFTC с `report_date = "2026-12-15"` (вторник), проверка `projectVintageAsOf` на датах оси `15, 16, 17, 18` (вт–пт) и `21` (пн) декабря | На `15..18` декабря отчёт от `12-15` **не виден** (читается предыдущая неделя); на `2026-12-21` — виден |
| **GL-T9** | Парсер `FRED Public CSV` (пропуск точек `"."` выходных США без интерполяции) | CSV-фрагмент `DFII10` со строками `2026-12-24,2.14`, `2026-12-25,.`, `2026-12-28,2.11` | Распарсено ровно `2` валидных наблюдения (`2.14` и `2.11`), `available_at` строго сдвинут на `+1` раб. день |
| **GL-T10** | HTTP-маршруты `/api/gli/*`, write-gate и инвариант `TD-49` | `GET /api/gli/dataset-status` и `POST /api/gli/sync-vintages` без токена при активном `DATA_TOKEN` | `GET` → `200` (`Cache-Control: no-store`); `POST` без токена → `401`; в `chart_candles_daily` `0` посторонних строк |

---

## 6. ✅ Definition of Done (обязательно для кодера, `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `pnpm test` — все зелёные; добавлены `gli-core.test.ts` и `gli-routes.test.ts` (`GL-T1..GL-T10`)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/gli/dataset-status` = 200 (`Cache-Control: no-store`), `npx tsx scripts/gli-research-report.ts` отрабатывает без ошибок на локальной БД
- [ ] `docker build .` — **не требуется** (dev-only); только по явной задаче о деплое
- [ ] вкладки «График» (`xauusd`), «Рынок» и «Драгметаллы» открываются без ошибок консоли
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты только из серверного `.env` (`0` новых обязательных секретов); `POST /api/gli/sync-vintages` защищён `requireWriteAccess`
- [ ] расчётная логика проверена ручными числовыми кейсами (`GL-T1..GL-T7`: входные числа → ожидаемые суммы/ряды)
- [ ] диф минимален (`AGENTS.md` §6.7): общее ядро винтажей и статистики переиспользовано с `RMLI` без копипасты, все файлы `< 300` строк, все функции `< 80` строк; маркер `shortcut: TD-74` записан в `docs/tech-debt.md`
- [ ] документация синхронна: обновлены `docs/data-sources.md`, выполнен `pnpm docs:sync`, `pnpm docs:check` зелёный
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
