Markdown
# ТЗ: Батч 3 аудита портфельного ядра — данные, налоги, исполнение корзины и честный OOS

- **Базовый коммит:** `f062ecc` (`master`)
- **Роль-источник:** Principal Architect & TechLead
- **Зависимости npm:** **0 новых пакетов** (`package.json` не трогать)
- **Не трогать:** WIP владельца (`server/tv-candles.ts`, `src/app/components/chart-tickers.ts`), предсуществующий date-sensitive `server/__tests__/chart-feed.test.ts:172`
- **Лимиты (`AGENTS.md` §6.1):** каждый новый/изменённый файл `< 300` строк, каждая функция `< 80` строк, `0` `as any` / `@ts-ignore`.
- **Порядок сдачи:** 2 отдельных коммита — **Этап 3A** (§3.0–§3.3) и **Этап 3B** (§3.4–§3.5).

---

## Шаг 0 (до правок кода) — живая проба MOEX ISS

На локальной машине (где доступен `iss.moex.com`) выполнить быструю проверку наличия, даты начала и числа дневных точек на `engines/stock/markets/index/securities/<TICKER>.json`:
1. `RUCBTRAA3YNS` — корпораты AAA–AA 1–3 года TR (ср. с текущим `RUCBITR1Y`);
2. `RUGBITR3Y` и `RUGBITR5Y` — ОФЗ 1–3 г. и 3–5 л. TR (ср. с текущим `RGBITR`);
3. `RURPLTR` — индекс замещающих облигаций МосБиржи TR (ср. с текущим `cbr usd`).

Зафиксировать в отчёте коммита 3A: доступность, дату первого бара и число точек каждого тикера. Ветвление в §3.2 выбирается по факту этой пробы (без гаданий).

---

## Этап 3A — Данные и единый налоговый слой

### §3.0 · Восстановление 6 тестов агрегации G1–G8 (`evaluateGates`)

- **Проблема:** в `f062ecc` из `src/shared/__tests__/portfolio-stress.test.ts` удалён блок `describe("portfolio-stress: gate aggregation G1–G8")` (`-73` строки, 6 кейсов).
- **Задача:** восстановить все 6 тестов из `c7d851b:src/shared/__tests__/portfolio-stress.test.ts` в отдельный файл `src/shared/__tests__/portfolio-gates.test.ts` (файл ~110 строк; `portfolio-stress.test.ts` остаётся `< 300`).

---

### §3.1 · Выравнивание 1-дневного лага ЦБ РФ (`server/market-history.ts`, `server/history-matrix.ts`)

