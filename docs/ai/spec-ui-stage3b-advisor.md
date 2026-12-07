# ТЗ — Этап 3B: Редизайн рабочего пространства «Советник» (`AdvisorCalculator` и 9 дочерних SFC)

> **Статус:** утверждено архитектором к реализации по родмапу `docs/plan-ui-modernization.md` (§2, Подэтап 3B).
> **База:** `origin/master` @ `90e3c60` (после Этапа 1 `324c871`, Этапа 2 `8353f45`, Этапа 3A `90e3c60`).
> **Исполнитель:** локальный Coder (`docs/ai/coder.md`).
> **Правила:** `AGENTS.md` (все файлы `< 300` строк, функции `< 80` строк, 0 `as any`/`@ts-ignore`, 0 хардкода цветов вне `src/styles/tokens.css`, 0 `border-left` акцентов, 0 новых npm-пакетов).

---

## 0. Обязательный предварительный шаг (Step 0 — аудит локальных исходников)

Перед началом правок перепроверь на локальном `origin/master` (`90e3c60`):
1. Размеры файлов в зоне изменений:
   - `src/app/components/AdvisorCalculator.vue` (ожидаемо ~234 стр.)
   - `src/app/components/AdvisorAllocationTable.vue` (~48 стр.)
   - `src/app/components/AdvisorSummary.vue` (~26 стр.)
   - `src/app/components/AdvisorStopBinding.vue` (~15 стр.)
   - `src/app/components/AdvisorGatesPanel.vue` (~114 стр.)
   - `src/app/components/AdvisorStressGrid.vue` (~19 стр.)
   - `src/app/components/AdvisorYield.vue` (~32 стр.)
   - `src/app/components/AdvisorTax.vue` (~71 стр.)
   - `src/app/components/AdvisorDeposit.vue` (~23 стр.)
   - `src/app/components/AdvisorAudit.vue` (~13 стр.)
   - `src/styles/advisor.css` (~207 стр.), `src/styles/gates.css` (~200 стр.)
2. Убедись, что в `index.html` секция `#panel-advisor` уже имеет `data-layout="wide"` (`1380px`) и `<div id="advisor-root"></div>`.
3. Если локальные исходники отличаются от описанных ниже — зафиксируй расхождения в отчёте до сдачи, но не ломай контракты `useAdvisor*.ts`.

---

## 1. Цель и продуктовая проблема

Сейчас экран «Советник» (`AdvisorCalculator.vue`) страдает от четырёх UX-проблем:
1. **Простыня из 9 карточек справа** внутри `.calculator-container > .calc-layout > .calc-result` — двойной elevation («карточки внутри карточки»), ключевые итоги, гейты G1–G8, стресс-сценарии и канон-отчёт разнесены на несколько экранов скролла.
2. **12 неструктурированных полей ввода слева** выталкивают таблицу аллокации (`AdvisorAllocationTable`) и пресеты ниже линии сгиба; при снятой авто-балансировке дисбаланс суммы долей (`Σ ≠ 100%`) заметен только в 9-м блоке (`AdvisorAudit`) в самом низу правой колонки.
3. **Пресеты и вердикт гейтов спрятаны:** кнопки пресетов зарыты в середине формы без индикации активного пресета (`План v2` всегда подсвечен `btn-primary`), а главный статус `Гейты G1–G8: PASS / FAIL / UNVERIFIED` виден только после прокрутки до 3-й карточки.
4. **Плоские стопки `<p>` и «мешок чипов»:** `AdvisorSummary`, `AdvisorYield`, `AdvisorTax`, `AdvisorDeposit` рендерят однородные `<p class="tax-info">`, в `AdvisorGatesPanel` веса кандидатов ERC/HRP/CVaR разбросаны хаотичными `.gates-chip`, а ошибка `401` при утверждении политики выводится серым `<small class="field-hint">`.

**Целевой результат:** структурированный финансовый рабочий стол шириной `1380px` в единой стилистике с Этапом 3A (`PortfolioView`) — 1-уровневый elevation, компактная шапка с пресетами и кликабельным вердиктом гейтов, сбалансированная 2-колоночная сетка (`460px` параметры слева + гибкая аналитика справа с 4 segmented-вкладками), вся ключевая картина над линией сгиба на `1440×900`.

