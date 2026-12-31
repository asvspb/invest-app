# ТЗ v2: Этап G1 — Факторное ядро золота GLI (XAU/USD), HAC-тест Дибольда–Мариано против Gold-AR, винтажи FRED/CFTC и исследовательский CLI

- **Статус:** Готово к реализации (`v2`, актуализировано после завершения `RMLI R1–R4.2`; решения владельца утверждены: **`В1=1а, В2=2а, В3=3а, В4=4а, В5=5а`**)
- **Роль-автор:** Principal Architect & TechLead *(локальный прогон, не удалённый архлидер — `AGENTS.md §10`)*
- **Дата актуализации:** 2026-12-31
- **Базовый коммит (`origin/master`):** **`31665fc`** (`202` тест-файла / `1956` тестов, `19` таблиц SQLite, `68` API-маршрутов)
- **Связанные документы:** `AGENTS.md`, `docs/plan-gli.md`, `docs/plan-global-russia-transmission.md`, `docs/plan-rmli.md`, `docs/data-sources.md`, `docs/tech-debt.md`
- **Декомпозиция:** **2 атомарных коммита**:
  - **`G1A`** — чистое факторное, волатильностное и бенчмарк-ядро золота (`gli-types.ts`, `gli-factors.ts`, `gli-bench.ts`) с переиспользованием `rmli-transforms.ts` / `rmli-stats.ts` / `rmli-incremental.ts` + golden-тесты `GL-T1..GL-T7`;
  - **`G1B`** — бесключевой инкрементальный загрузчик `FRED Public CSV` и `CFTC Socrata JSON` в `macro_vintage_obs`, локальный сборщик датасета золота, `GET /api/gli/dataset-status`, `POST /api/gli/sync-vintages`, синхронизация белого списка `import-vintage-seed.mjs`, CLI `scripts/gli-research-report.ts` + тесты `GL-T8..GL-T11` и `pnpm docs:sync`.
- **Жёсткие инварианты:**
  - `0` новых npm-зависимостей, `0` миграций/новых таблиц SQLite (переиспользуется `macro_vintage_obs`), `0` новых обязательных секретов в `.env`;
  - `TD-49` (`0` записей синтетики и макро-рядов в `chart_candles_daily` / `chart_feed_meta`);
  - **строго `0` look-ahead bias** (барьер публикации `CFTC COT` пятница вечер → суббота, `FRED` `+1` день, буфер исполнения таргета `open[t+1] → close[t+1+h]`, **отсутствие** российской цензуры весны 2022 г. на глобальном золоте);
  - каждый файл **`< 300` строк**, каждая функция **`< 80` строк**, `0` `as any` / `@ts-ignore` / `@ts-expect-error` / `alert()` / `v-html` / тихих `.catch(() => {})`;
  - **строгий запрет императивов `STRONG BUY / BUY / SELL / STRONG SELL / покупать / продавать / шортить`** (EN+RU regex-замок);
  - **`+0` строк в файлах watch-list и anti-scope** (`server/server.ts`, `rmli-view-model.ts`, `rmli-calibration.ts`, `rmli-dataset.ts`, `rmli-models.test.ts`, все `.vue` и `.css`).

---

## 0. Шаг 0 кодера (обязательно ДО первой правки)

1. Сверить `git log -5 --oneline` (ожидается `31665fc` или коммит этого ТЗ поверх него) и `git status --short`. Никакого `git add -A` / `git add .` — индексировать строго свои файлы поимённо.
2. Сверить последний занятый номер в `docs/tech-debt.md`: `TD-73`, `TD-74`, `TD-75` **уже заняты** контуром RMLI → для осознанного упрощения прокси облигационной волатильности (`MOVE` → 20д волатильность `ΔDGS10` и отказ от мёртвого `GOFO`) использовать **`TD-76`**.
3. Сверить размеры затрагиваемых существующих файлов (`wc -l`):
   - `src/shared/rmli-stats.ts` (`265`), `src/shared/rmli-incremental.ts` (`228`), `src/shared/rmli-transforms.ts` (`187` — только чтение!), `src/shared/portfolio-matrix.ts` (`188` — только чтение!);
   - `server/rmli-routes.ts` (`182`), `server/chart-synthetic.ts` (`161`), `server/rmli-schema.ts` (`112` — только чтение!), `scripts/import-vintage-seed.mjs` (`166`).
4. **Правило переиспользования (`AGENTS.md §6.7`):** категорически запрещено дублировать `projectVintageAsOf`, `projectDailyAsOf`, `computeCausalRobustZ`, `computeHacRegressionStat`, `stationaryBlockPermutationPValue`, `applyByFdr`, `buildPurgedWalkForwardSplits`, `dieboldMarianoT`, `choleskySolve`, `upsertVintageBatch`, `readVintageSeries` — импортировать их из существующих модулей.

---

## 1. 🏗 Архитектурный разбор & Blast Radius

**Что уже есть в локальной `data/invest.db` на срезе `31665fc`:**
- Дневные OHLC-свечи в `chart_candles_daily` с глубокой историей `2007–2026-12-31`: `xauusd` (`5274` бара), `xagusd` (`5277`), `xptusd` (`5001`), `hg.f` (`5010`), `cb.f` (`5298`), `cl.f` (`5298`), `dx.f` (`5013`), `btc.v` (`5019` с 2013 г.).
- Таблица `macro_vintage_obs` (`server/rmli-schema.ts`) и CRUD `upsertVintageBatch` / `readVintageSeries` / `listVintageCoverage`.
- Спреды каналов покупки физического/биржевого золота в `src/shared/metals-channels.ts` (`METALS_CHANNEL_DEFAULTS`).

