# ТЗ — Vue 3, этап 2: банковский калькулятор (bank)

> Роль: Architect. Дата: 02.12.2026.
> Предусловия: этап 1 (Vue в сборке) — `e8fddf3`; TD-4/TD-2 закрыты.
> Исполнитель: Coder. Начинаем порядок плана: **bank → retail → currency → metals**.

---

## 🏗 Границы и принцип атомарности

Один коммит переключает банк целиком: форма, результат, модалка и кнопки переходят
в компонент; старый DOM-модуль и его разметка удаляются в том же диффе. Состояния
«форма есть и в HTML, и в Vue» не бывает — это и есть главный риск этапа.

Что **не меняется**: `src/shared/tax.ts`, `format.ts`, сервер, остальные калькуляторы
(retail/currency/metals остаются vanilla до своих этапов).

Новый слой бизнес-логики: расчёт вклада сейчас живёт внутри DOM-модуля `bank.ts` —
он переезжает в `src/shared/deposit.ts` как чистая функция (AGENTS.md §6.2) и получает
тесты (TD-4: без теста расчётную логику не добавляем).

---

## 📋 Детальное ТЗ

### 1. `src/shared/deposit.ts` — чистая функция

```ts
export interface DepositParams {
  initialAmount: number;
  months: number;
  annualPercent: number;
  monthlyDeposit: number;
  reinvest: boolean;
  cbrRate: number;
  noTax: boolean;        // эксроу или низкая ставка — налог не берём
}

export interface DepositMonth {
  month: number;
  profit: number;
  reinvested: boolean;   // true, если прибыль ушла в тело
  deposit: number;
  endBalance: number;
}

export interface DepositResult {
  totalProfit: number;
  monthlyProfit: number;
  yearlyProfit: number;
  initialAmount: number;
  totalDeposits: number;
  totalDeposit: number;      // initial + deposits + profit (до налога)
  tax: TaxResult;
  finalAmount: number;       // на руках после налога
  months: DepositMonth[];    // только при showDetails
}
```

Правила — точный перенос цикла из `bank.ts:105-151` **без изменения чисел**:
- проценты начисляются на текущее тело (`totalAmount`), `monthProfit = totalAmount × annualPercent / 1200`;
- при `reinvest` прибыль добавляется к телу, иначе остаётся «на руках» (тело не растёт);
- `monthlyDeposit` прибавляется к телу каждый месяц и копит `totalDeposits`;
- `profitByYear` — сумма прибыли по календарным 12-месячным интервалам;
- налог: `noTax` → нули; иначе `calculateTax(profitByYear, maxBalance, cbrRate)` (как сейчас);
- `finalAmount = initialAmount + totalDeposits + totalProfit − tax.taxAmount`;
- детали месяцев собираются только если `showDetails` (новое поле параметра) — форматирование
  в компоненте, не в `shared`.

### 2. `src/shared/__tests__/deposit.test.ts`

Обязательные кейсы (числа — эталон, расхождение = находка, не подгонять):
1. 1 000 000 ₽, 12 мес, 16 %, **без реинвеста**, ставка 14 → прибыль **160 000 ₽**
   (это же число проверялось в TD-2); налог 2 600 ₽ (лимит 140 000, база 20 000 × 13 %);
   на руках **1 157 400 ₽**.
2. 1 000 000 ₽, 12 мес, 16 %, **с реинвестом** → прибыль **172 270,80 ₽**; налог
   **4 195,20 ₽**; на руках **1 168 075,59 ₽**.
3. 100 000 ₽, 12 мес, 12 %, реинвест → прибыль **12 682,50 ₽**; налог 0 (ниже лимита 140 000).
4. Пополнения: 100 000 ₽, 12 мес, 12 %, без реинвеста, пополнение 10 000 ₽/мес →
   `totalDeposits = 120 000`, прибыль **18 600 ₽**, итого на руках **238 600 ₽**.
5. `noTax = true` → налог 0 при любой прибыли.
6. `months.length === 12` при `showDetails`, `0` без него.

### 3. `src/app/components/BankCalculator.vue`

- `<script setup lang="ts">`; состояние — `ref`/`computed`, никакого чтения DOM по id.
- Поля: сумма, период (мес), годовой %, ключевая ставка, пополнение, чекбоксы
  `reinvest`, `bank-escrow`, `bank-low-rate`, `show-how`.
- Кнопки: «Рассчитать» (валидация inline — сообщение в блоке результата, `alert` запрещён),
  «Очистить» (дефолты как в `clearBankForm`: 0 / 12 / 10 / **21** / 0 — дефолт 21
  сохраняем как есть, его устаревание — отдельная задача), «↻» рядом с ключевой ставкой.
- «↻»: локальный `loading`, вызов `fetchCbrRateValue()` из `src/cbr.ts`, запись числа в
  ref; ошибка — `console.error` с контекстом, поле не портится.
