# ТЗ Этапа 2 (P0): Новый App Shell — Sidebar + Top Bar + Fluid Workspace + URL-хэш

> **Автор:** Architect & TechLead (`docs/ai/architect.md`, §5 — полная задача).
> **База:** `origin/master` @ `324c871` (Этап 1 закрыт и подтверждён смоком; 388/388 тестов, `typecheck` ×2, `build` зелёные).
> **Родмап:** `docs/plan-ui-modernization.md` (§2, Этап 2).
> **Цель:** снять структурный потолок текущей двухэтажной шапки и узкого `.tab-panel { max-width: 1060px }`, перейти на современную двухколоночную рабочую оболочку (`Sidebar` + однострочный `Top Bar` + адаптивное рабочее пространство `calc: 1120px` / `wide: 1380px`), добавить синхронизацию вкладок с URL-хэшем и полную ARIA-семантику без поломки бизнес-логики, отложенного маунта и handoff-переходов.

---

## Шаг 0 (обязательный для кодера): сверка локальных исходников

Перед правкой кода сверь на локальном `origin/master`:
1. `src/app/mount.ts` — проверь, какие вкладки монтируются отложенно (`chart` точно; в AI Studio также `market` и `book`) и какие CSS-селекторы используются (`.tab-btn[data-tab="..."]`).
2. `index.html` — проверь набор `<meta>`-тегов и все 12 `#*-root` + `#auth-root` + `#themeToggle`.
3. `src/ui/tabs.ts`, `src/styles/layout.css`, `src/styles/tokens.css`, `src/main.ts` — сверь расхождения с таблицей ниже и зафиксируй их короткой строкой в отчёте сдачи (если расхождений нет — укажи «расхождений нет»).

---

## 🏗 Архитектурный разбор & Blast Radius

### Проблемы текущей оболочки (`324c871`)
1. **Узкий каркас для аналитических экранов:** все 12 экранов зажаты в `.tab-panel { max-width: 1060px }` (`src/styles/layout.css:154`). На десктопе `1440px` «Портфель», «Советник», «Рынок», «Книга» и «График» сидят «островком в пустоте», а 5–6-колоночные таблицы сжимаются в правую колонку.
2. **Двухэтажная навигация:** `.app-header` (3 группы) + `.tab-subnav` (подвкладки скрытой группой) требуют **2 клика** для перехода между группами и съедают ~120 px высоты экрана.
3. **Потеря контекста при перезагрузке:** активная вкладка не отражена в URL (`location.hash`), после `F5` пользователь всегда падает обратно на `Банковский`.
4. **Ловушка прямого перехода на отложенный `ChartView`:** в `src/main.ts:43–44` `mountChartView()` вызывается *до* `initTabs()`, и `mountChartView()` (`src/app/mount.ts:131–143`) слушает только `click` по `.tab-btn[data-tab="chart"]`, не слушая событие `tab:changed`. При открытии `/#chart` напрямую или возврате по кнопке «Назад» график не смонтируется.
5. **Узкий запас на 1024–1120 px:** после появления левого сайдбара `240px` вьюпорт `1024px` оставляет рабочей области `~720px` — текущий брейкпоинт `.calc-layout` (`max-width: 860px` с `minmax(420px, 500px) 1fr`) сожмёт правую колонку до `~260px`.
6. **Пробелы a11y в навигации:** в `index.html` нет `role="tablist"` / `role="tab"` / `aria-selected` / `aria-controls` / `role="tabpanel"`, нет мобильного drawer с возвратом фокуса.

### Blast Radius (все затрагиваемые файлы)