- **Проблема:** ЦБ РФ (`XML_dynamic.asp` / `XML_metall.asp`) устанавливает официальный курс/учётную цену на **следующий день** $d_{\text{cbr}} > t_{\text{moex}}$ по итогам торгов/фиксинга дня $t_{\text{moex}}$. Сейчас `server/history-matrix.ts:115` джойнит `d_cbr === t_moex`, сдвигая `replacement_bonds` (когда источник ЦБ) и `gold` на **1 торговый день назад** относительно `MCFTR` / `RGBITR` / `RUCBITR1Y` / `RUSFARIND`. Это искажает кризисные кросс-корреляции (хедж FX/золото ↔ акции/ОФЗ).
- **Требования:**
  1. Расширить `HistoryRow` (`server/market-history.ts:190-197`) полем `source?: string` (`SELECT series_id, trade_date, close, source FROM market_history_daily ORDER BY series_id, trade_date`). Поле опционально в типе ради обратной совместимости существующих фикстур-тестов; если `source` не передан, для `replacement_bonds` и `gold` считается `cbr`, для остальных — `moex_iss` (но при наличии `source` решение принимается строго по `source.startsWith("cbr")`).
  2. В `server/market-history.ts:157`: для CBR-рядов (`series.kind !== "iss"`) запрашивать `till = mskDate(+2)` (ЦБ публикует курс «на завтра» вечером дня $t$), чтобы последний торговый день MOEX уже имел пару в ЦБ.
  3. В `server/history-matrix.ts`: вынести чистую функцию выравнивания:
     - Сначала берём пересечение дат по всем **не-CBR** рядам (торговые дни MOEX $t_0 < t_1 < \dots < t_k$).
     - Для каждого **CBR**-ряда (где `source.startsWith("cbr")`) сопоставляем торговому дню $t$ **первую дату публикации ЦБ $d_{\text{cbr}}$ такую, что $t < d_{\text{cbr}}$ и календарный разрыв $d_{\text{cbr}} - t \le 7$ дней** (покрывает выходные и длинные праздники; при отсутствии такой записи день $t$ исключается из общих дат).
     - Для не-CBR рядов — точное совпадение `trade_date === t`.
     - Сырые даты в SQLite (`market_history_daily.trade_date`) **не мутируем** — сдвиг живёт только в чистой `assembleHistoryMatrix` (идемпотентно, обратимо, проверяемо юнит-тестами).
  4. **Тесты (`server/__tests__/history-matrix.test.ts`):**
     - Явный кейс: MOEX торги Пн–Пт (`2026-03-02`…`2026-03-06`), ЦБ публикует курсы на Вт–Сб (`2026-03-03`…`2026-03-07`) → доходность дня `2026-03-03` по MOEX (`close(03-03)/close(03-02) - 1`) совпадает по индексу с доходностью ЦБ `close_cbr(03-04)/close_cbr(03-03) - 1` (а не `03-03/03-02`).
     - Кейс выходных/праздников: пятничному закрытию MOEX сопоставляется субботняя или понедельничная/постпраздничная дата ЦБ (`≤ 7` дн.); пропуск `> 7` дн. не сшивается.
     - Кейс не-CBR источника (`source: "moex_iss:RURPLTR"`): сдвиг НЕ применяется.

---

### §3.2 · Выравнивание прокси-индексов и защита от склейки уровней (`server/market-history.ts`)

- **Проблема:** в `server/market-history.ts:32-41`:
  - `corporate_bonds` использует `RUCBITR1Y` (дюрация ≤ 1 г. вместо ≤ 3 л. AAA–AA);
  - `ofz_pd_ladder` использует `RGBITR` (широкий индекс ОФЗ с дюрацией > 5 л. вместо лестницы 2029–2031 с $D \approx 3,1$ г.);
  - `replacement_bonds` использует голый спот `cbr usd` без купона и долларовой дюрации.
- **КРИТИЧЕСКАЯ ЛОВУШКА (защита обязательна):** в существующей `data/invest.db` уже лежат строки `market_history_daily` со старыми тикерами под тем же `series_id`. Если просто сменить тикер в `SERIES`, инкрементальный `nextFromDate()` допишет уровни нового индекса поверх старого → фальшивый скачок доходности в сотни процентов в день переключения!
- **Требования:**
  1. Кодировать конкретный прокси в `source` (например `moex_iss:RUSFARIND`, `moex_iss:RUGBITR3Y`, `moex_iss:RUCBTRAA3YNS`, `moex_iss:MCFTR`, `moex_iss:RURPLTR` или `cbr:usd`, `cbr:gold`).
  2. В `refreshSeries()` перед вычислением `nextFromDate(series.id)` проверять существующие `DISTINCT source` для данного `series_id` в `market_history_daily`. Если в БД есть строки с другим `source` (в т.ч. старым неквалифицированным `"moex_iss"` / `"cbr"`), **в одной транзакции** удалить старые строки этого `series_id` и выполнить полную загрузку (`full = true`) нового прокси. (Никакой склейки разных индексов!)
  3. Обновление `SERIES` по результатам Шага 0:
     - `corporate_bonds`: переключить на `RUCBTRAA3YNS` (если на Шаге 0 ≥ 500 дней на ISS; иначе оставить `RUCBITR1Y` и задокументировать причину).
     - `ofz_pd_ladder`: переключить на `RUGBITR3Y` (TR индекс ОФЗ 1–3 г., ближайший по дюрации к лестнице 3,1 г. без усложнения мульти-тикерной склейкой; если на Шаге 0 ≥ 500 дней).
     - `replacement_bonds`: если `RURPLTR` на Шаге 0 имеет ≥ 500 торговых дней на ISS — переключить на `moex_iss:RURPLTR` (снимает и лаг ЦБ, и отсутствие купонного carry + долларовой дюрации); если `< 500` дней — оставить `cbr:usd` (с лаг-выравниванием §3.1) и добавить в `assembleHistoryMatrix` начисление дневного купонного carry `DEFAULT_MU_INPUTS.ytmReplacementUsd / 252` только для `replacement_bonds` с `source.startsWith("cbr")` (чтобы G4/CVaR не теряли ~9 % годовых купона; на ковариацию Σ константа не влияет).
  4. Обновить `docs/data-sources.md` и задокументировать фактические тикеры.
  5. **Тесты:** тест на смену `source` для `series_id` (старые строки удаляются, нет искусственного скачка уровня); тест на carry для `cbr:usd` (если остаётся `cbr:usd`).

