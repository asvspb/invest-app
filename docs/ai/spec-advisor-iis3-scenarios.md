# ТЗ: Сценарный конструктор составов ИИС-3 в «Советнике»

- **Дата:** 2026-12-17
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **База (ориентир):** `origin/master HEAD` (`5e8d8e5` — сверка локальной стороной 17.12.2026; в тексте аудита архлидера указан срез контейнера `8770a54`). Аудит проведён по срезу контейнера (`9501120`) + фактам `8770a54` + живой проверке MOEX ISS (`2026-12-17`); **Шаг 0 кодера обязателен**.
- **Структура сдачи (2 атомарных коммита, строго поимённый `git add`):**
  1. **Этап A (`feat(advisor): чистое ядро сценарного конструктора ИИС-3 и TDD-тесты`):** `src/shared/advisor-iis3-types.ts`, `src/shared/advisor-iis3-engine.ts`, `src/shared/advisor-iis3-compare.ts`, опционально `+2` поля `faceUnit`/`currencyId` в `src/shared/bond-moex.ts` (если отсутствуют на `HEAD`), `src/shared/__tests__/advisor-iis3.test.ts`.
  2. **Этап B (`feat(ui): вкладка «Сценарии ИИС-3» в Советнике`):** `src/app/components/useAdvisorIis3.ts`, `AdvisorIis3Panel.vue`, `AdvisorIis3Composer.vue`, `AdvisorIis3Matrix.vue`, подключение 4-й вкладки в `AdvisorCalculator.vue`, новый `src/styles/advisor-iis3.css`, обновление `docs/tech-debt.md`.
- **Ограничения (hard):**
  - **0 новых npm-зависимостей**, **0 новых внешних источников данных**, **0 миграций SQLite**, **0 правок `index.html`**, `src/app/mount.ts`, `src/shared/advisor-portfolio.ts`, `src/shared/bond-ladder.ts`, `BondLadder.vue`, `src/styles/advisor-workspace.css`.
  - Каждый новый и изменённый файл строго `< 300` строк, каждая функция строго `< 80` строк (`AGENTS.md §6.1`).
  - `as any` / `@ts-ignore` = `0`; `alert()` / `v-html` / `innerHTML` = `0`; тихие `.catch(() => {})` = `0` (`AGENTS.md §7`).
  - В Vue-компонентах **запрещены пропы `onXxx`** (`7421b7e`); не сжимать объекты в позиционные кортежи (`6ca5688`).
  - TDD для расчётного ядра: сначала тесты с контрольными числами и Golden-кейсами, затем код (`AGENTS.md §5`).

---

## Шаг 0 (ОБЯЗАТЕЛЬНО до первой правки кода)

Контейнер аудита отстаёт от локального `origin/master HEAD`. До первой правки кодер обязан выполнить:

```bash
git log --oneline -10
wc -l src/shared/advisor-tax.ts src/shared/bond-xirr.ts \
      src/shared/bond-moex.ts src/shared/bond-dates.ts \
      src/app/components/AdvisorCalculator.vue \
      src/app/components/useAdvisor.ts \
      src/styles/advisor-workspace.css
grep -o "TD-[0-9]\+" docs/tech-debt.md | sort -t- -k2 -n | tail -5
```

И сверить на актуальном HEAD:

- Точные экспорты `src/shared/advisor-tax.ts`: `calcIis3MinYears`, `calcIis3TermStatus`, `IIS3_PROFIT_EXEMPTION_MAX_RUB`, `IIS3_CONTRIBUTION_BASE_RUB`, `iis3ContributionReturn` — переиспользовать, не дублировать.
- Точные экспорты `src/shared/bond-xirr.ts`: `priceBondByYield`, `solveImpliedYtm` — переиспользовать для расчёта цены выхода длинной облигации за горизонтом.
- Точный контракт `/api/screener?group=bonds` (и/или `/api/screener?group=gold`) в `server/screener-iss.ts` и `src/shared/screener-types.ts`: какие поля облигации (secid, shortName, pricePercent, accruedInt, yieldPercent, couponPercent, couponPeriodDays, matDate, faceValue, faceUnit, bondType, offerDate) уже возвращаются на HEAD. Если какого-то поля нет в `ScreenerRow` — подгружать детали выбранной бумаги лениво через существующий `GET /api/bonds/:secid` (кеширован на сервере).
- Есть ли `faceUnit` и `currencyId` в `BondIssDetails` (`src/shared/bond-moex.ts`). Если отсутствуют — добавить как опциональные поля `faceUnit?: string | null; currencyId?: string | null;` (файл остаётся < 295 строк, `server/bonds.ts` не меняется).
- Следующий свободный номер `TD-*` в `docs/tech-debt.md` (после TD-60) для регистрации осознанных `shortcut:`.

## 🏗 Ациклический граф зависимостей (DAG) и бюджеты строк

```
bond-dates.ts + bond-xirr.ts + tax.ts + advisor-tax.ts
                         ↑
               advisor-iis3-types.ts
                         ↑
              advisor-iis3-engine.ts
                         ↑
              advisor-iis3-compare.ts
                         ↑
        useAdvisorIis3.ts (src/app/components)
         ↑            ↑              ↑
AdvisorIis3Panel  AdvisorIis3Composer  AdvisorIis3Matrix
                         ↑
              AdvisorCalculator.vue
```

| Файл | Действие | Бюджет строк | Назначение |
|---|---|---|---|
| `src/shared/advisor-iis3-types.ts` | новый | < 170 | Типы, дефолтный конфиг сценариев, макро-параметры, референсные составы, список БПИФов золота |
| `src/shared/advisor-iis3-engine.ts` | новый | < 240 | Расчёт 1 позиции в 1 сценарии (rub_bond, fx_bond, gold_etf, gold_spot, fx_spot) и генерация сетки сценариев |
| `src/shared/advisor-iis3-compare.ts` | новый | < 230 | Налоговый итог ИИС-3 (через `advisor-tax.ts`), проверка допустимости ИИС-3, агрегаты worst/avg/spread, ранжирование, пресет «Лестница ОФЗ» |
| `src/shared/bond-moex.ts` | проверить / изменить | < 295 | Только если на HEAD нет `faceUnit`/`currencyId` в `BondIssDetails` (+2 опциональных поля) |
| `src/shared/__tests__/advisor-iis3.test.ts` | новый | < 260 | TDD-тесты: тождество YTM, Golden-кейсы 10/10 и 17/3, CNY-облигация, золото, ИИС-3 налоги (0 / >30М / досрочно), допустимость, лестница |
| `src/app/components/useAdvisorIis3.ts` | новый | < 250 | Состояние, localStorage (`invest.advisor.iis3.v1`), ленивая загрузка облигаций (скринер/поиск/`/api/bonds/:secid`) и курсов ЦБ, computed сравнение |
| `src/app/components/AdvisorIis3Panel.vue` | новый | < 220 | Шапка параметров (сумма ИИС-3, горизонт, год открытия, ЦБ low/high, спреды, стресс-ветка, макро-CAGR) + композиция подблоков |
| `src/app/components/AdvisorIis3Composer.vue` | новый | < 230 | Редактор сравниваемых составов (2–6 шт.), выбор бумаг из скринера/поиска, добавление золота/CNY/лестницы, предупреждения ИИС-3 + 1-клик замена |
| `src/app/components/AdvisorIis3Matrix.vue` | новый | < 220 | Таблица ранжирования (maximin, maxAverage, minSpread, налоги, «сэкономлено льготами») + полная матрица сценариев с выделенным стрессом |
| `src/app/components/AdvisorCalculator.vue` | изменить | < 250 | Добавить 4-ю вкладку `iis3` («Сценарии ИИС-3») в TABS и смонтировать `<AdvisorIis3Panel>` |
| `src/styles/advisor-iis3.css` | новый | < 150 | Стили конструктора, матрицы, бейджей ранжирования и стресс-колонки (через CSS-токены из `tokens.css`) |
| `docs/tech-debt.md` | изменить | — | Зарегистрировать осознанные `shortcut:` под следующим свободным `TD-*` |