| Файл | Характер изменений | Лимит строк |
|---|---|---|
| `index.html` | Замена `.app-header` + `.tab-subnav` на `.app-shell` (`<aside class="sidebar">` + `.app-workspace` с `.topbar` и `<main>`). Все 12 `#*-root`, `#auth-root`, `#themeToggle` сохраняются 1-в-1. | < 220 |
| `src/styles/tokens.css` | Добавить 3 layout-токена в `:root`: `--sidebar-width`, `--sidebar-collapsed-width`, `--topbar-height`. | < 120 |
| `src/styles/sidebar.css` *(новый)* | Стили сайдбара, секций навигации, `.nav-item`, свёрнутого состояния (`.sidebar-collapsed`), мобильного slide-over drawer и `.sidebar-backdrop`. Подключается в `src/main.ts` сразу после `layout.css`. | < 180 |
| `src/styles/layout.css` | Переписать под `.app-shell`, `.app-workspace`, `.topbar`, `.topbar-breadcrumb`, `.app-main`, `.tab-panel[data-layout="calc\|wide"]`, обновлённые `.calc-layout` и `.calc-result`. Удалить мёртвые `.app-header`, `.tab-nav`, `.tab-subnav`, `.group-btn`, `.tab-btn`. | < 210 |
| `src/main.ts` | Добавить `import "./styles/sidebar.css";` после `layout.css`. Порядок `bootstrap()` сохраняется. | < 60 |
| `src/ui/tabs.ts` | Поддержка `.nav-item`, синхронизация URL-хэша (`#tabId` + `hashchange`), обновление хлебной крошки в `.topbar`, полная ARIA-семантика, сворачивание сайдбара (`localStorage`), мобильный drawer (backdrop, `Escape`, focus-management, `matchMedia`). **Экспорты `activateTab` и `initTabs` и событие `tab:changed` сохраняются 1-в-1.** | < 190 |
| `src/app/mount.ts` | Заменить `.tab-btn[data-tab="..."]` на `button[data-tab="..."]`; в `mountChartView()` (и любых других отложенных маунтерах) добавить подписку на `tab:changed` с отпиской после первого маунта. | < 160 |
| `src/app/components/SessionAuthControl.vue` | Точечно: добавить `white-space: nowrap;` на `.session-btn` (чтобы кнопка в `.topbar` никогда не переносилась в 2 строки на 360–390 px). | < 130 |

**Файлы, которые НЕ трогаются (инварианты):**
- `src/shared/*`, `server/*`, `src/app/api-client.ts`, `src/ui/theme.ts`, `src/app/components/ChartView.vue`, все 12 экранов-компонентов (кроме 1 CSS-строки в `SessionAuthControl.vue`), `package.json` (0 новых зависимостей).
- Контракт `tab:changed` (`new CustomEvent("tab:changed", { detail: { tab: tabId } })`), которым пользуются `usePortfolio.ts`, `usePortfolioNav.ts`, `usePortfolioPlan.ts`, остаётся полностью неизменным.
- Контракт `activateTab("ladder")`, вызываемый из `BondCalculator.vue:70`, остаётся полностью неизменным.

---

## 📋 Детальное ТЗ

### 1. Layout-токены (`src/styles/tokens.css`)
В `:root` добавить именованные константы (`AGENTS.md` §6.4):
```css
--sidebar-width: 240px;
--sidebar-collapsed-width: 64px;
--topbar-height: 56px;
```

### 2. Разметка App Shell (`index.html`)

Сохранить весь `<head>` (включая `<title>`, `<meta>` и favicon) без изменений. Заменить содержимое `<body>` до `<script type="module" src="/src/main.ts">` на `.app-shell`:

1. **Контейнер `<div class="app-shell">`** (состояния управляются классами `.sidebar-collapsed` на десктопе и `.drawer-open` на `< 1024px`).
2. **Backdrop для мобильного drawer:** `<div class="sidebar-backdrop" data-shell="backdrop" hidden></div>`.
3. **Левый сайдбар `<aside class="sidebar" id="app-sidebar" aria-label="Боковая навигация">`:**
   - **Шапка сайдбара (`.sidebar-header`, высота `var(--topbar-height)`):**
     - Бренд `.app-brand` (inline SVG-логотип 24×24 + `<span class="app-title">iCalc</span>`, `title="Инвестиционный калькулятор"`). Без подзаголовков, тегов версий и декоративных точек.
     - Кнопка сворачивания для десктопа: `<button type="button" class="icon-btn sidebar-collapse-btn" data-shell="collapse" aria-label="Свернуть боковую панель" aria-expanded="true">` (inline SVG 16×16).
     - Кнопка закрытия для мобильного drawer: `<button type="button" class="icon-btn sidebar-close-btn" data-shell="drawer-close" aria-label="Закрыть меню">` (inline SVG крестика 18×18, видна только на `< 1024px`).
   - **Навигация `<nav class="sidebar-nav" role="tablist" aria-label="Разделы приложения" aria-orientation="vertical">`:**
     Три логические секции с тихими заголовками `.nav-section-label` (**обычный регистр, не ALL CAPS**, без цветных плашек и emoji) и 12 кнопками `.nav-item`:
     - **Секция 1 — `Управление`** *(вверху как ключевой рабочий сценарий)*:
       1. `data-tab="portfolio"` — «Портфель»
       2. `data-tab="advisor"` — «Советник»
       3. `data-tab="bonds"` — «Облигации»
       4. `data-tab="ladder"` — «Лестница»
     - **Секция 2 — `Данные`**:
       5. `data-tab="market"` — «Рынок»
       6. `data-tab="chart"` — «График»
       7. `data-tab="book"` — «Книга прогнозов»
     - **Секция 3 — `Калькуляторы`**:
       8. `data-tab="bank"` — «Банковский» *(стартовая активная по умолчанию, если URL без `#хэша`)*
       9. `data-tab="retail"` — «Ретейл»
       10. `data-tab="currency"` — «Валюта»
       11. `data-tab="metals"` — «Драгметаллы»
       12. `data-tab="realestate"` — «Недвижимость»
   - **Атрибуты каждой кнопки `.nav-item`:**
     - `type="button"`
     - `class="nav-item"` (плюс `active` у `bank`)
     - `role="tab"`
     - `id="tab-<tabId>"`
     - `data-tab="<tabId>"`
     - `data-group="<manage|data|calc>"`
     - `data-group-label="<Управление|Данные|Калькуляторы>"`
     - `data-title="<Название раздела>"`
     - `title="<Название раздела>"` *(работает как тултип в свёрнутом `64px`-режиме)*
     - `aria-selected="true|false"`
     - `aria-controls="panel-<tabId>"`
     - Внутри: компактный inline `<svg class="nav-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` (1–2 геометрических примитива, без emoji) + `<span class="nav-label">Название</span>`.
4. **Правая рабочая колонка `<div class="app-workspace">`:**
   - **Однострочный sticky `<header class="topbar">` (высота `var(--topbar-height)` = `56px`):**
     - **Левая зона `.topbar-left`:**
       - Кнопка открытия меню на `< 1024px`: `<button type="button" class="icon-btn sidebar-open-btn" data-shell="drawer-open" aria-label="Открыть меню" aria-expanded="false" aria-controls="app-sidebar">` (inline SVG «бургер» 18×18).
       - Хлебная крошка `.topbar-breadcrumb`:
         ```html
         <div class="topbar-breadcrumb">
           <span class="breadcrumb-group" data-shell="breadcrumb-group">Калькуляторы</span>
           <span class="breadcrumb-sep" aria-hidden="true">/</span>
           <h1 class="breadcrumb-title" data-shell="breadcrumb-title">Банковский</h1>
         </div>
         ```
         *(Один `<h1>` на странице; чистый текст без капсул и пилюль; `overflow: hidden; text-overflow: ellipsis; white-space: nowrap`.)*
     - **Правая зона `.topbar-actions`:**
       - `<div id="auth-root"></div>`
       - `<button type="button" class="theme-toggle" id="themeToggle" aria-label="Переключить тему"></button>` *(иконку подставляет `src/ui/theme.ts`, хардкод emoji `🌙` из `index.html` убрать)*.
   - **Основная область `<main class="app-main">`:**
     12 секций `<section class="tab-panel" id="panel-<tabId>" role="tabpanel" aria-labelledby="tab-<tabId>" data-tab="<tabId>" data-layout="calc|wide">` (плюс `active` у `bank`), внутри каждой — её исходный `<div id="<tabId>-root"></div>`:
     - `data-layout="wide"`: `portfolio`, `advisor`, `market`, `book`, `chart` (`max-width: 1380px`).
     - `data-layout="calc"`: `bank`, `bonds`, `ladder`, `retail`, `currency`, `metals`, `realestate` (`max-width: 1120px`).

### 3. Стили (`src/styles/sidebar.css` + `src/styles/layout.css` + `src/main.ts`)