**Утверждённые решения владельца (`В1–В5 = все «а»`):**
- `1а`: работаем напрямую поверх готового ядра `RMLI` (`31665fc`), `0` новых таблиц SQLite.
- `2а`: регистрируем бесключевые официальные источники `FRED Public CSV` и `CFTC Public Reporting (Socrata JSON)` в `docs/data-sources.md` (`0` API-ключей); квартальные/ручные ряды (`WGC`, тоннаж `GLD`, премия `SGE`) поддерживаем через общий CSV-импорт винтажей.
- `3а`: три дневных контура (`1–5д`, `5–20д`, `20–63д`), горизонты `[1, 5, 20, 63]` торг. дня, без часовых свечей.
- `4а`: UI в Этапе G1 не затрагивается (`+0` строк `.vue`/`.css`; на Этапах G3–G4 пойдёт в «Драгметаллы» + плашку `xauusd` на «Графике»).
- `5а`: азиатские валютные кроссы к доллару (`USD/CNY` `DEXCHUS` и `USD/JPY` `DEXJPUS`, релиз ФРС H.10) забираются раз в сутки через `FRED Public CSV` в `macro_vintage_obs` (`0` касаний `quote-slow-lane.ts`, `0` расхода квоты Yahoo).

| Коммит | Путь файла | Было (`31665fc`) | Бюджет (макс.) | Назначение |
|---|---|---:|---:|---|
| **G1A** | `src/shared/rmli-stats.ts` | `265` | `≤ 266` | Расширить тип `horizonDays: RmliHorizonDays` → `horizonDays: number` в `computeHacRegressionStat` (`+0` строк, совместимо с горизонтами `1 / 5 / 20 / 63`) |
| **G1A** | `src/shared/rmli-incremental.ts` | `228` | `≤ 230` | Экспортировать `normalCdf` (`export function normalCdf`, `+0` строк) рядом с `dieboldMarianoT` для переиспользования в `gli-bench.ts` |
| **G1A** | `src/shared/gli-types.ts` (**NEW**) | — | `≤ 190` | Контракты 3 контуров, горизонтов `[1, 5, 20, 63]`, 6 субиндексов, 5 нейтральных зон `GLI`, реестра 20 кандидатов `GLI_CANDIDATE_SPECS` и проверки спредов каналов |
| **G1A** | `src/shared/gli-factors.ts` (**NEW**) | — | `≤ 245` | Каузальные трансформации золота (**без** цензуры MOEX весны 2022!), ортогональный остаток FX к `DXY`, асимметричный шарнир `TIPS` + трекер суверенной премии, `Net Fed Liquidity`, `COT 3Y Percentile`, волатильность `HAR-RV` Корси |
| **G1A** | `src/shared/gli-bench.ts` (**NEW**) | — | `≤ 195` | Execution-aligned таргет `open[t+1] → close[t+1+h]`, Purged Walk-Forward бенчмарк `Gold-AR(1,5,20,63)` vs `Gold-AR + Candidate`, обёртка `dieboldMarianoT` + `BY-FDR`, окупаемость каналов `metals-channels` |
| **G1A** | `src/shared/__tests__/gli-core.test.ts` (**NEW**) | — | `≤ 280` | Golden-кейсы `GL-T1..GL-T7` + строгий EN/RU regex-замок нейтрального тона |
| **G1B** | `server/rmli-routes.ts` | `182` | `≤ 198` | Расширить и экспортировать `ALLOWED_VINTAGE_SERIES_IDS` (+17 `seriesId` контура `GLI`: `fred_*`, `cftc_gold_*`, `wgc_cb_tonnes`, `gld_holdings_tonnes`, `sge_premium_usd`) |
| **G1B** | `scripts/import-vintage-seed.mjs` | `166` | `≤ 176` | Синхронизировать локальный `ALLOWED_SERIES` с теми же 17 `seriesId` для ручного CSV-импорта винтажей золота |
| **G1B** | `server/gli-fred-cftc.ts` (**NEW**) | — | `≤ 245` | Инкрементальный загрузчик `FRED Public CSV` (`&cosd=`) и `CFTC Socrata JSON` (`088691`, `$where=...`) в `macro_vintage_obs` со строгими правилами `available_at` и паузой вежливости |
| **G1B** | `server/gli-dataset.ts` (**NEW**) | — | `≤ 240` | Локальная сборка оси OHLC `xauusd`, 20 кандидатских признаков и таргетов строго из SQLite (`0` HTTP на чтении, `TD-49 = 0`) |
| **G1B** | `server/gli-routes.ts` (**NEW**) | — | `≤ 145` | `GET /api/gli/dataset-status` и защищённый `POST /api/gli/sync-vintages` (`requireWriteAccess` первым middleware) |
| **G1B** | `server/chart-synthetic.ts` | `161` | `≤ 164` | Регистрация `registerGliRoutes(app, db)` в `registerMarketRatiosRoute` (`server/server.ts` **`+0` строк!**) |
| **G1B** | `scripts/gli-research-report.ts` (**NEW**) | — | `≤ 225` | CLI-скрипт (`--sync`, `--full`): рейтинг топ-20 индикаторов золота против `Gold-AR`, устойчивость `pre-2022` vs `post-2022`, корреляции 6 субиндексов и точность `HAR-RV` |
| **G1B** | `server/__tests__/gli-routes.test.ts` (**NEW**) | — | `≤ 225` | Golden-тесты `GL-T8..GL-T11` на `:memory:` SQLite (`0` живой сети) |
| **G1B** | `docs/data-sources.md`, `docs/tech-debt.md` | `101` / `705` | `+16` / `+14` | Запись `FRED Public CSV` и `CFTC Socrata` в реестр источников + запись **`TD-76`** в техдолг |
| **G1B** | `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | авто | Вывод `pnpm docs:sync` (таблиц `19`, маршрутов `68 → 70`, тест-файлов `202 → 204`) |

---

## 2. 📋 Детальное ТЗ — Коммит G1A (Чистое ядро факторов золота и бенчмарк Gold-AR)

**Сообщение коммита:** `feat(gli): G1A orthogonal gold factors, HAR-RV volatility, channel hurdles and Diebold-Mariano benchmark vs Gold-AR`

### 2.1. Точечное расширение общих примитивов (`rmli-stats.ts`, `rmli-incremental.ts`)

1. В `src/shared/rmli-stats.ts:86`: заменить тип 3-го аргумента `computeHacRegressionStat(..., horizonDays: RmliHorizonDays)` на `horizonDays: number` (`RmliHorizonDays` остаётся подтипом `number` — `0` влияния на RMLI).
2. В `src/shared/rmli-incremental.ts:112`: сделать `normalCdf(z: number): number` экспортируемой (`export function normalCdf`).

### 2.2. `src/shared/gli-types.ts` (NEW, `≤ 190` строк)

1. Константы контуров, горизонтов и режимов:
   - `GLI_CONTOURS = ["market_short", "intermarket_mid", "macro_long"] as const` (`GliContourId`);
   - `GLI_HORIZONS = [1, 5, 20, 63] as const` (`GliHorizonDays`);
   - `GLI_SUBINDICES = ["dollar_pressure", "real_yield_pressure", "liquidity_pulse", "risk_vol_regime", "physical_sovereign", "positioning_cot"] as const` (`GliSubindexId`);
   - `GLI_POST_2022_START = "2022-03-01"` (граница режима дедолларизации резервов и разрыва `TIPS–Золото` — **в отличие от MOEX, мировой рынок золота весной 2022 г. не закрывался, поэтому окно `2022-02-21..2022-05-31` НЕ цензурируется!**).
2. **5 строго нейтральных зон `GLI` $\in [-100, +100]$** (`GliZoneId`, вместо запрещённых `STRONG BUY..STRONG SELL`):
   - `strong_support` (`[+60, +100]`): `"Сильная поддержка факторов"`;
   - `moderate_support` (`(+20, +60)`): `"Умеренная поддержка факторов"`;
   - `neutral_abstain` (`[-20, +20]` или отказ по OOS-гейту): `"Нейтральная зона / нет статистического преимущества"`;
   - `moderate_pressure` (`(-60, -20)`): `"Умеренное давление факторов"`;
   - `strong_pressure` (`[-100, -60]`): `"Сильное давление факторов"`.
3. `GLI_DISCLAIMER_RU` и `GLI_TONE_BANNED_RE`:
   - `GLI_TONE_BANNED_RE = /(\bstrong\s+buy\b|\bstrong\s+sell\b|\bbuy\b|\bsell\b|\blong\b|\bshort\b|покупай|покупать|покупк|продавай|продавать|продаж|шорт|лонг|рекоменд|торгуй)/i`;
   - экспортировать плоский массив `GLI_UI_STRINGS_FOR_AUDIT` (все русские подписи зон, контуров, субиндексов и `labelRu` кандидатов; юридический `GLI_DISCLAIMER_RU` проверяется отдельно на отсутствие английских/русских призывов `buy/sell/покупай/продавай`).
4. Декларативный реестр **20 неколлинеарных кандидатов** `GLI_CANDIDATE_SPECS: readonly GliCandidateSpec[]` (покрывает все 6 субиндексов, `0` мёртвого `GOFO`, `0` дубля `Nom − Real` рядом с `Breakeven`):
   - **`dollar_pressure` (3):** `dxy_mom_20d` (`dx.f` $\Delta_{20}\ln$, polarity `-1`), `cnh_ortho_20d` (орто-остаток `fred_dexchus` к `dx.f`, polarity `+1` — девальвационный спрос Азии), `jpy_ortho_20d` (орто-остаток `fred_dexjpus` к `dx.f`, polarity `-1`);
   - **`real_yield_pressure` (4):** `tips10_easing_20d` (шарнир снижения `fred_dfii10`, `+1`), `tips10_tightening_20d` (шарнир роста `fred_dfii10`, `-1`), `breakeven10_diff_20d` ($\Delta_{20}$ `fred_t10yie`, `+1`), `ust_slope_10y2y` (`fred_dgs10 − fred_dgs2` уровень, `+1`);
   - **`liquidity_pulse` (2):** `fed_net_liq_20d` (4-недельный $\Delta_{20}\ln L^{\text{Fed}}$, `+1`), `sofr_real_gap` (`fred_sofr − fred_t10yie` $\Delta_{20}$, `-1`);
   - **`risk_vol_regime` (4):** `vix_level` (`fred_vixcls`, `+1`), `ust10_vol20_move_proxy` (20д реализованная волатильность $\Delta\text{DGS10}$, `+1` — `TD-76`), `gold_har_vol_ratio` ($\hat{v}^{(5)} / \hat{v}^{(20)}$ сжатие/расширение волатильности `xauusd`, `+1`), `btc_gold_div_20d` ($\Delta_{20}\ln\text{btc.v} - \Delta_{20}\ln\text{xauusd}$, `-1`);
   - **`physical_sovereign` (4):** `sovereign_prem_z` (EWMA-остаток золота над `TIPS + DXY`, `+1`), `cu_au_mom_20d` ($\Delta_{20}\ln(\text{hg.f}/\text{xauusd})$, `-1`), `ag_au_mom_20d` ($\Delta_{20}\ln(\text{xagusd}/\text{xauusd})$, `+1`), `oil_au_mom_20d` ($\Delta_{20}\ln(\text{cb.f}/\text{xauusd})$, `-1`); *(опциональные ручные винтажи `wgc_cb_tonnes`, `gld_holdings_tonnes`, `sge_premium_usd` поддерживаются в схеме БД для Этапа G2+)*;
   - **`positioning_cot` (3):** `cot_mm_index` (`COT 3Y Stochastic Percentile`, `-1` на перегреве), `cot_crowded_long` (шарнир `> 85`, `-1`), `cot_washed_short` (шарнир `< 15`, `+1`).
5. Контракт строки рейтинга `GliCandidateEvalRow`:
   `{ candidateId, labelRu, subindex, contour, horizonDays, regime: "full" | "post_2022", sampleN, effectiveN, spearmanIc, hacTStat, oosRmseAr, oosRmseExt, oosRmseRatio, deltaMse, dmTStat, dmPValueOneSided, byFdrQ, falseSignalRatePct, beatsGoldAr }`.

### 2.3. `src/shared/gli-factors.ts` (NEW, `≤ 245` строк)

Все функции чистые, каузальные (`s <= t`), без мутации входных массивов:

1. **Каузальные приращения без российской цензуры 2022 г. (`computeCausalDiff`, `computeCausalLogRet`):**
   - поддержка произвольного лага `lag ∈ {1, 5, 20, 63}` (для `logRet` требовать `v[t] > 0 && v[t - lag] > 0`).
2. **Ортогонализация валютного импульса к `DXY` (`computeOrthogonalFxResidual`):**
   - вход: лог-приращения `fxLogRet` и `dxyLogRet`, окно `window = 252` (`minObs = 60`);
   - на каждом `t` по непустым парам `[max(0, t - window + 1) .. t]` вычислить каузальный OLS-наклон $\hat{\gamma}_t = \operatorname{cov}(\text{fx}, \text{dxy}) / \max(\operatorname{var}(\text{dxy}), 10^{-12})$ и вернуть $e_t = \text{fx}_t - \hat{\gamma}_t \cdot \text{dxy}_t$.
3. **Асимметричный шарнир `TIPS` и трекер суверенной премии (`computeRealYieldFeatures`):**
   - по $\Delta_{20} r_t^{\text{TIPS}}$ (п.п.): `easingImpulse[t] = max(0, -delta)` и `tighteningDrag[t] = max(0, delta)`;
   - `sovereignDivergenceZ`: на скользящем/расширяющемся окне (`minObs = 126`) оценить каузальную 2-факторную проекцию $\Delta_{63}\ln\text{XAU}_t$ на $(\Delta_{63}r_t^{\text{TIPS}}, \Delta_{63}\ln\text{DXY}_t)$, сгладить остаток экспоненциальным фильтром ($\alpha = 1 - 2^{-1/63}$) и стандартизовать через `computeCausalRobustZ` из `./rmli-transforms`.
4. **Чистая долларовая ликвидность ФРС (`computeNetFedLiquidity`):**
   - константа `BILLIONS_TO_MILLIONS = 1000`;
   - на каждом `t`: если хотя бы одна из трёх ног (`walclMillions[t]`, `tgaMillions[t]`, `rrpBillions[t]`) равна `null` или не конечна → строго `null`;
   - иначе $L_t = \text{walclMillions}_t - \text{tgaMillions}_t - 1000 \cdot \text{rrpBillions}_t$ (при $L_t \le 0 \to \text{null}$); вернуть `{ levelMillions, pulse20dLog, pulse63dLog }`.
5. **Нелинейный индекс позиционирования `COT` (`computeCotCrowding`):**
   - `netPctOi[t] = (mmLong[t] - mmShort[t]) / oi[t]` (при `oi[t] <= 0` → `null`);
   - на каузальном 3-летнем окне `window = 756` торг. дней (`minObs = 120` торг. дней) вычислить стохастический `cotIndex[t] = 100 * (x - minW) / (maxW - minW)` (при `maxW - minW <= 1e-12` → `50`);
   - `crowdedLong[t] = max(0, cotIndex[t] - 85) / 15`, `washedShort[t] = max(0, 15 - cotIndex[t]) / 15`.
6. **Модель волатильности `HAR-RV` Корси (`computeGoldHarVolatility`):**
   - дневная дисперсия Паркинсона $\sigma_{P,t}^2 = \frac{(\ln(H_t / L_t))^2}{4 \ln 2}$ (если $H_t \le L_t$ или плоский бар — fallback $(\ln(C_t / C_{t-1}))^2$);
   - годовые компоненты волатильности: $v_t^{(1)} = \sqrt{252\,\sigma_{P,t}^2}$, $v_t^{(5)} = \sqrt{252 \cdot \operatorname{mean}_{5}(\sigma_P^2)}$, $v_t^{(20)} = \sqrt{252 \cdot \operatorname{mean}_{20}(\sigma_P^2)}$;
   - каузальный прогноз волатильности горизонта $h$: взвешенная HAR-комбинация $(0.2\,v_t^{(1)} + 0.35\,v_t^{(5)} + 0.45\,v_t^{(20)}) \sqrt{h / 252}$ и гауссова/эмпирическая оценка вероятности крупного сдвига $P(|\Delta \ln P_{t,h}| > 1.5 \cdot v_t^{(20)} \sqrt{h / 252})$.

### 2.4. `src/shared/gli-bench.ts` (NEW, `≤ 195` строк)

1. **Execution-Aligned таргет (`computeGoldExecutionTargets`):**
   - по массиву дневных свечей `xauusd` (`{ date, open, high, low, close }`) и горизонту `h ∈ {1, 5, 20, 63}`:
   - в точке `t` (при `t + 1 + h < candles.length`, `open[t + 1] > 0`, `close[t + 1 + h] > 0`) таргет равен $\ln(\text{close}[t + 1 + h] / \text{open}[t + 1])$, иначе `null`.
   - **Инвариант `purge`:** поскольку таргет в точке `s` использует цену вплоть до индекса `s + 1 + h`, при генерации фолдов вызывать `buildPurgedWalkForwardSplits({ totalObs, horizonDays: h + 1, minTrainObs: 252, stepObs: 63 })` — тогда `s + h + 1 <= testStart`, и **ни один бар тестового окна не пересекается с обучающими метками**!
2. **Парное сравнение `Gold-AR(4)` против `Gold-AR(4) + Candidate` (`evaluateCandidateVsGoldAr`):**
   - Базовые признаки самого золота в точке `t`: 4 каузальных лог-импульса `Δ1, Δ5, Δ20, Δ63` по `close[<= t]`, стандартизованные через `computeCausalRobustZ`.
   - На каждом фолде `Purged Walk-Forward` на общем пересечении валидных строк (`trainRows >= 120`) решить две взвешенные/регуляризованные СЛАУ через `choleskySolve` (`./portfolio-matrix`, Ridge $\alpha = 4.0$, свободный член без штрафа):
     1. `Model 0 (Gold-AR)`: 4 собственных лага золота;
     2. `Model 1 (Extended)`: те же 4 лага золота + 1 стандартизованная колонка кандидата `z_cand`.
   - Собрать парные OOS-ошибки $(e_{0,k}, e_{1,k})$ на одних и тех же тестовых индексах `t` (отдельно для `"full"` и среза `axisDates[t] >= GLI_POST_2022_START`):
     - сформировать вектор разностей потерь $d_k = e_{1,k}^2 - e_{0,k}^2$ (**знак согласован с `rmli-incremental.ts`: $d_k < 0$ означает снижение ошибки кандидатом!**);
     - вызвать **`dieboldMarianoT(d, h + 1)`** и **`pOneSided = normalCdf(dmT)`** из `./rmli-incremental`;
     - вычислить `falseSignalRatePct`: среди OOS-точек, где `|yhat_1| > 0.001` (`0.10%` биржевой порог), доля точек с `sign(yhat_1) !== sign(y)`.
3. **Семейная поправка `BY-FDR` (`finalizeGliCandidateRanking`):**
   - применить `applyByFdr` из `./rmli-stats` по семейству кандидатов внутри пары `(horizonDays, regime)`;
   - `beatsGoldAr = deltaMse < 0 && oosRmseRatio < 0.995 && byFdrQ !== null && byFdrQ <= 0.10 && effectiveN >= 8`;
   - отсортировать рейтинг по `dmTStat ASC` (наиболее сильное снижение ошибки сверху).
4. **Пороги окупаемости каналов золота (`evaluateGoldChannelHurdles`):**
   - импортировать `METALS_CHANNEL_DEFAULTS` из `./metals-channels`;
   - полный round-trip барьер канала (в %): `exchange = 2 * 0.05 = 0.10%`, `fund = 2 * 0.5 = 1.00%`, `oms = 1.50%`, `bars = 6.00%` (для золота НДС = 0 % по ст. 149 НК РФ); для заданного ожидаемого хода `expectedMovePct = |exp(pointLog) - 1| * 100` вернуть карту `covers: Record<MetalsChannelId, boolean>`.

---

## 3. 📋 Детальное ТЗ — Коммит G1B (Загрузчик FRED/CFTC, сборщик БД, API и CLI)

**Сообщение коммита:** `feat(gli): G1B keyless FRED/CFTC vintage sync, gold dataset assembler, status API and top-20 CLI report`

### 3.1. Расширение белого списка винтажей (`server/rmli-routes.ts`, `scripts/import-vintage-seed.mjs`)

Добавить и экспортировать 17 идентификаторов `GLI_VINTAGE_SERIES_IDS`:
- `FRED` (11): `"fred_dfii10"`, `"fred_t10yie"`, `"fred_dgs2"`, `"fred_dgs10"`, `"fred_vixcls"`, `"fred_sofr"`, `"fred_walcl"`, `"fred_wtregen"`, `"fred_rrpontsyd"`, `"fred_dexchus"`, `"fred_dexjpus"`;
- `CFTC` (3): `"cftc_gold_oi"`, `"cftc_gold_mm_net"`, `"cftc_gold_prod_net"`;
- Ручные/квартальные винтажи золота (3): `"wgc_cb_tonnes"`, `"gld_holdings_tonnes"`, `"sge_premium_usd"`.

Включить их в `ALLOWED_VINTAGE_SERIES_IDS` (`server/rmli-routes.ts`) и в `ALLOWED_SERIES` (`scripts/import-vintage-seed.mjs`).

### 3.2. `server/gli-fred-cftc.ts` (NEW, `≤ 245` строк)

Проверено вживую на машине владельца (Node 22 `fetch` → `HTTP 200` на обоих источниках без ключей):

1. **Парсер и загрузчик `FRED Public CSV` (`parseFredCsv`, `syncFredGliSeries`):**
   - Базовый URL: `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${fredId}&cosd=${startFrom}` (`startFrom` — инкрементально `MAX(obs_date)` из `macro_vintage_obs` для данного `seriesId` или `"2007-01-01"` при `full: true` / пустом ряде).
   - **Точный формат живого `fredgraph.csv` (2026):**
     - заголовок строки 0 имеет вид **`observation_date,<FRED_ID>`** (поддержать также legacy `DATE,<FRED_ID>`, регистронезависимо; если первая строка начинается с `<` / `<!DOCTYPE` — бросить ошибку `HTML challenge/error`);
     - праздничные/пропущенные даты имеют вид **`2026-12-25,`** (пустая строка после запятой) либо **`2026-12-25,.`** — обе формы пропускать без ошибки и **без интерполяции**!
   - **Правила `pub_date` и `available_at` (0 look-ahead):**
     - дневные ряды (`DFII10`, `T10YIE`, `DGS2`, `DGS10`, `VIXCLS`, `SOFR`, `RRPONTSYD`, `DEXCHUS`, `DEXJPUS`): публикуются на следующий рабочий день → `pubDate = addDaysIso(obsDate, 1)`, `availableAt = pubDate` (+ в `projectVintageAsOf` дополнительно читаются с `cutoffMode = "strictly_prior_day"`);
     - недельные ряды баланса ФРС H.4.1 (`WALCL`, `WTREGEN`, срез среды, релиз в четверг `16:30 ET` после закрытия Европы/РФ): `pubDate = addDaysIso(obsDate, 1)`, **`availableAt = addDaysIso(obsDate, 2)`** (пятница).
   - Таймаут `fetchWithTimeout` = `15_000` мс, пауза вежливости `1_200` мс между запросами (в тестах инжектируемый `fetcher` и `gapMs = 0`).
2. **Парсер и загрузчик `CFTC Disaggregated Futures` (`parseCftcGoldJson`, `syncCftcGoldSeries`):**
   - Официальный Socrata endpoint:
     `https://publicreporting.cftc.gov/resource/72hh-3qpy.json?cftc_contract_market_code=088691&$where=report_date_as_yyyy_mm_dd>='${startFrom}'&$order=report_date_as_yyyy_mm_dd%20ASC&$limit=2000`
   - **Точная схема живого ответа Socrata (все числа приходят строками!):**
     - `report_date_as_yyyy_mm_dd`: строка вида `"2026-12-28T00:00:00.000"` → `obsDate = raw.slice(0, 10)` (валидировать `/^\d{4}-\d{2}-\d{2}$/`);
     - `open_interest_all`: `Number(row.open_interest_all)` (> 0);
     - `m_money_positions_long_all`, `m_money_positions_short_all`: `Number(...)` → `cftc_gold_mm_net = mmLong - mmShort`;
     - **`prod_merc_positions_long`**, **`prod_merc_positions_short`** *(внимание: в схеме Socrata у `prod_merc` НЕТ суффикса `_all` — fallback на `*_all`, если появится)* → `cftc_gold_prod_net = prodLong - prodShort`.
   - **Пятнично-субботний барьер `available_at` (включая праздничные понедельничные отчёты):**
     - отчёт CFTC выходит в пятницу в `15:30 ET` (`23:30 MSK`); вычислить пятницу той же недели `fridayIso = fridayOfIsoWeek(obsDate)` (`pubDate = fridayIso`) и установить **`availableAt = addDaysIso(fridayIso, 1)`** (суббота!). Это математически гарантирует, что ни один бар текущей недели (пн–пт) не видит свежий отчёт CFTC, а бар следующего понедельника его видит.
