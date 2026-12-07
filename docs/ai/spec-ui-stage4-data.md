# ТЗ — Этап 4: Редизайн раздела «Данные» (4A Рынок и Светофор, 4B Книга прогнозов, 4C График)

> **Статус:** утверждено архитектором к реализации по родмапу `docs/plan-ui-modernization.md` (§2, Этап 4).
> **База:** `origin/master` @ `628ae32` (после Этапа 1 `324c871`, Этапа 2 `8353f45`, Этапа 3A `90e3c60`, Этапа 3B `628ae32`).
> **Исполнитель:** локальный Coder (`docs/ai/coder.md`).
> **Порядок сдачи:** допускается как один коммит Этапа 4, так и 3 последовательных коммита `4A → 4B → 4C` поверх общего `src/styles/data-workspace.css` — главное, чтобы после каждого коммита проходили все ворота §5.
> **Правила:** `AGENTS.md` (все файлы `< 300` строк, функции `< 80` строк, 0 `as any`/`@ts-ignore`, 0 хардкода цветов вне `src/styles/tokens.css`, 0 `border-left` акцентов, 0 новых npm-пакетов).

---

## 0. Обязательный предварительный шаг (Step 0 — аудит локальных исходников)

Перед началом правок перепроверь на локальном `origin/master` (`628ae32`):
1. Размеры и наличие файлов в зоне изменений:
   - `src/app/components/MarketDashboard.vue` (~93 стр.)
   - `src/app/components/SectorTrafficLight.vue` (~129 стр.)
   - `src/app/components/ForecastBook.vue` (~230 стр.)
   - `src/app/components/ChartView.vue` (~133 стр.)
   - `src/app/components/ui/AppDrawer.vue` (~76 стр., создан в Этапе 3A — **переиспользуем**)
   - `src/styles/calculators.css` (~129 стр.)
   - `src/ui/theme.ts` (~59 стр., уже диспатчит `CustomEvent("theme:changed")`)
2. Убедись, что в `index.html` все три секции `#panel-market`, `#panel-book`, `#panel-chart` уже имеют `data-layout="wide"` (`1380px`), а `src/app/mount.ts` сохраняет отложенный маунт для `market`, `book`, `chart`.
3. Если локальные исходники отличаются — зафиксируй расхождения в отчёте до сдачи, не меняя контракты `use*`-композаблов и `/api/*`.

---

## 1. Цель и продуктовая проблема

Три аналитических экрана раздела «Данные» сейчас работают в старой обёртке `.calculator-container` с двойным elevation («карточки `.result` внутри `.calculator-container`»):
1. **4A — Рынок и Светофор (`MarketDashboard.vue`, `SectorTrafficLight.vue`):**
   - Металлы ЦБ выведены 4 плоскими `<p class="tax-info">`, отклонение валют «ЦБ vs Биржа» не имеет знаковой подсветки.
   - В Светофоре бейдж цвета выводит английский `red` / `yellow` / `green` вместо понятного русского текста, а две редкие формы («Обновить маржу» и «Добавить событие») постоянно занимают нижнюю половину экрана вместо вызова через `AppDrawer`.
2. **4B — Книга прогнозов (`ForecastBook.vue`):**
   - 4 тяжёлых блока выложены вертикальной простынёй: на первом экране место съедает форма «Новый прогноз», затем таблица прогнозов, затем форма «Внести факт», и только в самом низу — скоринг. Нет KPI-полосы точности, нет клиентского фильтра таблицы и нет переключения видов «Прогнозы | Скоринг».
3. **4C — График (`ChartView.vue`):**
   - В коде захардкожены 5 hex-цветов (`#94a3b8`, `#16a34a`, `#dc2626`, `#2563eb`, `#9333ea`), график **не реагирует на событие `theme:changed`** и проваливает контраст при смене темы.
   - Индекс и период переключаются сырыми `<select>`, над графиком нет строки легенды (последнее значение, `%` за период, SMA-200 и положение цены относительно SMA-200), а оси времени основного графика и RS-графика не синхронизированы.