1. **`src/styles/sidebar.css`** (импорт в `src/main.ts` сразу после `layout.css`):
   - **Десктоп (`≥ 1024px`):**
     - `.sidebar`: `position: sticky; top: 0; height: 100vh; width: var(--sidebar-width); flex-shrink: 0; display: flex; flex-direction: column; background: var(--color-surface); border-right: 1px solid var(--color-divider); z-index: 110;`.
     - **Без CSS-transition на `width`** (композитор-only дисциплина; предотвращает layout-thrashing и лишние тики `ResizeObserver` в `ChartView`).
     - `.sidebar-header`: `height: var(--topbar-height); padding: 0 0.875rem 0 1rem; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; border-bottom: 1px solid var(--color-divider); flex-shrink: 0;`.
     - `.sidebar-nav`: `flex: 1; overflow-y: auto; padding: 0.75rem 0.625rem 1.25rem; display: flex; flex-direction: column; gap: 0.125rem;`.
     - `.nav-section-label`: `padding: 0.75rem 0.625rem 0.35rem; font-size: 0.75rem; font-weight: 600; color: var(--color-text-muted); white-space: nowrap;`. У первой секции `padding-top: 0.25rem`.
     - `.nav-item`: `width: 100%; min-height: 40px; padding: 0.5rem 0.625rem; display: flex; align-items: center; gap: 0.625rem; border: none; border-radius: var(--radius-md); background: transparent; color: var(--color-text-secondary); font: inherit; font-size: 0.875rem; font-weight: 500; text-align: left; white-space: nowrap; cursor: pointer; transition: background var(--transition), color var(--transition);`.
     - `.nav-item:hover`: `background: var(--color-surface-hover); color: var(--color-text-primary);`.
     - `.nav-item.active`: `background: var(--color-primary-light); color: var(--color-primary); font-weight: 600;` (**строго без `border-left`**!).
     - `.nav-label`: `overflow: hidden; text-overflow: ellipsis;`.
     - **Свёрнутое состояние (`.app-shell.sidebar-collapsed` на `≥ 1024px`):**
       - `.sidebar { width: var(--sidebar-collapsed-width); }`
       - `.sidebar-header`: центрирование, `.app-brand` скрыт (`display: none`) или скрыт `.app-title` (кнопка разворачивания остаётся видимой и центрированной `40×40px`!).
       - `.nav-label { display: none; }`
       - `.nav-item { justify-content: center; padding: 0.5rem; }`
       - `.nav-section-label`: превращается в тонкий разделитель (`font-size: 0; height: 1px; padding: 0; margin: 0.5rem 0.5rem; background: var(--color-divider);`, для первой секции `display: none`).
     - `.sidebar-close-btn` скрыта на `≥ 1024px`.
   - **Мобильный / планшет (`@media (max-width: 1023px)`):**
     - `.sidebar`: `position: fixed; inset: 0 auto 0 0; width: 264px; max-width: 82vw; height: 100dvh; z-index: 300; transform: translateX(-100%); transition: transform var(--transition); box-shadow: none;`.
     - `.app-shell.drawer-open .sidebar`: `transform: translateX(0); box-shadow: var(--shadow-lg);`.
     - `.sidebar-backdrop`: `position: fixed; inset: 0; z-index: 290; background: rgba(15, 23, 42, 0.45);`.
     - `.sidebar-collapse-btn { display: none; }`, `.sidebar-close-btn { display: inline-flex; }`.
     - `.nav-item { min-height: 44px; }` (мобильный touch-target ≥ 44 px).
     - Важно: на `< 1024px` класс `.sidebar-collapsed` не должен скрывать `.nav-label` / `.app-brand` внутри мобильного drawer! (Ограничить правила `.app-shell.sidebar-collapsed` медиа-запросом `@media (min-width: 1024px)`.)