---

## 2. Blast Radius и жёсткие границы (Anti-Scope)

### Изменяемые и создаваемые файлы
| Файл | Действие | Лимит строк |
|---|---|---|
| `src/app/components/AdvisorCalculator.vue` | переработать в рабочее пространство `.adv-workspace` (шапка + 2-колоночная сетка + 4 вкладки + блок утверждения политики + канон-отчёт) | `< 220` |
| `src/app/components/AdvisorParamsPanel.vue` | **создать** (вынос левой панели параметров из `AdvisorCalculator.vue`: 3 группы + сворачиваемые «Потоки, ставки и цели» + `AdvisorAllocationTable`) | `< 210` |
| `src/app/components/AdvisorAllocationTable.vue` | добавить полосу контроля `Σ = 100%` (мгновенная подсветка дисбаланса) + аккуратное выравнивание | `< 95` |
| `src/app/components/AdvisorSummary.vue` | перевести на 4-карточную KPI-сетку (`.adv-kpi-grid`) + спокойную строку внешнего резерва | `< 75` |
| `src/app/components/AdvisorStopBinding.vue` | горизонтальный семантический баннер (1px бордер, 0 `border-left`) + кнопка «Резать акции до нормы» справа | `< 35` |
| `src/app/components/AdvisorGatesPanel.vue` | тихая мета-строка порогов/истории, замена `.gates-chips` на выровненную сетку весов `.gates-weights-grid` | `< 145` |
| `src/app/components/AdvisorStressGrid.vue` | сетка 2×2 с явным текстовым статусом (`В стопе` / `Пробой стопа`, не «только цвет») и `tabular-nums` | `< 35` |
| `src/app/components/AdvisorYield.vue` | 2 hairline-секции с `.adv-kv-list` (Потолок доходности §6 + Рефрейминг цели) | `< 65` |
| `src/app/components/AdvisorTax.vue` | `.adv-kv-list` для НДФЛ и разбивки ИИС-3, таблица 363-ФЗ (2027) в сворачиваемом `<details class="adv-subdetails">` | `< 110` |
| `src/app/components/AdvisorDeposit.vue` | статус АСВ + `.adv-kv-list` + `.trap-list` | `< 50` |
| `src/app/components/AdvisorAudit.vue` | аккуратный статус-блок с 1px семантическим бордером и явным символом `✓`/`⚠` | `< 25` |
| `src/styles/advisor.css` | подключить `@import "./advisor-workspace.css";` в строке 2, почистить устаревшие правила, оставить таблицы/стресс/аудит/отчёт | `< 220` |
| `src/styles/advisor-workspace.css` | **создать** — шапка, segmented-пресеты, 2-колоночный грид, левые группы параметров, KPI-сетка, правые вкладки, `.adv-kv-list`, полоса суммы долей | `< 260` |
| `src/styles/gates.css` | заменить `.gates-chips`/`.gates-chip` на `.gates-weights-grid`/`.gates-weight-row`, выровнять баннер и кандидатов под единую систему токенов | `< 220` |

### СТРОГО ЗАПРЕЩЕНО трогать (Anti-Scope)
- `src/app/components/useAdvisor.ts`, `src/app/components/useAdvisorGates.ts`, `src/app/components/useAdvisorHistory.ts` — **0 изменений** (вся реактивная цепочка, дебаунс, Web Worker, `approveCurrentPolicy`, `applyPreset`, `applyCut`, `onShareChange`, `copyReport` сохраняются 1-в-1).
- `src/shared/advisor-*.ts`, `src/shared/portfolio-*.ts` — **0 изменений**.
- `server/*`, `src/main.ts`, `index.html`, `src/app/mount.ts`, `src/styles/tokens.css`, тесты `tests/*` / `*.test.ts` — **0 изменений**.
- Не добавлять никаких новых npm-зависимостей и не вносить правки в `Portfolio*.vue` в этом коммите (2 минорных замечания по Этапу 3A, если нужно, идут отдельным микро-фиксом).

---

## 3. Детальная спецификация UI и контрактов

### 3.1. Корневой каркас — `AdvisorCalculator.vue`

