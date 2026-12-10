# ТЗ: Синхронизация Модельного конструктора с «Советником» (дефолт 5 лет + точки 3/H/5 лет, режим ролловера в облигации, КС и кнопка «Собрать в Конструкторе»)

- **Дата:** 2026-12-10
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master` `653d7d6` (55 тест-файлов / 519 тестов).
- **Основание:** запрос владельца — привести дефолтный горизонт и отображение точек в «Модельном конструкторе» к **5 годам** (минимальный срок льгот ИИС-3 при открытии в 2026 году, где в «Советнике» показывается точка `5 лет`), синхронизировать режимы реинвестирования (`target_roll`), ключевую ставку КС и добавить в «Советник» перенос текущего распределения классов в Конструктор в 1 клик.

---

## Шаг 0 (обязательный, до первой правки кода)

Сверить локальный `HEAD` и бюджет строк затрагиваемых файлов (каждый обязан остаться строго `< 300` строк, каждая функция `< 80` строк):

```bash
git log --oneline -5
wc -l src/shared/sandbox-types.ts src/shared/sandbox-instrument-flows.ts \
      src/shared/sandbox-tax-ledger.ts src/shared/sandbox-sim.ts \
      src/app/sandbox-store.ts src/app/components/useSandboxPortfolio.ts \
      src/app/components/SandboxMacroBar.vue src/app/components/SandboxSummaryPanel.vue \
      src/app/components/AdvisorCalculator.vue