2. **`src/styles/layout.css`:**
   - `.app-shell`: `min-height: 100vh; display: flex; background: var(--color-bg);`.
   - `.app-workspace`: `flex: 1; min-width: 0; display: flex; flex-direction: column;`.
   - `.topbar`: `position: sticky; top: 0; z-index: 100; height: var(--topbar-height); padding: 0 1.5rem; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; background: var(--color-surface); border-bottom: 1px solid var(--color-divider);`.
   - `.topbar-left`: `display: flex; align-items: center; gap: 0.625rem; min-width: 0;`.
   - `.topbar-breadcrumb`: `display: flex; align-items: center; gap: 0.4rem; min-width: 0; font-size: 0.925rem;`.
   - `.breadcrumb-group`, `.breadcrumb-sep`: `color: var(--color-text-muted); white-space: nowrap; flex-shrink: 0;`.
   - `.breadcrumb-title`: `font-size: 0.95rem; font-weight: 600; color: var(--color-text-primary); margin: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`.
   - `.topbar-actions`: `display: flex; align-items: center; gap: 0.5rem; flex-shrink: 0;`.
   - `.icon-btn` и `.theme-toggle`: единый стиль (`width: 36px; height: 36px` на десктопе, `40×40px` на `< 1024px`; `border: 1px solid var(--color-border); border-radius: var(--radius-md); background: transparent; color: var(--color-text-secondary); cursor: pointer;` — без тяжёлого `border: 2px`).
   - `.sidebar-open-btn`: `display: none;` на `≥ 1024px`, `display: inline-flex;` на `< 1024px`.
   - `.app-main`: `flex: 1; padding: 1.5rem 2rem 2.5rem; min-width: 0;` (на `< 768px`: `padding: 1rem 0.75rem 2rem;`; `.topbar` на `< 768px`: `padding: 0 0.75rem;`).
   - На `< 480px`: `.breadcrumb-group, .breadcrumb-sep { display: none; }` — название активного раздела всегда помещается рядом с кнопкой входа и переключателем темы без переноса.
   - `.tab-panel`: `display: none; width: 100%; margin: 0 auto;`
     - `.tab-panel[data-layout="calc"] { max-width: 1120px; }`
     - `.tab-panel[data-layout="wide"] { max-width: 1380px; }`
     - `.tab-panel.active { display: block; }`
   - `.calc-layout`:
     - `display: grid; grid-template-columns: minmax(360px, 460px) minmax(0, 1fr); gap: 1.5rem; align-items: start;`
     - `@media (max-width: 1100px)` → `grid-template-columns: 1fr;` и сброс sticky у `.calc-result` (`position: static; max-height: none; overflow-y: visible; padding-right: 0;`) — защищает ширины `1024–1100px` при открытом сайдбаре.
   - `.calc-result`: `position: sticky; top: calc(var(--topbar-height) + 1.25rem); max-height: calc(100vh - var(--topbar-height) - 2.5rem); overflow-y: auto; padding-right: 0.75rem;` (сохранить тонкий scrollbar).
   - Сохранить `.sr-only` (используется доступностью).

### 4. Навигация, URL-хэш, ARIA, сворачивание и мобильный drawer (`src/ui/tabs.ts`)

1. **Константы вверху модуля:**
   - `STORAGE_COLLAPSED_KEY = "icalc:sidebar-collapsed"`
   - `DESKTOP_MEDIA = "(min-width: 1024px)"`
2. **Внутреннее состояние:** `let currentTab = "";` и `let defaultTab = "bank";`.
3. **`setActiveTab(tabId: string, syncHash = false): void`:**
   - Находит `target` перебором `Array.from(navItems).find((el) => el.dataset.tab === tabId)` (**НЕ через querySelector с подстановкой строки!** — защита от CSS-selector injection из URL). Если не найден — `return`.
   - Обновляет все `.nav-item`:
     - `isActive = item.dataset.tab === tabId`
     - `item.classList.toggle("active", isActive)`
     - `item.setAttribute("aria-selected", String(isActive))`
     - `item.tabIndex = isActive ? 0 : -1`
   - Обновляет все `.tab-panel`:
     - `isActive = panel.dataset.tab === tabId`
     - `panel.classList.toggle("active", isActive)`
     - `panel.hidden = !isActive`
   - Обновляет хлебную крошку в `.topbar`:
     - `[data-shell="breadcrumb-group"].textContent = target.dataset.groupLabel ?? ""`
     - `[data-shell="breadcrumb-title"].textContent = target.dataset.title ?? target.textContent?.trim() ?? ""`
   - Если `currentTab !== tabId`:
     - `currentTab = tabId`
     - `document.dispatchEvent(new CustomEvent("tab:changed", { detail: { tab: tabId } }))`
   - Если `syncHash && window.location.hash !== \`\#${tabId}\``:
     - `window.location.hash = tabId;` *(безопасно в iframe, пишет в историю браузера, а повторный `hashchange` отсечётся по `tabId === currentTab` — двойного `tab:changed` не будет)*.
4. **`export function activateTab(tabId: string): void`:**
   - Вызывает `setActiveTab(tabId, true)` (чтобы handoff `Облигации → Открыть лестницу` также обновил `#ladder`, хлебную крошку и сайдбар).