**Целевой результат:** единый дашборд-стандарт шириной `1380px` (как Портфель 3A и Советник 3B) — 1-уровневый elevation (`.data-workspace`), KPI/сводки над линией сгиба, все редкие формы записи убраны в `AppDrawer`, таблицы в `.table-scroll` с `tabular-nums`, график полностью темизируется через CSS-токены и синхронизирует оси.

---

## 2. Blast Radius и жёсткие границы (Anti-Scope)

### Изменяемые и создаваемые файлы
| Подэтап | Файл | Действие | Лимит строк |
|---|---|---|---|
| Общий | `src/styles/calculators.css` | добавить `@import "./data-workspace.css";` на строке 1, сохранить калькуляторные стили и `.traffic-badge` | `< 140` |
| Общий | `src/styles/data-workspace.css` | **создать** — `.data-workspace`, `.data-header`, `.data-kpi-grid`, `.data-tabs`, `.data-section`, `.data-table`, `.data-seg-group`, `.market-top-grid`, `.chart-legend`, `.num-pos`/`.num-neg` | `< 260` |
| **4A** | `src/app/components/MarketDashboard.vue` | перевести на `.data-workspace`, 3-колоночную верхнюю сетку, знаковую подсветку отклонений FX, таблицу металлов ЦБ | `< 120` |
| **4A** | `src/app/components/SectorTrafficLight.vue` | Level-1 `.data-section`, заголовок с 3 действиями, полноширинная таблица с русскими статусами (`Красный`/`Жёлтый`/`Зелёный`), вызов `SectorActionDrawer` | `< 130` |
| **4A** | `src/app/components/SectorActionDrawer.vue` | **создать** (поверх `AppDrawer`) — формы «Обновить маржу» (`mode='margin'`) и «Новое событие» (`mode='event'`) | `< 120` |
| **4B** | `src/app/components/forecast-labels.ts` | **создать** — общий словарь `FORECAST_LABELS`, `FORECAST_GROUPS`, `forecastLabel()` (чтобы избежать дублирования между `ForecastBook` и `ForecastFormDrawer`) | `< 55` |
| **4B** | `src/app/components/ForecastBook.vue` | `.data-workspace`, 4 KPI-карточки скоринга, 2 segmented-вкладки (`Прогнозы` с фильтром + `Скоринг`), кнопки открытия `ForecastFormDrawer` (убрать неиспользуемый `formatNumber`) | `< 190` |
| **4B** | `src/app/components/ForecastFormDrawer.vue` | **создать** (поверх `AppDrawer`) — формы «Новый прогноз» (`mode='forecast'`) и «Внести факт» (`mode='observation'`, включая кнопку `409` «Перезаписать») | `< 160` |
| **4C** | `src/app/components/ChartView.vue` | `.data-workspace`, segmented-переключатели `IMOEX\|RGBI` и `6М\|1Г`, легенда-сводка над графиком (цена, Δ%, SMA-200, выше/ниже SMA-200), чтение цветов из CSS-токенов + `theme:changed`, синхронизация осей `mainChart ↔ rsChart` | `< 250` |

### СТРОГО ЗАПРЕЩЕНО трогать (Anti-Scope)
- `src/app/components/useMarketSnapshot.ts`, `src/app/components/useSectorTrafficLight.ts`, `src/app/components/useForecastBook.ts`, `src/app/components/useChartData.ts` — **0 изменений** (все таймауты, `AbortController`, `apiRequestJson`, обработка `401`/`409`, `armDismiss`, `armDelete`, `copyForAdvisor` сохраняются 1-в-1).
- `src/app/components/ui/AppDrawer.vue` — **0 изменений** (используем как есть).
- `src/shared/*`, `server/*`, `src/main.ts`, `index.html`, `src/app/mount.ts`, `src/ui/theme.ts`, `src/styles/tokens.css`, тесты `tests/*` / `*.test.ts` — **0 изменений**.
- Не добавлять никаких новых npm-зависимостей (только уже установленный `lightweight-charts`).

---

## 3. Детальная спецификация UI и контрактов