- Результат — те же строки и порядок, что в текущем HTML (прибыль, месяц, год, депозит,
  начальный вклад, пополнения, проценты, лимит, облагаемая, налог, ИТОГО на руках).
- Модалка «Показать вычисление» — свой блок внутри компонента (`v-if="showHow"` +
  флаг открытия), закрытие по крестику и клику по фону (`@click.self`).
  Классы `.modal`, `.modal-content`, `.close`, `.result-divider`, `.profit-positive`
  и т.д. переиспользовать, чтобы CSS не менялся. Глобальный `window.onclick` из
  старой модалки не переносить.
- Формат ввода сумм — существующий `formatInputNumber` (`@input` с `event.target`),
  разбор — `parseFormattedNumber`. Новых форматтеров не заводить.

### 4. Точка монтирования

1. `index.html`: секция банка целиком заменяется на
   ```html
   <section class="tab-panel active" data-tab="bank">
       <div id="bank-root"></div>
   </section>
   ```
   Обёртка `.tab-panel[data-tab="bank"]` обязательна — на ней работает `initTabs()`.
2. Глобальная модалка `#calculationModal` (конец `<body>`) удаляется — она использовалась
   только банком.
3. `src/app/mount.ts`: добавить `mountBankCalculator()` — `createApp(BankCalculator).mount("#bank-root")`
   с явной ошибкой при отсутствии узла. `#vue-root` и `App.vue` из этапа 1 не трогать.
4. `src/main.ts`: вызов `mountBankCalculator()` в `bootstrap()` после `init()`.

### 5. Удаления (в том же коммите)

- `src/calculators/bank.ts` — удалить файл.
- `src/ui/actions.ts` — убрать `bank-calculate`/`bank-clear` и импорт банка.
- `src/init.ts` — убрать `amount`, `monthly-deposit` из `amountInputs`; `percent`,
  `cbr-rate` из `percentIds`.
- `src/cbr.ts` — `"cbr-rate"` убрать из `CBR_RATE_INPUTS` (остаётся `"adv-keyrate"`);
  вынести `fetchCbrRateValue(): Promise<number>` без DOM, `fetchCbrRate()` использует её.
- В репозитории не должно остаться `grep "bank-calculate\|bank-clear\|id=\"amount\"\|
  calculationModal"` в `src/` и `index.html`.

---

## ✅ Критерии готовности (ручные кейсы)

1. 1 000 000 / 12 / 16 %, реинвест **off**, ставка 14 → прибыль **160 000 ₽**,
   налог 2 600 ₽, ИТОГО **1 157 400 ₽**.
2. Тот же вход с реинвестом → прибыль **172 270,80 ₽**, налог 4 195,20 ₽,
   ИТОГО **1 168 075,59 ₽**.
3. Пополнение 10 000 ₽/мес за 12 мес → «Пополнения: 120 000 ₽».
4. Эксроу или низкая ставка → «Налог к уплате: 0 ₽».
5. «Показать вычисление» → модалка с 12 месяцами; крестик и клик по фону закрывают;
   повторный расчёт не плодит обработчики.
6. «Очистить» → нули, период 12, ставка 21, чекбоксы сняты, результат обнулён.
7. «↻» → 14,0 (или текущая ставка API), при недоступном API — сообщение в консоли,
   поле не портится.
8. Остальные вкладки (ретейл, валюта, металлы, советник) работают как раньше —
   регрессия по 7 кейсам TD-2.

## Definition of Done

- [ ] `npm test` — зелёные, включая новые тесты `deposit` (число тестов зафиксировать)
- [ ] `npm run typecheck`, `npm run typecheck:node` — exit 0
- [ ] `npm run build`; `npm start`; кейсы 1–8 в браузере, числа в ответе
- [ ] `docker build .` — успешно, `GET /` → 200
- [ ] `grep -rn "bank-calculate\|bank-clear\|calculationModal" src/ index.html` → 0
- [ ] `git diff --stat -- src/shared/tax.ts src/shared/format.ts server` → 0
- [ ] `BankCalculator.vue` < 300 строк; функция расчёта < 80 строк
- [ ] AGENTS.md §5: число тестов обновлено (37 → новое)

## ⚠️ Риски

- **Числа.** Перенос цикла 1:1 — единственная гарантия; кейсы 1–2 сверяются
  с текущим поведением до удаления `bank.ts`.
- **Двойное владение.** Если в HTML останется хоть один id банка, `init.ts` или тесты
  TD-2 начнут вести себя иначе — проверка `grep` в DoD обязательна.
- **Дефолт ставки 21** устарел (сейчас 14) — сохраняется сознательно; исправление
  отдельной задачей после этапа 2.
- **Модалка** была глобальной с `window.onclick`; при переносе в компонент убедиться,
  что клик по фону не закрывает чужие модалки и не вешает глобальный обработчик.

## Что не входит

- retail / currency / metals (следующие этапы), Pinia, общий App-роутинг.
- Изменение налоговых формул или дефолтов (кроме удаления мёртвых полей).