1. **Единый уровень elevation:** убрать обёртку `.calculator-container` и `.calc-layout` — корневой элемент `<div class="adv-workspace">` лежит прямо на фоне `--color-bg` внутри `#panel-advisor[data-layout="wide"]` (`1380px`), ровно как `.pf-workspace` в Этапе 3A.
2. **Компактная шапка (`.adv-header`):**
   - Левая часть:
     - `<h2 class="adv-title">Советник</h2>` (убрать тяжёлый суффикс `— Wealth Advisor v4.0` из `<h2>`, при желании вынести `Методика v4.0` в тихую мета-строку);
     - Тихая строка приоритетов §1: `<p class="adv-priority">Приоритеты §1: {{ PRIORITY_CHAIN_RU }}</p>` — **без синей рамки и заливки**, спокойный `0.82rem` `--color-text-muted` (zero-pill дисциплина).
   - Правая часть (`.adv-header-actions`):
     - Кликабельный индикатор вердикта гейтов (`<button type="button" class="adv-verdict-btn" ... @click="activeTab = 'gates'">`):
       - если `gatesBusy` → текст `Гейты G1–G8: пересчёт…` (нейтральный стиль);
       - если `canonicalReport` → класс `gates-status-pass` / `gates-status-fail` / `gates-status-unverified` + **явный текст** `Гейты G1–G8: {{ canonicalReport.overallStatus }}` (никогда «только цвет»!);
       - если `canonicalReport === null` → `Гейты G1–G8: нет данных`.
     - Клик по индикатору переключает правую панель на вкладку `'gates'`.
3. **Панель пресетов (`.adv-toolbar`):**
   - Segmented-группа (`.adv-presets`, `role="group"`, `aria-label="Пресеты распределения"`):
     - `План v2` (`'v2'`)
     - `Осторожный` (`'cautious'`)
     - `Макс. доходность` (`'maxyield'`)
     - `Мин. риск` (`'minrisk'`)
   - Локальный UI-стейт в `AdvisorCalculator.vue`:
     `const activePreset = ref<"v2" | "cautious" | "maxyield" | "minrisk" | null>("v2");`
     - При клике на пресет: `activePreset.value = kind; applyPreset(kind);`
     - При ручном изменении доли (`handleShare`), нажатии «Резать акции до нормы» (`handleCut`) или подстановке весов оптимизатора (`handleApplyOptimizer`): `activePreset.value = null;` + вызов исходного метода из `useAdvisor()`.
     - Активная кнопка получает `aria-pressed="true"` и класс `.adv-preset-active`.
   - Справа от пресетов в той же строке (если влезает, на узких экранах переносится): компактная сводная мета-строка `planLabel` (`План: доли Σ 100% · гос-экспозиция ≈ … · дюрация … лет`) в `tabular-nums`, `--color-text-muted`.
