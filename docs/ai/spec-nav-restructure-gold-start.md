# ТЗ: Реструктуризация навигации + золото на старте

> **Статус:** **УТВЕРЖДЕНО ВЛАДЕЛЬЦЕМ (2026-12-18):** В1 = `1а-session`, В2 = `2б` (последним), В3 = `3а` (переключатель + редирект), В4 = подтверждено (`13 → 12`). Готово к передаче кодеру.
> **Дата:** 2026-12-18 · **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
> **База:** локальный `HEAD 776d05b` = `origin/master` (137 файлов / 1280 тестов, все гейты зелёные)
> **Зависимости и БД:** `0` новых npm-пакетов, `0` миграций SQLite, `0` правок `server/*` и `src/shared/*`
> **Разбиение:** 2 атомарных коммита — **Коммит A** (реструктуризация сайдбара + слияние «Лестницы» в «Облигации» через `BondsWorkspace.vue` + редирект `#ladder` + TDD-тест) и **Коммит B** (старт с золота `xauusd` + проверка handoff на уже смонтированный `ChartView` + `pnpm docs:sync` + TDD-тест)

---

## 0. Шаг 0 архитектора (факты) и обязательный Шаг 0 кодера

### 0.1. Что зафиксировано архитектором в контейнере (срез `9501120`) и по базе `776d05b`

> Контейнер AI Studio отстаёт от локального `HEAD 776d05b` (в контейнере нет вкладки «Рейтинг» / `screener`, `chart-tickers.ts`, `loadSavedTicker()`, `pnpm docs:sync` и порядка `initTabs()`-первым из `TD-54`). Факты ниже разведены на проверенные в коде контейнера и требующие сверки на `HEAD 776d05b`.

**Проверено в коде контейнера:**
1. **`index.html` (`286` стр. в контейнере; на `776d05b` с `#tab-screener` близко к `~300`):**
   - `<nav class="sidebar-nav" role="tablist" aria-orientation="vertical">`: `Управление` (`portfolio`, `advisor`, `bonds`, `ladder`) → `Данные` (`market`, локально `screener`, `chart`, `book`) → `Калькуляторы` (`bank.active`, `retail`, `currency`, `metals`, `realestate`).
   - У каждой `.nav-item`: `id="tab-<id>"`, `data-tab`, `data-group`, `data-group-label`, `data-title`, `title`, `aria-selected`, `aria-controls="panel-<id>"`.
   - Хлебные крошки в `.topbar-breadcrumb` (`index.html:208–210`) статически содержат `Калькуляторы / Банковский`.
   - Панели: `#panel-bonds` (`data-layout="calc"`, `#bonds-root`) и `#panel-ladder` (`data-layout="calc"`, `#ladder-root`).
2. **`src/ui/tabs.ts` (`173` стр.):**
   - `defaultTab` берётся из `.nav-item.active?.dataset.tab ?? "bank"` (`:5`, `:167`).
   - `resolveHashTab()` ищет совпадение перебором `.nav-item` (`dataset.tab === raw`) — без CSS selector injection.
   - `onNavKeydown` (`ArrowDown`/`ArrowUp`/`Home`/`End`) обходит `.nav-item` в порядке DOM — автоматически подхватит новый порядок секций и пунктов.
   - `updateBreadcrumb` читает `target.dataset.groupLabel` и `target.dataset.title` — при переносе `#tab-bonds` **обязательно** менять оба атрибута `data-group="calc"` и `data-group-label="Калькуляторы"`.
   - `activateTab(tabId)` вызывает `setActiveTab(tabId, true)`.
3. **Все хвосты «Лестницы» и «Облигаций» в коде контейнера:**
   - `index.html:84–93` (`#tab-ladder`), `:230–233` (`#panel-ladder` / `#ladder-root`).
   - `src/main.ts:16,34` (`mountBondLadder`).
   - `src/app/mount.ts:4,30–34` (`BondLadder`, `mountBondLadder`), `:3,23–27` (`BondCalculator`, `mountBondsCalculator`).
   - `src/app/bond-ladder-store.ts` (`47` стр.) — in-memory singleton `manualRungs`, уже общий для `useBondCalculator` и `useBondLadder`.
   - `src/app/components/BondCalculator.vue` (`287` в контейнере / `234` на `HEAD`): `:4` импорт `activateTab`, `:69–71` `openLadder() → activateTab("ladder")`, `:200` кнопка «Открыть лестницу».
   - `src/app/components/BondLadder.vue` (`260` стр.): самодостаточный `.calculator-container`, `0` зависимостей от `tabs.ts`.
   - `src/app/components/useBondCalculator.ts` (`289/300` на `HEAD` — **в watch-list, НЕ трогать!**).
