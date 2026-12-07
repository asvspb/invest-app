<!-- ЧЕРНОВИК НА РЕВЬЮ (архитектор, 04.12.2026). Не утверждено владельцем. -->

# ТЗ (TD-30) — Asset location ИИС-3 в налоговом слое «Советника»

> Формат — по `docs/ai/example-spec.md`; DoD — из `AGENTS.md` §9 (копируется целиком).
> Решение владельца 04.12.2026: бо́льшая часть капитала на ИИС-3 до ≈2031 (сумма — env `PROFILE_IIS_RUB`, вне git), купоны реинвестируются
> внутри счёта; НДФЛ внутри ИИС-3 не удерживается (льгота по прибыли ≤ 30 млн ₽ при
> закрытии после 5 лет). Приложение этого не видит: `calcAdvisorTax` облагает весь
> капитал по шкале 363-ФЗ.

---

## 🏗 Архитектурный разбор & Blast radius

**Проблема.** `src/shared/advisor-tax.ts:80-126` — `calcAdvisorTax` применяет
прогрессивную шкалу ко **всему** `capitalRub`. Позиция «на ИИС-3» внутри счёта не
выделяется, экономия ИИС не видна и не проверяема.

**Blast radius (все потребители `AdvisorTaxResult` / `calcAdvisorTax` проверены grep):**

| Файл | Роль | Изменение |
|---|---|---|
| `src/shared/advisor-types.ts` (153 стр.) | контракт `AdvisorTaxResult`, `AdvisorInputs` | аддитивные опциональные поля |
| `src/shared/advisor-tax.ts` (176 стр.) | чистая функция расчёта | опциональный 5-й параметр |
| `src/app/components/useAdvisor.ts` (281 стр.) | computed `tax`, инпуты | + ref `iisRub`, + поле в `inputs` (≈ +6 строк, лимит 300 — впритык, **не выходить**) |
| `src/app/components/AdvisorCalculator.vue` (221 стр.) | форма + рендер | + инпут «На ИИС-3», + блок разбивки |
| `src/app/components/AdvisorTax.vue` (41 стр.) | витрина налога | + секция «БС vs ИИС-3» |
| `src/shared/advisor-report.ts` (102 стр.) | канонический отчёт §10 | + 2 строки |
| `src/shared/__tests__/advisor.test.ts` (238 стр.) | числовые кейсы | + кейсы разбивки + регрессия 4-арг вызова |

**НЕ трогаем:** `AdvisorSummary.vue` (кроме части B), `advisor-portfolio.ts`,
`advisor-yield.ts`, `advisor-stress.ts`, `useAdvisorGates.ts` (свой профиль гейтов),
весь `portfolio-*` движок (вкладка «Портфель»), `server/*`, DOM-ID существующих полей.

**Сущностей в задаче: 7 → > 4.** По правилу §1 workflow это отдельный план — им и является
настоящий документ. Деление на части A/B — внутри; часть B самостоятельна и отсекаема.

### Ключевые архитектурные решения

1. **Сигнатура.** `calcAdvisorTax(allocation, capitalRub, maxKeyRateOfYearPercent, mu)` —
   **не меняется** (TD-28, коммиты c014fc0/efca398). Добавляется **опциональный** 5-й
   параметр `iisRub = 0`. Все существующие 4-арг вызовы (включая тесты) работают как раньше.
2. **Где живёт доля ИИС.** В инпутах «Советника»: новое **опциональное** поле
   `AdvisorInputs.iisRub?: number` (₽, 0 ≤ iisRub ≤ capitalRub). Дефолт в `DEFAULTS` —
   `iis` из env `PROFILE_IIS_RUB` (реальность владельца; дефолт кода — нейтральный фолбэк 0). Валидация клампится, не выкидывает инпут в null.
3. **Модель разбивки.** Аллокация одинакова на обеих частях (доля класса × iisRub —
   часть класса на ИИС). Это **[модель]** — фиксируем в `NDFL_2027_CHANGES_RU`-стиле
   подсказки, не прячем.
4. **Налоги.** ИИС-часть: доход считается, налог = 0. БС-часть: существующая логика
   (льгота вкладов — только от БС-дохода вкладов; прогрессивная шкала 363-ФЗ — к
   совокупной базе БС). Страховочная линия: если инпутов нет — `tax` = null, как сейчас.
5. **Проверяемость экономии.** Два расчёта в одной функции: фактический (с iisRub) и
   гипотетический «весь капитал на обычном счёте» (iisRub = 0, та же аллокация).
   Экономия = разность. Оба числа выводятся наружу — владелец может проверить арифметику.