## 📋 Контракты и алгоритмы (псевдокод)

### 1. `src/shared/advisor-iis3-types.ts` (< 170 строк)

- `Iis3AssetKind = "rub_bond" | "fx_bond" | "gold_etf" | "gold_spot" | "fx_spot"`.
- `Iis3InstrumentInput`: `id`, `name`, `kind`, `currency` (`"RUB" | "USD" | "CNY" | "EUR"`), облигационные поля (`faceValue`, `pricePercent`, `accruedIntRub`, `couponPercent`, `couponPeriodDays`, `matDate`, `offerDate`, `currentYtmPercent`, `coupons?`, `hasAmortization?`, `hasUnknownCoupons?`), `terPercent?`.
- `Iis3ScenarioConfig`: `capitalRub = 20_000_000`, `horizonYears = 5`, `iisOpenYear = 2026`, `annualContributionRub = 400_000`, `contributionRatePct: 13 | 15 = 13`, `cbrLowPct = 8`, `cbrHighPct = 18`, `terminalSpreadsPp = [0, 1, 2, 3]`, `stressBranch = { id: "curve_decouple", labelRu: "Кривая не следует", cbrRatePct: 8, exitYtmPct: 18, enabled: true }`, `includeStressInStats = true`, `macro = { usdCagrPct: 6, cnyCagrPct: 6, eurCagrPct: 6, goldUsdCagrPct: 12, fxSpotUsdRub: 95, fxSpotCnyRub: 13, fxSpotEurRub: 102 }`.
- `IIS3_GOLD_ETF_ALTERNATIVES`: GOLD (ВИМ Золото), TGLD (Т-Капитал Золото), SBGD (Первая — Доступное золото), AKGD (Альфа-Капитал Золото).
- `DEFAULT_IIS3_PORTFOLIOS`: 2 стартовых состава на 20 млн (10/10 ОФЗ 26243+26218 и 17/3 ОФЗ 26243+26242 на базе 16–17.12.2026).

### 2. `src/shared/advisor-iis3-engine.ts` (< 240 строк)

- `buildScenarioGrid(config)`: `cbrLowPct` × spreads + `cbrHighPct` × spreads + (если `stressBranch.enabled`) `stressBranch` с `isStress: true`.
- `resolveCoupons(inst, buyDate)`: использует точный `inst.coupons`, если покрывает `matDate` (±7 дн.), иначе синтетически шагает назад от `matDate` с шагом `couponPeriodDays` (182 для ОФЗ, 30 для ежемесячных CNY) и купоном `faceValue * (couponPercent/100) * (periodDays/365)`. (Зарегистрировать `shortcut:` TD-XX в `docs/tech-debt.md`.)
- `simulateRubBondLeg(leg, buyDate, endDate, scenario)`:
  - `dirty0 = faceValue * (pricePercent / 100) + max(0, accruedIntRub)`; `qty = amountRub / dirty0`.
  - Купоны в `(buyDate, min(matDate, endDate)]` наращиваются до `endDate` по `(1 + cbrRate)^(days / 365)`.
  - Если `matDate <= endDate`: номинал наращивается по `(1 + cbrRate)^(days(matDate, endDate) / 365)`.
  - Если `matDate > endDate`: выходная грязная цена считается через `priceBondByYield` (`src/shared/bond-xirr.ts`) по `scenario.exitYtmPct`.