4. **Двухколоночная рабочая сетка (`.adv-grid`):**
   - Десктоп (`≥ 1081px`): `grid-template-columns: 460px minmax(0, 1fr); gap: 1rem; align-items: start;`
   - Планшет / мобильный (`≤ 1080px`): `grid-template-columns: 1fr;`
   - **Левая колонка (`.adv-params-card`):** единая Level-1 поверхность (`background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-lg);`), внутри которой смонтирован `<AdvisorParamsPanel>`.
   - **Правая колонка (`.adv-analytics`):**
     - Верхняя полоса вкладок (`.adv-tabs`, `role="tablist"`, `aria-label="Разделы аналитики советника"`, визуальный брат `.pf-tabs` из Этапа 3A):
       1. `overview` — **Обзор** *(по умолчанию)*
       2. `gates` — **Гейты G1–G8** *(с коротким текстовым маркером статуса при наличии `canonicalReport`, например `Гейты G1–G8 · PASS` или `FAIL`)*
       3. `stress` — **Стресс и потолок**
       4. `tax` — **Налоги, вклады и отчёт**
     - Каждая кнопка вкладки: `role="tab"`, `:aria-selected="activeTab === tab.id"`, `:aria-controls="'adv-panel-' + tab.id"`, `:id="'adv-tab-' + tab.id"`.
     - Область содержимого (`role="tabpanel"`, `:id="'adv-panel-' + activeTab"`, `:aria-labelledby="'adv-tab-' + activeTab"`):
       - **Вкладка `overview`:**
         - Level-1 секция «Итоги портфеля» (`v-if="summary && tax"`): `<AdvisorSummary :summary="summary" :tax="tax" :external-cushion-rub="inputs?.externalCushionRub" />`
         - Level-1 секция «Стоп-связка (§7)» (`v-if="binding"`): `<AdvisorStopBinding :binding="binding" @cut="handleCut" />`
         - `<AdvisorAudit v-if="audit" :audit="audit" />`
         - Пустое состояние (`v-if="!inputs"`): `<p class="form-error" role="alert">{{ errorText }}</p>`
       - **Вкладка `gates`:**
         - Level-1 секция «Канонические гейты (G1–G8) и оптимизатор»:
           - `<AdvisorGatesPanel ... @apply="handleApplyOptimizer" @run-full="runFullGates" />`
           - Hairline-разделитель (`border-top: 1px solid var(--color-divider)`), под ним блок **«Утверждение политики»**:
             - `<label for="adv-policy-label">Метка версии политики</label>`
             - `.input-with-btn`: `<input id="adv-policy-label" type="text" class="form-control" v-model="policyLabel">` + `<button type="button" class="btn btn-primary" :disabled="gatesBusy || approving" @click="approveCurrentPolicy(policyLabel)">{{ approving ? "Сохранение…" : "Утвердить политику" }}</button>`
             - **Семантическая обратная связь по `policyMessage`:**
               - если `policyMessage.startsWith("Политика ")` → `<p class="adv-status-ok" role="status">{{ policyMessage }}</p>` (зелёный токен `--color-success*`);
               - иначе при непустом `policyMessage` (включая `401`, таймаут, «Расчёт ещё не готов») → `<p class="form-error" role="alert">{{ policyMessage }}</p>` (красный `--color-danger`, чтобы отсутствие сессии было мгновенно понятно).
       - **Вкладка `stress`:**
         - Level-1 секция «Стресс-сценарии (§9)» (`v-if="stress"`): `<AdvisorStressGrid :stress="stress" />`
         - Level-1 секция «Потолок доходности и цель (§6)» (`v-if="ceiling && reframing && inputs"`): `<AdvisorYield :ceiling="ceiling" :reframing="reframing" :inputs="inputs" />`
       - **Вкладка `tax`:**
         - Level-1 секция «Налоги (§10)» (`v-if="tax && inputs"`): `<AdvisorTax :tax="tax" :horizon-years="inputs.horizonYears" />` *(обязательно проверять `tax && inputs`!)*
         - Level-1 секция «Вклады vs ОФЗ (§12)» (`v-if="deposit"`): `<AdvisorDeposit :deposit="deposit" />`
         - Level-1 секция «Канон-отчёт (§16)» (`v-if="report"`): шапка секции с заголовком и кнопкой «Копировать отчёт» (`copyLabel`, `@click="copyReport"`), ниже `<details class="adv-report">` (или сразу `<pre>` внутри `<details open>`/`<details>`) с текстом `{{ report }}`.
       - В самом низу правой колонки — тихая подпись `<p class="adv-footnote">Методика: docs/prompts/wealth-advisor-v4.md</p>`.

---

### 3.2. Левая панель параметров — `AdvisorParamsPanel.vue` (новый компонент)

Выносится из `AdvisorCalculator.vue`, чтобы оба файла уверенно держались `< 210` строк.
Использует Vue 3.5 `defineModel` (поддерживается текущей `vue: ^3.5.46`) или явные `props` + `update:*` emits — на выбор кодера, при условии **нулевых изменений в `useAdvisor.ts`** и сохранения 1-в-1 хелперов форматирования `onMoney` / `onDecimal`.

Структура внутри `.adv-params-card` — **3 hairline-секции** (разделены `border-top: 1px solid var(--color-divider)`, **без вложенных рамок и карточек**):