6. **Прогрессивная шкала по совокупной базе БС** — база БС одна (доходы всех классов БС
   минус льгота вкладов БС), шкала применяется к ней целиком. Не по классам.

---

## 📋 Детальное ТЗ

### Часть A (основная) — налоговый слой

#### `src/shared/advisor-types.ts`

1. В `AdvisorTaxResult` добавить **опциональные** поля (без них старые потребители не ломаются):
   - `iisRub?: number` — сумма на ИИС-3, ₽;
   - `bsRub?: number` — capitalRub − iisRub, ₽;
   - `iisGrossIncomeRub?: number` — брутто-доход ИИС-части (налог 0);
   - `bsGrossIncomeRub?: number` — брутто-доход БС-части;
   - `taxIfAllOnRegularRub?: number` — НДФЛ гипотезы «весь капитал на БС»;
   - `taxSavedRub?: number` — taxIfAllOnRegularRub − taxAmountRub (экономия ИИС).
2. В `AdvisorInputs` добавить опциональное `iisRub?: number` с docstring: «Сумма капитала
   на ИИС-3, ₽; аллокация считается одинаковой на обеих частях [модель]».

#### `src/shared/advisor-tax.ts`

Псевдокод `calcAdvisorTax` (существующий код не переписывать — обернуть/расширить):

```
function calcAdvisorTax(allocation, capitalRub, maxKeyRate, mu, iisRub = 0):
  iisRub = clamp(iisRub, 0, capitalRub)          // named const clamping, no throw
  bsRub = capitalRub - iisRub

  // 1. Доход по классам: как сейчас, но с накоплением iis/bs частей
  for id in ASSET_ORDER:
    assetIncome = capitalRub * share * muGross            // как сейчас
    iisShareOfIncome = iisRub / capitalRub                // [модель]: одна аллокация
    grossIncome += assetIncome
    iisGrossIncome += assetIncome * iisShareOfIncome
  bsGrossIncome = grossIncome - iisGrossIncome

  // 2. Льгота вкладов — от БС-части вкладов:
  depositIncomeBS = (bsRub * depositShare) * mu.bank_deposits.muGross
  taxableDepositIncome = max(0, depositIncomeBS - exemption)   // exemption без изменений
  taxableBase = bsGrossIncome - depositIncomeBS + taxableDepositIncome
  taxAmount = applyProgressiveTax2027(taxableBase)

  // 3. Гипотеза «весь капитал на БС» — переиспользовать ту же арифметику с iisRub=0
  taxIfAllOnRegular = <та же формула при iisRub=0>
  taxSaved = taxIfAllOnRegular - taxAmount

  // restunches: grossIncomeRub, taxableBaseRub, taxAmountRub, netIncomeRub,
  // netYieldPercent, effectiveRatePercent — семантика НЕ меняется
  // (netIncome = grossIncome - taxAmount от ВСЕГО капитала, доход ИИС включён)
  return { ...поля как сейчас, iisRub, bsRub, round(iisGrossIncome),
           round(bsGrossIncome), round(taxIfAllOnRegular), round(taxSaved) }
```

Замечания:
- При `iisRub = 0` результат обязан **побитово** совпадать с текущим (поля старого
  контракта) — это и есть обратная совместимость; проверить тестом-регрессией.
- `effectiveRatePercent` — по-прежнему taxAmount/taxableBase (теперь база БС);
  `netYieldPercent` — по-прежнему net/capitalRub на весь капитал. Смысловое изменение
  (налог теперь только с БС) — **ожидаемое**, отражено в новых тестах.
- Именованные константы не дублировать: `DEPOSIT_EXEMPTION_BASE_RUB` и т.п. уже есть.

#### `src/app/components/useAdvisor.ts`

1. Источник `iis` — env `PROFILE_IIS_RUB` через GET /api/profile (после задачи приватности; исторически предлагалось `DEFAULTS += iis: 20_000_000`). Лимит файла 281 → ~287 строк, **не превысить 300**:
   изменений минимум — один ref, одно чтение в `inputs`, один аргумент в вызов `tax`.
2. `const iisRaw = ref(formatNumber(DEFAULTS.iis));` — по образцу `cushionRaw`.
3. В `inputs` computed: `iisRub: Math.max(0, parseFormattedNumber(iisRaw.value))`
   (кламп сверху — в `calcAdvisorTax`, здесь только ≥ 0).