3. Общий координатор `refreshGliVintages(db, { full, fetcher, gapMs })`:
   - `WeakMap` in-flight дедупликация по инстансу `db` (по образцу `server/rmli-iss-sync.ts`);
   - независимая обработка каждого ряда: сбой одного ряда логируется в `console.warn`, попадает в `failed: string[]` и не отменяет запись остальных в `synced: Record<string, number>`.

### 3.3. `server/gli-dataset.ts` (NEW, `≤ 240` строк) + `server/gli-routes.ts` (NEW, `≤ 145` строк)

1. `server/gli-dataset.ts`:
   - мастер-ось: отсортированные свечи `readDailyCandles(db, "xauusd")` из `server/chart-store` (`0` HTTP, `TD-49 = 0`);
   - межрыночные дневные свечи из `chart_candles_daily` (`dx.f`, `xagusd`, `xptusd`, `hg.f`, `cb.f`, `cl.f`, `btc.v`) выравниваются на ось золота через `projectDailyAsOf(..., "close_same_day", 15)`;
   - винтажи `FRED`, `CFTC` и ручные винтажи из `macro_vintage_obs` выравниваются через `projectVintageAsOf` (`cutoffMode = "close_same_day"` для субботних `COT` и пятничных `H.4.1`, `"strictly_prior_day"` для дневных `FRED`, `maxValidAgeDays` по паспорту кандидата: `15` дн. для дневных, `21` дн. для недельных, `120` дн. для квартальных);
   - при пустом винтаже `MOVE` облигационная волатильность считается по 20д стандартному отклонению $\Delta\text{DGS10} \cdot \sqrt{252}$ с маркером `// shortcut: TD-76 → docs/tech-debt.md`;
   - функция `buildGliDatasetStatus(db)` возвращает `asOf`, `goldBarsCount`, `firstDate`, `lastDate`, сводку покрытия по 6 субиндексам и по каждому из 20 кандидатов (`available`, `obsCount`, `lastDate`, `missingPctPost2022`).