---

### §3.3 · Единый налоговый слой — закрытие **TD-41** (`portfolio-tax-bridge.ts`, `portfolio-gates-run.ts`, `server/portfolio-policy-guard.ts`)

- **Проблема (TD-41):** `portfolio-mu.ts` применяет плоские **13 %** НДФЛ ко всем классам, а `advisor-tax.ts` (`calcAdvisorTax`) считает реальную прогрессию 363-ФЗ (13 % / 15 % сверх 2,4 млн ₽), необлагаемую льготу по вкладам (`1 млн × maxKeyRate`) и освобождение ИИС-3 (0 % при соблюдении срока). На крупном портфеле (25 млн ₽ на БС) `G2` и `Min-CVaR` завышают чистую доходность, а при наличии ИИС-3 — занижают.
- **Требования:**
  1. Расширить `RiskProfileInput` (`src/shared/portfolio-types.ts`) тремя **опциональными** полями (полная обратная совместимость со старыми сохранёнными политиками в SQLite):
     - `iisRub?: number` (дефолт `0`),
     - `iisOpenYear?: number` (если задан вместе с `iisRub > 0`, проверяется срок ИИС-3 через `calcAdvisorTax`),
     - `maxKeyRatePercent?: number` (дефолт — текущий `keyRatePercent`).
  2. Создать чистый модуль `src/shared/portfolio-tax-bridge.ts` (< 120 строк; `advisor-tax.ts` 297 строк не раздувать!):
     - `portfolioNetReturnAfterTaxAndFees(weights, profile, mu, keyRatePercent): number` — вызывает `calcAdvisorTax(...)` из `advisor-tax.ts` на `weights × 100`, возвращает `(taxResult.netIncomeRub / profile.capitalRub) - profile.feeDrag` (при `capitalRub <= 0` — фоллбэк на линейный `Σ w_i (muNet_i − feeDrag)`).
     - `effectiveMuVectorForProfile(profile, mu, keyRatePercent, referenceWeights?): number[]` — линейная аппроксимация `μ_eff` для `Min-CVaR` LP и `maxOverCappedSimplex`:
       - вычисляет по `calcAdvisorTax` (на `referenceWeights` или равных весах, если не переданы) эффективную налоговую ставку для ценных бумаг на БС/ИИС-3 (`secTaxRate = 1 - netSec / grossSec`, с учётом доли ИИС-3 и прогрессии 13/15 % при `capitalRub`) и эффективную ставку для вкладов (с учётом льготы `1 млн × maxKeyRate`);
       - возвращает вектор `mu_i = muGross_i × (1 - effTax_i) − profile.feeDrag`, согласованный с масштабом `portfolioNetReturnAfterTaxAndFees`.
  3. Интеграция:
     - `src/shared/portfolio-gate-inputs.ts` (`buildGateInputs`): принять опциональный `expectedNetReturnOverride?: number` (или передавать `muByClass` + `keyRatePercent` — `G2` считает точную `portfolioNetReturnAfterTaxAndFees`).
     - `src/shared/portfolio-gates-run.ts`, `src/shared/portfolio-gates-optimizers.ts`, `src/app/components/advisor-gate-profile.ts`, `server/portfolio-policy-guard.ts`: использовать единый `effectiveMuVectorForProfile` для `maxFeasibleNetEff` / `rOptTarget` / `Min-CVaR` / `G7`, и точную `portfolioNetReturnAfterTaxAndFees` для `G2` и `option.expectedNetReturn`.
     - `src/app/components/advisor-gate-profile.ts` (`buildProfile`) и `useAdvisorGates.ts`: пробросить `iisRub`, `iisOpenYear`, `maxKeyRatePercent` из `AdvisorInputs` / `useAdvisorReinvest`.
     - `server/portfolio-validate.ts` (`requirePolicyProfile`): валидировать опциональные `iisRub` (`≥ 0`), `iisOpenYear` (`2024..2100`), `maxKeyRatePercent` (`0..100`) без отбрасывания старых политик без этих полей.
  4. Закрыть **TD-41** в `docs/tech-debt.md` (перенести в «Закрыто» с описанием; `TD-43` про отложенный НДФЛ ФДМ и ЛДВ остаётся открытым).
  5. **Тесты (`src/shared/__tests__/portfolio-tax-bridge.test.ts` + расширение `portfolio-policy-guard.test.ts`):**
     - Малый портфель (`5 млн ₽`, `iisRub = 0`, вкладов 0 %) → `G2` совпадает с плоскими 13 % (`± 1 б.п.`).
     - Крупный портфель (`40 млн ₽`, `iisRub = 0`, БС) → доход > 2,4 млн ₽ → `G2` строго ниже плоских 13 % (работает прогрессия 15 %).
     - Портфель с `iisRub = 10 млн ₽` (срок ИИС-3 соблюдён) → `G2` строго выше БС; при досрочном закрытии ИИС-3 льгота пропадает и `G2` падает до уровня БС.
     - Клиент (`runGates`) и сервер (`validatePolicyForActivation`) дают идентичный `G2` на одном профиле с `iisRub` и `capitalRub = 40 млн`.

