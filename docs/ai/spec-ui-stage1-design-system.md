# ТЗ: Этап 1 модернизации UI — дизайн-система, фикс CSS-дефектов и a11y-база

> Статус: ТЗ готово. Дата: 2026-12-06.
> Родмап: `docs/plan-ui-modernization.md` (Этап 1 из 5, приоритет **P0**).
> Базовая точка: `origin/master` @ `881eaf9` (388/388 тестов).
> **Роль документа:** спецификация архитектора (`docs/ai/architect.md`, §3–§5). Реализация — кодером строго после выполнения предусловий ниже.

---

## 🚦 Предусловия старта (обязательные условия владельца)

1. **Условие (б) — gate до начала работы:** владелец сначала прогоняет интерактивный клик-смок `881eaf9` в живом iframe AI Studio (вход с `DATA_TOKEN` → мутация → перезагрузка → выход → `401`) и подтверждает результат. **Реализация Этапа 1 начинается только после зелёного подтверждения клик-смока.**
2. **Условие (а) — Шаг 0 кодера (независимая сверка диагностики):** перед внесением правок кодер **обязан** перепроверить каждый пункт диагностики (§0) на своих локальных исходниках (`origin/master`). Любые расхождения (иные номера строк, дополнительные вхождения дефекта, уже исправленные пункты) фиксируются в начале отчёта кодера. Править «по памяти» или по номерам строк из копии AI Studio запрещено.

---

## 🏗 Архитектурный разбор & Blast Radius

### §0. Подтверждённая диагностика дефектов (перепроверить локально в Шаге 0)

| # | Дефект | Где найдено (на срезе `881eaf9`) |
|---|---|---|
| D1 | Инпуты `type="date"` и `type="password"` не стилизованы | `src/styles/components.css:43–66` (правила только для `text`/`number`); потребители: `PortfolioView.vue:179,184`, `ForecastBook.vue:87,176`, `SessionAuthControl.vue:23` |
| D2 | 15 `<select class="form-control">` без `.form-select` выглядят как системные | `BondLadder.vue` (×9), `PortfolioView.vue` (×2), `BondPortfolioHandoff.vue` (×2), `AdvisorCalculator.vue` (×1), `BondCalculator.vue` (×1) |
| D3 | Несуществующие сеточные классы `.col-md-2/3/4` | `SectorTrafficLight.vue:85–121`, `ForecastBook.vue:92–182`, `PortfolioView.vue:169–177` (в CSS описан только `.col-md-6`) |
| D4 | Несуществующие CSS-переменные и хардкод цветов | `--color-accent`: `BondCalculator.vue:248`, `BondLadderTable.vue:190,207` (ломает фон `.badge.manual`!); `--color-warning`: `BondCalculator.vue:261`, `BondLadderSummary.vue:56,63,64`, `BondLadderTable.vue:215`; `--border-color` + `#dc2626`: `SessionAuthControl.vue:47,62`; `#dc2626/#b45309/#15803d`: `calculators.css:121,126,131`; `#000` в `color-mix` скроллбара: `layout.css:178,190` |
| D5 | Глобальный `.btn { flex: 1 }` растягивает кнопки в заголовках и таблицах | `src/styles/components.css:105–106` |
| D6 | `src/styles/advisor.css` = **487 строк** (нарушение лимита `< 300`, `AGENTS.md` §6.1), `components.css` = **294 строки** (на пороге) | `src/styles/advisor.css`, `src/styles/components.css` |
| D7 | Модалки без a11y: `<span class="close">`, нет `Escape`, нет `role="dialog"`/`aria-modal`, нет возврата фокуса | `BankCalculator.vue:214–226`, `BondCalculator.vue:212–240` (единственные 2 модалки в проекте) |
| D8 | `SessionAuthControl.vue` разворачивает `<form>` inline внутри sticky `.app-header`, переполняя шапку на < 1100 px | `src/app/components/SessionAuthControl.vue:20–30` |
| D9 | Ошибки валидации и API выводятся приглушённым серым `.field-hint` | 12 компонентов: `BankCalculator`, `BondCalculator`, `BondAutoloadBar`, `BondLadder`, `BondLadderTable`, `RetailCalculator`, `CurrencyCalculator`, `MetalsCalculator`, `RealestateCalculator`, `ForecastBook`, `SectorTrafficLight`, `ChartView` |
| D10 | Нет `:focus-visible`, `prefers-reduced-motion`, `prefers-color-scheme` (при первом визите), горизонтального скролла у таблиц, глобального `tabular-nums`; повсеместно устаревшие `linear-gradient` кнопок и `border-left: 3–4px` | `tokens.css`, `base.css`, `components.css`, `advisor.css`, `theme.ts`, 11 компонентов с `<table>` без скролл-обёртки |