1. **Секция 1 — «Базовый профиль»** (всегда открыта):
   - Строка 1: `Капитал (₽)` (`#adv-capital`, полная ширина, `inputmode="numeric"`).
   - Строка 2 (2 колонки `.adv-form-2`): `Горизонт (лет)` (`#adv-horizon`, `min="1" max="20"`) и `Стоп-триггер (%)` (`#adv-stop`, `inputmode="decimal"`).
   - Строка 3: `Режим сохранения` (`#adv-preserve`, `<select class="form-control">`, все 3 опции `real` / `nominal` / `target` + подсказка при `preserveMode === 'target'`).
   - Inline-ошибка валидации (`v-if="errorText"`): `<p class="form-error" role="alert">{{ errorText }}</p>`.

2. **Секция 2 — «Потоки, ставки и цели»** (сворачиваемая, по умолчанию свёрнута `flowsOpen = ref(false)`):
   - Кнопка-заголовок (`<button type="button" class="adv-collapse-btn" :aria-expanded="flowsOpen" aria-controls="adv-flows-body" @click="flowsOpen = !flowsOpen">`):
     - Слева: название «Потоки, ставки и цели» + компактная сводка в 1 строку (`КС {{ keyRateRaw }}% · ИИС {{ iisRaw }} ₽` + если `withdrawalRaw !== '0'` → `· изъятие {{ withdrawalRaw }} ₽`), `tabular-nums`, `--color-text-muted`;
     - Справа: аккуратный SVG-шеврон (`width="14" height="14"`, поворот 180° при открытии, `prefers-reduced-motion` соблюдается).
   - **Авто-раскрытие:** `watch(() => preserveMode.value, (m) => { if (m === "target") flowsOpen.value = true; })` — когда пользователь выбирает режим «Максимум прибыли (по цели)», поля целей сразу раскрываются.
   - Тело `#adv-flows-body` (`v-show="flowsOpen"` — оставляем смонтированным в DOM):
     - 2-колоночные строки (`.adv-form-2`):
       - `Годовое изъятие (₽/год)` (`#adv-withdrawal` + короткая подсказка) | `Внешняя подушка (₽)` (`#adv-cushion` + короткая подсказка);
       - `На ИИС-3 (₽)` (`#adv-iis` + короткая подсказка);
       - `Ключевая ставка (%)` (`#adv-keyrate` + кнопка `↻` `@click="$emit('refreshRate')"` с `aria-label="Обновить ключевую ставку ЦБ"` и `:class="{ loading: rateLoading }"`) | `Макс. ставка года (%)` (`#adv-maxkeyrate` + подсказка §10);
       - `Цель по доходности (%)` (`#adv-target-yield`) | `Целевая сумма (₽)` (`#adv-target-capital`).

3. **Секция 3 — «Распределение по классам»** (всегда открыта):
   - Заголовок в одну строку: слева `<h3>Распределение по классам</h3>`, справа компактный чекбокс «Авто 100%» (`#adv-autobalance`, `title="Авто-балансировка долей к 100%"`, полный доступный `<label for="adv-autobalance">Авто-балансировка к 100%</label>`).
   - `<AdvisorAllocationTable :allocation="allocation" :capital-rub="capitalRub" :mu="mu" @share="(id, val) => $emit('share', id, val)" />`.

---

### 3.3. Дочерние компоненты (только разметка/стили, пропсы и события 1-в-1)

1. **`AdvisorAllocationTable.vue`:**
   - Пропсы и emit **без изменений** (`allocation`, `capitalRub`, `mu`, `@share`).
   - Внутри вычисляется `totalPercent` (`ids.reduce((acc, id) => acc + (props.allocation[id] ?? 0), 0)`), `isBalanced` (`Math.abs(totalPercent - 100) < 0.01`), `totalRub` (`Math.round((props.capitalRub * totalPercent) / 100)`).
   - Над таблицей (или в `tfoot` + сразу под таблицей) — **полоса целостности суммы долей** (`.adv-alloc-sum`):
     - Строка статуса: слева `Сумма долей` + число `{{ totalPercent }} %` (`tabular-nums`, при дисбалансе — `--color-danger` + явный текст `нужно 100 %`, дельта `{{ totalPercent > 100 ? '+' : '' }}{{ (totalPercent - 100).toFixed(0) }} п.п.`); справа `{{ rub(totalRub) }}`.
     - Тонкий прогресс-бар `height: 4px` (`.adv-sum-track` / `.adv-sum-fill`): ширина `Math.min(100, Math.max(0, totalPercent))%`; цвет `--color-success` при `isBalanced`, `--color-danger` при дисбалансе (0 хардкода цветов).
   - Таблица `.adv-table` в `.table-scroll`: колонки `Класс активов` (левое выравнивание, `:title` сохранён), `Доля %` (правое, `share-input`, `aria-label` с названием класса для a11y), `₽` (правое, `tabular-nums`), `μ(H)` (правое, `:title="props.mu[id].formulaRu"`, краткий текст `{{ pct(muGross) }}% / {{ pct(muNet) }}%` + тихий тег `факт`/`модель`).

