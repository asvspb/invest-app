# ТЗ: Индикатор уровня сигнала (3 полоски) и контекстные подсказки действий в «Рынок и светофор»

- **Базовый срез:** `8ce550d` (`SectorTrafficLight.vue` 159 стр., `sector-traffic.css` 21 стр., `sector-rules.ts` 170 стр.)
- **Объём:** 1 коммит, `0` новых npm-пакетов, `0` правок `server/*` и SQLite
- **Ограничения (`AGENTS.md §6–§7`):** каждый файл `< 300` строк, каждая функция `< 80` строк, `0 as any` / `@ts-ignore` / `v-html` / `onXxx`-пропов / позиционных кортежей в `.vue`, все цвета строго из CSS-токенов `src/styles/tokens.css` (поддержка светлой и тёмной тем), `git add` поимённый (WIP владельца не трогать).

---

## Шаг 0 кодера (до первой правки)

1. Сверить локальный `HEAD` и `wc -l` файлов `SectorTrafficLight.vue`, `src/styles/sector-traffic.css`, `src/shared/sector-rules.ts`, `src/app/components/ui/AppDrawer.vue`. *(Уточнение: `AppDrawer.vue` живёт в `src/app/components/ui/`, проверено на базовом срезе.)*
2. Убедиться, что `src/styles/sector-traffic.css` импортируется в основном бандле стилей (`src/main.ts` / `styles.css`).

---

## §1. Цель и UX-контракт

В таблице **«Светофор секторов»** (`SectorTrafficLight.vue`, колонка **«Статус»**):

1. **Визуальный индикатор вместо текстовых плашек «Зелёный / Жёлтый / Красный»:**
   - Отображать уровень сигнала в стиле **индикатора мобильной сети — 3 растущие вертикальные полоски** слева направо:
     - **Зелёный (`green`, уровень 3/3):** все **3 полоски** заполнены цветом `var(--color-success)`.
     - **Жёлтый (`yellow`, уровень 2/3):** **2 нижние/средние полоски** заполнены цветом `var(--color-warning)`, 3-я (высокая) — неактивная (`var(--color-border)` / приглушённая).
     - **Красный (`red`, уровень 1/3):** **1 нижняя полоска** заполнена цветом `var(--color-danger)`, 2-я и 3-я — неактивные.
   - **Геометрия:** 3 вертикальных прямоугольника с выравниванием по нижней линии (`align-items: flex-end`), `width: 4px`, высоты `6px / 11px / 16px` (для крупного размера в шапке подсказки — `6px`, высоты `9px / 16px / 23px`), `gap: 2px`, `border-radius: 1.5px`.
   - **Состояние `provisional === true` («предварительно»):** не терять защиту от «пилы» — рядом с полосками компактная метка `предв.` (приглушённый текст `var(--color-text-muted)`), у кнопки — мягкая пунктирная рамка (`border-style: dashed`), чтобы с первого взгляда отличать неподтверждённый переход от подтверждённого сигнала.
   - **Интерактивность и доступность (a11y):**
     - Индикатор — нативная `<button type="button">` (кликабельная, фокус с клавиатуры, `Enter`/`Space`, `cursor: pointer`, заметный hover/focus-visible).
     - Обязательный `aria-label` формата: `"Сектор {Название}: сигнал {N} из 3 ({Норма|Внимание|Тревога}{, предварительно}). Открыть подсказку"`.
     - Короткий `title` (нативный тултип при наведении): `"{Норма|Внимание|Тревога} ({N}/3) — нажмите для подсказки действий"`.
   - **Обратная совместимость:** сводная строка в шапке (`красных N · жёлтых M · зелёных K · предварительных P`), сортировка по колонке «Статус» и кнопка **«Скопировать для советника»** сохраняют прежнее поведение без изменений.

