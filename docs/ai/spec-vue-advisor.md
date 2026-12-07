# ТЗ — Vue 3: таб «Советник» (последний vanilla-модуль)

> Роль: Architect. Дата: 02.12.2026.
> Предусловия: этапы 1–5 — `e8fddf3`…`b02e950`.
> Исполнитель: Coder. Это самый крупный этап: 451 строка DOM-кода (`advisor.ts` 221 +
> `advisor-view.ts` 230) и 27 элементов `adv-*` в разметке.

---

## 🏗 Границы

Вся бизнес-логика уже в `src/shared/advisor-*` (850 строк, покрыта `advisor.test.ts`).
В компонент переезжают **состояние и рендер**: `advisor.ts` (состояние + recalc) и
`advisor-view.ts` (8 render-функций) удаляются. Математику не трогать.

**Не меняется:** `shared/advisor-portfolio.ts`, `advisor-stress.ts`, `advisor-tax.ts`,
`advisor-yield.ts`, `advisor-types.ts`, `advisor-report.ts` (остаётся чистой утилитой),
сервер. Тестовое число остаётся 58.

---

## 📋 Детальное ТЗ

### 1. Структура (бюджет 300 строк на файл)

- `src/app/components/AdvisorCalculator.vue` — форма, пресеты, кнопка обрезки,
  компоновка блоков.
- `src/app/components/useAdvisor.ts` — состояние и все `computed`.
- Подкомпоненты (props, без состояния): `AdvisorSummary.vue`, `AdvisorStopBinding.vue`,
  `AdvisorStressGrid.vue`, `AdvisorYield.vue`, `AdvisorTax.vue`, `AdvisorDeposit.vue`,
  `AdvisorAudit.vue`, `AdvisorAllocationTable.vue`.

Если какой-то подкомпонент не нужен — не создавать; правило: главный файл и композабл
< 300 строк, остальное — по необходимости.

### 2. Реактивность — `computed`, не `watch`

Это снимает вопрос двойного пересчёта из постановки: пресет, автобаланс и ручная правка
доли меняют `allocation` (ref), Vue пересчитывает зависимые `computed` **один раз за тик**.

- `inputs = computed(...)` — читает refs капитала/горизонта/стопа/ставок/цели; при
  невалидных значениях **null** и `errorText` (текст как сейчас: «Проверьте поля: капитал > 0,
  горизонт 1–20 лет, стоп и ключевая ставка > 0»).
- `summary`, `audit`, `tax`, `stress`, `binding`, `ceiling`, `reframing`, `deposit`,
  `report` — `computed` от `inputs` и `allocation`; при `inputs === null` — `null`.
- `planLabel` = `План: доли Σ X% · гос-экспозиция ≈ Y% · дюрация Z лет`.
- **Поведение при невалидных полях**: результат скрывается и показывается ошибка; старый
  код оставлял предыдущие цифры. Это осознанное улучшение, зафиксировать в отчёте.

### 3. Аллокация

- `allocation = ref({ ...PLAN_V2_SHARES })`; `autobalance = ref(false)`.
- `onShareChange(id, value)` — метод: `autobalance` ? `normalizeAllocation(allocation, id, value)`
  : `{ ...allocation, [id]: clamp(value, 0, 100) }`. Точная логика текущего
  `onShareChange` — перенести 1:1.
- Пресеты — методы, меняющие `allocation` и (при необходимости) стоп:
  `PLAN_V2_SHARES`, `PLAN_CAUTIOUS_SHARES`, `optimizeMaxYield(stop)`, `optimizeMinRisk()`.
  Не вызывать пересчёт вручную — это сделает `computed`.
- `adv-apply-cut`: активна, когда `binding.passes === false`; клик выставляет
  `allocation.index_equities = binding.recommendedEquityShare`.

### 4. Ставка ЦБ и удаление внешних зависимостей

- `keyRate = ref(14)`; `onMounted` — один тихий `fetchCbrRateValue()` (поведение «без клика»
  сохраняется); кнопка «↻» — локальный `loading`, ошибка в консоль, поле не портится.
