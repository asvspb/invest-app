# ТЗ: Справочные подсказки синтетических рацио (`↑ / ↓ / →`) в UI + 2 P2-хвоста

- **Дата:** 2026-12-23
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master 6e29d27` (`165` тест-файлов; математика `as-of` / `log-z` /
  `ATR п.п.` / `precision` уже закрыта в `70bc6e4` + `a43f1cd`).
- **Канонический источник текстов:** `docs/synthetic-ratios-guide.md`.
- **Запрос:** `docs/ai/spec-request-synthetic-guide.md` (Раздел 1 + Раздел 2.4).
- **Новые npm-зависимости:** **0**.
- **Изменения бэкенда / SQLite / API:** **0**.

---

## Шаг 0 (обязательно для кодера до правки кода)

```bash
git log -10 --oneline
wc -l src/shared/synthetic-specs.ts \
      src/app/components/ChartFloatingLegend.vue \
      src/app/components/MarketRatiosCard.vue \
      src/app/__tests__/chart-instrument-info.test.ts \
      src/styles/chart-drawings.css \
      src/styles/chart-indicators.css \
      src/styles/data-workspace.css
```

Убедиться, что дерево чисто от чужого WIP или добавлять файлы строго поимённо
(`git add <files>`, никогда `git add -A` / `git add .`).

## 🏗 Архитектурный разбор & Blast Radius (6e29d27)

### 1. Границы задачи и anti-scope

**Входит:**

- Чистый текстовый SSOT `src/shared/synthetic-guide.ts` по всем 4 тикерам `SYNTHETIC_SPECS`
  на основе `docs/synthetic-ratios-guide.md` (summary, ↑ Вверх, ↓ Вниз, → Боковик, caveat,
  без торговых рекомендаций).
- Презентационный компонент `src/app/components/SyntheticGuideBody.vue` (единая разметка
  для «Графика» и «Рынка»).
- Вкладка «График» (`ChartFloatingLegend.vue`): для `SYN:*` кнопка `i` открывает расширенный
  скроллируемый поповер со структурированной памяткой; для всех не-синтетических тикеров
  поповер остаётся без изменений (`{ title, description }`).
- Вкладка «Рынок» (`MarketRatiosCard.vue`): кнопка `?` в каждой строке раскрывает
  аккордеон-строку `<tr class="market-ratio-guide-row"><td colspan="5">` прямо под выбранным
  рацио без перехода на «График».
- Два оставшихся P2-хвоста ревью `84212db`:
  - флаг `timedOut` в `MarketRatiosCard.vue` (таймаут 15 с больше не маскируется под тихий
    AbortError);
  - `expect(info!.description).not.toContain("не заведено")` в
    `src/app/__tests__/chart-instrument-info.test.ts`.

**Anti-scope (НЕ трогать):**

- `src/shared/synthetic-join.ts`, `src/shared/synthetic-series.ts`,
  `src/shared/synthetic-specs.ts`, `src/app/components/chart-view-model.ts` — математика
  и легенда индикаторов уже закрыты в `70bc6e4`+`a43f1cd`.
- Любые файлы `server/*` и миграции БД.
- Сводная таблица боковика отдельной модалкой — суть боковика уже раскрыта в секции → Боковик
  каждого тикера (§6.7).

### 2. Watch-list и бюджет строк (AGENTS.md §6.1, предел < 300 строк)

**НЕ ТРОГАТЬ (+0 строк):** `src/app/components/useChartDrawings.ts` (299),
`src/app/components/useChartRender.ts` (282), `src/app/components/useChartData.ts` (282),
`src/app/components/ChartView.vue` (263), `server/server.ts` (280),
`src/styles/chart-workspace.css` (192), `src/styles/chart-drawings.css` (276).

| Файл | Было (6e29d27) | Ожидается | Лимит | Коммит |
|---|---|---|---|---|
| `src/shared/synthetic-guide.ts` | новый | ~175 | < 220 | A |
| `src/shared/__tests__/synthetic-guide.test.ts` | новый | ~65 | < 300 | A |
| `src/app/__tests__/chart-instrument-info.test.ts` | 21 | ~23 | < 300 | A |
| `src/app/components/SyntheticGuideBody.vue` | новый | ~68 | < 300 | B |
| `src/app/components/ChartFloatingLegend.vue` | 163 | ~182 | < 300 | B |
| `src/app/components/MarketRatiosCard.vue` | 141 | ~192 | < 300 | B |
| `src/styles/chart-indicators.css` | 88 | ~148 | < 300 | B |
| `src/styles/data-workspace.css` | 208 | ~238 | < 300 | B |

## 📋 Детальное ТЗ (2 коммита)

### Коммит A — Чистый SSOT synthetic-guide.ts + юнит-тесты + P2-ассерт

#### A1. `src/shared/synthetic-guide.ts` (новый, < 220 строк, чистый TS, без DOM)

Описать типы и экспорт (псевдокод-контракт):

```
interface SyntheticGuideScenario {
  title: string   // краткое имя сценария, напр. «Острый страх / дефляционный шок»
  text: string    // 1–2 лаконичных предложения без воды, точно по docs/synthetic-ratios-guide.md
}

interface SyntheticGuide {
  ticker: string
  summary: string                      // «Что измеряет» (1–2 предложения; для XAU_BRENT упомянуть ориентиры 15–25 и 28–38)
  upHeading: string                    // подзаголовок для «↑ Вверх»
  up: readonly SyntheticGuideScenario[]
  downHeading: string                  // подзаголовок для «↓ Вниз»
  down: readonly SyntheticGuideScenario[]
  flatHeading: string                  // подзаголовок для «→ Боковик»
  flat: readonly SyntheticGuideScenario[]
  caveat?: string                      // «Важно» (оговорка чтения)
}

export const SYNTHETIC_GUIDES: Readonly<Record<string, SyntheticGuide>>
export function getSyntheticGuide(ticker: string): SyntheticGuide | null
```

Состав данных строго синхронизирован с `docs/synthetic-ratios-guide.md`:

- **SYN:XAU_BRENT:**
  - up (2 сценария: «Острый страх / дефляционный шок», «Монетарная премия золота» + короткий
    отраслевой штрих про маржу золотодобычи в caveat или 3-м пунктом up — предпочтительнее
    caveat, чтобы все 4 карточки имели единую плотность).
  - down (2 сценария: «Циклический разгон / risk-on», «Энергошок / инфляция издержек»).
  - flat (2 варианта: «Макроштиль», «Переоценка самого доллара (USD)» — обе ноги синхронно
    растут/падают).
- **SYN:BRENT_RUB:**
  - up (2 сценария: «Сырьевой приток», «Курсовая компенсация»).
  - down (2 сценария: «Крепкий рубль при слабой нефти» с ориентиром ФНБ и затяжного
    < 4 500–5 000 ₽, «Резкое укрепление рубля»).
  - flat (2 варианта: «Спокойный контур», «Курсовой демпфер в действии»).
  - caveat: эталон Brent vs фактические экспортные цены Urals / ESPO и
    санкционно-логистический дисконт.
- **SYN:IMOEX_GOLD:**
  - up (2 сценария: «Реальная переоценка бизнеса», «Сжатие защитной премии»).
  - down (2 сценария: «Скрытая эрозия покупательной способности», «Давление ставок и risk-off»
    с отметкой < P10).
  - flat (2 варианта: «Инфляционная трансляция 1-к-1», «Равновесие на экстремуме»).
  - caveat: IMOEX — ценовой индекс без дивидендов (естественный долгосрочный уклон вниз
    на величину отсечек; для полной отдачи — ориентир MCFTR).
- **SYN:ZCYC_10Y2Y:**
  - up (2 сценария: «Нормализация / Bull Steepening», «Фискально-инфляционная премия /
    Bear Steepening»).
  - down (2 сценария: «Жёсткий зажим ДКП / Bear Flattening», «Доверие к дезинфляции /
    Bull Flattening»).
  - flat (3 варианта: «Параллельный сдвиг всей кривой», «Затяжное плато в инверсии (< 0)»,
    «Спокойная нормальная кривая (+0,5..+1,5 п.п.)»).
  - caveat: знак спреда читается напрямую (< 0 — инверсия, > 0 — положительный наклон),
    но для вывода всегда сверять ведущий конец (RU02Y vs RU10Y).

**Жёсткое правило тона:** 0 торговых рекомендаций и повелительных глаголов действия.

#### A2. `src/shared/__tests__/synthetic-guide.test.ts` (новый)

Проверки:

1. 1-к-1 с `SYNTHETIC_SPECS`: у каждого тикера из `SYNTHETIC_SPECS` есть запись
   `getSyntheticGuide(spec.ticker) !== null`, и `Object.keys(SYNTHETIC_GUIDES)` совпадает с
   `SYNTHETIC_SPECS.map(s => s.ticker)` (добавление нового SYN:* в Этапе 2 не пройдёт
   без справочника).
2. Полнота структуры: для каждого гайда `summary.length > 30`, `up.length >= 2`,
   `down.length >= 2`, `flat.length >= 2`, у каждого сценария непустые `title` и `text`.
3. Fallback: `getSyntheticGuide("IMOEX") === null`, `getSyntheticGuide("") === null`.
4. Regex-замок «0 торговых рекомендаций» (расширенный по образцу
   `indicator-interpretation.test.ts:49`): склеить все текстовые поля всех 4 гайдов и проверить
   `not.toMatch(/покупай|продавай|фиксируй|сокращай|докупи|рекомендуем|советую|держите|покупать|продавать|входить|фиксировать|бери|скидывай/i)`.

#### A3. `src/app/__tests__/chart-instrument-info.test.ts` (P2-хвост 84212db)

В тесте цикла по `CHART_TICKER_GROUPS` добавить
`expect(info!.description).not.toContain("не заведено");`, чтобы 172-символьный общий fallback
никогда не проходил проверку `length > 60`.

### Коммит B — Презентационный компонент + интеграция на «Графике» и «Рынке» + timedOut + CSS

#### B1. `src/app/components/SyntheticGuideBody.vue` (новый, ~65–75 строк)

Принимает типизированные пропы:

```
props:
  guide: SyntheticGuide
  formulaText?: string
  legs?: readonly string[]
  unitHint?: string
```

Рендерит чисто через Vue-биндинги (0 v-html):

- Краткая суть (`<p class="syn-guide-summary">{{ guide.summary }}</p>`).
- Мета-строка, если переданы formulaText / legs: формула (`.mono`), ноги и единица измерения
  (unitHint).
- Три структурированных блока (↑ Вверх, ↓ Вниз, → Боковик):
  - Заголовок блока с символом направления (↑ / ↓ / →) + upHeading / downHeading / flatHeading.
  - Список `<ul class="syn-guide-list">` сценариев:
    `<strong>{{ item.title }}:</strong> {{ item.text }}`.
- Если `guide.caveat`: блок `<p class="syn-guide-caveat"><strong>Важно:</strong> {{ guide.caveat }}</p>`.
- На корневом контейнере `class="syn-guide"` и `data-testid="synthetic-guide-body"`.

**Цветовая нейтральность направлений:** стрелки ↑ / ↓ / → оформлять
нейтрально-типографически (`--color-text-primary` / `--color-surface-subtle`), НЕ красить ↑
в зелёный и ↓ в красный (для SYN:XAU_BRENT рост — это дефляционный шок, а не «хорошо»).
Акцентный `--color-warning` использовать только на блоке «Важно:».

#### B2. `src/app/components/ChartFloatingLegend.vue` (163 → ~182 строк)

- Импортировать `getSyntheticSpec` из `@shared/synthetic-series`, `getSyntheticGuide` из
  `@shared/synthetic-guide` и `SyntheticGuideBody` из `./SyntheticGuideBody.vue`.
- Добавить вычисляемые свойства:
  `syntheticGuide = computed(() => getSyntheticGuide(props.ticker))`,
  `syntheticSpec = computed(() => getSyntheticSpec(props.ticker))`.
- Добавить закрытие поповера `i` по клавише Escape (через `onMounted`/`onUnmounted` слушатель
  `window.addEventListener("keydown", ...)` с проверкой
  `if (infoOpen.value && e.key === "Escape") infoOpen.value = false`).
- В шаблоне поповера (`data-testid="chart-instrument-info"`):
  - Добавить условный класс `:class="{ 'tv-info-popover--wide': Boolean(syntheticGuide) }"`
    и `@wheel.stop` (чтобы прокрутка длинной подсказки колесом не всплывала).
  - Внутри, под `.tv-info-head`:
    - `v-if="syntheticGuide"` → `<SyntheticGuideBody :guide="syntheticGuide" :formula-text="syntheticSpec?.formulaText" :legs="syntheticSpec?.legs" :unit-hint="syntheticSpec?.unitHint" />`
      + тихая 1-строчная пометка «Дневные значения вычисляются на лету без записи в историю.»
    - `v-else` → прежний `<p>{{ info.description }}</p>` (для всех обычных тикеров 0 изменений).

#### B3. `src/app/components/MarketRatiosCard.vue` (141 → ~192 строк)

- **P2-фикс `timedOut`** в `load(force)` (MarketRatiosCard.vue:61–88):
  ```
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctl.abort()
  }, FETCH_TIMEOUT_MS)
  ...
  catch (err):
    if controller !== ctl: return   // устаревший/отменённый запрос не перетирает состояние нового
    if timedOut:
      loadError.value = "превышено время ожидания макро-рацио (15 с)"
      console.error("Market ratios load timed out")
    else if (err as Error).name !== "AbortError":
      loadError.value = `не удалось загрузить макро-рацио (${(err as Error).message})`
      console.error("Market ratios load failed:", (err as Error).message)
  ```
  Также перед записью `items.value` / `asOf.value` в try проверять `if (controller !== ctl) return;`.
- **Кнопка `?` и аккордеон-подсказка в таблице:**
  - Импортировать `getSyntheticGuide` из `@shared/synthetic-guide` и `SyntheticGuideBody` из
    `./SyntheticGuideBody.vue`.
  - Состояние: `const openGuide = ref<string | null>(null);` +
    `toggleGuide(ticker: string): void { openGuide.value = openGuide.value === ticker ? null : ticker; }`.
  - Обернуть `<tr>` в `<tbody>` через `<template v-for="row in items" :key="row.ticker">`
    (как в `SectorTrafficLight.vue:136`).
  - В 1-й ячейке (`<td>` «Инструмент») обернуть название+формулу и кнопку `?` в
    `.market-ratio-head`:
    ```
    <button
      v-if="getSyntheticGuide(row.ticker)"
      type="button"
      class="market-ratio-help"
      :aria-expanded="openGuide === row.ticker"
      :aria-label="`Как читать ${row.shortLabel}`"
      title="Как читать движения ↑ / ↓ / →"
      @click.stop="toggleGuide(row.ticker)"
      @keydown.enter.stop
      @keydown.space.stop
    >?</button>
    ```
    **Критическая деталь клавиатуры:** на `<button>` ставить `@keydown.enter.stop` и
    `@keydown.space.stop` **БЕЗ вызова toggleGuide**, потому что нативный `<button>` сам
    генерирует click по Enter/Space — вызов в обоих обработчиках приведёт к двойному
    переключению (открыть → сразу закрыть), а `.stop` гарантированно не пропустит Enter
    в родительский `<tr @keydown.enter="openRow(row)">`.
  - Вторая строка внутри `<template v-for>`:
    ```
    <tr v-if="openGuide === row.ticker && getSyntheticGuide(row.ticker)"
        class="market-ratio-guide-row"
        data-testid="market-ratio-guide">
      <td colspan="5">
        <div class="market-ratio-guide-box">
          <div class="market-ratio-guide-head">
            <strong>Как читать: {{ row.shortLabel }}</strong>
            <button type="button" class="market-ratio-guide-close"
                    aria-label="Свернуть памятку" @click="openGuide = null">×</button>
          </div>
          <SyntheticGuideBody
            :guide="getSyntheticGuide(row.ticker)!"
            :formula-text="row.formulaText"
            :legs="row.legs"
            :unit-hint="row.unitHint"
          />
        </div>
      </td>
    </tr>
    ```

#### B4. Стили (0 хардкода hex — только токены tokens.css; chart-drawings.css НЕ трогать!)

- `src/styles/chart-indicators.css` (88 → ~148 строк, подключён глобально в `src/main.ts:23`
  после `chart-drawings.css`):
  - `.tv-info-popover.tv-info-popover--wide`:
    - `width: min(540px, calc(100vw - 24px));` (на 390px с `left: 10px` у `.tv-legend`
      даёт 10 + 366 = 376px < 390px, без вылета за экран);
    - `max-height: min(65vh, 520px); overflow-y: auto; overscroll-behavior: contain;`
  - Стили `.syn-guide`, `.syn-guide-summary`, `.syn-guide-meta`, `.syn-guide-section`,
    `.syn-guide-dir` (заголовок ↑ / ↓ / →), `.syn-guide-list`, `.syn-guide-caveat` (рамка/левый
    бордер `--color-warning`, фон `color-mix(in srgb, var(--color-warning) 8%, transparent)`),
    `.syn-guide-foot` (тихая мета-строка `--color-text-muted`).
- `src/styles/data-workspace.css` (208 → ~238 строк):
  - `.market-ratio-head` (`display: flex; align-items: center; justify-content: space-between; gap: 0.45rem;`).
  - `.market-ratio-help` (круг 20px × 20px, стиль аналогичен `.tv-ind-help`, `flex-shrink: 0;`
    при `[aria-expanded="true"]` — `--color-primary` рамка/текст и `--color-surface-subtle` фон).
  - `.market-ratio-guide-row td` (`padding: 0.55rem 0.75rem; background: var(--color-surface-subtle); white-space: normal;`).
  - `.market-ratio-guide-box` (`max-width: 78ch;`) — чтобы строки текста не растягивались
    на 1400px на широких экранах и нормально переносились на 390px.
  - `.market-ratio-guide-head` + `.market-ratio-guide-close`.

## 🛡 Граничные случаи & Защита архитектуры

- **Слепое пятно TS 7 в `.vue`** (ARCHLEAD-MEMORY.md): `npm run typecheck` не проверяет
  `<script setup>` и шаблоны `.vue` — всю типовую структуру держим в
  `src/shared/synthetic-guide.ts`, избегаем позиционных кортежей, обязательный `npm run build`
  + живой смок в браузере.
- **Изоляция клика `?` от клика по строке `<tr>`:** клик мышью, Enter и Space на `?` в
  `MarketRatiosCard.vue` никогда не вызывают `openChartTicker` и не переключают вкладку;
  клик по любой другой части строки по-прежнему ведёт на «График».
- **Защита от переполнения на 390px:**
  - на «Графике» поповер `.tv-info-popover--wide` с `calc(100vw - 24px)` и
    `max-height: min(65vh, 520px)` скроллится внутри себя (`overscroll-behavior: contain`),
    не ломает канвас и не вызывает горизонтальный overflow страницы;
  - на «Рынке» раскрытая `<td colspan="5">` с `white-space: normal` не расширяет `.data-table`
    и читается в обеих темах (тёмной и светлой).
- **Переключение тикера на «Графике»:** `watch(() => props.ticker, () => { infoOpen.value = false; })`
  уже закрывает поповер при смене тикера; Escape закрывает его с клавиатуры;
  `removeEventListener` в `onUnmounted` предотвращает утечку слушателя.
- **Безопасность (AGENTS.md §7):** 0 v-html, 0 innerHTML, 0 `as any` / `@ts-ignore`,
  0 тихих `.catch(() => {})`, 0 секретов.
- **Таймаут `MarketRatiosCard.vue`:** при срабатывании 15 с таймера отображается явное
  сообщение в `.data-empty`; при штатной отмене (быстрое нажатие «Обновить» или `onUnmounted`)
  ошибка не мигает.

## 🧪 Проверочные кейсы

### Автотесты (npm test)

| Файл | Кейс | Ожидаемый результат |
|---|---|---|
| `src/shared/__tests__/synthetic-guide.test.ts` | Все 4 тикера SYNTHETIC_SPECS покрыты getSyntheticGuide 1-к-1 | Все 4 найдены, лишних ключей нет, up/down/flat.length >= 2 |
| `src/shared/__tests__/synthetic-guide.test.ts` | Обычный/пустой тикер ("IMOEX", "") | null |
| `src/shared/__tests__/synthetic-guide.test.ts` | Regex-замок «0 торговых рекомендаций» по всем текстам | 0 совпадений |
| `src/app/__tests__/chart-instrument-info.test.ts` | Все тикеры CHART_TICKER_GROUPS | description не содержит "не заведено" |

### Ручной / браузерный смок (обе темы: тёмная + светлая, десктоп + 390px)

1. **«График» → SYN:XAU_BRENT** (и SYN:BRENT_RUB, SYN:IMOEX_GOLD, SYN:ZCYC_10Y2Y):
   - Клик `i` → открывается широкий поповер с формулой, ногами, блоками ↑ Вверх, ↓ Вниз,
     → Боковик, «Важно:».
   - Скролл колесом внутри поповера прокручивает текст, не скроллит страницу; Escape и `×`
     закрывают поповер.
   - На 390px поповер не вылезает за правый край экрана (`scrollWidth <= innerWidth`).
2. **«График» → IMOEX (или xauusd):**
   - Клик `i` → прежний компактный поповер `{ title, description }`, без класса `--wide`
     и без пустых секций.
3. **«Рынок» → карточка «Макро-рацио (5 лет)»:**
   - Клик `?` у SYN:IMOEX_GOLD → открывается строка-памятка прямо под ним, вкладка остаётся
     на «Рынке».
   - Клик `?` у SYN:ZCYC_10Y2Y → SYN:IMOEX_GOLD сворачивается, открывается SYN:ZCYC_10Y2Y
     (аккордеон).
   - Фокус на `?` + Enter → открывает/закрывает памятку, не уводит на «График».
   - Клик по названию/числам строки SYN:BRENT_RUB → открывает «График» с SYN:BRENT_RUB.
   - На 390px раскрытая памятка читаема в светлой и тёмной темах.

## ✅ Definition of Done (AGENTS.md §9)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (включая новый `synthetic-guide.test.ts` и усиленный
      `chart-instrument-info.test.ts`)
- [ ] `npm run build` — exit 0 (dist/ + dist/server/server.js, проверка .vue SFC)
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200,
      `/api/market/ratios` и `/api/chart?ticker=SYN:XAU_BRENT` отвечают
- [ ] `docker build .` — не требуется
- [ ] проверены обе темы (тёмная + светлая) и мобильная ширина 390px на «Графике» и «Рынке»;
      обычные тикеры (IMOEX/xauusd) и 4 калькулятора без регрессий
- [ ] в `index.html` нет новых id; `wc -l` всех новых/изменённых файлов < 300, каждая функция
      < 80 строк, watch-list не тронут (+0)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты не затронуты; v-html / innerHTML / alert() / тихих `.catch(() => {})` = 0
- [ ] `npm run docs:sync` (число тест-файлов 165 → 166) и `npm run docs:check` — exit 0
- [ ] диф минимален (§6.7), все `shortcut:`-маркеры (если появятся) занесены в
      `docs/tech-debt.md` (§6.8); коммиты A и B собраны поимённым `git add`
- [ ] реплика исполнителя завершается списком пропущенного и оставшихся рисков