### Blast Radius (точные границы Этапа 1)

**Стили (`src/styles/` — порядок загрузки в `src/main.ts`):**
- `src/styles/tokens.css` — обновлённая дизайн-система (60-30-10 Light/Dark, `--color-warning*`, `--color-on-primary`, `--color-surface-subtle`, `--font-mono`, плоские тени).
- `src/styles/base.css` — `:focus-visible`, `prefers-reduced-motion`, базовые правила `tabular-nums`.
- `src/styles/layout.css` — точечно: фикс скроллбара (`#000` → токен) и позиционирование `#auth-root` в `.app-header`. **Саму двухстрочную навигацию и `max-width: 1060px` в Этапе 1 НЕ перестраиваем** (это Этап 2).
- `src/styles/forms.css` *(новый)* — вынос из `components.css` всех контролов (`input`, `select`, `textarea`, `.form-row`, `.col-md-*`, `.form-check`, `.btn*`, `.form-error`, `.field-hint`).
- `src/styles/components.css` — облегчённый (< 200 строк): `.calculator-container`, `.result*`, `.table-scroll`, `.fx-table`, `.profit-*` без `border-left: 3–4px`.
- `src/styles/calculators.css` — перевод `.traffic-*` на семантические токены + удаление дубля `.form-select` (уезжает в `forms.css`).
- `src/styles/modal.css` — стили доступного `AppModal`.
- `src/styles/advisor.css` — распил с 487 до ~230 строк (только советник и гейты, без `border-left: 3px`).
- `src/styles/portfolio.css` *(новый)* — перенос `.portfolio-*` и `.nav-*` из `advisor.css` (~100 строк, без `!important` и `border-left: 3px`).

**Точка входа и UI-утилиты:**
- `src/main.ts` — добавить импорты `./styles/forms.css` и `./styles/portfolio.css` в нужном порядке.
- `src/ui/theme.ts` — системная тема по умолчанию, событие `theme:changed`, SVG-иконки через DOM API (без `innerHTML`).

**Vue-компоненты (`src/app/components/`):**
- `src/app/components/ui/AppModal.vue` *(новый)* — переиспользуемая доступная модалка.
- `src/app/components/BankCalculator.vue`, `BondCalculator.vue` — перевод 2 модалок на `AppModal.vue` + перевод ошибок на `.form-error` (+ фикс `--color-accent`/`--color-warning` в `BondCalculator.vue`).
- `src/app/components/SessionAuthControl.vue` — popover для формы токена + перевод на токены (`--color-border`, `--color-danger`, `.form-control`, `.form-error`).
- `src/app/components/BondLadderTable.vue`, `BondLadderSummary.vue` — фикс `--color-accent`, `--color-warning`, `#ffffff`, `border-left: 3px`, ошибка на `.form-error`.
- Перевод ошибок на `.form-error` (`role="alert"`) в остальных компонентах из D9 (`BondAutoloadBar`, `BondLadder`, `RetailCalculator`, `CurrencyCalculator`, `MetalsCalculator`, `RealestateCalculator`, `ForecastBook`, `SectorTrafficLight`, `ChartView`).
- Обёртка `<div class="table-scroll">` вокруг таблиц без скролла (`PortfolioView` ×3, `PortfolioPlanPanel`, `ForecastBook` ×2, `SectorTrafficLight`, `AdvisorGatesPanel`, `AdvisorTax`, `AdvisorAllocationTable`, `MarketDashboard`, `FxCompareResult`, `MetalsCalculator`, `RealestateCalculator`).

**НЕ затрагиваются:** `src/shared/*`, `server/*`, все `use*.ts` (бизнес-логика, формулы, API-запросы), `src/ui/tabs.ts`, `src/app/mount.ts`, `index.html`, `ChartView.vue` (темизация `lightweight-charts` — Этап 4C). Новых npm-зависимостей — **0**.

---

## 📋 Детальное ТЗ