---

## Этап 3B — Исполнение корзиной и честный OOS

### §3.4 · Исполнение корзиной и целые лоты в ребалансе (`server/portfolio-rebalance-inputs.ts`, `server/portfolio-rebalance.ts`, `server/portfolio-prices.ts`, `src/shared/portfolio-rebalance.ts`)

- **Проблемы в текущем коде:**
  1. `server/portfolio-rebalance-inputs.ts:15-20` имеет по 1 тикеру на 4 класса (`ofz_pd_ladder` → только `SU26242RMFS6`, ломая лестницу 50/50 с `SU26239RMFS2`; для `corporate_bonds` и `replacement_bonds` дефолтов нет). `representativesFor()` (стр. 92–95) берёт первый попавшийся лот класса (`if (map.has(...)) continue`), сваливая 100 % докупки в одну бумагу.
  2. `server/portfolio-rebalance.ts:103` при подтверждении пишет **дробное** `quantity = amountRub / priceRub` (дробные облигации/лоты на МосБирже не торгуются!).
  3. На `GET /api/portfolio/rebalance-plan` ордера покупки имеют `secid: ""`, `quantity: 0` — пользователь при подтверждении не видит реальных тикеров и целых лотов, а `residualCashRub` / `plan.after` / `gatesAfter` не учитывают остаток от округления до целых лотов и G8 (ADV ≤ 10 %).
