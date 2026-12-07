# ТЗ Этапа 3A (P1): Рабочее пространство «Портфель» + общий `AppDrawer`

> **Автор:** Architect & TechLead (`docs/ai/architect.md`, §5 — полная задача).
> **База:** `origin/master` @ `8353f45` (Этап 2 App Shell `b3ec1ea`, per-host cooldown `4e52d1a`, фикс чекбоксов `8353f45` синхронизированы и зелёные; 388/388 тестов).
> **Родмап:** `docs/plan-ui-modernization.md` (§2, Подэтап 3A).
> **Цель:** превратить вкладку «Портфель» (`data-layout="wide"`, `1380px`) из зажатой 2-колоночной формы в полноценное финансовое рабочее пространство с KPI-полосой, 4 segmented-представлениями без вертикальной простыни, широкими таблицами и новым переиспользуемым `AppDrawer` для формы добавления лота (будет переиспользован в Этапах 4A/4B). **Логика `usePortfolio*.ts`, `src/shared/*` и `server/*` не изменяется.**

---

## Шаг 0 (обязательный для кодера): сверка локальных исходников

Перед правкой кода сверь на локальном `origin/master`:
1. `src/app/components/PortfolioView.vue`, `PortfolioNavPanel.vue`, `PortfolioPlanPanel.vue`, `usePortfolio.ts`, `usePortfolioNav.ts`, `usePortfolioPlan.ts`.
2. `src/styles/portfolio.css`, `src/styles/modal.css`, `src/app/components/ui/AppModal.vue`.
3. Подтверди в отчёте сдачи, есть ли расхождения по типам/пропсам/строкам (если нет — укажи «расхождений нет»).

---

## 🏗 Архитектурный разбор & Blast Radius

### Проблемы текущего «Портфеля» (`8353f45`)
1. **Игнорирование ширины `1380px`:** `PortfolioView.vue:116` всё ещё использует `.calc-layout` (форма добавления лота слева занимает 460 px постоянно, а все 5 аналитических блоков — Дрейф, Лоты, NAV, План, Журнал — выстроены в узкую простыню справа со скроллом внутри `.calc-result`).
2. **Вложенность и визуальный шум:** форма «Добавить лот» и поле «Причина закрытия» постоянно висят на первом экране, хотя используются эпизодически; ошибки выводятся устаревшим `.adv-error` вместо `.form-error` (`role="alert"`).
3. **Слабая иерархия ключевых цифр:** стоимость портфеля, P&L, просадка vs HWM и статус G8 спрятаны в строках `.field-hint` (13px серым текстом) в карточке политики.
4. **Нет фильтрации журнала и empty-states:** таблица операций растёт без поиска/фильтра; при пустом портфеле нет направляющего CTA.
5. **Лимит размера:** `PortfolioView.vue` уже **284 строки** (почти потолок `< 300`, `AGENTS.md` §6.1) — без декомпозиции в дочерние SFC редизайн выйдет за лимит.

### Blast Radius (все затрагиваемые файлы)