4. В computed `tax`: передать пятым аргументом `inputs.value.iisRub`.
5. Вернуть `iisRaw` из композабла.

#### `src/app/components/AdvisorCalculator.vue`

1. Форма: рядом с «Внешняя подушка» блок:
   `<label for="adv-iis">На ИИС-3 (₽)</label>` + text-input `inputmode="numeric"`,
   паттерн `cushionRaw` (`:value="iisRaw" @change="iisRaw = onMoney($event)"`).
   DOM-ID контракт: **новый** id `adv-iis`, существующие id не трогаются.
2. Деструктурировать `iisRaw` из `useAdvisor()` (строка импорта/деструкта — 1 строка).

#### `src/app/components/AdvisorTax.vue`

Секция после «НДФЛ к уплате», только при наличии новых полей (`v-if="props.tax.iisRub !== undefined"`):

```
Разбивка по местам учёта:
- На ИИС-3: {iisRub} ₽ — доход {iisGrossIncomeRub} ₽, НДФЛ 0 ₽ (льгота ≤ 30 млн при
  закрытии после 5 лет, реинвест внутри счёта)
- На обычном счёте: {bsRub} ₽ — доход {bsGrossIncomeRub} ₽
- НДФЛ, если бы весь капитал был на обычном счёте: {taxIfAllOnRegularRub} ₽
- Экономия ИИС-3 за год: {taxSavedRub} ₽  (класс tax-highlight)
```

Формат чисел — существующий хелпер `rub()`. Никакого `innerHTML` — только интерполяция.

#### `src/shared/advisor-report.ts`

Блок 4 «НАЛОГОВЫЙ СЛОЙ» — добавить 2 строки (только если поля определены):

```
- Места учёта: ИИС-3 {rub(iisRub)} (доход {rub}, НДФЛ 0), обычный счёт {rub(bsRub)} (доход {rub})
- Экономия ИИС-3: {rub(taxSavedRub)} ₽/год (гипотеза «всё на БС»: {rub(taxIfAllOnRegularRub)})
```

### Часть B (отсекаема) — строка внешнего резерва в сводке

Решение простое → включаем. `AdvisorSummary.vue`: опциональный prop
`externalCushionRub?: number`; одна строка
`Внешний резерв (вне советника): {rub} ₽` + опциональная подпись из env `PROFILE_CUSHION_NOTE` (состав резерва в git не хранится)
(показывается, когда prop передан). `AdvisorCalculator.vue` передаёт
`:external-cushion-rub="inputs?.externalCushionRub"`. **Только отображение**, никаких
расчётов; формат/состав лестницы — захардкоженный текст-подпись по решению владельца
04.12.2026 (изменится — правится строка).

### Edge-кейсы

- `iisRub > capitalRub` → кламп к `capitalRub` (БС = 0, налог = 0, экономия = полная гипотеза).
- `iisRub = 0` → результат идентичен текущему (регресс-тест обязателен).
- `capitalRub = 0` валидируется инпутами (`inputs = null`) — в `calcAdvisorTax` недостижимо.
- Пустой/мусорный ввод `adv-iis` → `parseFormattedNumber` даёт 0 (как у `cushionRaw`) —
  `tax` не падает.
- `depositShare = 0` на БС: льгота выводится в 0 вкладов, база = bsGrossIncome (как сейчас).
- Отчёт/витрина при `tax.iisRub === undefined` (старые кейсы, гейты) — секции скрыты,
  ничего не ломается.

### DoD (из AGENTS.md §9 — целиком)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (302 + новые кейсы TD-30); при правке `src/shared/*`
      добавлены кейсы с конкретными числами (ниже)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `npm run dev` поднимает `:5173` и `:7777`; `GET /` = 200, `/api/*` отвечают
- [ ] все 4 калькулятора пересчитывают; модалка «Показать вычисление» открывается
- [ ] в `index.html` нет новых id (инпут ИИС — внутри Vue-компонента `AdvisorCalculator.vue`);
      `adv-iis` живёт в SFC и не читается из JS вне компонента
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секретов нет; `/api` не затронут
- [ ] для правок расчётной логики — ручные кейсы «входные числа → ожидаемые суммы» (ниже)
- [ ] диф минимален: переиспользованы `formatNumber`, `rub()`, `onMoney`, паттерн `cushionRaw`;
      ничего лишнего не написано (§6.7)
- [ ] `shortcut:`-маркеров в диффе нет (упрощение «одна аллокация на обеих частях» — не
      shortcut, а задокументированная модель; пометка [модель] в UI и отчёте)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков

## 🧪 Проверочные кейсы (тесты + ручные)

Модель: `mu` = default (H=4, π=6 %, КС=14 %), ОФЗ-лестница μGross = 15,605 %
(как в существующих тестах `advisor.test.ts`).

| # | Вход | Ожидание |
|---|---|---|
| 1 | Регрессия: `ofzOnly`, 50 млн (синтетика ниже — условные тест-кейсы, не конфигурация владельца), `maxKeyRate=16`, БЕЗ 5-го аргумента | все старые числа без изменений: база 7 802 500, НДФЛ 1 206 450, eff 15.46, netYield 13.19 |
| 2 | `ofzOnly`, 50 млн, `iisRub=0` | результат побитово равен кейсу 1, `bsRub=50_000_000`, `taxSavedRub=0` |
| 3 | `ofzOnly`, 50 млн, `iisRub=20_000_000` | БС = 30 млн: база = 30 млн × 15,605 % = **4 681 500**; НДФЛ БС = 312 000 (13 % × 2,4 млн) + 342 225 (15 % × 2 281 500) = **654 225**; `iisGrossIncomeRub` = **3 121 000**; `bsGrossIncomeRub` = **4 681 500**; `taxIfAllOnRegularRub` = 1 206 450; `taxSavedRub` = **552 225**; `netIncomeRub` = 7 802 500 − 654 225 = **7 148 275** |
| 4 | `depositsOnly`, 25 млн, `iisRub=10_000_000` | БС вкладов = 15 млн × 11,31 % = 1 696 500 < льготы 160 000? НЕТ: льгота 160 000 < 1 696 500 → база = 1 536 500; `taxableBaseRub` = 1 536 500; НДФЛ = 13 % × 1 536 500 = **199 745**. Проверить также, что льгота считалась только от БС-части |
| 5 | `iisRub > capitalRub` (например 60 млн при 50 млн) | кламп к 50 млн: налог 0, `bsRub=0`, `taxSavedRub` = полная гипотеза 1 206 450 |
| 6 | Ручной smoke UI | «Советник», тест-кейс [условный: капитал 20 млн / ИИС 20 млн — синтетика, не конфигурация владельца]: в «Налоги (§10)» НДФЛ = 0 ₽, экономия = полный гипотетический НДФЛ; смена `adv-iis` на 0 → НДФЛ = гипотеза, экономия = 0; отчёт (кнопка «Копировать») содержит строки разбивки |

Числа кейса 3 кодер обязан воспроизвести в `advisor.test.ts` (describe
`"TD-30: разбивка БС vs ИИС-3"`), не подгоняя код под кейс (§ AGENTS.md «тест → код»).

## 🛡 Граничные случаи & Защита архитектуры

- Чистая функция: `calcAdvisorTax` по-прежнему не трогает DOM, число→объект.
- Клампинг вместо throw — инпут-ошибки не роняют экран (в отличие от валидации форм).
- Интерполяция Vue, не `innerHTML`; новых fetch/зависимостей нет.
- Файлы < 300 строк: до правки useAdvisor.ts = 281 — кодер обязан после правки проверить
  `wc -l` на всех 7 файлах.
- Отчёт и UI помечают разбивку как [модель] (одна аллокация на двух счетах) — не
  выдавать за факт.

## Non-goals (явно вне задачи)

- Портфельный движок (`portfolio-nav`, `portfolio-lots`, вкладка «Портфель») — не трогать.
- Ввода нескольких счетов/разных аллокаций на ИИС и БС — нет (модель одной аллокации).
- Возврат взноса ИИС (`iis3ContributionReturn`), дедлайн, 5-летний срок — не меняются.
- Прогрессия «зарплата + пассив» (агрегация с трудовым доходом) — уже задокументирована
  в `NDFL_2027_CHANGES_RU`, здесь не моделируется.
- Налог при закрытии ИИС-3 (модель льготы ≤ 30 млн) — не считается, только подпись.
- `AdvisorSummary.vue` вне части B, гейты G1–G8 — не затрагиваются.
- Server-side (`/api/*`) — не затронут вовсе.

## Оценка объёма

~150–200 строк диффа суммарно по 7 файлам (наибольший вклад — `advisor-tax.ts` ≈ +35,
тесты ≈ +60, UI ≈ +40). Риск-фокус ревью: побитовая идентичность 4-арг вызова (кейс 1–2),
лимит строк `useAdvisor.ts`, клампинг iisRub.