2. `server/gli-routes.ts` + `server/chart-synthetic.ts`:
   - `GET /api/gli/dataset-status` (`Cache-Control: no-store`, публичное чтение) → `{ ...buildGliDatasetStatus(database), disclaimer: GLI_DISCLAIMER_RU }`;
   - `POST /api/gli/sync-vintages` (**`requireWriteAccess` строго первым аргументом!**) → вызывает `refreshGliVintages(database, { full: req.body?.full === true, ... })`, возвращает `200 { synced, failed }`;
   - подключить `registerGliRoutes(app, db)` одной строкой в `registerMarketRatiosRoute` (`server/chart-synthetic.ts`).

### 3.4. `scripts/gli-research-report.ts` (NEW, `≤ 225` строк)

1. Запуск: `npx tsx scripts/gli-research-report.ts [--sync] [--full]`:
   - без `--sync` открывает `data/invest.db` в `{ readonly: true }` (`0` сети, мгновенно работает даже без винтажей `FRED/CFTC` на 8 уже загруженных тикерах `chart_candles_daily`);
   - с `--sync` открывает `data/invest.db` на запись, вызывает `refreshGliVintages(db, { full })`, печатает сводку `synced/failed`, затем строит полный отчёт.
2. Печатает в markdown-таблицах (строго по реальным расчётам на БД, `0` выдуманных цифр — §10):
   - **Таблицу 1:** Рейтинг кандидатов по всем 4 горизонтам (`1, 5, 20, 63` дн.) и срезам `full` / `post_2022` (`N`, `N_eff`, `Spearman IC`, `HAC t`, `RMSE_ratio vs Gold-AR`, `DM t`, `p_1s`, `BY q`, `FalseSignal%`, `beatsGoldAr`);
   - **Таблицу 2:** Матрицу корреляций Пирсона между 6 ортогонализованными субиндексами (проверка отсутствия мультиколлинеарности);
   - **Таблицу 3:** Точность прогноза волатильности `HAR-RV` (корреляция и MAE прогнозной и фактической реализованной волатильности на `5д` и `20д`).