- После переезда **`src/calculators/` пуст** → удалить каталог, `src/ui/actions.ts`
  (в нём не останется ни одной записи — все кнопки в Vue) и вызов `initActions()` из
  `main.ts`.
- `src/cbr.ts`: удалить `fetchCbrRate()` (DOM-версию) и `CBR_RATE_INPUTS`; остаются
  `fetchCbrRateValue()` и `fetchCbrRatesValue()`.
- `src/main.ts`: убрать `initAdvisor`, `initActions`, фоновый `void fetchCbrRate()`;
  добавить `mountAdvisorCalculator()`.

### 5. Отчёт и модальные элементы

- `buildAdvisorReport(...)` — вызывать в `computed`, результат строка.
- «Копировать отчёт»: `navigator.clipboard.writeText`, состояния «Скопировано ✓» /
  «Не удалось скопировать» на 2,5 с (как сейчас); таймер очищать в `onUnmounted`.
  Ошибку не глотать — `console.error` с контекстом.
- `advisor-view.ts` удалить; `__advisorDebug` (не используется вне модуля) — удалить.

### 6. Разметка

`index.html`: секция `data-tab="advisor"` целиком → `<div id="advisor-root"></div>`
внутри `.tab-panel[data-tab="advisor"]`. Все 27 id `adv-*` исчезают из разметки.

---

## ✅ Критерии готовности

1. Нейтральные фолбэки (капитал 1 000 000 / 4 / 12,5 / 14; реальный профиль — GET /api/profile, env `PROFILE_*`): сводка, гос-экспозиция ≈ 71 %, дюрация, налог,
   депозиты — совпадают с прежними значениями (сверить до удаления модуля).
2. Стресс-сетка: те же сценарии и просадки (6 сценариев).
3. Стоп-связка: статус и рекомендация обрезки те же; `adv-apply-cut` применяет
   `recommendedEquityShare` и пересчитывает.
4. Пресеты v2 / cautious / maxyield / minrisk меняют доли; автобаланс включён → ручная
   правка доли нормализует остальные; выключен → только клампится.
5. Валидация: капитал 0 / горизонт 25 → сообщение, результатов нет.
6. Ставка: при загрузке заполняется без клика; «↻» обновляет.
7. Отчёт копируется, кнопка показывает «Скопировано ✓» и возвращается через 2,5 с.
8. Четыре калькулятора — регрессия (160 000 / 350 000 / −6 061 / −5 600); табы, тема;
   консоль 0 ошибок.

## Definition of Done

- [ ] `npm test` — 58/58 без изменений
- [ ] `npm run typecheck`, `npm run typecheck:node` — exit 0
- [ ] `npm run build`; `npm start`; кейсы 1–8, числа в ответе
- [ ] `docker build .` — ok, `GET /` → 200, `#advisor-root` в `dist`
- [ ] `grep -rn "adv-\|initAdvisor\|initActions" src/ index.html` → 0
- [ ] `src/calculators/` отсутствует; `src/ui/actions.ts` отсутствует
- [ ] `grep -rn "fetchCbrRate\b\|CBR_RATE_INPUTS" src/` → 0
- [ ] все файлы < 300 строк
- [ ] AGENTS §2/§3/§4/§5/§6.3/§9 обновлены; TD-11: остался только дашборд

## ⚠️ Риски

- **Объём** — 450 строк рендера; дробить по блокам, не склеивать.
- **Валидация через computed** — при невалидных полях результаты исчезают (отличие от
  старого поведения); проверить, что ошибка показывается, а приложение не падает.
- **`navigator.clipboard`** требует secure context — на `localhost` работает, в проде
  через HTTPS; в HTTP-проде копирование вернёт ошибку — она должна быть видимой.
- **Удаление `actions.ts` и `cbr.ts`-DOM** — проверить, что не осталось импортов
  (`grep` в DoD).
- **`__advisorDebug`** — удалить, если ни один скрипт его не использует (проверено: только
  объявление в модуле).

## Что не входит

- Дашборд (этап 4 плана) — пишется сразу на Vue.
- Изменение методики, налогов, стресс-сценариев, `advisor-report`.
- Миграция табов/темы (уже `addEventListener`, Vue им не нужен).