### 3.1. Подэтап 4A — Рынок и Светофор секторов

#### `MarketDashboard.vue`
1. **Единый уровень elevation:** заменить `<div class="calculator-container">` на `<div class="data-workspace">`.
2. **Шапка (`.data-header`):**
   - Слева: `<h2 class="data-title">Рынок и светофор</h2>` + тихая мета-строка `.data-meta`:
     `{{ lastUpdated ? \`обновлено в ${lastUpdated} · \` : "" }}справочные данные ЦБ РФ и MOEX`.
   - Справа: `<button type="button" class="btn btn-secondary btn-sm" :disabled="refreshing" @click="refreshAll">{{ refreshing ? "Обновление…" : "Обновить" }}</button>`.
3. **Верхний ряд — 3 чистых Level-1 блока (`.market-top-grid`):**
   - Сетка: `grid-template-columns: 230px minmax(0, 1.35fr) minmax(0, 1fr)` на `≥ 1024px`, `repeat(2, minmax(0, 1fr))` на `700–1023px`, `1fr` на `< 700px`.
   - **Карточка 1 — Ключевая ставка ЦБ:**
     - Заголовок `<h3>Ключевая ставка ЦБ</h3>`;
     - Крупная цифра `.market-rate-big` (`2rem`, `font-weight: 600`, `tabular-nums`): `{{ rateOne(keyRate.data) }} %`;
     - Состояния `keyRate.error` (`нет данных` с `:title="keyRate.detail"`) и `загрузка…`;
     - Тихая подпись: `ЦБ РФ · обновляется по рабочим дням`.
   - **Карточка 2 — Валюты (ЦБ vs MOEX):**
     - Заголовок `<h3>Валюты (ЦБ vs MOEX)</h3>` + тихая дата `ЦБ · на {{ cbrRates.date }}` в `.data-section-head`;
     - Таблица `.data-table` в `.table-scroll`: `Валюта` (`font-mono`, левое выравнивание), `ЦБ` (правое, `tabular-nums`), `Биржа` (правое, `tabular-nums`, `:title="moexTitle(code)"`), `Отклонение` (правое, `tabular-nums`, класс `.num-pos` при `> 0`, `.num-neg` при `< 0` с явным знаком `+`/`−`).
   - **Карточка 3 — Драгметаллы ЦБ:**
     - Заголовок `<h3>Драгметаллы ЦБ</h3>` + тихая дата `ЦБ · на {{ metals.date }}` в `.data-section-head`;
     - Компактная таблица `.data-table` в `.table-scroll`: `Металл` (левое), `Код` (`font-mono`, левое), `Цена, ₽/г` (правое, `tabular-nums`, `formatDecimal(...) + " ₽/г"`).
4. Ниже верхнего ряда — `<SectorTrafficLight />` (на том же Level-1 уровне внутри `.data-workspace`).

#### `SectorTrafficLight.vue` + `SectorActionDrawer.vue`
1. **Секция `.data-section`:**
   - Шапка `.data-section-head`:
     - Слева: `<h3>Светофор секторов</h3>` + спокойная мета-строка `.data-meta`:
       `неделя {{ week || "—" }} · красных {{ counts.red }} · жёлтых {{ counts.yellow }} · зелёных {{ counts.green }} · предварительных {{ counts.provisional }}`.
     - Справа (`.data-actions`):
       1. `v-if="sectors.length"` «Скопировать для советника» (`btn-secondary btn-sm`, `copyState`: `Скопировано ✓` / `Не удалось скопировать`);
       2. «Обновить маржу» (`btn-secondary btn-sm`, `@click="openDrawer('margin')"`);
       3. «+ Событие» (`btn-primary btn-sm`, `@click="openDrawer('event')"`).