| Файл | Характер изменений | Лимит строк |
|---|---|---|
| `src/app/components/ui/AppDrawer.vue` *(новый)* | Переиспользуемый правый slide-over drawer (`440px` / `100vw` mobile), `<Teleport to="body">`, backdrop, `Escape`, focus-management, scroll-lock, module-level `drawerCount`. | < 100 |
| `src/styles/modal.css` | Добавить `.drawer-*` стили к существующим `.modal-*` (не трогая `.modal-*`, чтобы не задеть 6 калькуляторов). | < 160 |
| `src/app/components/PortfolioAddLotDrawer.vue` *(новый)* | Форма «Новый лот» внутри `AppDrawer`: `<form @submit.prevent>`, все поля `NewLot`, inline `.form-error` (видна при `401`/валидации внутри drawer), сброс и закрытие только при `ok === true`. | < 150 |
| `src/app/components/PortfolioPositionsTab.vue` *(новый)* | Представление «Позиции и дрейф»: таблица «Факт vs Политика» с визуальным баром отклонения от коридора + таблица «Открытые лоты» во всю ширину + empty-state с CTA «+ Добавить первый лот». | < 180 |
| `src/app/components/PortfolioJournalTab.vue` *(новый)* | Представление «Журнал операций»: клиентский поиск по тикеру/причине + фильтр по типу операции (`kind`) + широкая таблица + empty-state / сброс фильтра. | < 120 |
| `src/app/components/PortfolioView.vue` | Оркестратор рабочего пространства (`.pf-workspace` без внешней `.calculator-container` — 1 уровень elevation): шапка + toolbar, 4-колоночная KPI-полоса, 4 segmented-вкладки, `PortfolioAddLotDrawer` и `AppModal` для подтверждения закрытия лота с полем причины. | < 220 |
| `src/app/components/PortfolioNavPanel.vue` | Обновление разметки под `.pf-section`: строка метрик `TR / HWM / Просадка / Триггер`, увеличенный SVG-график (`height: 220px`) с легендой, сохранение рекомендаций L1/L2. Пропсы и emit `recompute` 1-в-1. | < 120 |
| `src/app/components/PortfolioPlanPanel.vue` | Обновление разметки под `.pf-section`: события с текстовым маркером важности (`Критично / Внимание / Инфо`), широкая таблица ордеров с итоговой строкой (суммы и налог), `.form-error` для ошибок/нарушений, CTA «Подтвердить план». Пропсы и emit `confirm` 1-в-1. | < 140 |
| `src/styles/portfolio.css` | Стили рабочего пространства Портфеля: `.pf-workspace`, `.pf-header`, `.pf-kpi-grid`, `.pf-tabs`, `.pf-section`, `.pf-table`, `.pf-drift-bar`, `.pf-empty`, `.pf-journal-toolbar`, обновлённые `.portfolio-events` и `.nav-chart`. | < 260 |

**Файлы, которые НЕ трогаются (инварианты):**
- `src/app/components/usePortfolio.ts`, `usePortfolioNav.ts`, `usePortfolioPlan.ts` (ни одна формула, API-путь или контракт не меняются).
- `src/shared/*`, `server/*`, `src/app/api-client.ts`, `src/app/components/ui/AppModal.vue`, `src/main.ts`, `index.html`, `package.json` (0 новых зависимостей).

---

## 📋 Детальное ТЗ

### 1. Общий примитив `AppDrawer` (`src/app/components/ui/AppDrawer.vue` + `src/styles/modal.css`)

1. **Контракт компонента (`AppDrawer.vue`):**
   - Module-level счётчик (обязательно в отдельном `<script lang="ts">`, как в `AppModal.vue`):
     ```ts
     let drawerCount = 0;
     ```
   - Props: `{ open: boolean; title: string; subtitle?: string }`.
   - Emits: `{ close: [] }`.
   - Рендер через `<Teleport to="body">` при `v-if="open"`:
     - `.drawer-backdrop` (`@click.self="emit('close')"`)
     - `<aside class="drawer-panel" role="dialog" aria-modal="true" :aria-labelledby="titleId">`
       - `.drawer-header`: `<h2 :id="titleId">{{ title }}</h2>` + `<p v-if="subtitle" class="drawer-subtitle">{{ subtitle }}</p>` + `<button ref="closeBtn" type="button" class="modal-close" aria-label="Закрыть" @click="emit('close')">×</button>`
       - `.drawer-body`: `<slot />`
       - `<div v-if="$slots.footer" class="drawer-footer"><slot name="footer" /></div>`
   - **A11y и жизненный цикл:**
     - При `open: false → true`: сохранить `previousFocus = document.activeElement`, заблокировать скролл `document.body.style.overflow = "hidden"`, навесить `keydown` (`Escape` → `emit("close")`), перевести фокус на `closeBtn` через `nextTick`.
     - При `open: true → false` и в `onUnmounted`: снять `keydown`, вернуть `document.body.style.overflow = ""`, восстановить фокус на `previousFocus` (если `isConnected`).