### Шаг 0. Локальная сверка диагностики (обязательно до правок)
Выполнить на локальном `origin/master` контрольные `grep`-проверки по D1–D10 (`class="modal"`, `var(--color-accent|warning|border-color)`, `col-md-`, `<select`, `#[0-9a-fA-F]{3,6}` в `src/styles/` и `src/app/components/`, `wc -l src/styles/*.css`). Если найдены дополнительные вхождения тех же дефектов (или расхождения по номерам строк) — включить их в исправление в рамках Этапа 1 и отразить в секции «Сверка диагностики» финального отчёта.

### Часть 1. Дизайн-токены (`src/styles/tokens.css`)
Обновить `:root, [data-theme="light"]` и `[data-theme="dark"]` по правилу 60-30-10 с гарантированным контрастом WCAG AA (≥ 4.5:1 для текста, ≥ 3:1 для крупных цифр и границ контролов):
- **Нейтральные поверхности:**
  - Light: `--color-bg: #f8fafc`, `--color-surface: #ffffff`, `--color-surface-subtle: #f1f5f9`, `--color-surface-hover: #f1f5f9`, `--color-border: #e2e8f0`, `--color-border-hover: #cbd5e1`, `--color-divider: #e2e8f0`.
  - Dark: `--color-bg: #0b1120`, `--color-surface: #111827`, `--color-surface-subtle: #1e293b`, `--color-surface-hover: #1e293b`, `--color-border: #273449`, `--color-border-hover: #3b4b66`, `--color-divider: #1f2937`.
- **Текст:**
  - Light: `--color-text-primary: #0f172a`, `--color-text-secondary: #475569`, `--color-text-muted: #64748b` *(заменяет старый `#94a3b8`, который не дотягивал до AA на белом!)*.
  - Dark: `--color-text-primary: #f1f5f9`, `--color-text-secondary: #cbd5e1`, `--color-text-muted: #94a3b8`.
- **Акцент и кнопки (единый финтех-акцент, без фиолетового «AI-градиента»):**
  - Light: `--color-primary: #2563eb`, `--color-primary-rgb: 37, 99, 235`, `--color-primary-hover: #1d4ed8`, `--color-primary-light: #eff6ff`, `--color-on-primary: #ffffff`.
  - Dark: `--color-primary: #60a5fa`, `--color-primary-rgb: 96, 165, 250`, `--color-primary-hover: #3b82f6`, `--color-primary-light: #172554`, `--color-on-primary: #0b1120` *(или `#ffffff` на `#2563eb` — выбрать пару с контрастом ≥ 4.5:1 для текста на первичной кнопке!)*.
  - `--color-secondary`, `--color-secondary-hover`, `--color-fetch` (приглушённый служебный акцент для кнопки ↻ ЦБ, без тяжёлого фиолетового градиента).
- **Семантика (включая новый `warning`):**
  - `--color-success` / `--color-success-light` / `--color-success-border`
  - `--color-warning` / `--color-warning-light` / `--color-warning-border` (Light: `#b45309` на `#fffbeb`; Dark: `#fbbf24` на `#451a03`)
  - `--color-danger` / `--color-danger-light` / `--color-danger-border` (Light: `#dc2626` на `#fef2f2`; Dark: `#fca5a5` на `#450a0a`)
- **Elevation (один плоский уровень):** сдержанные `--shadow-sm` и `--shadow-md`; `--shadow-lg` используется только для модалок и поповеров; удалить `--shadow-primary` / `--shadow-fetch`.
- **Типографика и радиусы:**
  - `--font-sans: "Plus Jakarta Sans", "Manrope", system-ui, -apple-system, sans-serif;` (системный стек без блокирующих внешних шрифтов — если позже решим подключать локальный woff2, токен уже готов).
  - `--font-mono: "JetBrains Mono", "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace;`
  - Радиусы: `--radius-sm: 6px`, `--radius-md: 8px`, `--radius-lg: 12px`, `--radius-xl: 14px`.

### Часть 2. База и доступность (`src/styles/base.css`)
1. Добавить единый видимый фокус с клавиатуры:
   ```
   :focus-visible -> outline: 2px solid var(--color-primary); outline-offset: 2px;
   ```
   Не убирать `outline` глобально; у инпутов допустима замена на `border-color` + `box-shadow` focus-ring при `:focus-visible`.