- **Требования:**
  1. В `server/portfolio-prices.ts`: возвращать `lotSize` (из поля `LOTSIZE` ISS, дефолт `1` для облигаций/валюты/недоступного поля).
  2. В `server/portfolio-rebalance-inputs.ts`:
     - Заменить `DEFAULT_INSTRUMENTS` на `DEFAULT_BASKETS: Partial<Record<AssetClassId, BasketLeg[]>>`, где `BasketLeg = { secid: string; market: MarketKind; weight: number }`:
       - `money_market`: `[{ secid: "LQDT", market: "shares", weight: 1 }]`,
       - `ofz_pd_ladder`: `[{ secid: "SU26242RMFS6", market: "bonds", weight: 0.5 }, { secid: "SU26239RMFS2", market: "bonds", weight: 0.5 }]`,
       - `index_equities`: `[{ secid: "TMOS", market: "shares", weight: 0.5 }, { secid: "EQMX", market: "shares", weight: 0.5 }]`,
       - `gold`: `[{ secid: "GLDRUB_TOM", market: "currency", weight: 1 }]`.
     - Резолвить для каждого класса **корзину покупаемых ног** (`resolveBuyBaskets(lots, valuation)`): если в классе уже есть открытые лоты с рыночной ценой — формировать корзину из них (распределяя докупку в пользу отстающих ног / равномерно по уникальным `secid` класса); если лотов класса нет — брать `DEFAULT_BASKETS[id]` с актуальными котировками и `lotSize`.
  3. Вынести чистую функцию `resolveBuyOrdersToBasket(plan, baskets)` (можно в `src/shared/portfolio-rebalance-basket.ts`, `< 150` строк — чтобы не перегружать `portfolio-rebalance.ts` 250 стр.!):
     - Каждый абстрактный buy-ордер плана (`amountRub`, `assetClass`, `accountType`) разбивается по ногам корзины (`targetLegRub = amountRub * leg.weight`).
     - Для каждой ноги считается целое число лотов: `lotsCount = Math.floor(targetLegRub / (leg.priceRub * leg.lotSize))`, `quantity = lotsCount * leg.lotSize`, `actualAmount = round2(quantity * leg.priceRub)`, `feeRub = round2(actualAmount * FEE_RATE)`.
     - Нераспределённый остаток (`amountRub + oldFee - actualAmount - newFee`) возвращается в `residualCashRub`.
     - Пересчитываются `plan.after` (с новым `residualCashRub` и фактическими `actualAmount`), `plan.totalFeeRub` и `plan.orders` (все buy-ордера теперь имеют конкретные `secid`, целое `quantity > 0`, `lotSize`).
     - Если по классу сумма покупки меньше стоимости 1 минимального лота → ордер не создаётся, сумма остаётся в `residualCashRub`, добавляется предупреждение `warnings` / `violations` (без крэша).
  4. В `server/portfolio-rebalance.ts`:
     - Вызывать `resolveBuyOrdersToBasket` **в `GET /api/portfolio/rebalance-plan` ДО расчёта `gatesAfter` и сохранения в `savePlanSnapshot`**.
     - В `confirmRebalance`: для `side === "buy"` использовать `order.secid` и целое `order.quantity` напрямую из подтверждённого снимка плана (фоллбэк на `representatives` только если тест передал legacy-ордер с `quantity === 0`).
     - Добавить в ответ `GET /api/portfolio/rebalance-plan` поле `g8After` (или предупреждения ADV по запланированным покупкам через существующий `server/portfolio-g8.ts` без новых сетевых вызовов, если ADV уже в кеше/БД — прогнать `evaluateG8` на виртуальных пост-ребалансных лотах, не ломая существующих полей ответа!).
  5. **Тесты (`src/shared/__tests__/portfolio-rebalance-basket.test.ts` + обновление `server/__tests__/portfolio-rebalance.test.ts`):**
     - Докупка `ofz_pd_ladder` на 200 000 ₽ делится 50/50 между `SU26242RMFS6` и `SU26239RMFS2` с целым `quantity` и остатком в `residualCashRub`.
     - Покупка инструмента с `lotSize = 10` даёт `quantity % 10 === 0`; сумма меньше 1 лота не создаёт дробный ордер и уходит в `residualCashRub`.
     - `confirmRebalance` пишет целое `quantity` и точный `secid` каждой ноги корзины в `portfolio_lots` / `portfolio_transactions`.