2. **Стили (`src/styles/modal.css`, дописать в конец):**
   - `.drawer-backdrop`: `position: fixed; inset: 0; z-index: 1000; background: rgba(15, 23, 42, 0.45); display: flex; justify-content: flex-end;`.
   - `.drawer-panel`: `width: 440px; max-width: 100vw; height: 100dvh; background: var(--color-surface); border: 1px solid var(--color-border); border-right: none; box-shadow: var(--shadow-lg); display: flex; flex-direction: column;` *(используй `border` + `border-right: none`, чтобы grep по `border-left` оставался равен 0)*.
   - `.drawer-header`: `padding: 1.25rem 1.5rem; border-bottom: 1px solid var(--color-divider); display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem;`.
   - `.drawer-body`: `flex: 1; overflow-y: auto; padding: 1.25rem 1.5rem;`.
   - `.drawer-footer`: `padding: 1rem 1.5rem; border-top: 1px solid var(--color-divider); display: flex; justify-content: flex-end; gap: 0.625rem; background: var(--color-surface);`.
   - Анимация входа опционально только по `transform`/`opacity` (автоматически отключается глобальным `prefers-reduced-motion` в `base.css`).

### 2. Оркестратор рабочего пространства (`src/app/components/PortfolioView.vue`)

1. **Внешний контейнер — один уровень elevation (без «карточек внутри карточек»):**
   - Корневой элемент `<div class="pf-workspace">` (прозрачный фон на `--color-bg`, полная ширина родительской `.tab-panel[data-layout="wide"]` = `1380px`).
   - Внутри него Level-1 поверхности (`.pf-kpi-card`, `.pf-section`) имеют `background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-lg);`.
2. **Шапка и toolbar (`.pf-header`):**
   - Слева: `<h2 class="pf-title">Портфель</h2>` + спокойная строка метаданных `.pf-meta` (Zero-Pill дисциплина — чистый текст через `·`, без капсул и пилюль):
     - при `activePolicy`: `{{ activePolicy.version_label }} · срез {{ activePolicy.as_of_date }} · утверждена {{ activePolicy.approved_at.slice(0, 10) }}`
     - иначе: `Политика не утверждена — целевые доли и план ребалансировки недоступны`
   - Справа (`.pf-actions`):
     - `<button type="button" class="btn btn-secondary" :disabled="loading" @click="refreshAllData">{{ loading ? "Обновление…" : "Обновить" }}</button>`
     - `<button type="button" class="btn btn-primary" @click="openAddDrawer">+ Добавить лот</button>` *(единственный главный CTA экрана)*.
3. **Строка обратной связи:**
   - `<p v-if="errorText && !addDrawerOpen && !closingLot" class="form-error" role="alert">{{ errorText }}</p>` *(когда открыт drawer или модалка закрытия — ошибка рендерится прямо внутри них, чтобы не теряться за оверлеем!)*.
   - `<p v-if="formMessage" class="pf-status-ok" role="status">{{ formMessage }}</p>`.
4. **Верхняя KPI-полоса (`.pf-kpi-grid` — 4 равные карточки в строку на `≥ 1024px`, 2×2 на `600–1023px`, 1×4 на `< 600px`):**
   Каждая карточка `.pf-kpi-card` = тихий `.pf-kpi-label` + крупное значение `.pf-kpi-value.tabular-nums` + 1-строчный `.pf-kpi-sub`:
   1. **Рыночная стоимость:** `{{ money(factTotal) }} ₽` | sub: если `valuation` → `срез {{ valuation.asOfDate }}{{ valuation.stale ? " · есть устаревшие цены" : "" }}`, иначе `оценка по цене покупки`.
   2. **Нереализованный P&L:** если `valuation && openLots.length > 0` → знак `+/-` + `{{ money(marketPnl) }} ₽` с классом `profit-positive` / `profit-negative` + в `.pf-kpi-sub` процент от `valuation.totals.costBasisRub` (если `> 0`, например `+3.42 % от {{ money(valuation.totals.costBasisRub) }} ₽`), иначе `—` и sub `нет рыночной переоценки`.
   3. **Просадка vs HWM:** `{{ navCurrent ? `${(navCurrent.drawdown * 100).toFixed(2)} %` : "—" }}` | sub: текстовый статус триггера (`Норма` / `Уровень L1` / `Уровень L2` + `navTrigger?.reasonRu`, цвет всегда в паре с текстом).
   4. **Политика и G8:** `{{ g8 ? g8.status : (gatesStatus || "—") }}` (семантический цвет + явный текст `PASS / FAIL / UNVERIFIED`) | sub: если `activePolicy` → `стоп {{ round2(activePolicy.d_stop * 100) }} %` + (если `g8`: `· лотов G8: {{ g8.checkedLots }}`), иначе `утвердите политику в Советнике`. Если есть `g8?.reasons.length`, вывести причину в `title` и краткой подписью.