2. Добавить `@media (prefers-reduced-motion: reduce)` — отключать `animation-duration`, `transition-duration` и `scroll-behavior` (свести к `0.01ms` / `none`).
3. Вынести `.sr-only` (если дублируется — держать в одном месте) и добавить утилиту `.tabular-nums { font-variant-numeric: tabular-nums; }`.
4. В тёмной теме добавить лёгкую оптическую компенсацию (`[data-theme="dark"] body { letter-spacing: 0.005em; }`).

### Часть 3. Формы, сетка, кнопки и таблицы (`src/styles/forms.css` + `src/styles/components.css`)
1. **Вынести в `src/styles/forms.css` (< 230 строк):**
   - Единое правило для всех текстовых/числовых/дат/парольных контролов и селектов:
     `input[type="text"], input[type="number"], input[type="date"], input[type="password"], input[type="search"], select.form-control, select.form-select, textarea.form-control`
     — `width: 100%`, `min-height: 40px`, `padding: 0.55rem 0.85rem`, `border: 1px solid var(--color-border)` (вместо громоздких `2px`), `border-radius: var(--radius-md)`, `background: var(--color-surface)`, `color: var(--color-text-primary)`, `font: inherit`, `color-scheme: light` / `[data-theme="dark"] { color-scheme: dark }` (чтобы нативная иконка календаря у `type="date"` была видимой в тёмной теме!).
   - Для `select.form-control, select.form-select`: `appearance: none`, единая SVG-стрелка, `padding-right: 2.25rem`, `cursor: pointer`.
   - **Сетка `.form-row` и `.col-md-*`:**
     - `.form-row { display: flex; flex-wrap: wrap; gap: 0.85rem; margin-bottom: 1rem; }` (с `align-items: flex-end` там, где кнопка стоит рядом с полем, либо не ломать вертикальное выравнивание с подсказками — проверить на `SectorTrafficLight`!).
     - Пропорциональные классы (все с `min-width: 0`):
       - `.col-md-2 { flex: 2 1 110px; }`
       - `.col-md-3 { flex: 3 1 140px; }`
       - `.col-md-4 { flex: 4 1 170px; }`
       - `.col-md-6 { flex: 6 1 210px; }`
     - На `@media (max-width: 640px)`: все `.col-md-*` переходят в `flex: 1 1 100%` (одна колонка без сжатия полей).
   - **Кнопки (исправление D5 и отказ от градиентов):**
     - `.btn`: **убрать `flex: 1`**! Базово: `display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; min-height: 40px; padding: 0.5rem 1rem; border-radius: var(--radius-md); font-weight: 600; font-size: 0.9rem; white-space: nowrap; cursor: pointer; border: 1px solid transparent; transition: background, border-color, color, transform`.
     - Растягивание оставить **только** в `.button-group > .btn { flex: 1; }`.
     - `.btn-primary`: сплошной `background: var(--color-primary); color: var(--color-on-primary)` (без `linear-gradient`).
     - `.btn-secondary`: спокойная структурная кнопка (`background: var(--color-surface); color: var(--color-text-primary); border-color: var(--color-border)` с hover `var(--color-surface-hover)` и `var(--color-border-hover)` — вместо старого тёмно-серого градиента).
     - `.btn-fetch`: компактная квадратная/узкая кнопка `min-width: 40px; width: 40px; padding: 0; background: var(--color-surface-subtle); color: var(--color-primary); border-color: var(--color-border)`.
     - `.btn-sm`: `min-height: 32px; padding: 0.25rem 0.65rem; font-size: 0.8rem;` (для кнопок внутри таблиц: «Закрыть», «Удалить», «Снять событие»).
     - `.btn:disabled`: `opacity: 0.55; cursor: not-allowed; transform: none;`.
   - **Ошибки и подсказки:**
     - `.form-error`: `color: var(--color-danger); font-size: 0.85rem; margin: 0.45rem 0; font-weight: 500;`.
     - `.field-hint`: `color: var(--color-text-muted); font-size: 0.8rem;`.

2. **Облегчить `src/styles/components.css` (< 200 строк):**
   - `.calculator-container`: плоская поверхность `background: var(--color-surface); border: 1px solid var(--color-border); box-shadow: var(--shadow-sm); border-radius: var(--radius-lg); padding: 1.5rem 1.75rem;` (один уровень elevation вместо тяжёлого `--shadow-lg`).
   - `.result span`, `.deposit-highlight span`, `.tax-highlight span`, `.fx-table td`, `.gates-table td`, `.adv-table td`, `.ladder-table td`: обязательный `font-variant-numeric: tabular-nums`.
   - `.deposit-highlight`, `.tax-highlight`, `.final-deposit`: заменить `border-left: 3–4px` на аккуратную рамку `1px solid var(--color-*-border)` + мягкий фон `var(--color-*-light)` и `border-radius: var(--radius-md)`.
   - `.table-scroll`: `width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch;`.
   - `.fx-table`: добавить hover-подсветку `tbody tr:hover { background: var(--color-surface-hover); }`.