5. **URL-хэш при старте и `hashchange`:**
   - `resolveHashTab(): string | null` — читает `window.location.hash.replace(/^#/, "")`; возвращает `tabId`, только если существует `.nav-item[data-tab="..."]` (перебор dataset), иначе `null`.
   - При старте `initTabs()`: определяет `defaultTab` по `.nav-item.active` (fallback `"bank"`). Активирует `resolveHashTab() ?? defaultTab` с `syncHash = false` (не засоряет чистый `/` хэшем `#bank`).
   - Слушатель `window.addEventListener("hashchange", ...)`: берёт `resolveHashTab() ?? defaultTab`; если `next !== currentTab`, вызывает `setActiveTab(next, false)`.
6. **Клавиатурная навигация внутри `role="tablist"`:**
   - По `ArrowDown` / `ArrowUp` / `Home` / `End` на `.sidebar-nav` перемещает фокус и активирует соответствующий `.nav-item` (WAI-ARIA Tabs pattern).
7. **Сворачивание сайдбара (десктоп):**
   - Чтение/запись `localStorage.getItem/setItem(STORAGE_COLLAPSED_KEY)` обернуть в `try/catch` (безопасно при отключённом storage).
   - Клик по `[data-shell="collapse"]` переключает `.sidebar-collapsed` на `.app-shell`, обновляет `aria-expanded` и `aria-label` («Свернуть боковую панель» / «Развернуть боковую панель»).
8. **Мобильный drawer (`< 1024px`):**
   - `openDrawer()`: добавляет `.drawer-open` на `.app-shell`, снимает `hidden` с `[data-shell="backdrop"]`, ставит `aria-expanded="true"` на `[data-shell="drawer-open"]`, `document.body.style.overflow = "hidden"`, переводит фокус на `[data-shell="drawer-close"]`.
   - `closeDrawer(restoreFocus = true)`: снимает `.drawer-open`, ставит `hidden` на backdrop, `aria-expanded="false"`, сбрасывает `document.body.style.overflow = ""`, при `restoreFocus` возвращает фокус на `[data-shell="drawer-open"]`.
   - Закрывается по: клику на `.nav-item` (`restoreFocus = false`), клику по backdrop, клику по `[data-shell="drawer-close"]`, `Escape`, и при переходе вьюпорта на `≥ 1024px` (`window.matchMedia(DESKTOP_MEDIA)`).

### 5. Устойчивый отложенный маунт (`src/app/mount.ts`)

1. В `mountChartView()` (и в `mountOnTabActivate()`, если присутствует локально):
   - Заменить селектор `.tab-btn[data-tab="..."]` на `button[data-tab="..."]`.
   - Добавить подписку на `tab:changed`:
     ```ts
     const onTabChanged = (event: Event): void => {
       const detail = (event as CustomEvent<{ tab?: string }>).detail;
       if (detail?.tab === "chart") {
         document.removeEventListener("tab:changed", onTabChanged);
         mountChart();
       }
     };
     document.addEventListener("tab:changed", onTabChanged);
     ```
   - При этом оставить проверку `panel?.classList.contains("active")` на случай уже активной панели.
   - Убрать зависимость от обязательного наличия кнопки-триггера только по `.tab-btn` — достаточно `tab:changed` (который `initTabs()` гарантированно диспатчит и при прямом `/#chart`, и при клике, и при `hashchange`, и при `activateTab("chart")`).

### 6. Точечная правка (`src/app/components/SessionAuthControl.vue`)
- Добавить `white-space: nowrap;` в `.session-btn` (1 строка), чтобы кнопка «Войти для записи» в `.topbar` никогда не ломалась на две строки на 360–390 px.

---

## 🛡 Граничные случаи & Защита архитектуры