2. **Полноширинная таблица секторов (`.data-table` в `.table-scroll`):**
   - Колонки:
     - `Сектор` (левое): название + тихий подтекст `· портфель` / `· кандидат`;
     - `Тикер` (левое, `font-mono`);
     - `RS 6м` (правое, `tabular-nums`, `.num-pos` / `.num-neg` по знаку `rs_6m`);
     - `Маржа` (левое, русская подпись тренда: `down → падает`, `flat → ровно`, `up → растёт`, плюс `×streak` при `streak > 0`, иначе `—`);
     - `Флаг` (левое, `есть` с `:title="item.row.regulatory_note ?? ''"` или `—`);
     - `Статус` (левое): `<span class="traffic-badge" :class="\`traffic-${item.signal.color}\`">{{ colorLabel(item.signal.color) }}</span>` где `red → Красный`, `yellow → Жёлтый`, `green → Зелёный` (**явный русский текст**, не только цвет и не сырой английский) + тихий подтекст `предварительно` при `provisional`;
     - `Причина` (левое, `.traffic-reasons`, переносится корректно);
     - Действие (правое): кнопка `Снять событие` / `Точно снять?` (`v-if="item.row.event_id"`, `btn-secondary btn-sm`, `@click="armDismiss(item.sector)"`).
3. **Drawer `SectorActionDrawer.vue` (поверх `AppDrawer`):**
   - Проп `mode: "margin" | "event" | null` (`:open="mode !== null"`, заголовок `Обновить маржу сектора` / `Новое событие по сектору`).
   - Пробрасывает реактивные поля из `useSectorTrafficLight()` (`mSector`, `mTrend`, `mStreak`, `mError`, `mBusy` / `eSector`, `eNote`, `eError`, `eBusy`) и события `@submit-margin` / `@submit-event`.
   - **Закрытие строго при успехе:** в `SectorTrafficLight.vue`:
     ```ts
     async function submitMargin(): Promise<void> {
       await saveMargin();
       if (!mError.value) drawerMode.value = null;
     }
     async function submitEvent(): Promise<void> {
       await createEvent();
       if (!eError.value) drawerMode.value = null;
     }
     ```
     При `401` (нет сессии) или ошибке валидации `AppDrawer` остаётся открытым и показывает красную `.form-error` (`role="alert"`) внутри drawer.

---

### 3.2. Подэтап 4B — Книга прогнозов (`ForecastBook.vue` + `ForecastFormDrawer.vue` + `forecast-labels.ts`)

1. **Общий словарь `src/app/components/forecast-labels.ts`:**
   - Вынести `FORECAST_LABELS`, `FORECAST_GROUPS`, `forecastLabel(metric: string): string` и `DIRECTION_LABELS: Record<string, string> = { up: "рост", down: "падение", flat: "без изменений" }`.