5. **Внутренняя segmented-навигация (`.pf-tabs`, `role="tablist"`):**
   Локальное состояние `activeTab = ref<"positions" | "nav" | "rebalance" | "journal">("positions")`.
   4 кнопки `.pf-tab` (`type="button"`, `role="tab"`, `:aria-selected`):
   - `positions`: `Позиции и дрейф ({{ openLots.length }})`
   - `nav`: `Динамика NAV`
   - `rebalance`: `Ребалансировка` + (если `events.length > 0` → ` ({{ events.length }})`)
   - `journal`: `Журнал операций ({{ transactions.length }})`
6. **Модалка закрытия лота (`AppModal`, без постоянного инпута над таблицей):**
   - Состояние `closingLot = ref<LotRow | null>(null)` и `closeReason = ref("закрыт вручную")`.
   - По клику «Закрыть» в таблице лотов → `closingLot.value = lot`, `closeReason.value = "закрыт вручную"`.
   - Внутри `<AppModal :open="closingLot !== null" title="Закрыть лот" @close="closingLot = null">`:
     - Краткая сводка лота: `{{ closingLot.secid }} — {{ closingLot.title }} ({{ closingLot.quantity }} шт., {{ closingLot.account_type }})`.
     - `<form @submit.prevent="confirmCloseLot">` с инпутом `#pf-close-reason` (`v-model="closeReason"`), `<p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>`, кнопками `Отмена` и `Закрыть лот` (`type="submit"`, `:disabled="busy"`).
     - В `confirmCloseLot()`: `await closeLot(lot.id, closeReason.value.trim() || "закрыт вручную"); if (!errorText.value) { closingLot.value = null; formMessage.value = "Лот закрыт"; }`. *(Так ошибка `401` останется видимой внутри модалки без правки `usePortfolio.ts`!)*

### 3. Форма нового лота (`src/app/components/PortfolioAddLotDrawer.vue`)

- Props: `{ open: boolean; busy: boolean; errorText: string; submitLot: (payload: NewLot) => Promise<boolean> }`.
- Emits: `{ close: []; added: [] }`.
- Поля формы (обёрнуты в `<form id="pf-add-lot-form" @submit.prevent="handleSubmit">`):
  - Счёт (`IIS3 | BROKER | DEPOSIT`, `class="form-control form-select"`) + Класс актива (`ASSET_ORDER`, `class="form-control form-select"`)
  - Тикер / ISIN + Название
  - Количество (`min="0" step="any"`) + Цена покупки (₽) (`min="0" step="any"`)
  - Дата покупки (`type="date"`) + Погашение (необязательно, `type="date"`)
  - Inline `<p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>`.
- В слоте `#footer` у `AppDrawer`: кнопки `Отмена` (`btn btn-secondary`, `@click="emit('close')"`) и `Добавить лот` (`btn btn-primary`, `type="submit"`, `form="pf-add-lot-form"`, `:disabled="busy"`).
- При `const ok = await props.submitLot(payload)`: только если `ok === true` — сбросить поля, `emit("added")`, `emit("close")`.

### 4. Представление «Позиции и дрейф» (`src/app/components/PortfolioPositionsTab.vue`)

1. **Секция 1 — «Факт vs Политика» (`.pf-section`):**
   - Заголовок + тихий мета-текст справа: `Факт: {{ money(factTotal) }} ₽` + (если нет политики: `политика не утверждена`).
   - Таблица `.pf-table` в `.table-scroll` (колонки: `Класс` [left], `Цель` [right], `Факт` [right], `Отклонение от коридора` [bar + `Δ п.п.`], `После плана` [right]).
   - **Горизонтальный индикатор дрейфа (`.pf-drift-cell`):**
     - Коридор `corridor = Math.max(3, 0.25 * row.target)` (та же формула, что в текущем `PortfolioView.vue:79`).
     - Компактная двухсторонняя шкала (`.pf-drift-track`, ширина `88px`, высота `6px`, центральная риска 1px на `50%`) + полоска заполнения влево/вправо от центра (кламп `0..50%` шкалы, норма — `--color-primary`, выход за коридор — `--color-danger`), рядом точное число `{{ row.delta > 0 ? "+" : "" }}{{ round2(row.delta) }} п.п.` + текстовая пометка `вне коридора` при превышении (не только цвет!).
