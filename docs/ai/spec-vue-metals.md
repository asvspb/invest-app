# ТЗ — Vue 3: калькулятор драгметаллов (последний vanilla)

> Роль: Architect. Дата: 02.12.2026.
> Предусловия: этапы 1–4 — `e8fddf3`, `e5740d1`, `c72414d`, `4347212`.
> Исполнитель: Coder. После этого — этап 5 (чистка), отдельным ТЗ.

---

## 🏗 Границы

Последний калькулятор на vanilla. Логика расчёта уже в `shared/asset.ts` (9 тестов) —
новых чистых функций нет, тестовое число остаётся 58. В компонент переезжают только
состояние и две операции: загрузка цены ЦБ и расчёт круговой сделки.

**Не меняется:** `shared/asset.ts`, `shared/tax.ts`, `shared/format.ts`, сервер,
`/api/cbr-metals` (ответ `{ date, metals, stale }`).

---

## 📋 Детальное ТЗ

### 1. Структура (по образцу currency)

- `src/app/components/MetalsCalculator.vue` — только шаблон (форма + результат,
  блок «Отклонение от учётной цены ЦБ», НДС-подсказка).
- `src/app/components/useMetalsCalculator.ts` — состояние и методы.

**Сохранить дословно** (это проверенные решения, не «улучшать»):
- блок «Отклонение от учётной цены ЦБ»: заголовок, строки «Покупка выше учётной цены»,
  «Продажа ниже учётной цены», «Суммарное отклонение» — с `spreadBuy/spreadSell/totalSpread`
  и маржами;
- НДС-подсказку под полями цен: «НДС: для серебра, платины и палладия цена покупки у банка
  обычно включает НДС 20%, а цена выкупа — нет (разрыв ≈17% помимо спреда). По золоту НДС
  при продаже слитков отменён — уточните у банка.» — статичный текст, без логики.

### 2. Состояние

`ref`: `metal` (`"Au"`), `amount` (`"0"`), `buyPrice` (`"0"`), `sellPrice` (`"0"`),
`holdPeriod` (`"365"`), `hasDocs` (`true`), `cbrPrice` (`number | null`), `cbrHint` (`""`),
`cbrLoading`, `result` (`AssetRoundTripResult | null`).

- `refreshCbrMetals()`: `/api/cbr-metals` (без `refresh`, как сейчас), берёт
  `data.metals[metal.value]`; `buyPrice = sellPrice = formatRate(price)`;
  `cbrHint = "<цена> ₽/г · на <date>"` + ` · устаревший кэш` при `stale`;
  ошибка — `console.error` + `cbrHint = "нет данных"`.
- **Защита от гонки (обязательно)**: `const requestedMetal = metal.value` до `await`;
  после ответа и в `catch` — `if (metal.value !== requestedMetal) return;`
  (класс дефекта из currency; здесь ответ по Au не должен лечь в Ag).
- `watch(metal)`: очистить `buyPrice`, `sellPrice`, `cbrHint`, `result`
  (цена одного металла не должна применяться к другому). Значение `cbrPrice`
  тоже сбросить в `null`.
- `calculate()`: валидация как в `metals.ts` (сумма > 0, обе цены > 0, период > 0;
  тексты «Введите корректную сумму/цену покупки/цену продажи/период владения»);
  `calculateAssetRoundTrip({ amount, buyPrice, sellPrice, refPrice: cbrPrice ?? 0, holdPeriod,
  hasPurchaseDocs: hasDocs })`; рендер тех же строк: куплено грамм, получено ₽,
  доходность за период/годовая, спреды и маржи, период владения, льгота ≥3 лет,
  вычет, облагаемый доход, налог, ИТОГО на руках.
- `clear()`: `0 / 0 / 0 / 365`, docs = true, результат сброшен; **металл не сбрасывать**
  (как `clearMetalForm`).

### 3. Точка монтирования и удаления

1. `index.html`: секция целиком →
   ```html
   <section class="tab-panel" data-tab="metals">
       <div id="metals-root"></div>
   </section>
   ```
2. `src/app/mount.ts`: `mountMetalsCalculator()` с явной ошибкой; `src/main.ts` — вызов
   после `mountCurrencyCalculator()`.
3. `src/ui/actions.ts`: убрать `metal-fetch-btn`, `metal-calculate`, `metal-clear` и импорт.
4. `src/init.ts`: убрать `metal-amount` из `amountInputs`; `metal-buy-price`,
   `metal-sell-price` из `percentIds` (вместе с ветвлением `isMetalPrice`);
   `metal-hold-period` из `defaults`.
5. `src/calculators/metals.ts` — удалить. После этого каталог `src/calculators/` пуст —
   удалить его и убрать упоминания.

---

## ✅ Критерии готовности

1. Au, 100 000 ₽, 12 500 / 11 800, 365 дней → 8,00 г, 94 400 ₽, **−5 600 ₽**.
2. Ag, 100 000 ₽, 130 / 95, 365 дней → ≈769,23 г, ≈73 076,92 ₽, **≈−26 923 ₽**.
3. «↻» Au → цена ЦБ и дата; «↻» Ag → цена серебра (не золота).
4. **Смена металла после «↻»**: цены покупки/продажи пусты, подсказка пуста,
   результат скрыт.
5. Удержание ≥3 лет (1095 дней) → «Льгота: Да (≥3 лет)», налог 0.
6. «Очистить» → 0 / 0 / 0 / 365, docs отмечен, металл прежний.
7. НДС-подсказка и заголовок «Отклонение от учётной цены ЦБ» на месте, текст дословно.
8. Регрессия: банк 160 000 ₽, ретейл 350 000 ₽, валюта −6 061 ₽, советник 14;
   консоль 0 ошибок.

## Definition of Done

- [ ] `npm test` — 58/58 без изменений
- [ ] `npm run typecheck`, `npm run typecheck:node` — exit 0
- [ ] `npm run build`; `npm start`; кейсы 1–8, числа в ответе
- [ ] `docker build .` — ok, `GET /` → 200, `#metals-root` в `dist`
- [ ] `grep -rn "metal-calculate\|metal-clear\|metal-fetch-btn" src/ index.html` → 0
- [ ] `src/calculators/` отсутствует; `grep -rn "calculators/" src/ main.ts vite.config.ts` → 0
      (кроме исторических комментариев — их поправить)
- [ ] `git diff --stat -- src/shared server` → 0
- [ ] `MetalsCalculator.vue` и `useMetalsCalculator.ts` < 300 строк
- [ ] AGENTS.md §3: строка `calculators/` удалена; §4 — фраза про «оставшийся DOM-калькулятор»
      убрана; §6.1 — крупнейшие модули обновлены

## ⚠️ Риски

- **Гонка по металлу** — тот же класс, что в currency; кейс 4 обязателен.
- **`vite.config.ts`** содержит alias `@calc` — после удаления каталога он станет мёртвым;
  убрать alias и проверить, что сборка не ссылается на него.
- **`tsconfig.json`** содержит path `@calc/*` — убрать синхронно.
- **Цены < 50 ₽** (серебро может быть 90–120, но при падении — меньше): `formatRate`
  даст 4 знака вместо прежних 2; это допустимо (точнее), отметить в ответе.

## Что не входит

- Этап 5 (чистка `#vue-root`, AGENTS §2/§4/§11, TD-11) — отдельное ТЗ.
- Advisor (этап 3 плана) — отдельный этап после.
