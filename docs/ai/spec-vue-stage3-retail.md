# ТЗ — Vue 3, этап 3: ретейл-калькулятор

> Роль: Architect. Дата: 02.12.2026.
> Предусловия: этапы 1–2 (Vue, банк) — `e8fddf3`, `e5740d1`.
> Исполнитель: Coder. Следующий по плану: retail → currency → metals.

---

## 🏗 Границы

Один коммит: секция ретейла в HTML → `<div id="retail-root">`, компонент
`RetailCalculator.vue`, удаление `src/calculators/retail.ts`, записей `ACTIONS` и id
из `init.ts`. Плюс извлечение чистой функции метрик в `shared/` — сейчас она живёт
внутри DOM-модуля (как было с `bank.ts`), поэтому получает тесты по правилу TD-4.

**Не меняется:** `src/shared/retail-tax.ts` (8 тестов уже есть), `types.ts`, сервер,
currency/metals/advisor.

---

## 📋 Детальное ТЗ

### 1. `src/shared/retail-metrics.ts` — чистая функция

Точный перенос `calculateRetailMetrics` из `retail.ts:29–43`:

```ts
export function calculateRetailMetrics(
  revenue: number, cost: number, expenses: number, period: number,
): RetailMetrics
```

- `profit = revenue − cost − expenses`
- `invested = cost + expenses`
- `markup = cost > 0 ? profit / cost × 100 : 0`
- `margin = revenue > 0 ? profit / revenue × 100 : 0`
- `roi = invested > 0 ? profit / invested × 100 : 0`
- `yearlyYield = period > 0 ? roi × 12 / period : 0`

Тип `RetailMetrics` уже в `src/shared/types.ts` — не дублировать.

### 2. `src/shared/__tests__/retail-metrics.test.ts`

Эталонные кейсы (проверены вручную):
1. 1 000 000 / 500 000 / 150 000 / 12 → profit **350 000** (совпадает с кейсом TD-2),
   markup **70 %**, margin **35 %**, roi **53,846… %**, yearly **53,846… %**.
2. Те же числа, период 6 → yearly **107,692… %** (roi не меняется).
3. Убыток: 100 000 / 150 000 / 0 / 12 → profit **−50 000**, markup **−33,333… %**,
   margin **−50 %**, roi **−33,333… %**.
4. `cost = 0` → markup **0**; `revenue = 0` → margin **0**; `cost = expenses = 0` → roi **0**.
5. `period = 0` → yearlyYield **0** (защита от деления).

### 3. `src/app/components/RetailCalculator.vue`

- `<script setup lang="ts">`; `ref`: revenue, cost, expenses, period, regime, npdType.
- Дефолты: 0 / 0 / 0 / **1** / `osno` / `individual` — как `clearRetailForm`.
- **Поле «Кому продаёте» — `v-if="regime === 'npd'"`.** Старый код показывал его
  только после нажатия «Рассчитать» (переключал `hidden` внутри расчёта) — это
  дефект UX, а не контракт. Осознанное изменение: поле появляется сразу при выборе НПД.
- Кнопка «Рассчитать» сохраняется (расчёт не live): валидация inline в блоке результата,
  `alert` запрещён; порядок проверок и тексты ошибок — как в `retail.ts:58–77`.
- Расчёт: `calculateRetailMetrics(...)` + `calculateRetailTax(regime, revenue, cost, expenses, npdType)`.
- Результат — те же строки: прибыль, наценка, маржа, ROI, годовая доходность; детали
  (выручка/себестоимость/расходы); налог (база, ставка `effectiveRatePct`, сумма,
  `note`); «ИТОГО на руках» = `profit − taxAmount`.
- «Очистить» — дефолты и обнуление результата, `note` = «—».
- Формат ввода — существующий `formatInputNumber`; разбор — `parseFormattedNumber`.

### 4. Точка монтирования и удаления

1. `index.html`: секция целиком →
   ```html
   <section class="tab-panel" data-tab="retail">
       <div id="retail-root"></div>
   </section>
   ```
   Обёртка `.tab-panel[data-tab="retail"]` обязательна для `initTabs()`.
2. `src/app/mount.ts`: `mountRetailCalculator()` → `createApp(RetailCalculator).mount("#retail-root")`,
   явная ошибка при отсутствии узла.
3. `src/main.ts`: вызов после `mountBankCalculator()`.
4. Удалить: `src/calculators/retail.ts`; в `src/ui/actions.ts` — `retail-calculate`,
   `retail-clear` и импорт; в `src/init.ts` — `retail-revenue`, `retail-cost-price`,
   `retail-expenses` из `amountInputs`, `retail-period` из `defaults`.
5. P3 из этапа 2: удалить мёртвый селектор `#calculationDetails` из `modal.css`.

---

## ✅ Критерии готовности

1. 1 000 000 / 500 000 / 150 000 / 12, режим ОСНО → прибыль **350 000 ₽**,
   налог **45 500 ₽**, ИТОГО **304 500 ₽**.
2. Тот же вход, УСН «доходы» 6 % → налог **60 000 ₽** (база = выручка).
3. УСН «доходы−расходы», убыток (100 000 / 150 000 / 0) → налог **1 000 ₽**
   (минимальный 1 % от выручки), база 0.
4. НПД: физлицо → 4 %, юрлицо → 6 %; поле «Кому продаёте» появляется сразу
   при выборе НПД и скрывается при смене режима.
5. «Очистить» → 0 / 0 / 0 / 1, режим ОСНО, результат обнулён, note «—».
6. Валидация: пустая выручка/себестоимость/расходы/период → текст ошибки, результата нет.
7. Остальные вкладки: банк 160 000 ₽, валюта −6 061 ₽, металлы −5 600 ₽,
   советник «↻» 14 — регрессия.
8. Консоль — 0 ошибок; `grep "retail-calculate\|retail-clear\|retail-npd-client-wrap"` → 0.

## Definition of Done

- [ ] `npm test` — зелёные, включая новые `retail-metrics` (число зафиксировать)
- [ ] `npm run typecheck`, `npm run typecheck:node` — exit 0
- [ ] `npm run build`; `npm start`; кейсы 1–8, числа в ответе
- [ ] `docker build .` — ok, `GET /` → 200, `#retail-root` в `dist`
- [ ] `grep -rn "retail-calculate\|retail-clear\|retail-npd-client-wrap" src/ index.html` → 0
- [ ] `git diff --stat -- src/shared/retail-tax.ts src/shared/types.ts server` → 0
- [ ] `RetailCalculator.vue` < 300 строк; `calculateRetailMetrics` < 20 строк
- [ ] `modal.css: #calculationDetails` удалён
- [ ] AGENTS.md §5: число тестов обновлено; §3: `retail.ts` убран из `calculators/`

## ⚠️ Риски

- **`v-if` vs `hidden`**: показ поля НПД сразу — единственное намеренное изменение
  поведения; в отчёте отметить отдельно.
- **Числа метрик**: перенос 1:1, эталон К1 (350 000) совпадает с прежним прогоном TD-2.
- **`init.ts`**: после удаления id не должно остаться записей — `getInput` молча
  пропустит, поэтому проверка `grep` обязательна.
- **Налог**: `calculateRetailTax` не трогать; расхождение по налогу = находка.

## Что не входит

- currency / metals (следующие этапы), Pinia, общий App-роутинг.
- Изменение налоговых ставок и формул.