1. **Прямой переход `/#chart`, `/#market`, `/#book`, `/#portfolio`:** `mount*()` регистрируют слушатели до `initTabs()`; затем `initTabs()` читает `location.hash` и диспатчит `tab:changed` → отложенные модули монтируются ровно один раз, `ChartView`'s `ResizeObserver` получает реальный `clientWidth > 0`.
2. **Битый URL-хэш (`/#unknown` или попытка инъекции):** `resolveHashTab()` ищет совпадение **перебором `dataset.tab`**, не подставляя сырую строку в `querySelector` — полностью исключает `SyntaxError` / CSS-selector injection.
3. **Нажатие «Назад» до голого `/`:** `location.hash === ""` → `hashchange` откатывает на `defaultTab` (`bank`).
4. **Сворачивание сайдбара на вкладке «График»:** без transition на `width`, `ResizeObserver` `ChartView` отрабатывает чисто за 1 тик.
5. **Скрытый `SessionAuthControl` при отсутствии `DATA_TOKEN`:** `#auth-root` рендерит пустой комментарий → `.topbar-actions` показывает только `#themeToggle`, раскладка не сдвигается.
6. **Размер и чистота (`AGENTS.md` §6–§7):** ни одного файла ≥ 300 строк, ни одной функции ≥ 80 строк, `as any`/`@ts-ignore` = 0, `innerHTML` = 0, `border-left` = 0, хардкод-hex вне `tokens.css` (и `ChartView.vue`, который в Этапе 4C) = 0, никаких новых npm-зависимостей.

---

## 🧪 Проверочные кейсы (ручные)

| # | Сценарий | Ожидание |
|---|---|---|
| 1 | Открыть `/` на `1440px` (Light и Dark) | Левый сайдбар `240px` (3 секции, 12 пунктов с SVG-иконками), sticky `.topbar` `56px` с крошкой `Калькуляторы / Банковский`, справа `#auth-root` + тема |
| 2 | Переключиться на `Портфель`, `Советник`, `Рынок`, `График` | Ширина рабочей области расширяется до `1380px` (`data-layout="wide"`), хлебная крошка обновляется, URL становится `#portfolio` / `#advisor` / `#market` / `#chart` |
| 3 | Нажать `F5` на `/#portfolio` и `/#chart` | После перезагрузки сразу открывается та же вкладка; на `/#chart` свечной и RS-графики рендерятся на полную ширину без сжатия |
| 4 | Открыть `/#invalid` | Без ошибок в консоли, открывается `Банковский` |
| 5 | Перейти `Банковский → Портфель → График`, нажать «Назад» дважды | Вкладки последовательно возвращаются `График → Портфель → Банковский` |
| 6 | В «Облигациях» добавить облигацию в лестницу и нажать «Открыть лестницу» | `activateTab("ladder")` переключает активный пункт сайдбара на `Лестница`, крошку на `Управление / Лестница`, URL на `#ladder` |
| 7 | На `1440px` свернуть сайдбар, перезагрузить страницу | Ширина `64px`, подписи скрыты, видны иконки с `title`-тултипами; состояние сохраняется после `F5`; на вкладке «График» графики плавно занимают освободившееся место |
| 8 | На `1050px` открыть «Банковский» и «Портфель» | `.calc-layout` переходит в 1 колонку, правая панель не сдавлена, горизонтального скролла страницы нет |
| 9 | На `390px` открыть меню бургером → выбрать «Рынок» → открыть снова → нажать `Escape` | Drawer плавно выезжает по `transform`, закрывается по выбору / backdrop / крестику / `Escape`, фокус возвращается на кнопку бургера, sticky-шапка `56px` (≤ 15% вьюпорта), кнопки в `.topbar` в одну строку |
| 10 | Нажать кнопку входа по токену в `.topbar` на `1440px` и `390px` | Popover не обрезается краем экрана, вход по `Enter`, запись в БД и выход работают без регрессий |

---

## ✅ Definition of Done (`AGENTS.md` §9)

- [ ] Выполнена сверка Шага 0 на локальных исходниках (репорт расхождений приложен)
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все 388 тестов зелёные без правки ассертов
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собраны чисто
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] `grep -rn "innerHTML" src/` → 0
- [ ] `grep -rn "border-left" src/styles/ src/app/components/` → 0
- [ ] `grep -rn "\.tab-btn\|\.group-btn\|\.tab-subnav\|\.app-header" src/ index.html` → 0 (нет мёртвых ссылок на старую шапку)
- [ ] Все новые и изменённые файлы `< 300` строк; функции `< 80` строк
- [ ] Пройдены проверочные кейсы #1–#10 в Light и Dark темах на `1440px`, `1050px`, `390px`
- [ ] Реплика сдачи заканчивается честным списком непроверенного и оставшихся рисков