2. **Подсказка действий по клику на индикатор:**
   - **Поверхность:** боковая шторка на базе существующего **`AppDrawer.vue`** (`src/app/components/ui/AppDrawer.vue`; обёртка `SectorSignalGuideDrawer.vue`), а **не** floating-popover.
     - *Почему:* таблица обёрнута в `.table-scroll` (`overflow-x: auto`), где поповер обрезается по краям или требует сложного портала; `AppDrawer` уже используется в этом же `SectorTrafficLight.vue` (`SectorActionDrawer`), умеет `Esc`, клик по оверлею, мобильный вьюпорт и обе темы (`AGENTS.md §6.7`).
   - **Содержимое шторки (контекстное для выбранного сектора):**
     1. **Шапка статуса:** крупный `<SectorSignalBars size="lg" />` + название уровня (`Норма · 3/3`, `Внимание · 2/3`, `Тревога · 1/3`) + роль сектора (`В портфеле` или `Кандидат`) + тикер (`MOEXOG` и т.п.).
     2. **Блок «Почему сейчас такой уровень»:** фактические `item.signal.reasons`, текущие значения `RS 6м`, `Маржа` (тренд и серия кварталов), `Флаг` (и `regulatory_note`, если задано).
     3. **Предупреждение `предварительно`** (если `item.signal.provisional === true`): явное пояснение, что это защита от «пилы» (переход новый или истории `< 180` дн.) — не дёргать портфель в тот же день, дождаться подтверждения на следующей неделе.
     4. **Блок «Что делать сейчас»** — конкретный пошаговый чек-лист, зависящий от **уровня (`green`/`yellow`/`red`)**, **роли (`inPortfolio`)** и **технического случая `rs_6m === null`** (чтобы на молодом индексе `< 180` дн. не пугать пользователя «слабостью сектора»):
        - `green` + портфель: держать долю по плану; разрешены плановые докупки при ребалансировке.
        - `green` + кандидат: сектор в норме — допустим к рассмотрению на вход (проверить точку по «Графику» и «Рейтингу»).
        - `yellow` + `rs_6m === null` (мало истории `< 180` дн.): технический жёлтый (идёт накопление базы) — не трактовать как слабость, ориентироваться на фундаментал и график.
        - `yellow` + портфель: без панических продаж, поставить новые докупки на паузу; проверить квартальные отчёты и обновить маржу сектора.
        - `yellow` + кандидат: не входить, ждать возврата `RS 6м > −5 %` и стабилизации маржи.
        - `red` + портфель: новые покупки запрещены; зафиксировать решение в Прогнозной книге (`source='sector-monitor'`) до следующего пересмотра портфеля; оценить перекладку доли в зелёный сектор или защитный класс (ОФЗ / LQDT). *(При `regulatory_flag === 1` явно отметить, что регуляторный флаг даёт подтверждённый красный сразу, без ожидания недели.)*
        - `red` + кандидат: исключить из кандидатов на покупку до снятия причины и возврата в зелёный.
     5. **Быстрые действия прямо из шторки:** кнопки **«Обновить маржу»** и **«+ Событие»** — закрывают шторку подсказки и открывают `SectorActionDrawer` с **уже предвыбранным `item.sector`**.
     6. **Легенда всех 3 уровней** (компактная справка внизу шторки): три строки с мини-индикаторами `3/3` / `2/3` / `1/3` и точными порогами, подставляемыми из констант `src/shared/sector-rules.ts` (`RS_6M_YELLOW`, `RS_6M_RED`, `MARGIN_STREAK_RED`, `MIN_COVERAGE_DAYS`) — **нулевое расхождение текстов с математикой!**

---

## §2. Архитектура, файлы и бюджеты строк

| Файл | Было (`8ce550d`) | План | Роль |
|---|---:|---:|---|
| `src/shared/sector-signal-guide.ts` *(новый)* | 0 | ≤ 140 | Чистая логика: `signalLevelOf(color)`, `buildSectorSignalGuide(item)`, `SECTOR_SIGNAL_LEGEND` (ссылается на константы `sector-rules.ts`; покрывается строгим `tsc` и `vitest`) |
| `src/app/components/SectorSignalBars.vue` *(новый)* | 0 | ≤ 75 | Индикатор 3 растущих полосок (`button` при `interactive: true` или декоративный `span` в легенде/шапке при `interactive: false`), `size: "sm" \| "lg"`, `provisional` |
| `src/app/components/SectorSignalGuideDrawer.vue` *(новый)* | 0 | ≤ 115 | Контекстная шторка на базе `AppDrawer.vue` (текущий статус, причины, чек-лист действий, легенда 3 уровней, быстрые кнопки «Обновить маржу» / «+ Событие») |
| `src/app/components/SectorTrafficLight.vue` | 159 | ≤ 185 | Замена `.traffic-badge` на `<SectorSignalBars />`, состояние `guideSectorKey` (реактивно резолвит актуальный `SectorSnapshot` из `sectors`), подключение `<SectorSignalGuideDrawer />` |
| `src/styles/sector-traffic.css` | 21 | ≤ 115 | Стили `.sector-signal-btn`, `.sector-signal-bars` (3 высоты), `.sector-signal-bar--on/--off`, состояния `green/yellow/red`, `.sector-guide-*` строго на токенах `tokens.css` |
| `src/shared/__tests__/sector-signal-guide.test.ts` *(новый)* | 0 | ≤ 120 | Обязательные юнит-тесты |

---

## §3. Интерфейсы и псевдокод

**`src/shared/sector-signal-guide.ts`:**
```ts
export type SignalLevel = 1 | 2 | 3;

export interface SectorSignalLegendItem {
  color: TrafficLight;
  level: SignalLevel;
  title: string;          // "Норма (3/3)" | "Внимание (2/3)" | "Тревога (1/3)"
  condition: string;      // формулировка на базе RS_6M_YELLOW / RS_6M_RED / MARGIN_STREAK_RED
  shortAction: string;
}

export interface SectorSignalGuide {
  sector: SectorKey | string;
  sectorName: string;
  ticker: string;
  inPortfolio: boolean;
  roleLabel: string;      // "В портфеле" | "Кандидат"
  color: TrafficLight;
  level: SignalLevel;
  provisional: boolean;
  isShortHistory: boolean;
  title: string;
  summary: string;
  reasons: string[];
  provisionalNote: string | null;
  reminder: string;
  actions: string[];
}
```

