# ТЗ: Модернизация UI/UX — Этап 5 (Калькуляторы + SVG-визуализации, скелетоны и тосты)

> **Статус:** Готово к реализации (финальный этап родмапа `docs/plan-ui-modernization.md`).
> **Роль автора:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`).
> **База:** `origin/master` @ `9501120` (Этап 4 «Данные» закрыт, 388/388 тестов зелёные).
> **Связанный план:** `docs/plan-ui-modernization.md` §2.5 (Этап 5).
> **Допустимый формат сдачи:** 1 коммит или серия из 2 коммитов (`5A` калькуляторы → `5B` визуализации, скелетоны, тосты, пустые состояния) — на усмотрение исполнителя; каждый коммит должен проходить `typecheck`, `typecheck:node`, `npm test` и `npm run build`.

---

## Шаг 0. Аудит текущего состояния (факты из кода на `9501120`)

Проверены все целевые файлы и смежные модули:

| Файл | Строк | Наблюдения |
|---|---:|---|
| `src/app/components/BankCalculator.vue` | 248 | Дефолты `amount = "0"`, `period = ""` (при открытии экран пустой); расчёт только по клику; «Показать вычисление» — чекбокс до расчёта; плоские `<p>` + `<hr>` в результатах. |
| `src/app/components/BondCalculator.vue` | 287 | Вплотную к лимиту 300 строк; чекбокс `showDetails` + модалка `AppModal`; `useBondCalculator.ts` — **302 строки** (превышает лимит 300 строк — требуется ужать до `< 290`). |
| `src/app/components/BondResultPanel.vue` | 39 | Короткий компонент — удобно расширить до Hero + `StackedBar` + `calc-kv-list`, разгрузив `BondCalculator.vue`. |
| `src/app/components/BondLadder.vue` | 260 | Сетевой подбор через MOEX ISS (`buildLadder`) — **нельзя** вешать на автопересчёт при вводе; нужен единый стиль формы (`.input-unit`), пустое состояние до первого подбора и тосты при добавлении/сохранении. |
| `src/app/components/RetailCalculator.vue` | 174 | Вся логика внутри SFC; правая колонка — плоские `<p>` + `<hr>`; нет автопересчёта при валидных полях. |
| `src/app/components/CurrencyCalculator.vue` | 153 | Два режима (`trade` / `compare`), `useCurrencyCalculator.ts` (242 стр.), `FxCompareResult.vue` (61 стр.) — удобно добавить `CompareBars` в `FxCompareResult.vue`. |
| `src/app/components/MetalsCalculator.vue` | 206 | Два режима (`deal` / `channels`), `useMetalsCalculator.ts` (217 стр.); в режиме `channels` 4 канала считаются реактивно (`computed`) — удобно добавить `CompareBars`. |
| `src/app/components/RealestateCalculator.vue` | 218 | `useRealestateCalculator.ts` (173 стр.); в результате есть блок «Сравнение с альтернативой» (Недвижимость vs Вклад) — идеально для `CompareBars`. |
| `src/app/components/PortfolioNavPanel.vue` | 109 | Статический `<svg>` (`TR` и `HWM`) без сетки, без подписей min/max по оси Y и без интерактивного hover/crosshair. |
| `src/app/components/AdvisorAllocationTable.vue` | 78 | Полоса целостности `Σ = 100 %` есть; удобно добавить `StackedBar` распределения по 7 классам активов прямо над таблицей. |
| `src/app/components/PortfolioPositionsTab.vue` | 123 | Таблица «Факт vs Политика» и «Открытые лоты»; можно добавить `StackedBar` фактических долей (при `factTotal > 0`) и унифицировать `.empty-state`. |
| `src/app/components/MarketDashboard.vue` | 119 | **Найден 1 минорный баг Этапа 4 (`MarketDashboard.vue:23`):** `deviationText` склеивает `"−"` и `formatDecimal(pct)` без `Math.abs(pct)`, давая `"−-0,45 %"` при отрицательном отклонении. Закрываем 1 строкой прямо в Этапе 5. |
| `src/styles/tokens.css` | 114 | Единственный файл с hex-цветами; нужно добавить 7 токенов `--color-series-1..7` (для light и dark) под `StackedBar`, чтобы во всех остальных файлах было **0 хардкода hex**. |
| `src/styles/calculators.css` | 131 | Зарезервировано место для унифицированных классов калькуляторов (`.input-unit`, `.calc-hero`, `.calc-kv-list`, `.calc-checks`). |
| `src/main.ts` | 54 | Подключает все стили и вызывает `mount*()`. Удобно добавить `import "./styles/ui-polish.css"` и `mountToastHost()`. |

---

## 1. Цель этапа

Завершить дорожную карту `docs/plan-ui-modernization.md`:

- **Подуровень 5A (Унификация 7 калькуляторов):**
  1. Привести все 7 калькуляторов (`Вклад`, `Облигации`, `Лестница ОФЗ`, `Розница`, `Валюта`, `Металлы`, `Недвижимость`) к единой визуальной анатомии `1120px` (`.calc-layout` `460px | 1fr`), единому стилю инпутов с суффиксом единиц (`.input-unit`), выровненным чекбоксам (`.calc-checks`), Hero-карточке результата (`.calc-hero`) и чистой разбивке `<dl class="calc-kv-list">` вместо плоских `<p>` и пунктирных `<hr>`.
  2. Убрать конфузящий чекбокс «Показать вычисление» в `BankCalculator` и `BondCalculator`: вместо него в панели результата всегда доступна кнопка **«Детали расчёта»**, открывающая `AppModal`.
  3. Добавить **живой автопересчёт (debounce 150 мс)** для локальных калькуляторов при валидных входах (без красных ошибок во время набора) и осмысленные дефолты во `Вкладе` (`100 000 ₽`, `12 мес`), чтобы экран при открытии сразу показывал живой расчёт. Кнопка «Рассчитать» остаётся на месте и отвечает за явную проверку/вывод ошибок валидации. `BondLadder` остаётся **строго ручным** (сетевой MOEX ISS).
- **Подуровень 5B (Inline-SVG визуализации, интерактивный NAV, скелетоны, тосты, пустые состояния):**
  1. Два переиспользуемых примитива визуализации без сторонних пакетов: `StackedBar.vue` (структура капитала / доходов / долей портфеля) и `CompareBars.vue` (визуальное сравнение каналов/альтернатив).
  2. Улучшение `PortfolioNavPanel.vue`: горизонтальная сетка, подписи min/max по оси Y и интерактивный hover-crosshair (дата, TR, HWM, просадка) чистым Vue + SVG.
  3. `SkeletonBlock.vue` вместо сырых строк `загрузка…` в ключевых загрузках (`PortfolioView`, `MarketDashboard`, `SectorTrafficLight`, `ForecastBook`, `ChartView`).
  4. Единая шина уведомлений `src/ui/toast.ts` + `ToastHost.vue` (bottom-right, автоскрытие 3,5 с, `aria-live="polite"`, до 3 видимых) для подтверждения действий без баннеров, дёргающих вёрстку.
  5. Единый стиль пустых состояний (`.empty-state`) и 1-строчный фикс двойного минуса в `MarketDashboard.vue:23`.

---

## 2. Blast Radius и Anti-Scope

### Что создаётся / изменяется

| Файл | Действие | Лимит строк | Назначение |
|---|---|---:|---|
| `src/styles/tokens.css` | Изм. | `< 140` | Добавить `--color-series-1` .. `--color-series-7` для light и dark тем |
| `src/styles/calculators.css` | Изм. | `< 260` | `.input-unit`, `.calc-checks`, `.calc-hero`, `.calc-hero-metrics`, `.calc-kv-list`, `.calc-actions-bar` |
| `src/styles/ui-polish.css` | **Новый** | `< 240` | Стили `StackedBar`, `CompareBars`, `SkeletonBlock`, `ToastHost`, `.empty-state`, hover-overlay для `PortfolioNavPanel` |
| `src/main.ts` | Изм. | `< 65` | `import "./styles/ui-polish.css"` + вызов `mountToastHost()` |
| `src/app/mount.ts` | Изм. | `< 170` | Добавить `mountToastHost()` (создаёт/переиспользует `#toast-root` в `document.body`, **без правок `index.html`**) |
| `src/ui/toast.ts` | **Новый** | `< 65` | Реактивная шина тостов: `toasts`, `showToast(text, kind?)`, `dismissToast(id)` |
| `src/app/components/ui/ToastHost.vue` | **Новый** | `< 65` | Контейнер уведомлений bottom-right, `aria-live="polite"` |
| `src/app/components/ui/StackedBar.vue` | **Новый** | `< 80` | Горизонтальная сегментированная полоса + легенда (`%` и опц. `₽`) |
| `src/app/components/ui/CompareBars.vue` | **Новый** | `< 80` | Пропорциональные горизонтальные бары сравнения + отметка лидера |
| `src/app/components/ui/SkeletonBlock.vue` | **Новый** | `< 55` | Shimmer/pulse скелетон (`variant: 'kpi' \| 'table' \| 'chart'`, `rows?`) |
| `src/app/components/BankResultPanel.vue` | **Новый** | `< 110` | Hero + `StackedBar` + `calc-kv-list` + кнопка «Детали расчёта» для вклада |
| `src/app/components/BankCalculator.vue` | Изм. | `< 230` | `.input-unit`, `.calc-checks`, дефолты `100 000 ₽` / `12 мес`, debounced 150 мс автопересчёт, `BankResultPanel`, `AppModal` по кнопке |
| `src/app/components/useBondCalculator.ts` | Изм. | `< 290` | Убрать `showDetails`-чекбокс (всегда считать `events` для модалки), добавить тихий `recalculateSilent()`, сжать файл до `< 290` строк |
| `src/app/components/BondCalculator.vue` | Изм. | `< 275` | `.input-unit`, `.calc-checks`, debounced 150 мс автопересчёт, кнопка «Детали расчёта», тост при добавлении в лестницу/портфель |
| `src/app/components/BondResultPanel.vue` | Изм. | `< 110` | `.calc-hero` + `StackedBar` структуры дохода + `.calc-kv-list` + кнопка «Детали расчёта» |
| `src/app/components/BondLadder.vue` | Изм. | `< 275` | `.input-unit`, единая карточка параметров, `.empty-state` до первого подбора, тосты на добавление/экспорт; **подбор остаётся строго ручным** |
| `src/app/components/RetailCalculator.vue` | Изм. | `< 215` | `.input-unit`, `.calc-hero`, `.calc-kv-list`, debounced 150 мс автопересчёт |
| `src/app/components/useCurrencyCalculator.ts` | Изм. | `< 265` | Добавить тихий `recalculateSilent()` (не пишет ошибки при пустых/нулевых полях) |
| `src/app/components/CurrencyCalculator.vue` | Изм. | `< 185` | `.input-unit`, `.calc-checks`, `.calc-hero`, `.calc-kv-list`, debounced 150 мс автопересчёт |
| `src/app/components/FxCompareResult.vue` | Изм. | `< 95` | `.calc-hero` + `CompareBars` (Банк vs Биржа) + компактная таблица |
| `src/app/components/useMetalsCalculator.ts` | Изм. | `< 240` | Тихий `recalculateSilent()` для режима `deal` (`channels` уже реактивный) |
| `src/app/components/MetalsCalculator.vue` | Изм. | `< 240` | `.input-unit`, `.calc-checks`, `.calc-hero`, `.calc-kv-list`, `CompareBars` в режиме `channels`, debounced 150 мс автопересчёт |
| `src/app/components/useRealestateCalculator.ts` | Изм. | `< 195` | Тихий `recalculateSilent()` |
| `src/app/components/RealestateCalculator.vue` | Изм. | `< 255` | `.input-unit`, `.calc-checks`, `.calc-hero`, `.calc-kv-list`, `CompareBars` (Недвижимость vs Вклад), debounced 150 мс автопересчёт |
| `src/app/components/PortfolioNavPanel.vue` | Изм. | `< 195` | Сетка SVG, подписи min/max оси Y, интерактивный hover-crosshair (дата, TR, HWM, просадка) |
| `src/app/components/AdvisorAllocationTable.vue` | Изм. | `< 105` | Добавить `StackedBar` 7 классов активов поверх таблицы долей |
| `src/app/components/PortfolioPositionsTab.vue` | Изм. | `< 150` | Добавить `StackedBar` фактических долей (при `factTotal > 0`) + унифицировать `.empty-state` |
| `src/app/components/PortfolioView.vue` | Изм. | `< 230` | `SkeletonBlock` при первой загрузке + `showToast` на добавление/закрытие лота и пересчёт NAV |
| `src/app/components/AdvisorCalculator.vue` | Изм. | `< 220` | `showToast` при утверждении политики и копировании канон-отчёта |
| `src/app/components/MarketDashboard.vue` | Изм. | `< 130` | **Фикс строки 23** (`formatDecimal(Math.abs(pct))`) + `SkeletonBlock` при начальной загрузке |
| `src/app/components/SectorTrafficLight.vue` | Изм. | `< 135` | `SkeletonBlock` при загрузке + `showToast` на сохранение маржи/события и копирование для советника |
| `src/app/components/ForecastBook.vue` | Изм. | `< 205` | `SkeletonBlock` при загрузке + `.empty-state` при пустой книге + `showToast` на сохранение прогноза/факта |
| `src/app/components/ChartView.vue` | Изм. | `< 255` | `SkeletonBlock` (`variant="chart"`) пока `loading && !legend` (канвасы `mainEl`/`rsEl` остаются в DOM, чтобы `createChart` не ломался!) |