2. **`AdvisorSummary.vue`:**
   - Пропсы без изменений (`summary`, `tax`, `externalCushionRub?`).
   - Сетка из 4 KPI-карточек `.adv-kpi-grid` (`repeat(4, 1fr)` → `repeat(2, 1fr)` на `≤ 1200px` → `1fr` на `≤ 599px`):
     1. *Доходность нетто* — `{{ props.tax.netYieldPercent }} %` / подпись `брутто {{ pct(props.summary.weightedYieldGross) }} %`
     2. *Доход в месяц (нетто)* — `{{ rub(props.tax.netIncomeRub / 12) }}` / подпись `после НДФЛ`
     3. *Капитал через 3 года* — `{{ rub(props.summary.futureCapital3y) }}` / подпись `через 5 лет: {{ rub(props.summary.futureCapital5y) }}`
     4. *Дюрация* — `{{ props.summary.weightedDuration }} лет` / подпись `гос-риск §13 ≈ {{ props.summary.stateExposurePercent }} %`
   - При `externalCushionRub !== undefined` — тихая строка `.adv-note-row` под KPI-сеткой с полным текстом внешнего резерва (подпись состава резерва из env `PROFILE_CUSHION_NOTE`; историческая захардкоженная раскладка «ФДМ 1,2 млн + лестница вкладов 4 × 1,2 млн [факт]» удалена из кода).

3. **`AdvisorStopBinding.vue`:**
   - Пропсы/emits без изменений (`binding`, `@cut`).
   - `.adv-binding` (`binding-pass` / `binding-fail`): flex-строка (`justify-content: space-between; align-items: center; gap: 0.75rem; flex-wrap: wrap`), 1px семантический бордер (`--color-success-border` / `--color-danger-border`) и лёгкий фон (`--color-success-light` / `--color-danger-light`), **без `border-left`**.
   - Слева: статус-символ `✓` / `⚠` + `{{ props.binding.verdictRu }}`.
   - Справа (`v-if="!props.binding.passes"`): `<button type="button" class="btn btn-primary btn-sm" @click="$emit('cut')">Резать акции до нормы</button>`.

4. **`AdvisorGatesPanel.vue`:**
   - Пропсы/emits без изменений (`report`, `options`, `bootstrapLabel`, `busy`, `thresholds`, `historyLabel`; `@apply`, `@runFull`).
   - Сохранить все данные без исключения: баннер `G1–G8`, `thresholdLine`, `historyLabel`, дисклеймер `PASS — отсутствие опровержения…`, строку `bootstrapLabel` + кнопку «Полный прогон (10 000)», таблицу `G1–G8` в `.table-scroll`, `report.disclaimerRu`, кандидатов оптимизатора `ERC` / `HRP` / `CVaR`.
   - **Ключевое улучшение кандидатов:** заменить `.gates-chips` на аккуратную выровненную сетку `.gates-weights-grid` (`grid-template-columns: repeat(auto-fill, minmax(210px, 1fr))`): каждая строка `.gates-weight-row` показывает название класса слева и `<strong>{{ pct1(w) }}</strong>` + при `method !== 'CVAR'` тихий интервал `[low–high]` справа, всё в `tabular-nums`.

5. **`AdvisorStressGrid.vue`:**
   - Пропсы без изменений (`stress`).
   - `.stress-grid` (2 колонки, на `≤ 640px` — 1 колонка). В каждой карточке: верхняя строка `.stress-head` с названием сценария слева и явным текстовым маркером `В стопе` / `Пробой` справа (чтобы статус читался без опоры только на цвет), крупное число просадки `%` (`tabular-nums`), сумма в `₽`, описание.