Хранение выбранного сектора в SectorTrafficLight.vue: хранить `guideSector = ref<string | null>(null)` и вычислять `guideItem = computed(() => sectors.value.find((s) => s.sector === guideSector.value) ?? null)` — тогда после обновления маржи или события данные в открытой шторке не устаревают.

Быстрый переход из подсказки в форму маржи/события:
```
@open-margin="sector => { mSector = sector; guideSector = null; drawerMode = 'margin'; }"
@open-event="sector => { eSector = sector; guideSector = null; drawerMode = 'event'; }"
```

Запреты Vue / TS 7: никаких `onXxx`-пропов (только `defineEmits`: `select`, `close`, `openMargin`, `openEvent`), никаких позиционных кортежей в `<script setup>`, всю сборку текстов и веток держать в `src/shared/sector-signal-guide.ts` (где работает строгий `tsc`).

---

## §4. Граничные случаи

- **Молодой индекс** (`rs_6m === null`, например < 180 дн.): `color === "yellow"`, `provisional === true`, `isShortHistory === true` → в «Что делать» НЕ выводить «не входить из-за слабости», а объяснять технический статус накопления истории (`MIN_COVERAGE_DAYS`).
- **Ручной регуляторный флаг** (`regulatory_flag === 1`): `color === "red"`, `provisional === false` → в подсказке показать текст `regulatory_note` (если заполнен) и явно указать, что флаг переводит сектор в подтверждённый красный сразу.
- **Узкие экраны и скролл таблицы:** клик по индикатору открывает `AppDrawer` поверх страницы — ничего не обрезается контейнером `.table-scroll`.
- **Цветовая слепота и контраст в обеих темах:** кодирование идёт двойным каналом — и числом/высотой полосок (3 / 2 / 1), и цветом (`--color-success` / `--color-warning` / `--color-danger`); неактивные полоски должны иметь достаточный контраст в светлой и тёмной темах (`var(--color-border)` / `rgba` не сливаются с фоном).
- **Декоративный vs интерактивный режим `SectorSignalBars.vue`:** в таблице рендерится `<button type="button">` (кликабельный), а внутри шапки и легенды самой шторки — `<span aria-hidden="true">` (чтобы не плодить вложенные бесполезные кнопки).

---

## §5. Обязательные тесты и DoD (`AGENTS.md §9`)

**Юнит-тесты (`src/shared/__tests__/sector-signal-guide.test.ts`):**
1. `signalLevelOf`: green → 3, yellow → 2, red → 1.
2. `buildSectorSignalGuide` для green (inPortfolio: true vs false): возвращает разные списки actions, `provisionalNote === null`, `reminder === ""`.
3. `buildSectorSignalGuide` для yellow с `rs_6m === null`: `isShortHistory === true`, в actions ветка технического накопления истории, `provisionalNote !== null`.
4. `buildSectorSignalGuide` для yellow с `rs_6m = -7` (inPortfolio: true vs false): пауза докупок / проверка маржи vs ожидание выхода из отставания.
5. `buildSectorSignalGuide` для red с `inPortfolio: true` (подтверждённый): непустой reminder про Прогнозную книгу; для `inPortfolio: false`: `reminder === ""` и запрет входа.
6. `buildSectorSignalGuide` для red с `regulatory_flag === 1` и `regulatory_note`: примечание попадает в подсказку, `provisional === false`.
7. `SECTOR_SIGNAL_LEGEND` содержит ровно 3 уровня (3, 2, 1), пороги в текстах согласованы с `RS_6M_RED`, `RS_6M_YELLOW`, `MARGIN_STREAK_RED`.

**Критерии приёмки (DoD):**
- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (включая новый `sector-signal-guide.test.ts`)
- [ ] `npm run build` — exit 0
- [ ] Все изменённые/новые файлы < 300 строк, функции < 80 строк, 0 `as any` / `@ts-ignore` / `v-html` / `onXxx`
- [ ] Браузерный смок в обеих темах (тёмная + светлая):
  - В таблице «Светофор секторов» вместо слов «Зелёный/Жёлтый/Красный» отображаются 3 растущие полоски (3 зелёные / 2 жёлтые / 1 красная), у предварительных видна метка `предв.`
  - Клик по индикатору любой строки открывает шторку подсказки с причинами и планом действий именно для этого сектора и его роли (портфель / кандидат)
  - Клик «Обновить маржу» / «+ Событие» внутри шторки открывает `SectorActionDrawer` с предвыбранным сектором
  - Клавиатура (Tab → Enter на полосках, Esc закрывает шторку), 0 ошибок в консоли
- [ ] `git add` строго поимённый (WIP владельца не тронут)