---

## 4. 🛡 Граничные случаи & Защита архитектуры

- **Различие рыночных календарей 2022 г. (РФ vs Мир):** в `gli-factors.ts` **не** вызывать `applyStationaryTransform(..., true)` из `rmli-transforms.ts`, иначе цензура простоя МосБиржи `2022-02-21..2022-05-31` вырежет главный геополитический импульс `XAU/USD`!
- **Единицы измерения FRED (`млн $` vs `млрд $`):** `WALCL` и `WTREGEN` в `FRED` идут в миллионах долларов, а `RRPONTSYD` — в миллиардах долларов (`× 1000`); пропуск любой из трёх ног в дату `t` обязан давать `null`, а не `0`.
- **Точное окно `Purged Walk-Forward` с буфером исполнения:** таргет `ln(close[t+1+h] / open[t+1])` заглядывает на `h + 1` индекс вперёд от `t`, поэтому `purge` в `buildPurgedWalkForwardSplits` обязан быть равен **`h + 1`** (`trainIdx + h + 1 <= testStart`).
- **Короткая или пустая таблица винтажей:** на свежей БД без `--sync` `GET /api/gli/dataset-status` и `gli-research-report.ts` отрабатывают со статусом `200` / `exit 0` на локальных свечах `xauusd`, `dx.f`, `xagusd`, `hg.f`, `cb.f`, `btc.v`.