6. **`AdvisorYield.vue`:**
   - Пропсы без изменений (`ceiling`, `reframing`, `inputs`).
   - Две структурированные группы `.adv-kv-list` (разделённые `border-top: 1px solid var(--color-divider)`):
     - *Потолок доходности (§6):* Честный потолок внутри стопа, Запрос доходности (статус совместимо / ПРОТИВОРЕЧИТ стопу с семантическим цветом + текстом), Сценарий плеча 1.4×.
     - *Цель `X ₽` за `N` лет:* Даёт только доходность, Дефицит, акцентная строка «Нужно пополнять: `Y ₽/год` — без роста риска».

7. **`AdvisorTax.vue`:**
   - Пропсы без изменений (`tax`, `horizonYears`).
   - `.adv-kv-list` для основных налоговых показателей (брутто, льгота по вкладам, налоговая база, НДФЛ к уплате, эффективная ставка) + отдельный hairline-блок «Разбивка по местам учёта (ИИС-3)» (когда `tax.iisRub !== undefined`, сохраняя `terminalBenefit` и все сноски) + краткие строки ИИС-3 дедлайн и ЛДВ.
   - Справочный блок «С 01.01.2027 — 363-ФЗ: основная база 13–22%» (включая `NDFL_2027_SOURCE_NOTE_RU`, таблицу `NDFL_2027_BRACKETS_RU` в `.table-scroll` и пункты `NDFL_2027_CHANGES_RU`) поместить в `<details class="adv-subdetails">` (свёрнут по умолчанию, раскрывается в 1 клик) — сохраняет 100 % данных и держит вкладку «Налоги, вклады и отчёт» компактной.

8. **`AdvisorDeposit.vue`:**
   - Пропсы без изменений (`deposit`).
   - Семантический статус-блок по АСВ (норма / вне лимита АСВ — явный текст + 1px бордер) + `.adv-kv-list` (Чистая ставка вклада, Чистая YTM ОФЗ, Преимущество ОФЗ в б.п.) + `.trap-list`.

9. **`AdvisorAudit.vue`:**
   - Пропсы без изменений (`audit`).
   - Явный маркер `✓` / `⚠` + 1px семантический бордер (`--color-success-border` / `--color-danger-border`) + существующие тексты §17.

---

### 3.4. Стили (`advisor.css`, `advisor-workspace.css`, `gates.css`)

- В `src/styles/advisor.css` на строке 2 добавить `@import "./advisor-workspace.css";` (по аналогии с `portfolio.css` → `portfolio-workspace.css`; `src/main.ts` не меняется).
- Все цвета — **исключительно** через `var(--color-*)` из `src/styles/tokens.css`.
- **0** правил `border-left: 3px/4px`, **0** `linear-gradient`, **0** тяжёлых `--shadow-lg`.
- Все числовые ячейки, KPI, доли, суммы, проценты, б.п. — `font-variant-numeric: tabular-nums`.
- Все кнопки, табы, сворачиваемые секции и инпуты используют существующий глобальный `:focus-visible` из `base.css`.
- Проверить бюджеты строк: `advisor.css < 220`, `advisor-workspace.css < 260`, `gates.css < 220`.

---

## 4. Тестовый план (ручные кейсы проверки)

Поскольку UI-слой Vue не покрыт Vitest, кодер обязан прогнать вручную в браузере (Light + Dark темы, `1440px` и `390px`):

1. **Первый экран (`1440×900`, дефолт «План v2»):**
   - Шапка показывает «Советник», тихую строку приоритетов §1, 4 segmented-пресета (подсвечен «План v2») и вердикт `Гейты G1–G8: PASS / FAIL / UNVERIFIED`.
   - Слева над линией сгиба видны «Базовый профиль», свёрнутая строка «Потоки, ставки и цели (КС … · ИИС …)» и вся таблица из 7 классов активов с `Σ = 100 %`.
   - Справа активна вкладка «Обзор»: 4 KPI-карточки, стоп-связка §7, аудит §17 — всё читается без вертикальной простыни.