4. **Стили сайдбара (`src/styles/sidebar.css`, `158` стр.):**
   - `.app-shell.sidebar-collapsed .nav-section-label:first-child { display: none; }` (`:116`) — корректно скроет верхний разделитель после подъёма секции `Данные` на 1-е место.

### 0.2. Обязательный Шаг 0 кодера (выполнить на локальном `HEAD 776d05b` ДО первой правки)

```bash
git status --short && git log -5 --oneline
wc -l index.html src/main.ts src/app/mount.ts src/ui/tabs.ts \
      src/app/components/BondCalculator.vue src/app/components/BondLadder.vue \
      src/app/components/useBondCalculator.ts src/app/components/useChartData.ts \
      src/app/components/ChartView.vue src/app/components/chart-tickers.ts
grep -rnIE 'tab-ladder|ladder-root|panel-ladder|mountBondLadder|activateTab\("ladder"\)' \
      src/ index.html scripts/ docs/project-state.md
grep -rnIE 'chart-ticker|chart-tf|chart-provider|loadSavedTicker|activateTab\("chart"\)' \
      src/ index.html
Обязательно проверить и зафиксировать в отчёте сдачи:
Все места в src/, которые переводят пользователя на вкладку «График» (ScreenerTable.vue, BpifMonitorTable.vue, PortfolioView.vue, MarketDashboard.vue, SectorTrafficLight.vue и т.д.): пишут ли они только localStorage["chart-ticker"] + activateTab("chart"), или диспатчат событие? Критично: если стартовая вкладка = «График», то ChartView уже смонтирован на момент перехода из другой вкладки — переход обязан обновить тикер на уже смонтированном ChartView, а не рассчитывать на первый маунт!
Точный порядок bootstrap() в src/main.ts (initTabs() должен вызываться до mountChartView(), TD-54) и логику mountChartView() при уже активной #panel-chart.active.
Точный ключ золота в src/app/components/chart-tickers.ts (ожидается "xauusd", группа «Внешние», «Золото (XAU/USD)»).
Точную реализацию loadSavedTicker() в src/app/components/useChartData.ts и наличие DEFAULT_TICKER.
Как pnpm docs:sync (из AGENTS.md §13) парсит вкладки / *-root и какие файлы он обновляет.
Git-гигиена: никогда не использовать git add -A / git add . — стейджить только свои файлы поимённо.
1. Открытые вопросы владельцу (нужны явные ответы ДО кодинга)
#	Вопрос	Варианты	Рекомендация архитектора
В1	Золото на старте и поведение localStorage["chart-ticker"]	(1а-session) Стартовая вкладка = «График», дефолтный тикер = xauusd; текущий тикер хранить в sessionStorage (каждый новый запуск/вкладка браузера всегда стартует с золота xauusd, при этом F5 в текущей вкладке не сбивает выбранный тикер).
(1а-local) Стартовая вкладка = «График», дефолтный тикер = xauusd только при пустом localStorage["chart-ticker"] (если в браузере уже лежит сохранённый "IMOEX" / "SBER.TQBR" — откроется он; при #hash в URL уважается #hash).
(1а-strict) На чистом / всегда форсировать xauusd (игнорируя прошлый localStorage["chart-ticker"]).
(1б) Стартовая вкладка остаётся «Банковский», меняется только дефолтный тикер на «Графике» (IMOEX → xauusd).	(1а-session) — буквально выполняет требование №5 при каждом открытии приложения (в т.ч. в браузере владельца, где уже записан "IMOEX"), но не ломает F5 и переходы из «Рейтинга»/«Портфеля». URL #hash всегда имеет высший приоритет.
В2	Позиция «Облигаций» в группе «Калькуляторы»	(2а) Первым пунктом (до «Банковского»).
(2б) Последним пунктом (после «Недвижимости»).	(2б) Последним (после «Недвижимости») — сохраняет привычный порядок базовых калькуляторов (Банковский → Ретейл → Валюта → Драгметаллы → Недвижимость → Облигации). Оба варианта одинаковы по коду (перестановка 1 блока в index.html).
В3	Встройка «Лестницы» в «Облигации» и deep-link #ladder	(3а) Внутри «Облигаций» — сегментный переключатель Калькулятор | Лестница (<KeepAlive>, чтобы не терялись формы) + мягкий редирект со старого #ladder → вкладка «Облигации» с открытой под-вкладкой «Лестница» (с заменой URL на #bonds через history.replaceState).
(3б) Тот же переключатель, но без редиректа #ladder (неизвестный хэш падает на стартовую вкладку).	(3а) Переключатель + редирект #ladder — ~15 чистых строк в tab-hash.ts / tabs.ts, сохраняет старые закладки и любой внешний activateTab("ladder").
В4	Подтверждение удаления пункта «Лестница» и счётчика вкладок	Подтвердить, что отдельного пункта #tab-ladder / корня #ladder-root не остаётся, счётчик вкладок уменьшается на 1 (13 → 12), авто-блок AGENTS.md / docs/project-state.md обновляется через pnpm docs:sync.	Подтвердить.
**Ответы владельца (2026-12-18, зафиксированы до старта кодинга):**
- **В1 = (1а-session):** стартовая вкладка «График», дефолтный тикер `xauusd`; выбранный тикер хранится в `sessionStorage`; URL `#hash` приоритетнее.
- **В2 = (2б):** «Облигации» — последним пунктом «Калькуляторов» (после «Недвижимости»).
- **В3 = (3а):** сегментный переключатель «Калькулятор | Лестница» с `<KeepAlive>` + мягкий редирект `#ladder → #bonds` с открытой под-вкладкой «Лестница».
- **В4 = подтверждено:** `#tab-ladder` / `#ladder-root` удаляются, число вкладок `13 → 12`, авто-блок обновляется через `pnpm docs:sync`.