### Часть 4. Распил `advisor.css` и чистка `calculators.css` / `layout.css`
1. **Распил `src/styles/advisor.css` (487 строк → 2 файла < 260 строк каждый):**
   - Перенести блок `.portfolio-*` и `.nav-*` (строки ~404–487) в новый `src/styles/portfolio.css`.
   - В обоих файлах убрать `border-left: 3px` и `!important` (`.adv-priority`, `.adv-binding`, `.gates-disclaimer`, `.portfolio-events li`, `.nav-badge`) → единый стиль с `1px solid var(--color-*-border)` и `border-radius: var(--radius-sm)`.
2. **`src/styles/calculators.css`:**
   - Удалить дублирующийся `.form-select` (он уже унифицирован в `forms.css`).
   - `.traffic-red`, `.traffic-yellow`, `.traffic-green` перевести на `var(--color-danger*)`, `var(--color-warning*)`, `var(--color-success*)` (полный контраст AA в обеих темах, 0 хардкод-hex).
3. **`src/styles/layout.css`:**
   - Заменить `color-mix(in srgb, var(--color-surface), #000 18%)` (строки 178, 190) на `var(--color-border-hover)`.
   - Стилизовать правую группу шапки так, чтобы `#auth-root` и `#themeToggle` не конфликтовали по высоте (`gap: 0.75rem`, `flex-shrink: 0`).
4. **`src/main.ts`:**
   - Порядок импорта стилей: `tokens.css` → `base.css` → `layout.css` → `forms.css` → `components.css` → `calculators.css` → `modal.css` → `advisor.css` → `portfolio.css`.

### Часть 5. Доступная модалка (`src/app/components/ui/AppModal.vue` + `src/styles/modal.css`)
1. Создать `src/app/components/ui/AppModal.vue` (< 110 строк):
   - Пропсы: `open: boolean`, `title: string`; emit: `close: []`.
   - Рендерить через `<Teleport to="body">` при `v-if="open"`.
   - Разметка:
     - backdrop `.modal` (`@click.self="emit('close')"`);
     - контейнер `.modal-content` с `role="dialog"`, `aria-modal="true"`, `:aria-labelledby="titleId"` (уникальный id на экземпляр через счётчик модуля);
     - шапка `.modal-header`: `<h2 :id="titleId">{{ title }}</h2>` + `<button ref="closeBtn" type="button" class="modal-close" aria-label="Закрыть" @click="emit('close')">×</button>`;
     - тело `.modal-body` со `<slot />`.
   - Жизненный цикл фокуса и клавиатуры:
     - при переходе `open: false → true`: запомнить `previousFocus = document.activeElement as HTMLElement | null`, повесить `document.addEventListener("keydown", onKeydown)` (`e.key === "Escape"` → `emit("close")`), на `nextTick` перевести фокус на кнопку закрытия (`closeBtn.value?.focus()`);
     - при переходе `open: true → false` и в `onUnmounted`: снять `keydown`-слушатель и вернуть фокус на `previousFocus?.focus()` (если элемент всё ещё в DOM).
2. Обновить `src/styles/modal.css` (< 90 строк): единый стиль `.modal`, `.modal-content`, `.modal-header`, `.modal-close`, `.modal-body` (гибкий скролл внутри `.modal-body` с `min-height: 0; overflow-y: auto`).
3. Перевести 2 существующие модалки:
   - `BankCalculator.vue` (убрать ручной `<div class="modal">` и `<span class="close">`, обернуть список месяцев в `<AppModal :open="modalOpen" title="Детали вычислений" @close="modalOpen = false">`).
   - `BondCalculator.vue` (аналогично: `<AppModal :open="isModalOpen && Boolean(result?.events.length)" title="Детали вычислений" @close="closeModal">`; при этом `BondCalculator.vue` станет короче ~280 строк, с запасом под лимит 300!).