2. **Каркас `ForecastBook.vue` (`.data-workspace`):**
   - **Шапка (`.data-header`):**
     - Слева: `<h2 class="data-title">Книга прогнозов</h2>` + тихая мета-строка `открытых и архивных записей: {{ forecasts.length }} · оценено: {{ evaluated.length }}`.
     - Справа (`.data-actions`):
       1. «Обновить» (`btn-secondary btn-sm`, `@click="refreshAll"`);
       2. «+ Внести факт» (`btn-secondary btn-sm`, `@click="drawerMode = 'observation'"`);
       3. «+ Новый прогноз» (`btn-primary btn-sm`, `@click="drawerMode = 'forecast'"`).
   - **KPI-полоса скоринга (`.data-kpi-grid`, 4 → 2 → 1):**
     1. *Всего прогнозов* — `{{ forecasts.length }}` / подпись `{{ openOnly ? "только открытые" : "все записи" }}`
     2. *Оценено* — `{{ evaluated.length }}` / подпись `из {{ scored.length }} в скоринге`
     3. *Точность направления* — `{{ directionShare === null ? "—" : formatDecimal(directionShare) + " %" }}` / подпись `с направлением: {{ withDirection.length }}`
     4. *Средний Brier* — `{{ avgBrier === null ? "—" : formatDecimal(avgBrier) }}` / подпись `0 — идеал, 0,25 — монетка`
   - **Segmented-вкладки (`.data-tabs`, `role="tablist"`, `aria-label="Разделы книги прогнозов"`):**
     - `forecasts` — **Прогнозы** (`activeTab = ref<"forecasts" | "scoring">("forecasts")`):
       - Секция `.data-section` с тулбаром в `.data-section-head`:
         - Слева: `<h3>Прогнозы</h3>` + чекбокс `.form-check` «Только открытые» (`v-model="openOnly" @change="loadForecasts"`).
         - Справа: клиентский поиск `<input type="search" class="form-control data-search" v-model.trim="filterQuery" placeholder="Поиск по метрике, источнику, автору…" aria-label="Фильтр прогнозов">`.
       - Клиентская фильтрация (`filteredForecasts` computed): ищет подстроку (case-insensitive) по `forecastLabel(f.metric)`, `f.metric`, `f.source`, `f.author ?? ""`, `f.notes ?? ""`.
       - Полноширинная таблица `.data-table` в `.table-scroll`: `Цель` (`tabular-nums`), `Метрика` (с `:title="f.notes ?? ''"`), `Прогноз` (правое, `tabular-nums`), `Напр. / вер.` (русская подпись направления + вероятность `tabular-nums`), `Источник` (`source · author`), `Сделано` (`tabular-nums`), кнопка `Удалить` / `Точно удалить?` (`armDelete(f.id)`).
       - Осмысленный empty-state при пустом списке или пустом результате фильтра (кнопка «Сбросить фильтр» если задан `filterQuery`).
     - `scoring` — **Скоринг**:
       - Полноширинная таблица `.data-table` в `.table-scroll`: `Метрика`, `Цель`, `Прогноз`, `Факт` (`ждёт факта` при `null`), `abs` (`signed`), `%` (`signed + " %"`), `Напр.` (`✓` с `.num-pos` / `✗` с `.num-neg` / `—`), `Brier` (`tabular-nums`).
3. **Drawer `ForecastFormDrawer.vue` (поверх `AppDrawer`):**
   - Проп `mode: "forecast" | "observation" | null` (`:open="mode !== null"`, заголовок `Новый прогноз` / `Внести факт`).
   - В режиме `'forecast'`: все 8 полей из текущего `ForecastBook.vue` (`fMetric`, `fTarget` + `isRetrospective` подсказка, `fValue`, `fDirection`, `fProbability`, `fSource`, `fAuthor`, `fNotes` с отметкой `(обязательно)` для `event`), `formError` (`role="alert"`), кнопка «Сохранить прогноз».
   - В режиме `'observation'`: все 4 поля (`oMetric`, `oDate`, `oValue`, `oSource`), `obsError` (`role="alert"`), кнопка «Сохранить факт» и при `obsConflict` — кнопка «Перезаписать» (`@click="emit('submitObservation', true)"`).
   - **Закрытие строго при успехе** (в `ForecastBook.vue`):
     - `submitForecast`: `await createForecast(); if (!formError.value) drawerMode.value = null;`
     - `submitObservation(replace)`: `await createObservation(replace); if (!obsError.value && !obsConflict.value) drawerMode.value = null;`
     - При `409` конфликт и кнопка «Перезаписать» остаются прямо в открытом drawer; при `401` ошибка отображается внутри drawer.

---

### 3.3. Подэтап 4C — График (`ChartView.vue`)

1. **Единый уровень elevation:** заменить `<div class="calculator-container">` на `<div class="data-workspace">`.
2. **Шапка (`.data-header`):**
   - Слева: `<h2 class="data-title">График</h2>` + тихая мета-строка `дневные свечи MOEX · SMA-200 · относительная сила IMOEX / RGBI`.
   - Справа (`.data-actions` с двумя segmented-группами `.data-seg-group` вместо `<select>`):
     - Индекс (`role="group" aria-label="Выбор индекса"`): `IMOEX` | `RGBI` (`aria-pressed`, `.data-seg-active`);
     - Период (`role="group" aria-label="Выбор периода"`): `6М` (`'6m'`) | `1Г` (`'1y'`) (`aria-pressed`, `.data-seg-active`);
     - Кнопка «Обновить» (`btn-secondary btn-sm`, `:disabled="loading"`, `@click="refresh(true)"`).