```

**Жёсткие запреты (`0` правок):**
- `index.html` (`290` стр.), `src/styles/portfolio-workspace.css` (`293` стр.), `src/shared/advisor-portfolio.ts` (`297` стр.), `src/shared/advisor-tax.ts` (`296` стр.), `package.json`, `server/*` (серверные маршруты менять не требуется).
- `as any` / `@ts-ignore` / `v-html` / `innerHTML` / `alert(` / Vue `onXxx`-пропы = `0`.

---

## 🏗 Состав изменений и карта файлов

| Файл | Бюджет строк | Что меняется |
|---|---:|---|
| `src/shared/sandbox-types.ts` | `< 190` | Расширить `SandboxReinvestMode = "fdm_curve" \| "target_roll" \| "none"`; добавить компактный тип `SandboxCheckpoint` (`years`, `netFinalRub`, `nominalCagrNetPercent`, `iisExempt`) и опциональное поле `checkpoints?: { point3y: SandboxCheckpoint; pointHorizon: SandboxCheckpoint; point5y: SandboxCheckpoint }` в `SandboxSimResult` |
| `src/shared/sandbox-instrument-flows.ts` | `< 295` | Для облигационных фондов (`kind === "fund_other"`, `assetClass === "corporate_bonds" \| "ofz_pd_ladder"`) считать валовую ставку динамически через `effectiveCorporateMu` / `effectiveOfzLadderMu` (`portfolio-bond-mu.ts`) от текущих `horizonYears`, `spotKeyRatePercent` и `reinvestMode`, чтобы смена `H = 4 → 5`, КС и режима реинвеста пересчитывала БПИФы облигаций (`OBLG`, `SBGB`) синхронно с «Советником» |
| `src/shared/sandbox-tax-ledger.ts` | `< 245` | Поддержать `reinvestMode === "target_roll"`: для поступлений от `ofz` ставка реинвеста = `forwardRateAt(t) + OFZ_TARGET_SPREAD` (`+1,0 п.п.`), от `corp_bond` = `forwardRateAt(t) + CORP_TARGET_SPREAD - 0.003` (`+1,2 п.п.` нетто кредитного драга, синхронно с `portfolio-bond-mu.ts`), для остальных — `forwardAverage(t, H)` |
| `src/shared/sandbox-sim.ts` | `< 155` | Дефолт фоллбэка `horizonYears = 5`; вычислять `checkpoints` (`3 г. / H / 5 лет`) через внутренний прогон ядра без рекурсии (`simulateCore`), чтобы Конструктор всегда отдавал точку `5 лет` даже при другом `H` |
| `src/app/sandbox-store.ts` | `< 230` | 1) `defaultSandboxState().horizonYears = 5`;<br>2) добавить `customKeyRatePercent: number \| null` (при `null` используется живая КС сервера);<br>3) в `PLAN_V24_SANDBOX_ROWS` исправить 5 % замещающих облигаций на `RU000A105SG2` (`ГазКЗ-30Д`, `5 %`, `iis3`) + `GLDRUB_TOM` (`5 %`, `bs`), чтобы эталон точно повторял `60 / 10 / 20 / 5 / 5`;<br>4) добавить метод `syncFromAdvisor(payload)` для 1-клик переноса распределения и параметров из «Советника» |
| `src/app/components/useSandboxPortfolio.ts` | `< 175` | Пробрасывать `effectiveKeyRate = draft.customKeyRatePercent ?? spotKeyRatePercent`; при `hydrateFromProfileIfDefault` подхватывать `capitalRub` из `/api/profile`, **сохраняя дефолтный `horizonYears = 5`** (чтобы при первом открытии ИИС-3 2026 года сразу показывал безналоговый 5-летний горизонт, как точка `5 лет` в «Советнике») |
| `src/app/components/SandboxMacroBar.vue` | `< 140` | Добавить 3-ю опцию реинвеста `Ролловер в облигации (+1,0 / +1,5 п.п. к КС)` (`target_roll`) и поле `Ключевая ставка КС, %` (с подсказкой живой КС ЦБ и кнопкой/очисткой возврата к серверной КС) |
| `src/app/components/SandboxSummaryPanel.vue` | `< 155` | В карточке «Итоговый капитал (чистыми)» выводить под основным числом (`через H л.`) компактные контрольные строки **`3 г.: … ₽ (… %)`** и **`5 лет: … ₽ (… %)`** (с пометкой `досрочно ИИС`, если `!iisExempt`) — визуально и смыслово 1-в-1 с `AdvisorSummary.vue` |
| `src/app/components/AdvisorCalculator.vue` | `< 255` | В шапке секции `Итоги портфеля` добавить компактную кнопку **`Собрать в Конструкторе →`**, вызывающую `syncFromAdvisor(...)`, `setPortfolioMode("sandbox")` и `activateTab("portfolio")` |

---

## 📋 Детальные требования и алгоритмы

### 1. Дефолт `5 лет` и витрина контрольных точек `3 / H / 5 лет`

1. В `src/app/sandbox-store.ts`:
   - В `defaultSandboxState()` установить **`horizonYears: 5`**.
   - При чтении `localStorage`: если ключ отсутствует — стартует с `5` лет. (Если в `useSandboxPortfolio.ts` отрабатывает первичная гидратация из `/api/profile`, копировать только `capitalRub`, оставляя `horizonYears = 5`, чтобы не откатывать пользователя в досрочное закрытие ИИС-3 на 4 годах.)
2. В `src/shared/sandbox-sim.ts`:
   - Выделить чистую функцию `runCoreSimulation(input: SandboxSimInput): Omit<SandboxSimResult, "checkpoints">` (`< 55` строк).
   - В публичной `simulateSandboxPortfolio(input)` вызывать `runCoreSimulation(input)` для основного `safeH`, а также собирать `point3y` (`horizonYears: 3`), `pointHorizon` (`safeH`) и `point5y` (`horizonYears: 5`) (переиспользуя основной расчёт, если `safeH === 3` или `safeH === 5`, чтобы делать максимум 2–3 микро-прогона суммарно за `< 2 мс`).
3. В `SandboxSummaryPanel.vue` во 2-й карточке KPI («Итоговый капитал (чистыми) — {{ sim.horizonYears }} л.»):
   - Если `sim.horizonYears !== 3`, показывать подстроку: `3 г.: {{ money(point3y.netFinalRub) }} ₽ ({{ point3y.nominalCagrNetPercent.toFixed(2) }} %{{ !point3y.iisExempt ? ', досрочно ИИС' : '' }})`.
   - Если `sim.horizonYears !== 5`, показывать подстроку: `5 лет: {{ money(point5y.netFinalRub) }} ₽ ({{ point5y.nominalCagrNetPercent.toFixed(2) }} %{{ !point5y.iisExempt ? ', досрочно ИИС' : '' }})`.
   - Если `sim.horizonYears === 5` (дефолт!), главное крупное число карточки — это **5-летний капитал**, а под ним выводятся чистая прибыль за 5 лет и справочная строка `3 г.: … ₽ (досрочно ИИС)`.

---

### 2. Режим `target_roll` («Ролловер в облигации») и живая связка `OBLG` / `SBGB`

1. В `src/shared/sandbox-tax-ledger.ts` (`processAnnualReinvest`):
   - Передавать `kindByRow: SandboxInstrumentKind[]` из `flows.map(f => f.kind)`.
   - Для каждого события `ev` при `reinvestMode !== "none"` и `dt = horizonYears - ev.tYears > 0`:
     - если `reinvestMode === "fdm_curve"` → ставка `fwd = forwardAverage(spotKey, termKey, halfLife, ev.tYears, horizonYears)`;
     - если `reinvestMode === "target_roll"`:
       - для `kind === "ofz"`: `fwd = Math.max(0, forwardRateAt(spotKey, termKey, halfLife, ev.tYears) + OFZ_TARGET_SPREAD)`;
       - для `kind === "corp_bond"`: `fwd = Math.max(0, forwardRateAt(spotKey, termKey, halfLife, ev.tYears) + CORP_TARGET_SPREAD - CORP_CREDIT_DRAG)` (где `CORP_CREDIT_DRAG = DEFAULT_MU_INPUTS.corpPdAnnual * DEFAULT_MU_INPUTS.lgd = 0.003`);
       - для остальных классов (`replacement_bond`, `equity`): `fwd = forwardAverage(spotKey, termKey, halfLife, ev.tYears, horizonYears)`.
2. В `src/shared/sandbox-instrument-flows.ts` (`computeInstrumentFlows` / `buildNonBondFlows`):
   - Передавать `reinvestMode: SandboxReinvestMode` в `computeInstrumentFlows`.
   - Для `spec.kind === "fund_other"`:
     - если `spec.assetClass === "ofz_pd_ladder"`, брать валовую ставку из `effectiveOfzLadderMu(DEFAULT_MU_INPUTS.ytmOfzLadder, horizonYears, curve, { mode: reinvestMode, yieldShiftPp: 0 }) - spec.terPercent / 100`;
     - если `spec.assetClass === "corporate_bonds"`, брать `effectiveCorporateMu(DEFAULT_MU_INPUTS.ytmCorpAa, CORP_CREDIT_DRAG, horizonYears, curve, { mode: reinvestMode, yieldShiftPp: 0 }) - spec.terPercent / 100`.

---

### 3. Перенос распределения и параметров из «Советника» (`syncFromAdvisor`)

В `src/app/sandbox-store.ts` добавить чистый маппер `buildRowsFromAllocation(allocation: Allocation, capitalRub: number, iisRub: number): SandboxDraftRow[]` и экшен стора `syncFromAdvisor(...)`:

1. **Маппинг классов `Allocation` в эталонные тикеры (пропускать классы с долей `<= 0`):**
   - `money_market` (`w %`) → `LQDT` (`w %`);
   - `ofz_pd_ladder` (`w %`) → `SU26242RMFS6` (`w / 2 %`) + `SU26239RMFS2` (`w - w / 2 %`);
   - `corporate_bonds` (`w %`) → `OBLG` (`w %`);
   - `replacement_bonds` (`w %`) → `RU000A105SG2` (`w %`, Газпром Капитал ЗО30-1-Д);
   - `index_equities` (`w %`) → `SBMX` (`w %`);
   - `bank_deposits` (`w %`) → если `> 0`, перекладывать в `LQDT` на контур `bs` (так как в Конструкторе биржевые тикеры, а ФДМ на БС — ближайший биржевой эквивалент кэш-рукава);
   - `gold` (`w %`) → если в портфеле есть доля `БС` (`bsSharePct = capitalRub > 0 ? Math.max(0, (capitalRub - iisRub) / capitalRub) * 100 : 0` и `bsSharePct >= w`), назначать `GLDRUB_TOM` на `bs` (`TER = 0 %`, льгота п. 17.1 ст. 217 НК РФ > 3 лет!); иначе — `GOLD` на `iis3`.
2. **Учёт пропорции `ИИС-3 / БС` из «Советника»:**
   - Если `iisRub < capitalRub` (`bsBudgetPct = ((capitalRub - iisRub) / capitalRub) * 100 > 0.5`), заполнять квоту `bs` сначала `GLDRUB_TOM` / `bank_deposits`, а оставшийся `bsBudgetPct` отщеплять или переключать на `bs` у строк с наименьшим налоговым драгом на БС (`LQDT` / `OBLG` — БПИФы без купонов с правом на ЛДВ после 3 лет!), чтобы соотношение сумм `ИИС-3` и `БС` в Конструкторе соответствовало `iisRub` из «Советника»! (Если одна бумага, например `LQDT 30%`, пересекает границу `iis3`/`bs`, так как `secid` уникален в корзине, ставить ей тот контур, куда попадает большая часть её доли, либо не дублировать `secid`.)
3. **Параметры, переносимые `syncFromAdvisor`:**
   - `capitalRub: inputs.capitalRub`;
   - `horizonYears: Math.max(5, Math.round(inputs.horizonYears))` (чтобы точка `5 лет` была открыта сразу, а если в «Советнике» задано `H > 5`, например `7` лет — брать `7`, при этом точка `5 лет` видна в подписи KPI);
   - `iisOpenYear`: текущий год открытия ИИС-3 из «Советника»;
   - `reinvestMode`: текущий `reinvestMode` из «Советника» (`fdm_curve | target_roll | none`);
   - `customKeyRatePercent`: текущая КС из «Советника» (`inputs.keyRatePercent`);
   - `macroPreset`: переключить на `"ppp_parity"`? **Нет:** оставить текущий выбранный владельцем пресет в Конструкторе (дефолт `"hist_10y"` — 10-летняя динамика рубля и золота, как просил владелец), чтобы в `SandboxMacroBar` пользователь сам видел и мог в 1 клик переключить `История 10 лет ЦБ ↔ Макро-паритет (§6.1)`!

---

## 🧪 Проверочные кейсы (TDD)

1. `src/shared/__tests__/sandbox-sim.test.ts`:
   - `simulateSandboxPortfolio` возвращает `checkpoints.point3y`, `checkpoints.pointHorizon`, `checkpoints.point5y`; на ИИС-3 (`openYear = 2026`) `point3y.iisExempt === false`, `point5y.iisExempt === true`, `point5y.netFinalRub > point3y.netFinalRub`.
   - Режим `reinvestMode: "target_roll"` для корзины с `SU26242` и `OBLG` даёт строго больший `netFinalRub` на `H = 5`, чем `fdm_curve`, а `fdm_curve` — строго больший, чем `none` (строгая монотонность `target_roll > fdm_curve > none`).
2. `src/app/__tests__/sandbox-store.test.ts`:
   - `defaultSandboxState().horizonYears === 5`;
   - `PLAN_V24_SANDBOX_ROWS` содержит `RU000A105SG2` (`5 %`) и суммируется ровно в `100 %`;
   - `syncFromAdvisor` на распределении `30 / 30 / 30 / 5 / 5` (`capitalRub = 27_000_000`, `reinvestMode = "target_roll"`, `keyRatePercent = 14`) выставляет `horizonYears = 5`, `reinvestMode = "target_roll"`, `customKeyRatePercent = 14` и создаёт корзину тикеров с суммой весов `100 %`.

---

## ✅ Критерии приёмки (DoD)

1. `npm run typecheck`, `npm run typecheck:node`, `npm test`, `npm run build` — `0` ошибок.
2. Все затронутые файлы строго `< 300` строк, все функции `< 80` строк.
3. `as any` / `@ts-ignore` / `v-html` / `innerHTML` / `alert(` / `onXxx`-пропы в `.vue` = `0`.