---

### §3.5 · Min-CVaR и транзакционные издержки в OOS Walk-Forward (`src/shared/portfolio-walkforward.ts`)

- **Проблема:** в `src/shared/portfolio-walkforward.ts:217-278`:
  1. `WalkCandidate.solve(mu, sigma)` не получает `trainRows` → **Min-CVaR невозможно прогнать в `walkForwardOos`**.
  2. На шагах ребалансировки `t` не списываются транзакционные издержки (`turnover × costBps`) → высокооборотные адаптивные стратегии (ERC/HRP/Min-CVaR) получают незаслуженную фору перед статическими `Plan v2` / `EW`.
- **Требования:**
  1. Расширить сигнатуру обратно-совместимо:
     - `WalkCandidate.solve: (mu: number[], sigma: Matrix, trainRows?: number[][]) => Weights`.
     - `WalkForwardOptions`: добавить `rebalanceCostBps?: number` (дефолт **`10`** б.п. = `0.0010` в одну сторону: ~5 б.п. комиссия + ~5 б.п. полспреда; `0` воспроизводит старый режим без издержек).
     - `WalkCandidateStat`: добавить `annualTurnover: number` (среднегодовой односторонний оборот, доля) и `costBps: number`.
  2. Внутри цикла `walkForwardOos`:
     - Отслеживать дрейфующие веса `drifted` по каждому дню шага `[t, next)`: после дня $i$ с доходностями $r_i$ и портфельной доходностью $r_p = w^\top r_i$ обновлять $w_j \leftarrow w_j (1 + r_{i,j}) / (1 + r_p)$ (при $1 + r_p > 10^{-9}$).
     - На первом шаге ($t = \text{train}$) начальный вход можно считать без входного оборота (сравниваются стратегии на равном старте, `turnover = 0`), на каждом следующем шаге ребалансировки:
       $$\text{turnover} = \frac{1}{2} \sum_{j=1}^{7} |w^{\text{new}}_j - w^{\text{drifted}}_j|, \quad c = \text{turnover} \cdot \frac{\text{rebalanceCostBps}}{10\,000}.$$
     - Издержку $c$ вычитать мультипликативно из первого дня нового шага: $r^{\text{net}}_0 = (1 + r_0)(1 - c) - 1$.
     - Суммарный оборот нормировать в годовой: `annualTurnover = totalTurnover / Math.max(years, 1e-6)`.
  3. Экспортировать готовый конструктор кандидата `createMinCvarWalkCandidate(params)` (использует `solveMinCvar` с `trainRows`, `marketDurationVector()`, `boundsVectors()`, `dMax`, `rTarget` — без look-ahead: `trainRows` строго до `t`!).
  4. **Тесты (`src/shared/__tests__/portfolio-walkforward.test.ts`):**
     - При `rebalanceCostBps: 0` старые метрики сохраняются (обратная совместимость).
     - При `rebalanceCostBps: 20` стратегия с высоким оборотом теряет строго больше CAGR и Sharpe, чем статическая (`Plan v2` / buy-and-hold), и `annualTurnover > 0`.
     - `createMinCvarWalkCandidate` проходит полный OOS walk-forward наряду с `EW` / `ERC` / `HRP`, возвращает конечные `annualReturn`, `sharpeAnnual`, `deflatedSharpe`, `annualTurnover` без утечки из будущего.

---

## Definition of Done (обязательно для каждого этапа 3A и 3B)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (с восстановленными 6 тестами §3.0 + новые тесты 3A/3B; единственно допустимое падение — предсуществующий `chart-feed.test.ts:172`)
- [ ] `npm run build` и `npm run docs:check` — exit 0
- [ ] Все новые/изменённые файлы `< 300` строк, все функции `< 80` строк
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] `package.json` и WIP владельца (`server/tv-candles.ts`, `src/app/components/chart-tickers.ts`) не изменены
- [ ] В отчёте исполнителя: результаты Шага 0 по ISS, перечень оставшихся рисков и пропущенного