2. Архитектурный разбор & Blast Radius
2.1. Почему именно такое решение по каждому из 5 требований
Слияние «Лестницы» в «Облигации» через тонкую оболочку BondsWorkspace.vue (< 90 стр.):
BondCalculator.vue (234 стр. на HEAD), BondLadder.vue (~260 стр.) и useBondCalculator.ts (289/300 в watch-list) нельзя склеивать в один компонент — сразу пробьётся потолок 300 строк (AGENTS.md §6.1).
Выделяем тонкий контейнер src/app/components/BondsWorkspace.vue, который монтируется в #bonds-root вместо BondCalculator.vue.
Переключатель режимов (Калькулятор | Лестница) использует уже существующие классы .data-seg-group / .data-seg-btn / .data-seg-active (src/styles/data-workspace.css:114–138), с счётчиком ручных ступеней Лестница (N) при manualRungs.length > 0.
Оба дочерних компонента обёрнуты в <KeepAlive>: при переходе Калькулятор → Добавить в лестницу → Открыть лестницу → обратно в Калькулятор ни форма калькулятора (загруженный выпуск ISS), ни собранная лестница не сбрасываются. При этом BondLadder не монтируется до первого открытия под-вкладки «Лестница».
BondLadder.vue и useBondCalculator.ts (289/300) не изменяются вообще.
В BondCalculator.vue кнопка «Открыть лестницу» вместо activateTab("ladder") эмитит событие open-ladder (defineEmits, без onXxx-пропов!), которое BondsWorkspace.vue обрабатывает переключением под-вкладки на "ladder".
Порядок секций и пунктов навигации (index.html):
Секции сверху вниз: Данные → Управление → Калькуляторы.
Внутри Данные: График (#tab-chart) первым пунктом → Рынок (#tab-market) → Рейтинг (#tab-screener) → Книга прогнозов (#tab-book).
Внутри Управление: Портфель (#tab-portfolio) → Советник (#tab-advisor).
Внутри Калькуляторы: перенос #tab-bonds (с обновлением data-group="calc" и data-group-label="Калькуляторы") на позицию по решению В2; #tab-ladder и #panel-ladder (#ladder-root) удаляются.
data-layout панелей не меняется (#panel-bonds уже calc, #panel-chart уже fullbleed).
Deep-link #ladder без связи tabs.ts ↔ Vue:
Выделяем чистый без-DOM модуль src/ui/tab-hash.ts (< 45 стр.): TAB_ALIASES = { ladder: { tab: "bonds", subtab: "ladder" } } + resolveHashTarget(rawHash, validTabs).
В src/ui/tabs.ts сохраняем pendingSubtab (простое поле модуля) и экспортируем consumeTabSubtab(tabId): string | null, а также передаём subtab в detail события tab:changed.
Почему нужны оба механизма: на холодном входе /#ladder функция initTabs() выполняется до mountBondsCalculator() (TD-54) → BondsWorkspace.vue забирает "ladder" синхронно через consumeTabSubtab("bonds") в setup(). При переходе на #ladder после маунта (hashchange или activateTab("ladder")) срабатывает слушатель tab:changed в BondsWorkspace.vue (даже если вкладка bonds уже была активной!).
Золото (xauusd) на старте + TD-54 + уже смонтированный ChartView:
При выборе В1 = (1а-*):
В index.html: перенести active + aria-selected="true" с #tab-bank на #tab-chart, снять hidden и добавить active на #panel-chart (на #panel-bank — убрать active, добавить hidden), обновить статическую крошку .topbar-breadcrumb на Данные / График (0 FOUC до загрузки JS!).
В src/ui/tabs.ts: defaultTab fallback "bank" → "chart".
TD-54 порядок (initTabs() первым в bootstrap(), затем mountChartView()): при / #panel-chart активна → mountChartView() немедленно монтирует ChartView; при /#portfolio initTabs() деактивирует #panel-chart → mountChartView() сохраняет ленивую загрузку чанка lightweight-charts!
В src/app/components/useChartData.ts: DEFAULT_TICKER = "xauusd" (вынести чистую функцию resolveInitialTicker для TDD-теста; хранилище sessionStorage vs localStorage — строго по выбору В1).
Критическая защита cross-tab handoff: поскольку ChartView при старте на «Графике» уже смонтирован, все переходы «открыть тикер X на Графике» из «Рейтинга» / «Портфеля» / «Рынка» обязаны переключать тикер в живом инстансе ChartView (например, через единый хелпер openChartTicker(ticker) + событие chart:select-ticker, на которое ChartView/useChartData подписывается при маунте, + запись в storage на случай, если ChartView ещё не был смонтирован при входе с /#screener).
2.2. Blast Radius и бюджеты строк (< 300 файл, < 80 функция)
Коммит	Файл	Было (ориент.)	Цель	Изменение
A	index.html	~296	< 285	Новый порядок групп/вкладок, перенос #tab-bonds (data-group="calc", data-group-label="Калькуляторы"), удаление #tab-ladder + #panel-ladder/#ladder-root, перенос active/breadcrumb на #tab-chart (при В1 = 1а)
A	src/ui/tab-hash.ts	новый	< 45	Чистые функции resolveHashTarget / TAB_ALIASES (#ladder → bonds/ladder, без DOM и selector injection)
A	src/ui/tabs.ts	173	< 205	Дефолт "chart" (при В1 = 1а), интеграция resolveHashTarget, consumeTabSubtab(tabId), передача subtab в tab:changed, нормализация #ladder → #bonds через history.replaceState
A	src/app/components/BondsWorkspace.vue	новый	< 90	Тонкая оболочка для #bonds-root: .data-seg-group («Калькулятор | Лестница (N)»), <KeepAlive>, consumeTabSubtab("bonds") + слушатель tab:changed, @open-ladder
A	src/app/components/BondCalculator.vue	234	~232	Удалить импорт activateTab; openLadder() вызывает emit("open-ladder")
A	src/app/mount.ts	~155	~148	mountBondsCalculator монтирует BondsWorkspace; удалить BondLadder и mountBondLadder
A	src/main.ts	~60	~58	Удалить импорт и вызов mountBondLadder(); сверить порядок initTabs() до mountChartView()
A	src/ui/__tests__/tab-hash.test.ts	новый	< 70	TDD-тесты: #ladder алиас, обычные хэши, невалидный/инъекционный хэш, пустой хэш
B	src/app/components/chart-initial-ticker.ts	новый	< 45	Константа DEFAULT_CHART_TICKER = "xauusd", чистая resolveInitialTicker(...) и хелпер openChartTicker(ticker) (event + storage)
B	src/app/components/useChartData.ts	проверить в Шаге 0	< 280	Подключить DEFAULT_CHART_TICKER = "xauusd" (по схеме В1) и подписку на chart:select-ticker (с очисткой в onScopeDispose / onUnmounted)
B	Вкладки-отправители на «График» (список из Шага 0)	сущ.	+2 / −2	Перевести переход «на график по тикеру» на openChartTicker(ticker) (если сейчас пишут только localStorage без события)
B	src/app/components/__tests__/chart-initial-ticker.test.ts	новый	< 65	TDD-тесты выбора стартового тикера (xauusd по умолчанию, сохранение, валидация, очистка невалидного)
B	AGENTS.md, docs/project-state.md	авто	pnpm docs:sync	Актуализация счётчика вкладок (13 → 12) и списка корней
Что НЕ трогаем (инварианты и watch-list):
server/*, src/shared/*, package.json, data/invest.db — 0 правок.
src/app/components/BondLadder.vue, src/app/components/useBondLadder.ts, src/app/components/useBondCalculator.ts (289/300), src/app/components/useChartDrawings.ts (299/300), src/app/components/useChartRender.ts (290/300), src/shared/advisor-iis3-compare.ts (299/300), src/styles/chart-workspace.css.
3. Детальное ТЗ (псевдокод и контракты)
Коммит A — Навигация + «Лестница» внутри «Облигаций»
A1. Разметка index.html
В <nav class="sidebar-nav" role="tablist" aria-label="Разделы приложения" aria-orientation="vertical"> переставить секции:
Секция 1 — Данные: #tab-chart (первый!), #tab-market, #tab-screener, #tab-book (у всех data-group="data" data-group-label="Данные").
Секция 2 — Управление: #tab-portfolio, #tab-advisor (у всех data-group="manage" data-group-label="Управление").
Секция 3 — Калькуляторы: #tab-bank, #tab-retail, #tab-currency, #tab-metals, #tab-realestate + перенесённый #tab-bonds (на позицию по В2; у #tab-bonds строго data-group="calc" data-group-label="Калькуляторы").
Полностью удалить #tab-ladder из <nav> и <section id="panel-ladder">…</section> (вместе с #ladder-root) из <main>.
При В1 = (1а-*):
У #tab-bank: убрать active, поставить aria-selected="false"; у #panel-bank: убрать active, добавить hidden.
У #tab-chart: добавить active, поставить aria-selected="true"; у #panel-chart: добавить active, убрать hidden.
В .topbar-breadcrumb: .breadcrumb-group = Данные, .breadcrumb-title = График.
Проверить <meta name="description">: оставить корректное описание (можно убрать отдельное слово «лестница» или оставить «облигации и лестница» — на усмотрение).
A2. Чистый роутер хэшей src/ui/tab-hash.ts + src/ui/tabs.ts
src/ui/tab-hash.ts (чистый модуль без DOM):
Text
type TabTarget = { tab: string; subtab?: string; redirected: boolean }
const TAB_ALIASES = { ladder: { tab: "bonds", subtab: "ladder" } } // если В3 = (3а); иначе {}

function resolveHashTarget(rawHash: string, validTabs: ReadonlySet<string>): TabTarget | null:
  clean = rawHash.replace(/^#/, "").trim()
  if (!clean) return null
  if (validTabs.has(clean)) return { tab: clean, redirected: false }
  alias = TAB_ALIASES[clean]
  if (alias && validTabs.has(alias.tab)) return { ...alias, redirected: true }
  return null
src/ui/tabs.ts:
const FALLBACK_DEFAULT_TAB = "chart" (при В1 = 1а; "bank" при В1 = 1б).
Состояние модуля: let pendingSubtab: { tab: string; subtab: string } | null = null.
export function consumeTabSubtab(tabId: string): string | null: если pendingSubtab?.tab === tabId, обнулить и вернуть subtab, иначе null.
collectValidTabs(): new Set(Array.from(.nav-item).map(el => el.dataset.tab).filter(Boolean)).
В setActiveTab(tabId, syncHash, subtab?):
если subtab задан → записать pendingSubtab = { tab: tabId, subtab }.
обновить .nav-item, .tab-panel, breadcrumb.
диспатчить CustomEvent("tab:changed", { detail: { tab: tabId, subtab } }), если currentTab !== tabId || Boolean(subtab) (важно: повторный переход на #ladder, когда bonds уже открыт на калькуляторе, обязан переключить под-вкладку!).
если syncHash && window.location.hash !== "#" + tabId → window.location.hash = tabId.
При старте initTabs() и в onHashChange():
resolved = resolveHashTarget(window.location.hash, collectValidTabs()).
Если resolved?.redirected: вызвать setActiveTab(resolved.tab, false, resolved.subtab) и нормализовать URL без лишней записи в history: window.history.replaceState(null, "", "#" + resolved.tab).
Иначе: setActiveTab(resolved?.tab ?? defaultTab, false).
В activateTab(tabId):
Прогнать через resolveHashTarget(tabId, collectValidTabs()) → если алиас ("ladder"), активировать bonds с subtab: "ladder" и syncHash = true (обратная совместимость!).
A3. Оболочка src/app/components/BondsWorkspace.vue + правки BondCalculator.vue, mount.ts, main.ts
src/app/components/BondsWorkspace.vue (< 90 стр., 0 onXxx-пропов):
Константа UI_TEXT (§6.6): подписи Калькулятор, Лестница, aria-label переключателя Режим раздела облигаций.
type BondsSubTab = "calc" | "ladder".
const initial = consumeTabSubtab("bonds") === "ladder" ? "ladder" : "calc".
const activeSubTab = ref<BondsSubTab>(initial).
const { manualRungs } = useBondLadderStore() — только для показа счётчика ({{ manualRungs.length }}) на кнопке «Лестница», когда > 0.
В onMounted / onUnmounted: подписаться на document "tab:changed" → если detail.tab === "bonds" && detail.subtab === "ladder" → activeSubTab.value = "ladder".
Разметка:
Text
<div class="bonds-workspace">
  <div class="bonds-subnav">
    <div class="data-seg-group" role="tablist" aria-label="Режим раздела облигаций">
      <button role="tab" :aria-selected="activeSubTab === 'calc'" class="data-seg-btn" ...>Калькулятор</button>
      <button role="tab" :aria-selected="activeSubTab === 'ladder'" class="data-seg-btn" ...>
        Лестница <span v-if="manualRungs.length > 0">({{ manualRungs.length }})</span>
      </button>
    </div>
  </div>
  <KeepAlive>
    <BondCalculator v-if="activeSubTab === 'calc'" @open-ladder="activeSubTab = 'ladder'" />
    <BondLadder v-else />
  </KeepAlive>
</div>
Scoped-стили < 15 строк: .bonds-subnav { display: flex; justify-content: flex-start; margin-bottom: 0.75rem; } (только токены, никаких hex).
src/app/components/BondCalculator.vue:
Удалить import { activateTab } from "../../ui/tabs".
Добавить const emit = defineEmits<{ "open-ladder": [] }>().
function openLadder(): void { emit("open-ladder"); }.
src/app/mount.ts и src/main.ts:
В mount.ts: заменить BondCalculator на BondsWorkspace в mountBondsCalculator(); удалить импорт BondLadder и функцию mountBondLadder().
В main.ts: удалить импорт и вызов mountBondLadder(). Проверить, что initTabs() вызывается до mountChartView() (TD-54).
Коммит B — Золото (xauusd) на старте + cross-tab handoff + docs:sync
B1. Стартовый тикер src/app/components/chart-initial-ticker.ts + useChartData.ts
src/app/components/chart-initial-ticker.ts (< 45 стр.):
export const DEFAULT_CHART_TICKER = "xauusd";
export const CHART_TICKER_STORAGE_KEY = "chart-ticker";
export const CHART_SELECT_EVENT = "chart:select-ticker";
Чистая функция resolveInitialTicker(saved: string | null | undefined, isValid: (t: string) => boolean): string:
вернуть saved, если непустой и проходит isValid(saved) (включая кастомные <SECID>.TQBR по существующему правилу валидации тикера);
иначе вернуть DEFAULT_CHART_TICKER ("xauusd").
Хранилище (выбрать строго по ответу владельца на В1):
При В1 = (1а-session): readStoredTicker() / writeStoredTicker() работают с sessionStorage (в try/catch);
При В1 = (1а-local) или (1б): с localStorage (в try/catch);
При В1 = (1а-strict): при чистом старте без pending-handoff всегда возвращать DEFAULT_CHART_TICKER.
Единый хелпер перехода на график из других вкладок:
Text
export function openChartTicker(ticker: string): void:
  writeStoredTicker(ticker) // сработает, если ChartView ещё не смонтирован
  document.dispatchEvent(new CustomEvent(CHART_SELECT_EVENT, { detail: { ticker } })) // сработает, если уже смонтирован
  activateTab("chart")
src/app/components/useChartData.ts:
Заменить дефолт "IMOEX" в loadSavedTicker() на resolveInitialTicker(readStoredTicker(), isValidChartTicker).
Сохранять смену тикера через writeStoredTicker(next) (не ломая chart-tf и chart-provider).
Подписаться на CHART_SELECT_EVENT (document.addEventListener, очистка в onScopeDispose) → при получении валидного detail.ticker вызвать существующий метод смены тикера (тот же, что используется селектором/формой), чтобы мгновенно переключить уже смонтированный ChartView.
Вкладки-отправители (все, найденные в Шаге 0, напр. ScreenerTable.vue, BpifMonitorTable.vue и т.п.):
Перевести прямой localStorage.setItem("chart-ticker", ...) + activateTab("chart") на openChartTicker(ticker) (AGENTS.md §6.7).
B2. Синхронизация авто-документации
Выполнить pnpm docs:sync и проверить pnpm docs:check (exit 0). Проверить в git diff, что изменился только счётчик вкладок (13 → 12) и список корней (без #ladder-root).
4. Граничные случаи & Защита архитектуры
TD-54 и ленивый маунт ChartView:
Вход на / (без хэша) → #panel-chart.active → mountChartView() монтирует ChartView сразу; ResizeObserver / autoSize получает реальный clientWidth > 0, fullbleed (height: calc(100dvh - var(--topbar-height))) применяется с первого кадра без скачка.
Вход на /#portfolio или /#bank → initTabs() снимает .active и ставит hidden на #panel-chart до mountChartView() → чанк lightweight-charts не грузится до первого клика на «График».
Переход «Рейтинг / Портфель → График» на уже смонтированном ChartView:
Кейс: пользователь стартовал на / (ChartView смонтирован на xauusd) → ушёл в «Рейтинг → БПИФ» → кликнул AKMM.TQBR. Благодаря openChartTicker (CHART_SELECT_EVENT), живой ChartView переключается на AKMM.TQBR и не остаётся «залипшим» на xauusd.
Обратный кейс: пользователь стартовал на /#screener (ChartView ещё НЕ смонтирован) → кликнул AKMM.TQBR. writeStoredTicker сохранил AKMM.TQBR до activateTab("chart") → ChartView монтируется и сразу читает AKMM.TQBR.
Переключение под-вкладок «Калькулятор ↔ Лестница»:
<KeepAlive> сохраняет состояние обеих форм. При возврате с «Лестницы» в «Калькулятор» не должна самопроизвольно открываться модалка «Детали вычислений»; при добавлении облигации в «Лестницу» manualRungs обновляется реактивно (watch в useBondLadder.ts), и бейдж (N) в переключателе обновляется сразу.
Невалидный / инъекционный хэш (/#bad"selector, /#unknown):
resolveHashTarget использует Set.has() — 0 риска SyntaxError / DOM-инъекции; неизвестный хэш безопасно падает на defaultTab.
Отключённый sessionStorage / localStorage (приватный режим iframe):
Все чтения/записи завёрнуты в try/catch; при исключении тикер по умолчанию — xauusd, приложение не падает.
Инварианты AGENTS.md §6–§7:
Все новые/изменённые файлы < 300 строк, функции < 80 строк.
0 as any, @ts-ignore, v-html, alert(), тихих .catch(() => {}), onXxx-пропов в .vue, хардкода hex-цветов и новых npm-зависимостей.
Учесть слепое пятно TS 7 / .vue (vue-shim.d.ts): всю логику выбора хэша и стартового тикера держать в .ts-модулях, а BondsWorkspace.vue и BondCalculator.vue обязательно прогнать через живой браузерный смок.
5. Проверочные кейсы (TDD + браузерный смок)
5.1. Юнит-тесты (сначала тесты, потом код — AGENTS.md §5)
src/ui/__tests__/tab-hash.test.ts:
#chart при validTabs содержащем "chart" → { tab: "chart", redirected: false }.
#ladder → { tab: "bonds", subtab: "ladder", redirected: true } (при В3 = 3а).
"", "#", "#unknown", '#bonds" onclick=1' → null.
#ladder когда "bonds" отсутствует в validTabs → null.
src/app/components/__tests__/chart-initial-ticker.test.ts:
saved = null / "" → "xauusd".
saved = "IMOEX" (валидный) → "IMOEX" (при В1 = 1а-session / 1а-local / 1б).
saved = "SBER.TQBR" (валидный кастомный) → "SBER.TQBR".
saved = "INVALID!!!" (невалидный) → "xauusd".
5.2. Ручной браузерный смок (обе темы dark и light, 1440px и 390px)
#	Сценарий	Ожидаемый результат
С1	Чистый вход на / (без #hash, чистое хранилище)	Открывается вкладка «График» (Данные / График в крошке), активный пункт сайдбара — первый (График в Данные), на графике загружен xauusd (Золото XAU/USD), full-bleed на всю высоту без скроллбара, 0 ошибок в консоли
С2	Проверить порядок групп и пунктов в сайдбаре (1440px, свёрнутый 64px, мобильный drawer 390px) + клавиатура ArrowDown/ArrowUp/Home/End	Данные (График, Рынок, Рейтинг, Книга прогнозов) → Управление (Портфель, Советник) → Калькуляторы (вкл. Облигации на позиции В2); пункта «Лестница» нет; фокус стрелками идёт строго в новом порядке
С3	Открыть «Облигации» → проверить крошку → загрузить ОФЗ → нажать «Добавить в лестницу» → нажать «Открыть лестницу» → переключиться обратно в «Калькулятор»	Крошка = Калькуляторы / Облигации; появляется бейдж Лестница (1); клик «Открыть лестницу» переключает под-вкладку на Лестница и показывает добавленную ступень; возврат в Калькулятор сохраняет все поля формы и загруженный выпуск
С4	Прямой вход на /#ladder (холодный старт) и переход по #ladder при уже открытых «Облигациях» (при В3 = 3а)	Открывается вкладка «Облигации» сразу на под-вкладке «Лестница», URL мягко нормализуется в #bonds без ошибок
С5	Прямой вход на /#portfolio → проверка Network → затем переход на «График»	При старте на /#portfolio чанк ChartView/lightweight-charts не грузится; по клику на «График» график монтируется на xauusd с полной шириной
С6	Старт на / (xauusd) → «Рейтинг → БПИФ» → клик на переход к графику AKMM.TQBR	Уже смонтированный «График» открывается и сразу переключается на AKMM.TQBR (не остаётся на xauusd)
С7	Сменить тикер на SBER.TQBR, нажать F5 (проверить поведение по В1); открыть новую вкладку / (при 1а-session)	Поведение строго соответствует выбранному варианту В1
С8	Проверить обе темы (dark ↔ light), 1440px и 390px (мобильный drawer, переключатель в «Облигациях»)	Нет хардкода hex, нет горизонтального переполнения, 0 ошибок консоли
6. Definition of Done (AGENTS.md §9, полный)

Ответы владельца на В1–В4 получены и зафиксированы до старта кодинга

Шаг 0 кодера выполнен на локальном HEAD 776d05b; в отчёте приведены wc -l всех затронутых файлов и список всех cross-tab переходов на «График»

pnpm typecheck и pnpm typecheck:node — exit 0

pnpm test — все тесты зелёные (1280+, включая новые TDD-тесты tab-hash.test.ts и chart-initial-ticker.test.ts)

pnpm docs:sync выполнен, pnpm docs:check — exit 0 (счётчик вкладок 13 → 12)

pnpm build — успешно (dist/ + dist/server/server.js)

Все новые и изменённые файлы строго < 300 строк, все функции < 80 строк (watch-list useBondCalculator.ts, useChartDrawings.ts, useChartRender.ts не раздуты)

grep -rn "as any\|@ts-ignore\|v-html\|alert(" src/ server/ → 0 новых попаданий; 0 onXxx-пропов в .vue; 0 тихих .catch(() => {})

grep -rn "tab-ladder\|ladder-root\|panel-ladder\|mountBondLadder" src/ index.html → 0

Новых npm-зависимостей = 0; правок server/* и src/shared/* = 0; секреты не затронуты (AGENTS.md §7)

Браузерные смоки С1–С8 пройдены в обеих темах (dark и light) на 1440px и 390px, консоль 0 ошибок

2 поимённых коммита (A и B, без git add -A)

Отчёт исполнителя заканчивается честным списком пропущенного и оставшихся рисков