### Часть 6. `SessionAuthControl.vue` — Popover вместо inline-формы
1. Обернуть виджет в контейнер с `position: relative`.
2. При `!authenticated`:
   - кнопка «Войти для записи» (`type="button"`, `:aria-expanded="formOpen"`, `aria-haspopup="dialog"`) открывает выпадающую панель `.session-popover` (`position: absolute; right: 0; top: calc(100% + 8px); z-index: 200; width: 280px; max-width: calc(100vw - 2rem); background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); padding: 1rem;`).
   - Внутри поповера: подпись «Токен записи», `<input ref="tokenInput" v-model="token" type="password" class="form-control" autocomplete="off" ...>`, кнопка `.btn.btn-primary` «Войти» и `.form-error` (`role="alert"`) при ошибке.
   - Закрытие поповера по `Escape` и клику вне виджета (с обязательным снятием слушателей в `onUnmounted`). При открытии — автофокус в поле токена (`nextTick`).
3. Все стили используют **только** токены `var(--color-*)` (удалить `var(--border-color, #ccc)` и `#dc2626`).
4. **Инвариант безопасности:** `useSessionAuth.ts` не ослабляется — токен очищается сразу, в `console.*`/`localStorage` не попадает, событие `auth:required` продолжает автоматически открывать поповер.

### Часть 7. Точечные исправления в SFC (токены, ошибки, `.table-scroll`)
1. **Несуществующие переменные и хардкод цветов:**
   - `BondCalculator.vue`: `var(--color-accent)` → `var(--color-primary)`, `var(--color-warning, #b45309)` → `var(--color-warning)`.
   - `BondLadderTable.vue`: `var(--color-accent)` → `var(--color-primary)`, `#ffffff` → `var(--color-on-primary)`, `var(--color-warning, #b45309)` → `var(--color-warning)`.
   - `BondLadderSummary.vue`: `var(--color-warning, #b45309)` → `var(--color-warning)`, заменить `border-left: 3px` в `.over-budget` на `1px solid var(--color-warning-border)` + `background: var(--color-warning-light)` + `border-radius: var(--radius-sm)`.
2. **Семантический класс ошибок `.form-error` (`role="alert"`):**
   - Заменить `class="field-hint"` на `class="form-error" role="alert"` для **сообщений об ошибках** в 12 файлах из D9 (`BankCalculator`, `BondCalculator`, `BondAutoloadBar`, `BondLadder`, `BondLadderTable`, `RetailCalculator`, `CurrencyCalculator`, `MetalsCalculator`, `RealestateCalculator`, `ForecastBook`, `SectorTrafficLight`, `ChartView`).
   - Обычные подсказки, счётчики, `loading` («загрузка…») и «нет данных» в `MarketDashboard` оставлять в `.field-hint`.
3. **Горизонтальный скролл таблиц:**
   - Обернуть в `<div class="table-scroll">` все `<table>`, которые сейчас не имеют собственной scroll-обёртки (`PortfolioView` ×3, `PortfolioPlanPanel`, `ForecastBook` ×2, `SectorTrafficLight`, `AdvisorGatesPanel`, `AdvisorTax`, `AdvisorAllocationTable`, `MarketDashboard`, `FxCompareResult`, `MetalsCalculator`, `RealestateCalculator`).

### Часть 8. `src/ui/theme.ts` — системная тема, SVG-иконки, событие `theme:changed`
1. При инициализации:
   - читать `localStorage.getItem("theme")`;
   - если значение не `"light"` и не `"dark"` → брать системное `window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"`;
   - применить `data-theme` на `document.documentElement`.
2. Обновление иконки кнопки `#themeToggle`:
   - заменить emoji `🌙`/`☀️` на чистые 18×18 SVG-иконки (луна для светлой темы, солнце для тёмной), создаваемые через безопасный `document.createElementNS("http://www.w3.org/2000/svg", ...)` (никакого `innerHTML`, `AGENTS.md` §7), плюс обновлять `aria-label` («Включить тёмную тему» / «Включить светлую тему»).
3. При каждом переключении диспатчить `document.dispatchEvent(new CustomEvent("theme:changed", { detail: { theme: next } }))` (контракт для Этапа 4C — перекраска `lightweight-charts`).

---

## 🛡 Граничные случаи & Защита архитектуры

1. **Безопасность и запреты (`AGENTS.md` §7):**
   - В `src/ui/theme.ts` **не использовать `innerHTML`** для вставки SVG — только `document.createElementNS` + `replaceChildren(...)`.
   - `SessionAuthControl.vue` не должен логировать введённый токен, менять `autocomplete="off"` или хранить токен после `login()`.