3. **Строка легенды и сводки над графиком (`.chart-legend`, Level-1 секция с графиком):**
   - Вычисляется через `computed` из `viewCandles` и `smaPoints` (0 правок в `useChartData.ts`):
     - **Последняя цена:** `{{ ticker }}` + `formatDecimal(last.close)` (`tabular-nums`) + дата `{{ last.date }}`;
     - **Изменение за период:** `((last.close / first.close) - 1) * 100` со знаком `+`/`−` и `.num-pos`/`.num-neg`;
     - **SMA-200 и положение цены:** значение `formatDecimal(lastSma.value)` + явный текст `выше SMA-200 (+X,XX %)` (`.num-pos`) или `ниже SMA-200 (−X,XX %)` (`.num-neg`) — никогда «только цвет»;
     - Если данных нет — спокойный прочерк `—` (при `loading` — `загрузка…`, при `error` — `.form-error role="alert"`).
4. **Полная темизация `lightweight-charts` (0 хардкода hex!):**
   - Хелпер `readChartTheme()` читает актуальные CSS-переменные из `getComputedStyle(document.documentElement)`:
     - `textColor` ← `--color-text-muted`
     - `gridColor` ← `--color-divider`
     - `borderColor` ← `--color-border`
     - `upColor` ← `--color-success`
     - `downColor` ← `--color-danger`
     - `smaColor` ← `--color-primary`
     - `rsColor` ← `--color-fetch`
   - Функция `applyTheme()` применяет эти цвета к `mainChart`, `rsChart`, `candleSeries` (`upColor`, `downColor`, `wickUpColor`, `wickDownColor`), `smaSeries` и `rsSeries` через `applyOptions()`.
   - Подписка в `onMounted`: `document.addEventListener("theme:changed", applyTheme)` и **обязательная отписка в `onUnmounted`**: `document.removeEventListener("theme:changed", applyTheme)`.
5. **Синхронизация осей времени (`mainChart ↔ rsChart`):**
   - Через стандартный API `lightweight-charts`: `subscribeVisibleLogicalRangeChange` в обе стороны с флагом-предохранителем `let syncingRange = false`:
     ```ts
     function syncRange(source: IChartApi, target: IChartApi): void {
       source.timeScale().subscribeVisibleLogicalRangeChange((range) => {
         if (!range || syncingRange || rsPoints.value.length === 0) return;
         syncingRange = true;
         try {
           target.timeScale().setVisibleLogicalRange(range);
         } finally {
           syncingRange = false;
         }
       });
     }
     ```
   - `ResizeObserver` и `fitContent()` при первом раскрытии скрытого таба сохраняются без регрессий.

---

### 3.4. Стили (`calculators.css`, `data-workspace.css`)

- На строке 1 `src/styles/calculators.css` подключить `@import "./data-workspace.css";` (`src/main.ts` не меняется).
- Все цвета — **исключительно** через `var(--color-*)` из `src/styles/tokens.css`.
- **0** правил `border-left: 3px/4px`, **0** `linear-gradient`, **0** тяжёлых `--shadow-lg`.
- Все числовые ячейки, KPI, проценты, даты, Brier, RS — `font-variant-numeric: tabular-nums`; тикеры и коды валют/металлов — `font-family: var(--font-mono)`.
- Проверить бюджеты строк: `calculators.css < 140`, `data-workspace.css < 260`.

---

## 4. Тестовый план (ручные кейсы проверки)

Проверить вручную в браузере в **Light и Dark темах**, на **1440px и 390px**:

1. **4A — Рынок:**
   - На `1440px` верхний ряд показывает 3 выровненные карточки (Ключевая ставка ЦБ, Валюты ЦБ vs MOEX с цветом знака отклонения и тултипом времени сделки, Драгметаллы ЦБ в таблице `₽/г`).
   - Кнопка «Обновить» перезапрашивает данные без мигания макета.