- `simulateFxBondLeg(leg, buyDate, endDate, scenario, macro)`:
  - `fxAt(d) = fx0 * (1 + fxCagr)^(days(buyDate, d) / 365)`.
  - `dirty0Rub = faceValue * (pricePercent / 100) * fx0 + max(0, accruedIntRub)`; `qty = amountRub / dirty0Rub`.
  - Каждый купон в валюте переводится в ₽ по `fxAt(c.date)` и реинвестируется в ₽ по `cbrRate` до `endDate`.
  - При `matDate <= endDate`: номинал `faceValue * fxAt(matDate)` реинвестируется по `cbrRate` до `endDate`.
  - При `matDate > endDate`: выходная цена в валюте по `fxExitYtm = max(0, (currentYtmPercent ?? couponPercent ?? 6) + clamp(scenario.spreadPp, -3, 3))` через `priceBondByYield`, затем × `fxAt(endDate)`.
- `simulateGrowthAssetLeg(leg, horizonYears, macro)`:
  - `gold_etf` / `gold_spot`: `rRub = (1 + goldUsdCagr) * (1 + usdCagr) - 1 - ter`; итог `amountRub * (1 + rRub)^H`.
  - `fx_spot`: `amountRub * (1 + fxCagr)^H`.

### 3. `src/shared/advisor-iis3-compare.ts` (< 230 строк)

- `calcIis3ScenarioTax(...)`: переиспользует `calcIis3TermStatus`, `IIS3_PROFIT_EXEMPTION_MAX_RUB`, `iis3ContributionReturn` (`advisor-tax.ts`) и `applyProgressiveTax2027` (`tax.ts`).
  - При `term.iisExempt`: налог только на `max(0, profit - 30_000_000)`; отдельно считаются `savedByExitExemptionRub = regularTax - taxRub` и `savedByContributionDeductionRub = iis3ContributionReturn(annualContribution, rate) * round(H)`.
  - При `!term.iisExempt` (досрочное закрытие): полный налог 363-ФЗ, экономии = 0, `warningRu` с `term.unlockYear`.
- `checkIis3Eligibility(legs)`: ошибки для `gold_spot` (GLDRUB_TOM → замена GOLD/TGLD/SBGD/AKGD) и `fx_spot` (замена на валютные/CNY-облигации РФ); предупреждения для `offerDate < matDate` и `hasAmortization`.
- `evaluateIis3Comparison(portfolios, config, buyDate)`: матрица outcomes, статистика worst / average / best / spread (+ CAGR по каждому, с учётом `includeStressInStats`) и ранжирование `maximinId`, `maxAverageId`, `minSpreadId`.
- `buildEqualLadderPreset(candidates, capitalRub, horizonYears, buyDate)`: отбирает до 4–5 ликвидных ОФЗ-ПД разных сроков без оферт/амортизации и делит `capitalRub` поровну.

### 4. UI-слой (`useAdvisorIis3.ts`, `AdvisorIis3Panel.vue`, `AdvisorIis3Composer.vue`, `AdvisorIis3Matrix.vue`, `AdvisorCalculator.vue`, `advisor-iis3.css`)

- Ленивая загрузка при первом открытии вкладки `iis3`: `GET /api/screener?group=bonds` (fallback `/api/bonds/board?risk=ofz_corp`) + `fetchCbrRatesValue()`, все fetch с AbortController (8000 мс). Поиск CNY/корпоратов — через `GET /api/bonds/search` и `GET /api/bonds/:secid`.
- localStorage ключ `invest.advisor.iis3.v1` (до 6 составов, allowlist-валидация, откат на дефолт при битом JSON).
- 1-клик замена GLDRUB_TOM → GOLD, кнопка «+ Пресет: Лестница ОФЗ», кнопка «Взять из профиля».
- В матрице: таблица ранжирования с бейджами Maximin / Max-Среднее / Мин. размах, отдельной строкой «Сэкономлено льготами» и налоговым статусом ИИС-3 + полная сетка 2×4 с визуально выделенным столбцом «Стресс кривой».

## 🧪 Проверочные кейсы (`src/shared/__tests__/advisor-iis3.test.ts` — TDD)