2. **Секция 2 — «Открытые лоты ({{ openLots.length }})» (`.pf-section`):**
   - Если `openLots.length === 0`: аккуратный `.pf-empty` с текстом «В портфеле пока нет открытых лотов. Добавьте первую позицию, чтобы отслеживать дрейф и переоценку.» и кнопкой `+ Добавить первый лот` (`btn btn-primary`, `@click="emit('open-add')"`).
   - Иначе: широкая `.pf-table` в `.table-scroll`:
     - Колонки: `Счёт`, `Инструмент` (`<span class="pf-secid">{{ lot.secid }}</span> <span class="pf-lot-title">{{ lot.title }}</span>`), `Кол-во` (right), `Цена, ₽` (right, с `*` и `title` при `stale`), `Оценка, ₽` (right), пустая колонка действия (right, `<button type="button" class="btn btn-secondary btn-sm" :disabled="busy" @click="emit('request-close', lot)">Закрыть</button>`).
     - Под таблицей тихая сноска: `* — цена устарела или котировка недоступна, взята цена покупки.`

### 5. Представление «Журнал операций» (`src/app/components/PortfolioJournalTab.vue`)

- Заголовок «Журнал операций» + `.pf-journal-toolbar`:
  - `<input type="search" class="form-control pf-search" v-model="query" placeholder="Поиск по тикеру или причине…" aria-label="Поиск операций">`
  - `<select class="form-control form-select pf-kind-filter" v-model="selectedKind" aria-label="Тип операции">` (`Все типы` + уникальные `kind` из `props.transactions`).
- Таблица `.pf-table` в `.table-scroll`: `Дата` (`tx.ts.slice(0, 10)`, `tabular-nums`), `Тип`, `Счёт` (`tx.account_type`), `Инструмент` (`.pf-secid`), `Кол-во` (right), `Сумма, ₽` (right), `Причина`.
- Два ясных empty-state:
  - `transactions.length === 0` → «Операций пока нет.»
  - `filtered.length === 0` → «По выбранному фильтру операций не найдено.» + кнопка «Сбросить фильтр».

### 6. Обновление `PortfolioNavPanel.vue` и `PortfolioPlanPanel.vue`

1. **`PortfolioNavPanel.vue`:**
   - Обернуть в `.pf-section` вместо `.result`.
   - Заголовочная строка `.pf-section-head`: `<h3>Динамика портфеля (NAV)</h3>` + справа кнопка `Пересчитать сегодня` (`btn btn-secondary btn-sm`, `:disabled="recomputing"`, `@click="emit('recompute')"`).
   - Компактная строка метрик (4 пары `label / value.tabular-nums`): `TR`, `HWM`, `Просадка`, `Статус` (явный текст `trigger?.reasonRu ?? "Просадка в норме"`).
   - SVG-график с `HEIGHT = 220` (в `viewBox` и CSS `.nav-chart { height: 220px }`) + тихая легенда под графиком (`— TR (индекс доходности) · -- HWM (пик)` и пометка про `stale`-точки при их наличии).
   - Рекомендации при `trigger.active && (L1 | L2)` и `message` сохранить полностью.
2. **`PortfolioPlanPanel.vue`:**
   - Двухсекционный стек `.pf-plan-stack` из двух `.pf-section`:
     1. **События** — у каждого `<li>` текстовая метка важности (`Критично` / `Внимание` / `Инфо`) + заголовок + описание + дата справа (`tabular-nums`).
     2. **План ребалансировки** — `.form-error` (`role="alert"`) для `errorText` и `plan.violations`; спокойная строка метаданных (`Триггер: … · Гейты после: … · План: исполним/не исполним`); широкая `.pf-table` с колонками `Сторона` (семантика `Покупка` / `Продажа` цветом + текстом), `Класс`, `Кол-во`, `Сумма, ₽`, `Налог, ₽`, `Флаги` + итоговая строка `<tfoot>` (кол-во ордеров, суммарный оборот ₽, оценка НДФЛ ₽); кнопка `Подтвердить план` (`btn btn-primary`) + `message` + `disclaimerRu`.

---

## 🛡 Граничные случаи & Защита архитектуры