---

## 5. 🧪 Проверочные golden-кейсы (обязательны в `vitest`, `0` живой сети)

| ID | Файл теста | Что проверяет | Входные данные → Ожидаемый результат |
|---|---|---|---|
| **GL-T1** | `gli-core.test.ts` | Масштаб `Net Fed Liquidity` (`млн $` vs `млрд $`) и запрет частичного нуля | `WALCL = 7_000_000`, `TGA = 800_000`, `RRP = 500` → **`5_700_000` млн $**; при `TGA = null` → строго `null` |
| **GL-T2** | `gli-core.test.ts` | Асимметричный шарнир `TIPS` и отсутствие цензуры весны 2022 г. | `ΔTIPS = -0.35` → `easing = 0.35, tightening = 0`; `ΔTIPS = +0.40` → `easing = 0, tightening = 0.40`; точки на датах `2022-03-08..2022-04-15` **не** обнуляются в `null` |
| **GL-T3** | `gli-core.test.ts` | Каузальная ортогонализация `FX` к `DXY` | $\Delta\ln\text{FX}_t = 0.5\,\Delta\ln\text{DXY}_t + \eta_t$; при $\Delta\ln\text{DXY}_T = +0.02, \eta_T = +0.015$ остаток $e_T \approx +0.015$ ($\pm 10^{-3}$), $|\operatorname{corr}(e, \Delta\ln\text{DXY})| < 0.05$ |
| **GL-T4** | `gli-core.test.ts` | `COT 3Y Percentile` и вырожденное плато | 300 точек `netPctOi ∈ [-0.10, +0.30]`, текущее `+0.28` → `cotIndex = 95`, `crowdedLong = 2/3`, `washedShort = 0`; на константном ряду → `cotIndex = 50` без `NaN` |
| **GL-T5** | `gli-core.test.ts` | Execution-Aligned таргет `open[t+1] → close[t+1+h]` и `purge = h + 1` | `t=0 (close=2600)`, `t=1 (open=2620, close=2630)`, `t=2 (open=2630, close=2672.4)`, `h=1` → $y_{0,1} = \ln(2672.4/2620) = \ln(1.02) \approx 0.0198026$ (гэп `2600→2620` исключён!); на хвосте `h+1` точек → `null` |
| **GL-T6** | `gli-core.test.ts` | `Gold-AR` vs `Gold-AR + Candidate` (HAC Diebold–Mariano + `BY-FDR`) | Синтетический `mulberry32(7)`: (а) истинный фактор $y_{t,5} = 0.6 X_t + \epsilon$ → `deltaMse < 0`, `dmTStat < -2.0`, `oosRmseRatio < 0.90`, `beatsGoldAr === true`; (б) чистый шум → `beatsGoldAr === false` |
| **GL-T7** | `gli-core.test.ts` | EN+RU regex-замок нейтрального тона + барьеры `metals-channels` | Все строки `GLI_UI_STRINGS_FOR_AUDIT` дают `0` совпадений с `GLI_TONE_BANNED_RE`; ход `+1.2%` окупает `exchange (0.1%)` и `fund (1.0%)`, но не окупает `oms (1.5%)` и `bars (6.0%)` |
| **GL-T8** | `gli-routes.test.ts` | Парсер живого формата `FRED Public CSV` (`observation_date` + пустая ячейка праздника) | CSV `observation_date,DFII10\n2026-12-24,2.87\n2026-12-25,\n2026-12-28,.` → ровно `1` запись (`obsDate="2026-12-24", value=2.87, availableAt="2026-12-25"`), HTML-страница бросает ошибку |
| **GL-T9** | `gli-routes.test.ts` | Парсер живого формата `CFTC Socrata JSON` и пятнично-субботний барьер `available_at` | Строковый JSON Socrata с `report_date_as_yyyy_mm_dd: "2026-12-15T00:00:00.000"` (вт) и праздничным `"2026-12-28T00:00:00.000"` (пн), `prod_merc_positions_long` без `_all`: числа распарсены, на датах пн–пт текущей недели `projectVintageAsOf` **не видит** новый отчёт, в понедельник следующей недели — видит |
| **GL-T10** | `gli-routes.test.ts` | Инкрементальный `cosd` / `$where` и изоляция сбоя одного ряда | Повторный `refreshGliVintages` передаёт `cosd=` от `MAX(obs_date)` в URL фейкового `fetcher`; `HTTP 500` на одном ряде попадает в `failed`, остальные успешно пишутся в `macro_vintage_obs` |
| **GL-T11** | `gli-routes.test.ts` | HTTP `/api/gli/*`, `requireWriteAccess` и `TD-49` | `GET /api/gli/dataset-status` → `200` (`no-store`); `POST /api/gli/sync-vintages` без `DATA_TOKEN` → `401`, с токеном → `200`; `SELECT COUNT(*) FROM chart_candles_daily` до и после синка неизменен (`TD-49 = 0`) |