2. **Лимиты размера (`AGENTS.md` §6.1):**
   - `BondCalculator.vue` сейчас 292 строки — замена inline-модалки на `AppModal.vue` должна его сократить; следить, чтобы ни один правленый `.vue`/`.css`/`.ts` файл не перешагнул **300 строк**.
   - Особое внимание к `PortfolioView.vue` (278 строк) — добавление 3 обёрток `<div class="table-scroll">` даст +6 строк (= 284, в пределах лимита).
3. **Утечки слушателей:**
   - `AppModal.vue` и `SessionAuthControl.vue` обязаны снимать глобальные `keydown`/`click` слушатели в `onUnmounted` (и при закрытии модалки/поповера).
4. **Контраст в тёмной теме:**
   - `input[type="date"]` должен иметь `color-scheme: dark` под `[data-theme="dark"]`, иначе иконка календаря остаётся чёрной на тёмном фоне.
   - `.btn-primary` в тёмной теме: проверить контраст `--color-on-primary` на `--color-primary` (≥ 4.5:1).
5. **Кнопки в таблицах и заголовках:**
   - После удаления `flex: 1` из `.btn` проверить `.button-group` во всех калькуляторах (кнопки «Рассчитать» / «Очистить» должны сохранять равную ширину за счёт `.button-group > .btn { flex: 1 }`), а кнопки в шапках (`MarketDashboard`, `ForecastBook`, `ChartView`, `PortfolioView`) больше не растягиваются.

---

## 🧪 Проверочные кейсы (автоматические ворота + ручной smoke)

### Автоматические `grep` и сборочные ворота
| # | Проверка | Ожидание |
|---|---|---|
| 1 | `npm run typecheck && npm run typecheck:node` | exit 0 |
| 2 | `npm test` | 388/388 зелёные (без правки тестов) |
| 3 | `npm run build` | `dist/` и `dist/server/server.js` собраны |
| 4 | `grep -rnE "as any\|@ts-ignore" src/ server/` | 0 совпадений |
| 5 | `grep -rnE "#[0-9a-fA-F]{3,6}" src/styles/ src/app/components/` | совпадения **только** в `src/styles/tokens.css`, data-URI стрелке `select` и `ChartView.vue` (Этап 4C) |
| 6 | `grep -rnE "var\(--(color-accent\|border-color)\)" src/` | 0 совпадений |
| 7 | `grep -rn "innerHTML" src/` | 0 совпадений |
| 8 | `wc -l src/styles/*.css` | каждый файл `< 300` строк |

### Ручной визуальный и функциональный smoke (Light + Dark × 1440 px + 390 px)
1. **Инпуты и селекты:** открыть «Портфель» (`pf-account`, `pf-class`, `pf-date`, `pf-maturity`), «Книгу» (`book-target`, `book-obs-date`), «Лестницу» (все 9 `<select>`), «Советник» (`adv-preserve`), «Облигации» (`bond-frequency`) — все контролы выглядят одинаково аккуратно, в тёмной теме иконка календаря видна.
2. **Сетка `.col-md-2/3/4/6`:** проверить «Светофор» (формы маржи и события), «Книгу» (4-колоночные ряды), «Портфель» (3-колоночный ряд количество/цена/дата) на 1440 px и 390 px (на 390 px складываются в 1 колонку без переполнения).
3. **Модалка `AppModal`:** в «Банковском» (ввести 100 000 / 12 / 10%, чекбокс «Показать вычисление» → «Рассчитать») и «Облигациях» — открывается модалка, фокус внутри, закрывается по `×`, по клику вне окна и по `Escape`, фокус возвращается.
4. **Авторизация (popover):** на ширине 900 px и 390 px клик «Войти для записи» открывает поповер, шапка не разваливается и не переносится; закрывается по `Escape` и клику снаружи; вход с `DATA_TOKEN` и выход работают как в `881eaf9`.
5. **Ошибки и контраст:** вызвать ошибку валидации в «Банковском» (пустой период) и «Книге» — текст красный (`--color-danger`), не серый. Проверить бейджи `.traffic-red/yellow/green` в «Светофоре» и `.badge.manual` в «Лестнице» в обеих темах.
6. **Таблицы на 390 px:** открыть «Портфель», «Рынок/Светофор», «Книгу», «Советник» — таблица скроллится горизонтально внутри `.table-scroll`, страница целиком не имеет горизонтального скролла.
7. **Регрессия расчётов:** Банк `100 000 / 12 мес / 10% / реинвест` → те же суммы; переключение темы сохраняется в `localStorage`, при очистке `localStorage` подхватывается системная тема.