### Anti-Scope (строго НЕ трогать)

- **`src/shared/*`** — ни одной правки в формулах, типах и расчётном ядре (`deposit.ts`, `tax.ts`, `bonds-v2.ts`, `bond-ladder*.ts`, `retail-*.ts`, `asset.ts`, `fx-channels.ts`, `metals-channels.ts`, `realestate.ts`, `portfolio-*.ts`, `advisor-*.ts`, `sector-rules.ts`, `indicators.ts`).
- **`server/*`** — без изменений.
- **`index.html`** — без изменений (`#toast-root` создаётся программно в `mountToastHost()`).
- **Существующие тесты (`*.test.ts`)** — без изменений, все 388/388 должны остаться зелёными.
- **Композаблы разделов 3A/3B/4** (`usePortfolio.ts`, `usePortfolioNav.ts`, `usePortfolioPlan.ts`, `useAdvisor.ts`, `useAdvisorGates.ts`, `useAdvisorHistory.ts`, `useMarketSnapshot.ts`, `useSectorTrafficLight.ts`, `useForecastBook.ts`, `useChartData.ts`) — без изменений; тосты вызываются из SFC-обработчиков.
- **Новые npm-пакеты** — **0** (`package.json` не трогать).

---

## 3. Детальная спецификация

### 3.1. Подуровень 5A — Унификация 7 калькуляторов