2. **4A — Светофор секторов и `SectorActionDrawer`:**
   - В таблице отображаются русские статусы `Красный` / `Жёлтый` / `Зелёный` (+ `предварительно`), тикеры в `font-mono`, RS 6м с цветом знака, переведённый тренд маржи.
   - Кнопка «Скопировать для советника» меняет текст на `Скопировано ✓`.
   - «Обновить маржу» и «+ Событие» открывают `AppDrawer` (`Escape` и клик по backdrop закрывают).
   - Отправка **без сессии (`401`)** оставляет drawer открытым и показывает красную `.form-error`; **с сессией (`DATA_TOKEN`)** сохраняет, обновляет таблицу и закрывает drawer.
   - «Снять событие» → «Точно снять?» работает 1-в-1.
3. **4B — Книга прогнозов и `ForecastFormDrawer`:**
   - На первом экране видны 4 KPI-карточки скоринга и вкладка «Прогнозы» без простыни форм.
   - Чекбокс «Только открытые» перезапрашивает `/api/fc/forecasts?open=true`; поле поиска фильтрует таблицу мгновенно на клиенте (сброс возвращает все строки).
   - Переключение на вкладку «Скоринг» показывает таблицу с `✓`/`✗` (цвет + символ).
   - «+ Новый прогноз» открывает drawer; создание работает с сессией, ошибка валидации (например, `event` без заметки) и `401` отображаются внутри drawer.
   - «+ Внести факт» при повторной дате (`409`) держит drawer открытым и показывает кнопку «Перезаписать»; клик по «Перезаписать» сохраняет и закрывает drawer.
4. **4C — График:**
   - Переход на вкладку «График» (в том числе по прямому URL `/#chart`) корректно рендерит свечи и RS-график во всю ширину (работает `ResizeObserver` + отложенный маунт).
   - Segmented-кнопки `IMOEX | RGBI` и `6М | 1Г` переключают график и обновляют строку легенды (цена, `%` за период, `SMA-200`, `выше/ниже SMA-200`).
   - **Переключение темы Light ↔ Dark прямо на открытой вкладке «График»** мгновенно перекрашивает сетку, оси, текст, свечи, SMA-200 и RS без перезагрузки страницы.
   - Масштабирование/перетаскивание основного графика синхронно двигает нижний график RS (и обратно) без зависаний.
5. **Адаптив `390px`:**
   - Нет горизонтального скролла страницы (`scrollWidth <= clientWidth`), таблицы скроллятся в `.table-scroll`, `AppDrawer` занимает `100%` ширины.

---

## 5. Definition of Done (обязательные ворота приёмки)

- [ ] Выполнен Step 0 (аудит локальных исходников, расхождения отражены в отчёте).
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit `0`.
- [ ] `npm test` — все `388/388` тестов зелёные без правки тестов.
- [ ] `npm run build` — `dist/` и `dist/server/server.js` собраны без ошибок.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`.
- [ ] `grep -rn "innerHTML" src/app/components/Market*.vue src/app/components/Sector*.vue src/app/components/Forecast*.vue src/app/components/Chart*.vue` → `0`.
- [ ] `grep -rn "border-left" src/styles/calculators.css src/styles/data-workspace.css` → `0`.
- [ ] `grep -rnE "#[0-9a-fA-F]{3,6}" src/styles/calculators.css src/styles/data-workspace.css src/app/components/Market*.vue src/app/components/Sector*.vue src/app/components/Forecast*.vue src/app/components/Chart*.vue` → `0` *(включая `ChartView.vue`!)*.
- [ ] Все изменённые/новые файлы `< 300` строк (`wc -l`), все функции `< 80` строк.
- [ ] `git diff --name-only` не содержит `useMarketSnapshot.ts`, `useSectorTrafficLight.ts`, `useForecastBook.ts`, `useChartData.ts`, `src/shared/*`, `server/*`, `src/main.ts`, `index.html`, `src/app/mount.ts`, `tests/*`.
- [ ] Пройдены все 5 групп ручных кейсов из §4 в Light и Dark темах (`1440px` и `390px`).
- [ ] Отчёт кодера завершается списком пропущенного и оставшихся рисков (`AGENTS.md` §9).