1. Тождество YTM: ОФЗ с `P0 = priceBondByYield(..., 16%)`, `cbr = 16%`, `exitYtm = 16%` → `|cagrPct - 16.0| < 1e-4`.
2. Golden-кейс 1 (10/10 26243/26218, H=5, buyDate=2026-12-17): 8%/8% → **45,33 млн ± 0,10** (CAGR ≈ 17,78%); 18%/18% → **43,90 млн ± 0,10** (17,03%); 18%/21% → **42,73 млн ± 0,10**; стресс 8%/18% → **39,54 млн ± 0,10**; НДФЛ = 0.
3. Golden-кейс 2 (17/3 26243/26242, H=5): 8%/8% → **48,88 млн ± 0,10**; 18%/18% → **44,24 млн ± 0,10**; worst (стресс 8%/18%) → **39,05 млн ± 0,10**.
4. Ранжирование: 10/10 = `maximinId` и `minSpreadId`, 17/3 = `maxAverageId`.
5. `includeStressInStats: false`: worst для 17/3 поднимается до 42,24 млн (18%/21%), стресс-ячейка остаётся в outcomes.
6. Золото (USD +6%, Gold USD +12%): `rGoldRub = 18,72%/год`, 10 млн × 1,1872^5 ≈ **23,58 млн ₽**; при TER = 0,66% строго ниже.
7. Недопустимость на ИИС-3: GLDRUB_TOM / fx_spot → `severity: "error"`, `suggestedReplacement.secid === "GOLD"`; GOLD/TGLD/SBGD/AKGD → 0 ошибок.
8. CNY-облигация (НорНик1P11, face=1000 CNY, price=101,22%, nkdRub=17,51 ₽, cpn=8,6%, period=30, mat=2030-05-25, fx0=13 ₽, cnyCagr=6%): 10 млн → qty ≈ 758 (проверка валюты НКД), итог при ЦБ 18% строго выше итога при ЦБ 8%.
9. Налоги ИИС-3 (3 режима): 20 млн / H=5 / open=2026 → tax=0, вычет 260 000 ₽; 25 млн с прибылью 35 млн > 30 млн → capExceeded=true, налог с 5 млн; 20 млн / H=4 / open=2026 → iisExempt=false, налог учтён, вычет 0, warningRu содержит 2031.
10. `buildEqualLadderPreset` и краевые входы: сумма ступеней === capitalRub; на пустом списке / нулевых ценах 0 NaN/Infinity.

## ✅ Definition of Done (AGENTS.md §9)

- [ ] Шаг 0 выполнен (`git log -10`, `wc -l`, сверка `advisor-tax.ts`, `bond-xirr.ts`, `bond-moex.ts`, `/api/screener?group=bonds` и последнего `TD-*`).
- [ ] `pnpm typecheck` и `pnpm typecheck:node` — exit 0.
- [ ] `pnpm test` — все тесты + `advisor-iis3.test.ts` (кейсы 1–10) зелёные.
- [ ] `pnpm build` — `dist/` и `dist/server/server.js` собраны.
- [ ] dev-smoke: `GET /` = 200, `/api/*` отвечают; `docker build .` не требуется.
- [ ] Браузерный смок (тёмная + светлая темы): стартовые 10/10 и 17/3, добавление ОФЗ из скринера + поиск НорНик1P11, добавление GLDRUB_TOM → предупреждение → 1-клик замена на GOLD, пресет «Лестница ОФЗ», смена горизонта 5 → 4 (предупреждение ИИС-3), localStorage после reload и сброс; без регрессий в остальных вкладках «Советника» и 4 калькуляторах.
- [ ] Все новые/изменённые файлы < 300 строк, функции < 80 строк; `index.html` не тронут.
- [ ] `as any`/`@ts-ignore`/`v-html`/`innerHTML`/`alert()`/`onXxx`/тихие `.catch` → 0; все fetch с AbortController.
- [ ] Секретов в коде/клиенте нет; диф минимален (§6.7), поимённый `git add`; `shortcut:` занесены в `docs/tech-debt.md` (§6.8).
- [ ] Реплика кодера заканчивается списком пропущенного и оставшихся рисков.