#### Общие паттерны формы и результата (`src/styles/calculators.css`)

1. **Инпуты с суффиксом единиц (`.input-unit`):**
   - Обёртка `position: relative; display: flex; align-items: center;` вокруг `<input class="form-control">`.
   - Справа внутри поля (`position: absolute; right: 10px; pointer-events: none; color: var(--color-text-muted); font-size: var(--text-xs);`) выводится единица: `₽`, `%`, `мес`, `лет`, `₽/г`, `₽/ед.`, `шт.`, `% ном.`.
   - Для инпута внутри `.input-unit` добавляется достаточный `padding-right` (например `44px` или модификатор `.input-unit-wide` `56px` для `₽/ед.` / `% ном.`), чтобы цифры не заезжали под суффикс.
   - Если у поля есть кнопка обновления курса (`.input-with-btn`), `.input-unit` ставится внутрь `.input-with-btn` (`flex: 1`) перед кнопкой `↻`.
   - Из `<label>` убрать дублирующие скобки вроде `(₽)`, `(%)`, `(месяцы)` там, где единица перенесена в `.input-unit` (для screen-reader'ов смысл сохраняется в `label` или `aria-label`).

2. **Выровненные чекбоксы (`.calc-checks`):**
   - Группа чекбоксов складывается в `.calc-checks` (`display: flex; flex-direction: column; gap: var(--space-2); margin: var(--space-3) 0;`), все чекбоксы выровнены **по левому краю** (без хаотичного `justify-content: space-between` и без «прыгающих» строк).

3. **Result Hero Card (`.calc-hero`) и разбивка (`.calc-kv-list`):**
   - Верх правой колонки `.calc-result` (когда есть `result`):
     - `.calc-hero`: карточка с поверхностью `--color-surface-2` (или `--color-surface` + `1px solid var(--color-border)`, **без `border-left`!**).
     - Главный показатель: мелкий лейбл (`.calc-hero-label`) + крупное значение (`.calc-hero-value`, `font-size: clamp(22px, 2.4vw, 28px); font-weight: 700; font-variant-numeric: tabular-nums;`), цвет через `profit-positive` / `profit-negative` где уместно.
     - Под главным значением — сетка из 2–3 компактных мини-метрик (`.calc-hero-metrics`, `grid-template-columns: repeat(auto-fit, minmax(120px, 1fr))`), например: `Доходность годовых`, `НДФЛ`, `Чистая прибыль` / `Всего вложено`.
   - Под `.calc-hero` (где предусмотрено в 5B) — `<StackedBar>` или `<CompareBars>`.
   - Ниже — чистая таблица/список пар ключ-значение `<dl class="calc-kv-list">` (2 колонки: слева `--color-text-muted`, справа `tabular-nums`, тонкий `border-bottom: 1px solid var(--color-divider)` между строками, никаких `<hr style="border-style: dashed">`).
   - Вместо плоского пустого пространства до расчёта — спокойная подсказка `.empty-state` («Заполните параметры слева, чтобы увидеть расчёт»).

4. **Кнопка «Детали расчёта» вместо чекбокса (Вклад и Облигации):**
   - В `BankCalculator.vue`: удалить чекбокс «Показать вычисление»; в `calculateDeposit(...)` всегда передавать `showDetails: true` (или рассчитывать детали сразу, стоимость нулевая); в `BankResultPanel.vue` показать кнопку `<button type="button" class="btn btn-secondary btn-sm" @click="$emit('open-details')">Детали расчёта</button>`, открывающую существующий `AppModal`.
   - В `useBondCalculator.ts` / `BondCalculator.vue` / `BondResultPanel.vue`: удалить `showDetails` из формы и из состояния (при вызове `calculateBondV2` передавать `showDetails: true`, а модалку открывать **только по клику** на кнопку «Детали расчёта» в `BondResultPanel.vue`, а **не** автоматически при каждом расчёте/автопересчёте!).
   - Проверить: при автопересчёте модалка **никогда** сама не открывается!

5. **Живой автопересчёт (debounce 150 мс) + дефолты:**
   - Правило безопасности UX: во время ввода (`watch` по входным `ref` с `setTimeout(..., 150)` + `clearTimeout` в `onUnmounted`) запускается **тихий пересчёт** (`recalculateSilent()`):
     - если поля валидны → обновляет `result` и очищает `error`;
     - если поле временно пустое / `0` / в процессе набора → **не** показывает красную ошибку `error` (чтобы не мигать ошибками при стирании цифры), просто оставляет `result = null` (или предыдущий валидный результат очищает только если сумма `<= 0`).
   - Явный клик по кнопке **«Рассчитать»** запускает полный `calculate()` с выводом конкретной ошибки валидации (`error`), если данные некорректны.
   - **`BankCalculator.vue`:** дефолты при открытии и после «Очистить»: `amount = "100 000"`, `period = "12"` (ставка по-прежнему подтягивается ЦБ / дефолт как сейчас); на `onMounted` после инициализации сразу выполняется тихий расчёт, чтобы при первом открытии «Вклада» справа уже был живой результат.
   - **`RetailCalculator.vue`, `CurrencyCalculator.vue`, `MetalsCalculator.vue`, `RealestateCalculator.vue`, `BondCalculator.vue`:** подключить debounced 150 мс тихий автопересчёт по изменению инпутов/переключателей (`BondCalculator` также тихо пересчитывает при изменении графика купонов или после `loadBond`).
   - **`BondLadder.vue`:** **исключение** — подбор лестницы ходит в сеть (`/api/bonds/ladder` / MOEX ISS), поэтому остаётся строго по клику «Подобрать лестницу».

#### Индивидуальные акценты по 7 калькуляторам

1. **Вклад (`BankCalculator.vue` + `BankResultPanel.vue`):**
   - Hero: `ИТОГО на руках` (`result.totalReturn`), мини-метрики: `Чистая прибыль`, `Эффективная ставка` (`yearlyYield %`), `НДФЛ`.
   - `StackedBar`: 4 сегмента — `Вклад` (`initialAmount`), `Пополнения` (`totalContributions` если > 0), `Чистые проценты` (`netProfit` если > 0), `НДФЛ` (`tax.tax` если > 0).
   - `<dl class="calc-kv-list">` с полной расшифровкой + кнопка «Детали расчёта» (открывает `AppModal`).
2. **Облигации (`BondCalculator.vue` + `BondResultPanel.vue` + `useBondCalculator.ts`):**
   - Hero: `Чистый результат` (`netProfit`, со знаком и цветом), мини-метрики: `Доходность годовых` (`annualizedYieldPercent`), `Всего на руках` (`totalReturn`), `НДФЛ`.
   - `StackedBar`: если `totalInvested > 0` — структура потоков (`Вложено`, `Купоны`, `Курсовая разница` если > 0, `Комиссии и НДФЛ`).
   - `<dl class="calc-kv-list">` + `BondYearTaxTable` + кнопка «Детали расчёта» (открывает `AppModal` с `result.events`) + `BondPortfolioHandoff`.
   - При нажатии «В лестницу» / переносе в портфель показывать `showToast(..., "success")`.
3. **Лестница ОФЗ (`BondLadder.vue`):**
   - Единые `.input-unit` для бюджета, горизонтов, ограничений; единые кнопки действий.
   - До первого расчёта (когда нет ступеней и не идёт загрузка) — `.empty-state` с кратким пояснением («Задайте бюджет и параметры слева и нажмите «Подобрать лестницу» — подберём выпуск ОФЗ под каждую ступень с MOEX»).
   - При загрузке подбора — `SkeletonBlock` (`variant="table"`).
   - При добавлении/экспорте — `showToast(..., "success")`.
4. **Розница (`RetailCalculator.vue`):**
   - Hero: `Чистая прибыль` (с цветом), мини-метрики: `Маржинальность`, `Рентабельность (ROI)`, `Налог`.
   - `<dl class="calc-kv-list">` вместо `<p>` + `<hr>`.
5. **Валюта (`CurrencyCalculator.vue` + `FxCompareResult.vue` + `useCurrencyCalculator.ts`):**
   - Режим «Сделка»: Hero `Чистая прибыль` + мини-метрики (`Итого на руках`, `Доходность годовых`, `НДФЛ`) + `.calc-kv-list`.
   - Режим «Банк vs Биржа» (`FxCompareResult.vue`): Hero `Выгода биржи` (или разница издержек), ниже `<CompareBars>` по двум каналам («Банк» vs «Биржа» — итоговые издержки или полученная валюта, с отметкой победителя), ниже компактная таблица сравнения.
6. **Металлы (`MetalsCalculator.vue` + `useMetalsCalculator.ts`):**
   - Режим «Сделка»: Hero `Чистая прибыль` + мини-метрики + `.calc-kv-list`.
   - Режим «Каналы» (`channels`): добавить `<CompareBars>` по 4 каналам (`Слитки`, `ОМС`, `БПИФ`, `Биржа` — сравнение издержек / результата с подсветкой самого выгодного канала) над существующей таблицей.
7. **Недвижимость (`RealestateCalculator.vue` + `useRealestateCalculator.ts`):**
   - Hero: `Чистый итог за горизонт` (`netProfit` или итоговый капитал), мини-метрики: `IRR годовых` (`irrOrDash`), `Дельта к вкладу` (`irrDeltaText`), `Налоги всего`.
   - `<CompareBars>`: прямое визуальное сравнение «Недвижимость» vs «Вклад под альтернативную ставку» (итоговая сумма / чистая прибыль на горизонте, с подсветкой лидера).
   - `<dl class="calc-kv-list">` с разбивкой по аренде, продаже и налогам.

---

### 3.2. Подуровень 5B — Визуализации, NAV hover, скелетоны, тосты, пустые состояния

#### 1. Палитра серий в `src/styles/tokens.css` (0 хардкода hex в компонентах!)

Добавить ровно 7 семантических токенов серий в оба блока `[data-theme="light"]` и `[data-theme="dark"]` в `src/styles/tokens.css`:

```css
/* Light */
--color-series-1: #2563eb;
--color-series-2: #0d9488;
--color-series-3: #d97706;
--color-series-4: #7c3aed;
--color-series-5: #dc2626;
--color-series-6: #0284c7;
--color-series-7: #64748b;

/* Dark */
--color-series-1: #60a5fa;
--color-series-2: #2dd4bf;
--color-series-3: #fbbf24;
--color-series-4: #a78bfa;
--color-series-5: #f87171;
--color-series-6: #38bdf8;
--color-series-7: #94a3b8;
```

Все компоненты (`StackedBar`, `CompareBars`, `PortfolioNavPanel`) используют **только** `var(--color-*)` — ни одного `#RRGGBB` вне `tokens.css`.

#### 2. `src/app/components/ui/StackedBar.vue` (`< 80` строк)

```ts
export interface StackedBarSegment {
  id: string;
  label: string;
  value: number;         // неотрицательное число (₽ или %)
  colorToken?: string;   // например "var(--color-series-1)" или "var(--color-success)"
  formattedValue?: string; // опционально готовая подпись ("120 000 ₽")
}
```

- Пропсы: `segments: StackedBarSegment[]`, `title?: string`, `showLegend?: boolean` (default `true`).
- Фильтрует сегменты с `value > 0`; если сумма `<= 0` — ничего не рендерит.
- Полоса: `height: 10px; border-radius: var(--radius-sm); overflow: hidden; display: flex; gap: 1px; background: var(--color-surface-2);` с `role="img"` и осмысленным `aria-label`.
- Каждый сегмент получает ширину `(seg.value / total) * 100 + "%"` и `background: seg.colorToken ?? var(--color-series-${(idx % 7) + 1})`, плюс `title` с `label: pct% (formattedValue)`.
- Компактная легенда под полосой (`display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: var(--text-xs);`): цветная точка (`8px × 8px`) + название + `tabular-nums` процент (и `formattedValue`, если передано).
- Интеграция:
  - `BankResultPanel.vue` (структура итоговой суммы вклада);
  - `BondResultPanel.vue` (структура потоков по облигации);
  - `AdvisorAllocationTable.vue` (визуализация целевых долей 7 классов активов прямо под полосой `Σ = 100 %`);
  - `PortfolioPositionsTab.vue` (визуализация фактической структуры портфеля в шапке секции «Факт vs Политика», когда `factTotal > 0`).

#### 3. `src/app/components/ui/CompareBars.vue` (`< 80` строк)

```ts
export interface CompareBarItem {
  id: string;
  label: string;
  value: number;            // численное значение для пропорции ширины (может быть >= 0 или отрицательным — брать Math.abs для шкалы, знак отражать в formattedValue)
  formattedValue: string;
  highlight?: boolean;      // победитель / лучший вариант
  badge?: string;           // опц. короткая метка ("выгоднее", "минимум издержек")
}
```

- Пропсы: `items: CompareBarItem[]`, `title?: string`.
- Строки: 3-колоночный компактный ряд (название | горизонтальный трек с баром `width: (Math.abs(item.value) / maxAbs) * 100%` | правое значение `tabular-nums` + опциональный `badge`).
- Цвет бара: `var(--color-success)` при `highlight`, иначе `var(--color-primary)` (или `var(--color-danger)` при отрицательном `value`).
- Интеграция: `FxCompareResult.vue`, `MetalsCalculator.vue` (`channels`), `RealestateCalculator.vue` (Недвижимость vs Вклад).

#### 4. Интерактивный `PortfolioNavPanel.vue` (`< 195` строк)

Доработать существующий SVG-график (`TR` и `HWM`), сохранив 0 зависимостей:

- **Сетка и подписи оси Y:** 3–4 горизонтальные пунктирные линии (`stroke="var(--color-divider)"`) + подписи `max`, середины и `min` в левой части `viewBox` (`font-size: 10`, `fill="var(--color-text-muted)"`, `tabular-nums`) и крайние даты (`first.date`, `last.date`) по оси X.
- **Интерактивный hover-crosshair:**
  - Хранить `hoverIndex = ref<number | null>(null)`.
  - Обработчик `@pointermove` на `<svg>` (и `@pointerleave="hoverIndex = null"`): переводит `clientX` через `svg.getBoundingClientRect()` в координату внутри области графика и находит ближайший индекс `i` (`0 .. points.length - 1`).
  - Когда `hoverIndex !== null`:
    - в SVG рисуются вертикальная линия crosshair (`stroke="var(--color-border-strong)"`, `stroke-dasharray="3 3"`) и 2 маркера-точки (`<circle r="3.5">`) на кривых `TR` и `HWM`;
    - над графиком в фиксированной полоске `.nav-readout` (чтобы макет не прыгал по высоте!) отображается строка для точки `points[hoverIndex]`: дата, `TR`, `HWM`, `просадка %`. Когда hover снят — показывается последняя точка (срез на дату `current`).
  - Клавиатурная доступность не обязательна для мышиного crosshair, но отсутствие прыжков высоты и корректный `pointerleave` обязательны.

#### 5. `src/app/components/ui/SkeletonBlock.vue` (`< 55` строк)

- Пропсы: `variant: "kpi" | "table" | "chart"`, `rows?: number` (default `4`).
- `kpi`: сетка из 4 карточек-заглушек с 2 полосками.
- `table`: заголовок + `rows` полосок разной ширины.
- `chart`: прямоугольный блок `height: 260px` с мягкой пульсацией.
- CSS-анимация shimmer/pulse на `--color-surface-2` и `--color-border`; обязательный `@media (prefers-reduced-motion: reduce) { animation: none; }`.
- Заменить сырое `загрузка…` в:
  - `PortfolioView.vue` (при `loading && openLots.length === 0 && !valuation` — `kpi` + `table` скелетон вместо пустых карточек);
  - `MarketDashboard.vue` (для ключевой ставки/таблиц, пока `data === null && !error`);
  - `SectorTrafficLight.vue` (вместо `<p v-else-if="loading">загрузка…</p>` — `<SkeletonBlock variant="table" :rows="6" />`);
  - `ForecastBook.vue` (вместо `<p v-else-if="listLoading && forecasts.length === 0">загрузка…</p>` и `scoreLoading && scored.length === 0` — `<SkeletonBlock variant="table" :rows="4" />`);
  - `ChartView.vue`: **критично** — `<div ref="mainEl">` и `<div ref="rsEl">` должны оставаться в DOM с момента монтирования (чтобы `createChart` не падал на `null`), поэтому пока `loading && !legend` показывать `<SkeletonBlock variant="chart" />` в области легенды/оверлея (или над канвасом) без `v-if` на `mainEl`/`rsEl`!

#### 6. Единые тосты: `src/ui/toast.ts` + `ToastHost.vue` + `mountToastHost()`

- **`src/ui/toast.ts` (`< 65` строк):**
  - `export type ToastKind = "success" | "info" | "error";`
  - `export interface ToastItem { id: number; text: string; kind: ToastKind; }`
  - Реактивный `ref<ToastItem[]>([])`, `MAX_VISIBLE = 3`, `AUTO_DISMISS_MS = 3500`.
  - `showToast(text: string, kind: ToastKind = "info"): void` — добавляет тост (если > 3, удаляет самый старый и чистит его таймер), ставит `setTimeout` для автоудаления.
  - `dismissToast(id: number): void` — удаляет тост и чистит его `timerId` (без утечек таймеров).
- **`src/app/components/ui/ToastHost.vue` (`< 65` строк):**
  - Контейнер `.toast-host` (`position: fixed; right: 20px; bottom: 20px; z-index: var(--z-toast, 1100); display: flex; flex-direction: column; gap: 8px; max-width: 360px; pointer-events: none;`), `aria-live="polite"`.
  - Каждый `.toast-item` (`pointer-events: auto;`), семантический индикатор (точка или иконка `✓` / `i` / `!`, **без `border-left`** — только `border: 1px solid var(--color-border)` + акцентная иконка/точка через `--color-success` / `--color-primary` / `--color-danger`), кнопка закрытия `×` (`aria-label="Закрыть уведомление"`).
- **`mountToastHost()` в `src/app/mount.ts` + вызов в `src/main.ts`:**
  - Ищет `document.getElementById("toast-root")`; если нет — создаёт `div#toast-root`, добавляет в `document.body`, монтирует `createApp(ToastHost)`.
  - **`index.html` не изменяется.**
- **Подключение `showToast(...)` к ключевым действиям:**
  - `PortfolioView.vue`: «Лот добавлен», «Лот закрыт», «NAV пересчитан»;
  - `AdvisorCalculator.vue`: при успешном утверждении политики («Политика утверждена») и копировании канон-отчёта («Отчёт скопирован в буфер»);
  - `SectorTrafficLight.vue`: «Маржа обновлена», «Событие добавлено», «Светофор скопирован в буфер»;
  - `ForecastBook.vue`: «Прогноз сохранён», «Факт внесён»;
  - `BondCalculator.vue` / `BondLadder.vue`: при добавлении ступени в лестницу / переносе позиции в портфель.
  - Ошибки валидации внутри форм и дроверов остаются inline (`form-error`, `role="alert"`) — тосты **не** заменяют inline-валидацию форм.

#### 7. Унификация пустых состояний (`.empty-state`) и микро-фикс Этапа 4

- `.empty-state` в `src/styles/ui-polish.css`: спокойный блок по центру (`padding: var(--space-6) var(--space-4); text-align: center; border: 1px dashed var(--color-border); border-radius: var(--radius-md); color: var(--color-text-muted);`), опциональный заголовок `.empty-state-title`, 1-строчное пояснение и слот/кнопка основного действия.
- Применить `.empty-state` в:
  - `PortfolioPositionsTab.vue` (нет открытых лотов — вместо `.pf-empty`, кнопка «+ Добавить первый лот» сохраняется);
  - `ForecastBook.vue` (когда прогнозов нет без фильтра — с кнопкой «+ Новый прогноз»; и когда скоринг пуст);
  - `BondLadder.vue` (до первого подбора лестницы);
  - правые панели калькуляторов (когда расчёт ещё не выполнен).
- **1-строчный фикс бага Этапа 4:** `src/app/components/MarketDashboard.vue:23`:
  ```ts
  return (pct > 0 ? "+" : pct < 0 ? "−" : "") + formatDecimal(Math.abs(pct)) + " %";
  ```
  Убирает двойной минус `"−-X,XX %"` на отрицательном отклонении валюты (по аналогии с `ChartView.vue:128`).

---

## 4. Ручные кейсы проверки (обязательно прогнать после реализации)

### 4.1. Математическая идентичность калькуляторов (5A, до копейки)

1. **Вклад:** при открытии вкладки «Вклад» сразу (без клика) виден расчёт для `100 000 ₽`, `12 мес`, дефолтная ставка. Ввод `1 000 000 ₽`, ставка `21 %`, срок `12 мес`, капитализация выкл., пополнение `0` → через ~150 мс результат обновляется автоматически, `StackedBar` показывает сегменты, кнопка «Детали расчёта» открывает `AppModal` с шагами, а при вводе модалка **сама не открывается**.
2. **Облигации:** `10 шт.`, номинал `1 000 ₽`, покупка `95 %`, продажа `100 %`, купон `16 %`, `2 раза/год`, комиссия `0.3 %` → нажать «Сгенерировать купоны» → результат пересчитывается автоматически; кнопка «Детали расчёта» открывает `AppModal` с событиями; кнопка «В лестницу» показывает тост.
3. **Лестница ОФЗ:** при открытии виден `.empty-state`, сетевой запрос сам не уходит при вводе бюджета; клик «Подобрать лестницу» показывает `SkeletonBlock`, затем таблицу и сводку.
4. **Розница:** закупка `100 000 ₽`, наценка / продажа `150 000 ₽`, расходы `10 000 ₽` → автопересчёт 150 мс показывает Hero «Чистая прибыль», мини-метрики маржинальности/ROI/налога и `.calc-kv-list`; при очистке суммы до `0` красная ошибка не мигает, но клик «Рассчитать» показывает inline-ошибку.
5. **Валюта:** режим «Сделка» (`100 000 ₽`, покупка `90`, продажа `95`, `12 мес`) — автопересчёт, Hero + `.calc-kv-list`. Режим «Банк vs Биржа» (`100 000 ₽`, цена `90`, спред `2 %`, брокер `0.05 %`) — `CompareBars` подсвечивает победителя (Биржа).
6. **Металлы:** режим «Сделка» — автопересчёт, Hero + `.calc-kv-list`. Режим «Каналы» (`Au`, `500 000 ₽`, базовая цена `9 000`) — `CompareBars` по 4 каналам подсвечивает самый выгодный.
7. **Недвижимость:** цена `10 000 000 ₽`, аренда `60 000 ₽/мес`, горизонт `5 лет` → автопересчёт, Hero, `CompareBars` (Недвижимость vs Вклад), `.calc-kv-list`.

### 4.2. Визуализации, NAV, скелетоны, тосты, темы (5B)

8. **Советник (`AdvisorAllocationTable`):** над таблицей отображается `StackedBar` из 7 цветных сегментов; при переключении пресетов («План v2» / «Осторожный» / «Макс. доходность» / «Мин. риск») полоса плавно перестраивается. Копирование канон-отчёта показывает тост.
9. **Портфель (`PortfolioPositionsTab` + `PortfolioNavPanel`):**
   - При наличии открытых лотов вверху «Факт vs Политика» виден `StackedBar` фактических долей.
   - На вкладке «Динамика NAV» у SVG есть горизонтальная сетка и подписи min/max; при наведении курсора на график появляется вертикальный crosshair + маркеры на TR/HWM + обновляется полоска значений над графиком; при уводе курсора высота не прыгает, возвращается последняя точка.
   - Добавление / закрытие лота показывает тост в правом нижнем углу и исчезает через ~3,5 с.
10. **Данные (`MarketDashboard` + `SectorTrafficLight` + `ForecastBook` + `ChartView`):**
    - На отрицательном отклонении валюты в `MarketDashboard` отображается `"−0,45 %"` (один минус, не `"−-0,45 %"`).
    - При загрузке видны `SkeletonBlock`; в `ChartView` графики `IMOEX`/`RGBI` и `RS` корректно рендерятся и синхронизируются (канвасы не отваливаются при скрытии скелетона).
    - Сохранение маржи/события в Светофоре и прогноза/факта в Книге показывает тост.
11. **Темы и брейкпоинты:** проверить **Light** и **Dark** темы на `1440px` и `390px` — нет горизонтального скролла, все `StackedBar` / `CompareBars` / `ToastHost` / `SkeletonBlock` / `.input-unit` читаемы и контрастны.

---

## 5. Definition of Done (обязательные гейты перед сдачей)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit `0`.
- [ ] `npm test` — все **388/388** тестов зелёные (0 правок в `src/shared/*` и `*.test.ts`).
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собираются без ошибок.
- [ ] **Лимит размера (`AGENTS.md` §6.1):** **каждый** созданный и изменённый файл `< 300` строк (включая `useBondCalculator.ts`, сжатый с 302 до `< 290` строк!), каждая функция `< 80` строк.
- [ ] **Статические гейты:**
  - `grep -rn "as any\|@ts-ignore" src/ server/` → `0`.
  - `grep -rn "innerHTML" src/app/components/ src/ui/toast.ts` → `0`.
  - `grep -rn "border-left" src/styles/calculators.css src/styles/ui-polish.css` → `0`.
  - `grep -rnE "#[0-9a-fA-F]{3,6}" src/app/components/ src/ui/toast.ts src/styles/calculators.css src/styles/ui-polish.css` → `0` (все hex-цвета исключительно в `src/styles/tokens.css`).
- [ ] `git diff src/shared/ server/ index.html package.json` → пусто.
- [ ] `prefers-reduced-motion: reduce` учтён в `src/styles/ui-polish.css` для анимаций скелетона и тостов.
- [ ] Все ручные кейсы из §4 пройдены в Light и Dark темах (`1440px` и `390px`); в финальной реплике перечислены пропущенное и оставшиеся риски (`AGENTS.md` §9).