2. **Сворачиваемый блок «Потоки, ставки и цели»:**
   - Клик раскрывает все 7 полей; кнопка `↻` у ключевой ставки обновляет значение от ЦБ РФ.
   - При смене «Режим сохранения» на «Максимум прибыли (по цели)» блок раскрывается автоматически.
3. **Пресеты и полоса суммы долей:**
   - Клик по «Осторожный», «Макс. доходность», «Мин. риск» пересчитывает таблицу, KPI и гейты, активная подсветка переходит на нажатый пресет.
   - Снятие галочки «Авто-балансировка к 100%» + изменение доли ОФЗ на `+10%`: `activePreset` снимается, полоса над таблицей сразу краснеет (`Σ = 110 % · +10 п.п.`), в «Обзоре» `AdvisorAudit` показывает нарушение §17.
4. **Стоп-связка и «Резать акции до нормы»:**
   - Выставить акции `index_equities = 30%` (при стопе `15%`): в «Обзоре» появляется красный баннер стоп-связки и кнопка «Резать акции до нормы»; клик переносит избыток в ОФЗ и переводит баннер в `✓`.
5. **Гейты G1–G8, оптимизатор и утверждение политики:**
   - Клик по вердикту в шапке переключает правую панель на вкладку «Гейты G1–G8».
   - Кнопка «Полный прогон (10 000)» запускает Web Worker (индикатор `пересчёт…` в шапке и баннере), после завершения обновляет таблицу G1–G8.
   - Кандидаты `ERC` / `HRP` / `CVaR` отображаются ровной сеткой весов (`.gates-weights-grid`); клик «Подставить веса» обновляет доли слева и сбрасывает `activePreset`.
   - Клик «Утвердить политику» **без сессии (`401`)** выводит красную ошибку `.form-error` (`role="alert"`); **с активной сессией (`DATA_TOKEN`)** выводит зелёный статус `.adv-status-ok` (`Политика v2.2 утверждена`).
6. **Вкладки «Стресс и потолок» и «Налоги, вклады и отчёт»:**
   - На «Стресс и потолок» карточки 2×2 показывают явный текст `В стопе`/`Пробой`, потолок доходности и рефрейминг цели выровнены в `.adv-kv-list`.
   - На «Налоги, вклады и отчёт» отображаются НДФЛ, разбивка ИИС-3, свёрнутая справка 363-ФЗ (раскрывается по клику), сравнение вкладов и ОФЗ, канон-отчёт §16 с рабочей кнопкой «Копировать отчёт» (`Скопировано ✓`).
7. **Валидация невалидного ввода:**
   - Ввести `0` в «Капитал» → появляется inline-ошибка `errorText` в `.form-error`, экран не падает (`tax && inputs` защищён), гейты показывают спокойное пустое состояние.
8. **Адаптив `390px` (Light & Dark):**
   - 2-колоночная сетка складывается в 1 колонку, KPI в 1 колонку, таблицы скроллятся внутри `.table-scroll`, горизонтального скролла страницы нет (`scrollWidth <= clientWidth`), контраст текста ≥ WCAG AA.

---

## 5. Definition of Done (обязательные ворота приёмки)

- [ ] Выполнен Step 0 (аудит локальных исходников, расхождения отражены в отчёте).
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit `0`.
- [ ] `npm test` — все `388/388` тестов зелёные без изменения тестов.
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собраны без ошибок.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`.
- [ ] `grep -rn "innerHTML" src/app/components/Advisor*.vue` → `0`.
- [ ] `grep -rn "border-left" src/styles/advisor*.css src/styles/gates.css` → `0`.
- [ ] `grep -rnE "#[0-9a-fA-F]{3,6}" src/styles/advisor*.css src/styles/gates.css src/app/components/Advisor*.vue` → `0`.
- [ ] Все изменённые/новые файлы `< 300` строк (`wc -l`), все функции `< 80` строк.
- [ ] `git diff --name-only` не содержит `useAdvisor*.ts`, `src/shared/*`, `server/*`, `src/main.ts`, `index.html`, `tests/*`.
- [ ] Пройдены все 8 ручных кейсов из §4 в Light и Dark темах (`1440px` и `390px`).
- [ ] Отчёт кодера завершается списком пропущенного и оставшихся рисков (`AGENTS.md` §9).