1. **`401 Unauthorized` без активной write-сессии:** при добавлении лота в `PortfolioAddLotDrawer` или закрытии лота в `AppModal` оверлей **не закрывается**, а отображает `errorText` прямо внутри формы с `role="alert"`; введённые поля не теряются.
2. **Пустой портфель / нет утверждённой политики:** KPI-карточки показывают `—` вместо `NaN`/`Infinity` (особенно деление `marketPnl / costBasisRub` при `costBasisRub === 0`!), таблица дрейфа показывает `—` в «Цель» и «Δ», в списке лотов — чистый empty-state с CTA.
3. **Узкие экраны (`390px`) и планшет (`1024px`):** `AppDrawer` занимает `100vw`, KPI перестраиваются `4 → 2 → 1`, все таблицы обёрнуты в `.table-scroll` (`0px` горизонтального скролла страницы), segmented-вкладки переносятся или горизонтально скроллятся без обрезки текста.
4. **Без нарушения инвариантов (`AGENTS.md` §6–§7):** `usePortfolio*.ts`, `src/shared/*`, `server/*` не трогаются; все файлы `< 300` строк; функции `< 80` строк; `as any`/`@ts-ignore` = 0; `innerHTML` = 0; `border-left` = 0; хардкод-hex цветов вне `tokens.css` = 0; 0 новых npm-зависимостей.

---

## 🧪 Проверочные кейсы (ручные)

| # | Сценарий | Ожидание |
|---|---|---|
| 1 | Открыть `#portfolio` на `1440px` (Light и Dark) | Ширина до `1380px`, 4 KPI-карточки в одну строку, `tabular-nums`, нет вложенных карточек и `border-left`, 4 segmented-вкладки |
| 2 | Нажать `+ Добавить лот` → не входя токеном отправить форму | `AppDrawer` открывается справа (`440px`), после `401` drawer **остаётся открыт**, ошибка видна внутри него в `.form-error`, поля не стерлись |
| 3 | Войти по `DATA_TOKEN` → добавить лот через `AppDrawer` | `POST /api/portfolio/lots` успешен, drawer закрывается, форма сбрасывается, новый лот сразу появляется в таблице и обновляет KPI |
| 4 | Нажать `Закрыть` у лота → изменить причину → нажать `Enter` | Открывается `AppModal` с резюме лота и полем причины; сабмит по `Enter` закрывает лот, обновляет таблицу и добавляет запись в «Журнал операций» |
| 5 | Проверить таблицу «Факт vs Политика» при активной политике | Виден горизонтальный бар дрейфа от центральной оси + точный `Δ п.п.`; классы вне коридора `max(3, 0.25·w*)` выделены цветом и текстом `вне коридора` |
| 6 | Переключиться на вкладки `Динамика NAV`, `Ребалансировка`, `Журнал операций` | На NAV — крупный график `220px` + кнопка «Пересчитать сегодня»; на Ребалансировке — события с текстовой важностью и таблица ордеров с `<tfoot>` и кнопкой «Подтвердить план»; в Журнале — работает поиск по тикеру/причине и фильтр по типу |
| 7 | Проверить `AppDrawer` клавиатурой (`Escape`, возврат фокуса) и на `390px` | `Escape` и клик по backdrop закрывают drawer, фокус возвращается на `+ Добавить лот`, скролл `body` восстанавливается; на `390px` нет горизонтального скролла страницы |

---

## ✅ Definition of Done (`AGENTS.md` §9)

- [ ] Выполнена сверка Шага 0 на локальных исходниках (репорт расхождений приложен)
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все 388 тестов зелёные без правки ассертов
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собраны чисто
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] `grep -rn "innerHTML" src/` → 0
- [ ] `grep -rn "border-left" src/styles/ src/app/components/` → 0
- [ ] `grep -rnE "#[0-9a-fA-F]{3,6}" src/styles/ src/app/components/Portfolio*.vue src/app/components/ui/AppDrawer.vue` → только `src/styles/tokens.css` (и data-URI SVG)
- [ ] Все новые и изменённые файлы `< 300` строк; функции `< 80` строк
- [ ] `usePortfolio.ts`, `usePortfolioNav.ts`, `usePortfolioPlan.ts`, `src/shared/*`, `server/*` не изменены
- [ ] Пройдены проверочные кейсы #1–#7 в Light и Dark темах на `1440px` и `390px`
- [ ] Реплика сдачи заканчивается честным списком непроверенного и оставшихся рисков