---

## DoD (из `AGENTS.md` §9 + условия владельца)

- [ ] **Предусловие (б):** подтверждён ручной клик-смок `881eaf9` в iframe AI Studio до старта
- [ ] **Шаг 0 (а):** диагностика перепроверена на локальном `origin/master`, расхождения задокументированы в отчёте кодера
- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все 388 тестов зелёные
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] dev-smoke: `GET /` = 200, `/api/*` отвечают, все 12 вкладок монтируются без ошибок в консоли
- [ ] все 4 базовых калькулятора + Облигации/Лестница/Недвижимость/Советник пересчитывают без расхождений; модалки «Показать вычисление» открываются и закрываются по `Escape`
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] все изменённые/новые файлы `< 300` строк (`advisor.css` и `components.css` распилены), функции `< 80` строк
- [ ] 0 хардкод-цветов вне `tokens.css` (кроме SVG data-URI и `ChartView.vue`, вынесенного в Этап 4C); 0 `innerHTML`; 0 `alert()`
- [ ] проверено на 1440 px и 390 px в Light и Dark темах (WCAG AA, `:focus-visible`, `prefers-reduced-motion`)
- [ ] все `shortcut:`-маркеры (если появятся) отражены в `docs/tech-debt.md`
- [ ] отчёт кодера завершается списком пропущенного и оставшихся рисков

---

## Не входит (non-goals Этапа 1)

- Переход на левый Sidebar, изменение `.app-header`/`.tab-subnav`, расширение `max-width: 1060px`, URL-хэши → **Этап 2**.
- `AppDrawer`, KPI-полосы, под-вкладки в «Портфеле» и «Советнике» → **Этап 3**.
- Темизация `lightweight-charts` и легенда в `ChartView.vue`, перестройка «Рынка» и «Книги» → **Этап 4**.
- Реактивный пересчёт калькуляторов, `StackedBar`/`CompareBars`, скелетоны и тосты → **Этап 5**.
- Новые npm-пакеты (Tailwind, шрифтовые пакеты, UI-библиотеки, иконки).
- Правки `src/shared/*`, `server/*`, `use*.ts`.

## Ловушки

- **Скролл внутри `AppModal`:** в `BankCalculator.vue` и `BondCalculator.vue` списки деталей могут содержать десятки строк — `.modal-content` обязан оставаться `display: flex; flex-direction: column; max-height: 85vh`, а `.modal-body` иметь `min-height: 0; overflow-y: auto` (иначе таблица событий в `BondCalculator` обрежется без прокрутки).
- **`<Teleport to="body">` и scoped-стили:** если `BankCalculator.vue` или `BondCalculator.vue` стилизуют содержимое внутри `<AppModal>` через `<style scoped>`, Vue 3 сохраняет `data-v-*` на слотовом контенте, но сам `.modal-body` должен стилизоваться в `src/styles/modal.css` (или внутри `AppModal.vue`), чтобы не зависеть от родительского scope.
- **Popover в `.app-header`:** у `.app-header` не должно быть `overflow: hidden`, иначе `.session-popover` обрежется по нижней границе шапки. На узком экране (`< 480 px`) проверить `right: 0` относительно шапки, чтобы поповер не улетал за левый край (`max-width: calc(100vw - 2rem)`).
- **`BondLadder.vue` + `SectorTrafficLight.vue` с кнопками в `.form-row`:** после фикса `.col-md-2/3/4` в `SectorTrafficLight.vue:103,121` кнопка находится внутри `.form-group.col-md-4`/`.col-md-3` без `<label>` — выравнивать такие ряды с `align-items: flex-end` (или задать аккуратный отступ), чтобы кнопка сидела ровно на линии инпутов, а не прилипала к верхнему краю.
- **`BondLadderTable.vue` `.badge.manual`:** раньше `background: var(--color-accent)` не резолвился, и белый текст `#ffffff` пропадал на светлом фоне — после замены на `var(--color-primary)` и `var(--color-on-primary)` обязательно визуально проверить бейдж в обеих темах.