---

## 6. ✅ Definition of Done (обязательно для кодера, `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `pnpm test` — все зелёные (`204` тест-файла, включая `gli-core.test.ts` и `gli-routes.test.ts`, кейсы `GL-T1..GL-T11`)
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `GET /api/gli/dataset-status` = 200 (`Cache-Control: no-store`), `npx tsx scripts/gli-research-report.ts` отрабатывает без ошибок
- [ ] `docker build .` — **не требуется** (dev-only); только по явной задаче о деплое
- [ ] вкладки «График» (`xauusd`), «Рынок» и «Драгметаллы» открываются без ошибок консоли
- [ ] `grep -rn "as any\|@ts-ignore\|@ts-expect-error" src/ server/` → 0
- [ ] секреты только из серверного `.env` (`0` новых обязательных секретов); `POST /api/gli/sync-vintages` защищён `requireWriteAccess`
- [ ] расчётная логика проверена ручными числовыми кейсами (`GL-T1..GL-T7`: входные числа → ожидаемые суммы/ряды)
- [ ] диф минимален (`AGENTS.md` §6.7): общее ядро винтажей и статистики переиспользовано с `RMLI` без копипасты, все файлы `< 300` строк, все функции `< 80` строк; маркер `shortcut: TD-76` записан в `docs/tech-debt.md`; anti-scope `+0` строк
- [ ] документация синхронна: обновлены `docs/data-sources.md` и `docs/tech-debt.md`, выполнен `pnpm docs:sync`, `pnpm docs:check` зелёный
- [ ] отчёт исполнителя заканчивается списком пропущенного и оставшихся рисков
