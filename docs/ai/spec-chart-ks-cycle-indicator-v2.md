# ТЗ: Комплексный опережающий индикатор цикла КС (1→2→3) v2

- **Статус:** Готово к реализации (2 поимённых коммита: A + B); **РЕД. 2 — финализация закрытия ревью** (02.01.2027, коммит `fix(chart): close KS cycle v2 review…`): P1-1 (алиас `ksExpect?` удалён, `ru01y` обязателен), P1-2 (KC9 усилен полями стадий), legacy-экспорты view-модели удалены, тексты `*_working`/`watchNext.working`/`−0.00` исправлены, tie-break #18/#19 зафиксирован тестом, бюджеты §1.2 актуализированы
- **Дата:** 2027-01-01
- **Роль-автор:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **База (`origin/master`):** `4b7a628` (поверх v1 `e4b6933..f563c00`, ТЗ v1 `docs/ai/spec-chart-ks-cycle-indicator.md` ред. 3, `TD-78` в `docs/tech-debt.md`)
- **Инварианты (без изменений):**
  - **`0`** новых npm-зависимостей, **`0`** правок `package.json`;
  - **`0`** правок `server/*`, **`0`** новых таблиц/миграций SQLite;
  - **`TD-49`** (`0` записей `SYN:*` в `chart_candles_daily` / `chart_feed_meta`);
  - **`TD-50`** (`0` вызовов `setData()` / `fitContent()` на живом тике; полная заморозка структурного статуса `rgbi` и фазы каскада на живом баре);
  - **`TD-56`** (`restoreVisibleRange` не нарушен);
  - **строго `0` look-ahead bias** (инвариант префикса для всех 4 входов `zcyc`, `ru01y`, `keyRate`, `rgbi` подтверждён юнит-тестом);
  - все новые и изменённые файлы строго **`< 300` строк**, все функции строго **`< 80` строк** (`AGENTS.md §6.1`); обязательная разгрузка `ks-cycle-indicator.ts` (`299 → ≤ 210`) и защита watch-list (`useChartRender.ts` `294`, `ChartView.vue` `294`, `chart-view-model.test.ts` `295`);
  - **`0`** `as any` / `@ts-ignore` / `as unknown as` в коде цикла КС и `chart-render-panes.ts` / `v-html` / `innerHTML` / `alert()` / тихих `.catch(() => {})` / `onXxx`-пропов / позиционных кортежей в `.vue`;
  - нейтральный фактологический тон (`0` торговых рекомендаций — рекурсивный regex-замок `KC9`);
  - каждый коммит A и B проходит `typecheck` ×2, `pnpm test`, `pnpm docs:sync && pnpm docs:check` **автономно**; поимённый `git add` (без `git add -A`).

---

## 0. Шаг 0 кодера (ОБЯЗАТЕЛЕН до первой правки кода)

Контейнер архитектора отстаёт от локального `HEAD 4b7a628`. До правок выполнить локально и зафиксировать в отчёте:

```bash
git status --short && git log -5 --oneline
wc -l src/shared/ks-cycle-*.ts src/shared/indicator-interpretation.ts \
      src/shared/__tests__/ks-cycle-*.test.ts \
      src/app/components/useChartKsCycle.ts src/app/components/ChartKsCycleBadge.vue \
      src/app/components/chart-ks-cycle-pane.ts src/app/components/chart-render-panes.ts \
      src/app/components/chart-view-model.ts src/app/components/ChartToolbar.vue \
      src/app/components/ChartFloatingLegend.vue src/app/components/useChartRender.ts \
      src/app/components/ChartView.vue src/app/__tests__/chart-view-model.test.ts
grep -nA 25 "TD-78" docs/tech-debt.md
grep -rnE "as unknown as|MaKey|MaStyle|loadMacroDaily|bucketKey" src/
curl -s "http://localhost:7777/api/chart?ticker=RU01Y&tf=D" | head -c 300
curl -s "http://localhost:7777/api/chart?ticker=KEYRATE&tf=D" | head -c 300
```

Конкретно сверить на `HEAD 4b7a628`:
1. **Шкалу и формат `RU01Y` и `KEYRATE` в `/api/chart?tf=D`:** подтвердить, что оба ряда отдаются в процентных пунктах (`14.53` и `16.0`, т.е. `RU01Y − KEYRATE = −1.47`, не `0.1453`). Сверить плотность дат `KEYRATE` (ежедневная vs даты заседаний).
2. **Общий кэш макро-рядов (`loadMacroDaily`):** проверить, принимает ли существующий загрузчик `RU01Y` и `KEYRATE` без дублирующих запросов, когда включена гистограмма `keyRate`.
3. **SSOT-функцию бакета `D/W/M/Y` в `src/shared/candles-aggregate.ts`:** переиспользовать её напрямую для `resolveKsCycleLiveBarTime` (не дублировать календарную математику, `AGENTS.md §6.7`).
4. **Точный перечень всех 10 подпунктов `TD-78`** в `docs/tech-debt.md` и все 3 места `as unknown as` в `chart-render-panes.ts`.

---

## 1. Архитектурный разбор & Blast Radius

### 1.1. Три структурных дефекта v1 (по историческому прогону 2021–2026, 1 526 дн., 35 решений ЦБ)
1. **Самострел `−KEYRATE` в наклоне Стадии 2:** при снижении КС ЦБ вычитаемое `KEYRATE` падает ступенькой, `SYN:KS_EXPECT = RU01Y − KEYRATE` механически прыгает вверх на `+0.5..+1.0 п.п.`, и `OLS20` с `easingSign = −1` трактует само снижение КС как «разворот к ужесточению».
   - **Решение:** считать `OLS20`, `MAD60` и `MA200` Стадии 2 по **чистой доходности `RU01Y`** (`easingSign = −1`, без подгонки окон `N = 20`, `MAD = 60`, `M = 3`).
2. **Отсутствие экономического якоря уровня `ksSpreadPp = RU01Y − KEYRATE`:** при откате `RU01Y` `13.07 → 14.53 %` на фоне `КС = 16.0 %` рынок всё ещё закладывает `−1.47 п.п.` снижения, но 20-дневная производная выдавала `tightening_confirmed 99 %`.
   - **Решение:** ввести каузальный `as-of` якорь `ksSpreadPp = RU01Y − KEYRATE` (через существующий `GET /api/chart?ticker=KEYRATE&tf=D` и общий `loadMacroDaily` — `0` правок сервера, `0` лишних запросов при включённой гистограмме `keyRate`):
     - запрет `tightening_*` при `ksSpreadPp < −1.0 п.п.`;
     - симметричный запрет `easing_*` при `ksSpreadPp > +1.0 п.п.`.
     При срабатывании якоря фаза переводится в `divergence` (`inOrder = false`, `anchorVeto = true`, код расхождения `"anchor_veto"`, жёлтый столбец `--color-warning`, кап `|score| ≤ 0.45`).
3. **Встречное вето `RGBI` (`v3 = −v1`), бесконфликтные `±1 / 0 / ±1` и правило нулевой оппозиции:**
   - В v1 `(+1, +1, −1)` (0 % снижений) и `(−1, −1, +1)` (11 % повышений) попадали в `*_working`, а бесконфликтные `(+1, 0, +1)` (96 %) и `(−1, 0, −1)` (100 %) — в `divergence`.
   - Кроме того, при двойной оппозиции `(+1, −1, −1)` и `(−1, +1, +1)` v1 выдавал `*_early` с **противоположным знаком `score`** (направленный бейдж `easing_early` при отрицательном `score ≈ −0.35`).
   - **Решение (правило нулевой оппозиции для всех направленных фаз):**
     - **Любая** комбинация, где одновременно есть `+1` и `−1` (`stage_conflict`, 12 из 27 комбинаций) → строго **`divergence`** (в т.ч. `(+1, +1, −1)`, `(−1, −1, +1)`, `(+1, −1, −1)`, `(−1, +1, +1)`, `(+1, 0, −1)`, `(+1, −1, 0)`). Информация о переломе Стадии 1 при этом видна на её мини-чипе (`1 КБД ↑ перелом`), без ложного провозглашения цикла и без инверсии знака `score`.
     - Бесконфликтные комбинации со Стадией 1 (`v1 = d`, встречных голосов **0**):
       - `(d, d, d)` → `*_confirmed` (`3/3`, `inOrder = true`);
       - `(d, d, 0)` и `(d, 0, d)` → `*_working` (`2/3`, `inOrder = true`);
       - `(d, 0, 0)` → `*_early` (`1/3`, `inOrder = true`).
     - `(0, 0, 0)` → `neutral` (`0/3`, `inOrder = true`).
     - Внепорядковые `v1 = 0` с хотя бы одним ненулевым `v2`/`v3` (6 комбинаций) → `divergence` (`inOrder = false`).
     - **Теорема знака v2:** для каждой **направленной** фазы (`easing_*` / `tightening_*`) гарантированно `stage_conflict === false` и `Math.sign(score) === dirSign`. В `divergence` `direction` (по доминирующему голосу) и `sign(rawScore)` могут расходиться при янтарной окраске фазы (например, tie-break `wSum = 0` даёт `direction` по `sign(rawScore)`, а при `anchorVeto` знак score ограничен капом) — это допустимо по правилу и не нарушение теоремы.
   - *(Оговорка честности: рост hit-rate `76.0 % → 93.4 %` получен in-sample на 5 годах РФ 2021–2026; окна и пороги не подгонялись — устранены структурные артефакты формулы.)*

### 1.2. Карта изменений, разгрузка watch-list и бюджеты строк (`< 300` / `< 80`)

#### Коммит A — Ядро v2, разделение `ks-cycle-align.ts`, тексты и golden-тесты
**Сообщение коммита:** `feat(macro): upgrade KS cycle v2 (RU01Y stage 2, spread anchor veto, RGBI veto, split align)`

| Файл | Было → Бюджет | Назначение |
|---|---:|---|
| `src/shared/ks-cycle-types.ts` | `179 → ≤ 205` | Тикер Стадии 2 → `"RU01Y"`, опциональный `keyRate` в `KsCycleInputs` (+ временный deprecated-алиас `ksExpect?` для автономной сборки Коммита A, удаляется в B), `anchorVetoThresholdPp: 1.0`, `maxKeyRateLagDays: 65`, `ksSpreadPp`, `anchorVeto`, `"anchor_veto"` в `KsCycleDivergenceCode` |
| `src/shared/ks-cycle-math.ts` | `261 → ≤ 280` | Фикс `rawValue: bars[i]!.close` в `finalizeBar` (`TD-78` #1), фикс `peakAbsSlopeSinceDir` (`TD-78` #6 — обновлять только при `Math.sign(s) === confirmedDir`), каузальный расчёт `alignKeyRateAsOf` / `ksSpreadPp` (`≤ 65` кал. дн.) |
| `src/shared/ks-cycle-align.ts` | **новый `≤ 185`** | Вынесено из `ks-cycle-indicator.ts`: `lookupKsCycleAtDate`, `alignKsCycleToCandles`, `isRenderableKsCyclePoint`, `toKsCycleHistBars`, `pickKsCyclePointAt` (`P2-A`/`P2-B`, `0` `.filter()` на ховер), `resolveKsCycleLiveBarTime` (через `bucketKey` из `candles-aggregate.ts`, `TD-78` #5), `evaluateKsCycleLiveBar` |
| `src/shared/ks-cycle-indicator.ts` | **`299 → ≤ 210`** | Разгружен выносом в `ks-cycle-align.ts`; таблица фаз v2 (0-opposition + `±1/0/±1` → `*_working`), гейт якоря `anchorVeto` (`±1.0 п.п.`, кап `0.45`), подавление ложных расхождений против `stale`/`warmup`, реэкспорт публичных хелперов из `ks-cycle-align.ts` |
| `src/shared/ks-cycle-text.ts` | `105 → ≤ 145` | Текст расхождения `"anchor_veto"`, обновление подписей Стадии 2 (`2 ОФЗ 1Y`), форматтер тултипа с точными единицами (`п.п.`/`%`), `RU01Y − КС` и фактическим `Δ20д` (`TD-78` #7) |
| `src/shared/indicator-interpretation.ts` | `269 → ≤ 282` | Поддержка `anchorVeto` / `"anchor_veto"` в `interpretKsCycle` |
| `src/shared/__tests__/ks-cycle-indicator.test.ts` | `290 → ≤ 290` | Адаптация фикстур под `ru01y`/`keyRate` и обновлённый шаг KC1 (не раздувать!) |
| `src/shared/__tests__/ks-cycle-live-bar.test.ts` | `116 → ≤ 210` | Тесты `resolveKsCycleLiveBarTime` (включая первый тик новой недели/месяца — `TD-78` #5) и `pickKsCyclePointAt` (`P2-B` + `live` на последнем баре) |
| `src/shared/__tests__/ks-cycle-v2.test.ts` | **новый `≤ 265`** | Golden-тесты v2 `V2-1..V2-9` (иммунитет к ступеньке снижения КС, `anchor_veto` в обе стороны и на границе `±1.0`, `RGBI`-вето, `±1/0/±1`, полный перебор 27 комбинаций + теорема знака, `rawValue !== null`, `peakAbs`, рекурсивный `KC9`, `0` look-ahead по всем 4 рядам) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` |

#### Коммит B — UI «Графика», P2-A/B/C и закрытие `TD-78`
**Сообщение коммита:** `feat(chart): wire KS cycle v2 (RU01Y+KEYRATE, live badge, P2-A/B/C and TD-78 cleanup)`

| Файл | Было → Бюджет | Назначение |
|---|---:|---|
| `src/shared/ks-cycle-types.ts` | `≤ 205` | Удалить временный deprecated-алиас `ksExpect?` из `KsCycleInputs` (чистый контракт `{ zcyc, ru01y, rgbi, keyRate? }`) |
| `src/app/components/useChartKsCycle.ts` | `98 → ≤ 145` | Загрузка 4 дневных рядов (`SYN:ZCYC_10Y2Y`, `RU01Y`, `KEYRATE`, `RGBI`) через общий `loadMacroDaily` (`0` HTTP при `ksCycle === false`, деградация без падения при отказе `KEYRATE`); возврат готового `resolveLiveBar(candles, tf)` для разгрузки `ChartView.vue` |
| `src/app/components/ChartKsCycleBadge.vue` | `62 → ≤ 95` | Отображение якоря `RU01Y − КС` (и чипа `вето якоря`), тултип с единицами `п.п.`/`%` и фактическим `Δ20д` (`TD-78` #7), бейдж `внутри дня` (`isLiveBar`) (`TD-78` #8, `P2-C`) |
| `src/app/components/chart-ks-cycle-pane.ts` | `78 → ≤ 95` | Явный цвет `--color-warning` для `phase === "divergence"` (вкл. `anchorVeto`), игнорирование `insufficient_data` на `updateLiveBar` |
| `src/app/components/chart-render-panes.ts` | `216 → ≤ 235` | Убрать все 3 `as unknown as` через типизированный слот (`TD-78` #2); открытие панели строго по `hasRenderableKsCycle` (`P2-A`, `TD-78` #4) |
| `src/app/components/chart-view-model.ts` | **`276 → ≤ 265`** | Делегировать `toKsCycleHistBars` и `pickKsCyclePointAt` в `ks-cycle-align.ts` (`P2-A`/`P2-B`, `0` `.filter()` на ховер, кэш `latestRenderable`); экспорт единого SSOT `MaKey`/`MaStyle` (`TD-78` #3) |
| `src/app/components/ChartToolbar.vue` | `≤ 290` | Импортировать `MaKey`/`MaStyle` из `chart-view-model.ts` вместо дубля (`TD-78` #3) |
| `src/app/components/ChartFloatingLegend.vue` | `≤ 290` | Передавать актуальную точку (включая `livePoint` на последнем баре / при уходе курсора) в `<ChartKsCycleBadge>` (`P2-C`, `TD-78` #8) |
| `src/app/components/ChartView.vue` | **`294 → ≤ 294`** *(watch-list!)* | Проброс `ksCycleLivePoint` в легенду + вызов `resolveKsCycleLiveBarTime` из `useChartKsCycle.ts` — **строго без роста числа строк** (при необходимости вынести 5–10 строк оркестрации Цикла КС в `useChartKsCycle.ts`) |
| `src/app/components/useChartRender.ts` | **`294 → ≤ 294`** *(watch-list!)* | Предпочтительно **`+0` строк** (все проверки видимости панели в `chart-render-panes.ts`) |
| `src/app/__tests__/chart-ks-cycle-vm.test.ts` | **новый `≤ 135`** | Тесты view-model: пропуск `insufficient_data` в барах и флаге открытия панели (`P2-A`), отсутствие подстановки 2026 на баре 2001 г. (`P2-B`), проброс `livePoint` (`P2-C`). **`chart-view-model.test.ts` (`295`) НЕ трогать!** |
| `docs/tech-debt.md` | изм. | Отметить закрытые пункты и закрыть `TD-78` (если что-то сознательно оставлено, оставить только остаток с явным обоснованием) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | авто | `pnpm docs:sync` + `pnpm docs:check` |

#### Актуализация Ред. 2 (финализация ревью, 02.01.2027) — фактические строки и принятые решения

**Фактические строки после коммита закрытия ревью (жёсткий `< 300` соблюдён везде; мягкие бюджеты Ред. 1 заменены фактом):**

| Файл | Было (после A+B) → Факт Ред. 2 | Примечание |
|---|---:|---|
| `src/shared/ks-cycle-types.ts` | `203 → 203` | `ksExpect?` удалён, `ru01y` обязателен (P1-1) |
| `src/shared/ks-cycle-indicator.ts` | `193 → 134` | агрегатор вынесен, `evaluateKsCycleLiveBar` принят из align |
| `src/shared/ks-cycle-align.ts` | `244 → 179` | живой бар переведён в indicator, цикл импорта разомкнут |
| `src/shared/ks-cycle-aggregate.ts` | новый `134` | `aggregateKsCyclePoint` + классификация/скор/расхождения |
| `src/shared/ks-cycle-text.ts` | `149 → 154` | тексты `*_working`/`watchNext.working`, анти-«−0.00» |
| `src/app/components/chart-view-model.ts` | `285 → 273` | legacy `ksCyclePointAt`/`ksCycleLivePointForBar` удалены (бюджет ≤ 265 Ред. 1 не достигнут — принят как мягкий) |
| `src/app/__tests__/chart-view-model.test.ts` | `295 → 250` | legacy-блок удалён (разрешение владельца на файл) |
| `src/shared/__tests__/ks-cycle-indicator.test.ts` | `281 → 299` | KC9 усилен полями стадий, KC2a `every(score === 0)` |
| `src/shared/__tests__/ks-cycle-v2.test.ts` | `282 → 285` | V2-5 `inOrder` для направленных фаз |
| `src/shared/__tests__/ks-cycle-live-bar.test.ts` | `144 → 152` | перенесённые кейсы resolveKsCycleLiveBarTime D/W/M/Y + отброс |
| `src/shared/__tests__/ks-cycle-tiebreak.test.ts` | новый `65` | tie-break #18/#19 через `aggregateKsCyclePoint` |
| `src/app/__tests__/chart-ks-cycle-vm.test.ts` | `52 → 52` | без изменений (pickKsCyclePointAt уже покрыт) |
| `ChartView.vue` / `useChartRender.ts` | `289` / `294` | watch-list не тронут |

**Принято ревью (зафиксировано как контракт):**
- `ksSpreadPp` / `anchorVeto` в `KsCyclePoint` — **опциональные** поля (`ksSpreadPp?: number | null`, `anchorVeto?: boolean`): продовые точки заполняет агрегатор, самодельные тестовые точки валидны без них;
- `toKsCycleHistBars(rows, palette)` — **без** параметра `candles` (§2.4 п.2 Ред. 1 с сигнатурой `(candles, alignedPoints, palette)` не реализовывался);
- `ChartFloatingLegend.vue` — **без правок**: точка цикла КС идёт прямым пропом (§1.2 Коммита B, строка бюджета `≤ 290` — неактуальна).

### 1.3. Anti-Scope (НЕ ТРОГАТЬ, `+0` строк)
- `server/*`, схема SQLite, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`.
- `src/shared/macro-hist-specs.ts`, `src/app/components/useChartDrawings.ts`, `src/app/__tests__/chart-view-model.test.ts` (`295`), `src/styles/chart-workspace.css`, `src/ui/theme.ts`.
- 5-осевой движок (`chart-signal-guide.ts`, `chart-confluence.ts`, `chart-backtest*.ts`) и портфельные гейты (`portfolio-gates*.ts`).

---

## 2. Детальное ТЗ: Математика, Контракты и Инварианты

### 2.1. Контракты и константы (`src/shared/ks-cycle-types.ts`)
- `KS_CYCLE_STAGE_SPECS.ksExpect`:
  - `ticker: "RU01Y"` (вместо `"SYN:KS_EXPECT"`), `order: 2`, `easingSign: -1`, `weight: 0.40`, `levelDeadband: 0.15`, `slopeEnterFloor: 0.25`.
- Новые константы в `KS_CYCLE_DEFAULTS` (`KsCycleConfig`):
  - `anchorVetoThresholdPp: 1.0`
  - `anchorVetoScoreCap: 0.45`
  - `maxKeyRateLagDays: 65`
  - `keyRateTicker: "KEYRATE"` (константа модуля `KS_CYCLE_KEY_RATE_TICKER = "KEYRATE"`).
- `KsCycleDivergenceCode` дополнить кодом `"anchor_veto"`.
- `KsCycleInputs`:
  - В Коммите A: `{ zcyc, ru01y?, ksExpect?, rgbi, keyRate? }` (где Stage 2 берёт `inputs.ru01y ?? inputs.ksExpect ?? []`);
  - В Коммите B: `{ zcyc, ru01y, rgbi, keyRate? }` (временный `ksExpect?` удаляется).
- `KsCyclePoint` дополнить полями:
  - `ksSpreadPp: number | null` — `ru01yClose − keyRateClose` на дате `d` (п.п., `null` если нет `ru01y` или `keyRate` устарел `> maxKeyRateLagDays`);
  - `anchorVeto: boolean` — `true` iff экономический якорь перевёл направленную фазу в `divergence`.

### 2.2. Каузальный якорь уровня и фиксы `ks-cycle-math.ts`
```text
1. finalizeBar (TD-78 #1):
   на каждом не-warmup баре i >= minBarsSlope - 1 обязательно записывать
   rawValue: bars[i].close (никогда null при доступном баре!).

2. peakAbsSlopeSinceDir (TD-78 #6):
   - при смене confirmedDir на новое ненулевое значение: peakAbsSlopeSinceDir = abs(s)
   - при confirmedDir === 0: peakAbsSlopeSinceDir = 0
   - при сохранении confirmedDir !== 0:
     обновлять peakAbsSlopeSinceDir = max(peakAbsSlopeSinceDir, abs(s))
     ТОЛЬКО если Math.sign(s) === confirmedDir (иначе встречный откат во время
     pendingStreak не раздувает пик старого направления).

3. Каузальный as-of для KEYRATE и расчёт ksSpreadPp(d):
   - Санитизировать keyRate через sanitizeDailySeries (конечный close).
   - Для мастер-даты d выбрать последний бар keyRate с:
     obsDate <= d (при causalOffsetDays === 0) или obsDate < d (при causalOffsetDays === 1).
   - lagKeyRate = calendarDaysDiff(d, keyRateBar.date).
   - Если ru01yStage доступен (obsDate !== null, rawValue !== null, phase !== "stale")
     И keyRateBar найден И lagKeyRate <= config.maxKeyRateLagDays:
       ksSpreadPp = ru01yStage.rawValue - keyRateBar.close
     иначе:
       ksSpreadPp = null
```

### 2.3. Таблица фаз v2 (27 комбинаций, 0 оппозиции) и гейт якоря (`src/shared/ks-cycle-indicator.ts`)
```text
Пусть isAvail(s) = s.phase !== "stale" && s.phase !== "warmup".
availableStages = count(isAvail(s1), isAvail(s2), isAvail(s3)).
Если availableStages < 2:
  вернуть insufficient_data (direction="neutral", score=0, strength=0, confirmCount=0,
          inOrder=false, ksSpreadPp, anchorVeto=false, divergences=[]).

hasConflict = ([v1, v2, v3].includes(+1) && [v1, v2, v3].includes(-1))

1. Сырая классификация по (v1, v2, v3):
   если v1 === 0 && v2 === 0 && v3 === 0:
     phase = "neutral", dir = "neutral", confirm = 0, inOrder = true
   иначе если !hasConflict && v1 !== 0:
     d = v1
     dir = d > 0 ? "easing" : "tightening"
     confirm = (v1 === d ? 1 : 0) + (v2 === d ? 1 : 0) + (v3 === d ? 1 : 0)
     inOrder = true
     phase = confirm === 3 ? (d > 0 ? "easing_confirmed" : "tightening_confirmed")
           : confirm === 2 ? (d > 0 ? "easing_working"   : "tightening_working")
           :                 (d > 0 ? "easing_early"     : "tightening_early")
     // Покрывает (d,d,d)->confirmed, (d,d,0) и (d,0,d)->working, (d,0,0)->early!
   иначе (hasConflict ИЛИ v1 === 0 с ненулевым v2/v3):
     phase = "divergence", inOrder = false
     wSum = 0.30 * v1 + 0.40 * v2 + 0.30 * v3
     domVote = wSum > 0 ? +1 : wSum < 0 ? -1 : (rawScore > 0 ? +1 : rawScore < 0 ? -1 : 0)
     dir = domVote > 0 ? "easing" : domVote < 0 ? "tightening" : "neutral"
     confirm = domVote === 0 ? 0
             : (v1 === domVote ? 1 : 0) + (v2 === domVote ? 1 : 0) + (v3 === domVote ? 1 : 0)

2. Гейт экономического якоря уровня (RU01Y − КС):
   anchorVeto = false
   если ksSpreadPp !== null && phase !== "neutral" && phase !== "divergence":
     если (dir === "tightening" && ksSpreadPp < -config.anchorVetoThresholdPp)
       || (dir === "easing"     && ksSpreadPp > +config.anchorVetoThresholdPp):
       phase = "divergence"
       inOrder = false
       anchorVeto = true

3. Список расхождений (детерминированный порядок, без ложных кодов против stale/warmup):
   - "ks_without_zcyc": v2 !== 0 && isAvail(s1) && v1 !== v2
   - "ks_without_rgbi": v2 !== 0 && isAvail(s3) && v3 !== v2
   - "rgbi_without_ks": v3 !== 0 && isAvail(s2) && v2 !== v3
   - "stage_conflict":  hasConflict
   - "anchor_veto":     anchorVeto
   - "impulse_fading":  confirm >= 2 && dirSign !== 0 &&
                        ((v1 === dirSign && s1.decelerating) || (v2 === dirSign && s2.decelerating))

4. Итоговый score ∈ [-1..+1] и strength ∈ [0..100]:
   - rawScore = (sum_{avail} w_k * s_k.stageScore) / availWeight * (availableStages / 3)
   - если phase === "neutral": score = 0
   - иначе если !inOrder:
       score = rawScore * config.outOfOrderPenalty
       если anchorVeto:                 score = clamp(score, -config.anchorVetoScoreCap, +config.anchorVetoScoreCap)
       иначе если confirm <= 1:         score = clamp(score, -0.35, +0.35)
       // Примечание Ред. 2: кап 0.35 при confirm ≤ 1 вне порядка при текущих весах
       // (0.30/0.40/0.30, penalty 0.55, вклад стадии ≤ 1.0) недостижим — максимум
       // ≈ 0.22 (вклад Стадии 2 = 1.0 × вес 0.40 × штраф 0.55; при одной доступной
       // стадии ≈ 0.16); кап оставлен как защитный на случай пересмотра весов.
   - иначе:
       score = rawScore
   - strength = Math.round(Math.abs(score) * 100)
```

#### Полная матрица всех 27 комбинаций `(v1, v2, v3)` (до гейта `anchorVeto`)

| # | `(v1, v2, v3)` | `phase` | `direction` | `confirm` | `inOrder` | Причина / примечание |
|---:|---|---|---|---:|---|---|
| 1 | `(+1, +1, +1)` | `easing_confirmed` | `easing` | `3` | `true` | Полный каскад к снижению КС |
| 2 | `(+1, +1,  0)` | `easing_working` | `easing` | `2` | `true` | `1→2` без оппозиции `RGBI` |
| 3 | `(+1,  0, +1)` | `easing_working` | `easing` | `2` | `true` | **Новое v2:** `1+3` согласованы, `RU01Y` во флэте/`stale` |
| 4 | `(+1,  0,  0)` | `easing_early` | `easing` | `1` | `true` | Чистый ранний разворот Стадии 1 без оппозиции |
| 5 | `( 0,  0,  0)` | `neutral` | `neutral` | `0` | `true` | Флэт всех стадий (`score = 0`) |
| 6 | `(−1,  0,  0)` | `tightening_early` | `tightening` | `1` | `true` | Чистый ранний разворот Стадии 1 без оппозиции |
| 7 | `(−1,  0, −1)` | `tightening_working` | `tightening` | `2` | `true` | **Новое v2:** `1+3` согласованы, `RU01Y` во флэте/`stale` |
| 8 | `(−1, −1,  0)` | `tightening_working` | `tightening` | `2` | `true` | `1→2` без оппозиции `RGBI` |
| 9 | `(−1, −1, −1)` | `tightening_confirmed` | `tightening` | `3` | `true` | Полный каскад к повышению КС |
| 10 | `(+1, +1, −1)` | `divergence` | `easing` | `2` | `false` | **Вето `RGBI` (`stage_conflict`)** |
| 11 | `(−1, −1, +1)` | `divergence` | `tightening` | `2` | `false` | **Вето `RGBI` (`stage_conflict`)** |
| 12 | `(+1, −1, −1)` | `divergence` | `tightening` | `2` | `false` | **Двойная оппозиция (`wSum = −0.40`, `stage_conflict`)** |
| 13 | `(−1, +1, +1)` | `divergence` | `easing` | `2` | `false` | **Двойная оппозиция (`wSum = +0.40`, `stage_conflict`)** |
| 14 | `(+1, −1, +1)` | `divergence` | `easing` | `2` | `false` | `stage_conflict` (`wSum = +0.20`) |
| 15 | `(−1, +1, −1)` | `divergence` | `tightening` | `2` | `false` | `stage_conflict` (`wSum = −0.20`) |
| 16 | `(+1, −1,  0)` | `divergence` | `tightening` | `1` | `false` | `stage_conflict` (`wSum = −0.10`) |
| 17 | `(−1, +1,  0)` | `divergence` | `easing` | `1` | `false` | `stage_conflict` (`wSum = +0.10`) |
| 18 | `(+1,  0, −1)` | `divergence` | по `sign(rawScore)` | `1` (или `0`) | `false` | `stage_conflict` (`wSum = 0`, tie-break по `rawScore`) |
| 19 | `(−1,  0, +1)` | `divergence` | по `sign(rawScore)` | `1` (или `0`) | `false` | `stage_conflict` (`wSum = 0`, tie-break по `rawScore`) |
| 20 | `( 0, +1, −1)` | `divergence` | `easing` | `1` | `false` | `stage_conflict` (`wSum = +0.10`) |
| 21 | `( 0, −1, +1)` | `divergence` | `tightening` | `1` | `false` | `stage_conflict` (`wSum = −0.10`) |
| 22 | `( 0, +1, +1)` | `divergence` | `easing` | `2` | `false` | Вне порядка: нет Стадии 1 (`ks_without_zcyc`) |
| 23 | `( 0, +1,  0)` | `divergence` | `easing` | `1` | `false` | Вне порядка: одиночная `RU01Y` (`|score| ≤ 0.35`) |
| 24 | `( 0,  0, +1)` | `divergence` | `easing` | `1` | `false` | Вне порядка: одиночная `RGBI` (`|score| ≤ 0.35`) |
| 25 | `( 0, −1, −1)` | `divergence` | `tightening` | `2` | `false` | Вне порядка: нет Стадии 1 (`ks_without_zcyc`) |
| 26 | `( 0, −1,  0)` | `divergence` | `tightening` | `1` | `false` | Вне порядка: одиночная `RU01Y` (`|score| ≤ 0.35`) |
| 27 | `( 0,  0, −1)` | `divergence` | `tightening` | `1` | `false` | Вне порядка: одиночная `RGBI` (`|score| ≤ 0.35`) |

### 2.4. Выравнивание, фильтрация `insufficient_data`, ховер и живой бар (`src/shared/ks-cycle-align.ts`)
1. `isRenderableKsCyclePoint(p): p is KsCyclePoint` → `Boolean(p && p.phase !== "insufficient_data")`.
2. `toKsCycleHistBars(candles, alignedPoints, palette)`:
   - Пропускает любые бары, где `!isRenderableKsCyclePoint(alignedPoints[i])` (**`0` нулевых баров за 2002–2020 гг.** и **`0` открытия пустой панели** при сбое 2 из 3 рядов — `P2-A` / `TD-78` #4).
   - Цвет столбца при `phase === "divergence"` (включая `anchorVeto`) — строго `--color-warning` (янтарный).
3. `pickKsCyclePointAt(alignedPoints, index, latestRenderable, livePoint)` (`P2-B` + `P2-C` / `TD-78` #8):
   - `latestRenderable` вычисляется **один раз** при сборке view-model (обратный цикл от конца массива, `0` `.filter(...)` на ховер!).
   - Если `index === null` (курсор вне графика): вернуть `isRenderableKsCyclePoint(livePoint) ? livePoint : latestRenderable`.
   - Если `index === alignedPoints.length - 1` и `isRenderableKsCyclePoint(livePoint)`: вернуть `livePoint` (загорается маркер `внутри дня`!).
   - Иначе вернуть `isRenderableKsCyclePoint(alignedPoints[index]) ? alignedPoints[index] : null` (**никогда** не подставлять точку 2026 г. при наведении на свечу 2001 г.!).
4. `resolveKsCycleLiveBarTime(candles, tf, liveDate)` (`TD-78` #5):
   - Использовать SSOT-функцию бакета из `src/shared/candles-aggregate.ts` (`bucketKey(liveDate, tf)`).
   - Если `candles.length === 0` → `null`.
   - Вычислить `liveBucket = bucketKey(liveDate, tf)`, `lastDate = candles[candles.length - 1].date`.
   - Если `liveBucket >= lastDate` → вернуть `liveBucket` (на первом тике новой недели/месяца добавляет новый бар синхронно с ценовой свечой; внутри текущей недели/месяца совпадает с `lastDate` и обновляет текущий бар без вставки!).
   - Если `liveBucket < lastDate` → `null` (защита LWC v5 `Cannot update oldest data`).
5. `evaluateKsCycleLiveBar`: сохраняет полную заморозку 6 структурных полей + `vote` стадии `rgbi` (`TD-50`), переносит `ksSpreadPp` и `anchorVeto` с закрытой базы без изменений (т.к. `RU01Y` и `KEYRATE` — EOD).

### 2.5. Тексты, тултип и `interpretKsCycle` (`src/shared/ks-cycle-text.ts`, `indicator-interpretation.ts`)
- В `KS_CYCLE_UI_TEXT`:
  - Метки стадий: `zcyc: "1 КБД"`, `ksExpect: "2 ОФЗ 1Y"`, `rgbi: "3 RGBI"`.
  - Новое расхождение `anchor_veto`: `"Спред RU01Y − КС превышает ±1,0 п.п. — краткосрочный импульс расходится с заложенной рынком траекторией ставки."` (фактологический тон, 0 торговых глаголов!).
  - Короткий чип для `anchorVeto`: `"вето якоря"`.
  - Чистый форматтер тултипа мини-стадии с точными единицами и без путаницы знака:
    - `zcyc`: `значение: −1.45 п.п. · к MA200: −0.62 п.п. · Δ20д: +0.34 п.п. (к смягч.)`
    - `ksExpect` (`RU01Y`): `значение: 14.53 % · к MA200: −1.67 п.п. · Δ20д: −0.48 п.п. (к смягч.)`
    - `rgbi`: `значение: 112.40 п. · к MA200: +1.85 % · Δ20д: +2.10 % (к смягч.)`
    *(Здесь `Δ20д` = фактическое изменение ряда `easingSign * slope20`, а направление в скобках однозначно расшифровывает знак для пользователя!)*
  - В бейдже/тултипе фазы выводить `Якорь RU01Y − КС: −1.47 п.п.` (или `н/д` при `ksSpreadPp === null`).
- В `KS_CYCLE_UI_TEXT.guide` (справка `?` в поповере): обновить описание Стадии 2 (`RU01Y` без ступеньки `KEYRATE`), якоря `RU01Y − КС (±1,0 п.п.)` и вето `RGBI`.

---

## 3. Проверочные golden-кейсы

### 3.1. `src/shared/__tests__/ks-cycle-v2.test.ts` (`V2-1..V2-9`)
1. **V2-1 (Иммунитет к ступеньке снижения КС):** ~300 баров цикла снижения (`ZCYC` вверх, `RU01Y` плавно вниз с наклоном `≈ −0.021 п.п./бар`, т.е. `slope20 ≈ +0.40 п.п. за 20 баров` в оси смягчения (`easingSign = −1`, = 0.021 × 19; фактически в тесте 0.399) — выше `slopeEnterFloor 0.25`; **не** буквальные `16 → 13.5` за 260 баров: такой наклон `≈ 0.183 п.п./20д` ниже пола входа и не даёт голоса Стадии 2); `RGBI` вверх; `KEYRATE` ступенькой падает `18 → 17 → 16 %` (как 17.09.2025 и 22.12.2025). Ожидание: `s2.slope20 > 0`, `s2.vote === +1`, **0** ложных `tightening_*` после заседаний ЦБ!
2. **V2-2 (Экономический якорь `anchor_veto` — обе стороны + граница `±1.0`):**
   - **2a (сценарий 28.01.2026):** `ZCYC` вниз, `RU01Y` откатил `13.07 → 14.53 %` при `KEYRATE = 16.0 %` (`ksSpreadPp = −1.47 < −1.0`), `RGBI` вниз → все 3 стадии голосуют `−1`, **НО** `anchorVeto === true`, `phase === "divergence"`, `inOrder === false`, `strength <= 45`, `divergences` содержит `"anchor_veto"`.
   - **2b (симметрия вверх):** все 3 стадии голосуют `+1`, но `RU01Y = 17.40 %`, `KEYRATE = 16.0 %` (`ksSpreadPp = +1.40 > +1.0`) → `anchorVeto === true`, `phase === "divergence"`, `"anchor_veto"` в `divergences`.
   - **2c (граница `−1.00 п.п.` и `−0.95 п.п.`):** при `ksSpreadPp = −1.00` вето **не** срабатывает (`anchorVeto === false`, `phase === "tightening_confirmed"`).
   - **2d (отсутствие `keyRate`):** при `keyRate: []` → `ksSpreadPp === null`, `anchorVeto === false`, расчёт 3 стадий не падает.
3. **V2-3 (Вето `RGBI`):** `(+1, +1, −1)` и `(−1, −1, +1)` → `phase === "divergence"`, `inOrder === false`, `divergences` содержит `"stage_conflict"` и `"ks_without_rgbi"`.
4. **V2-4 (Бесконфликтные `±1 / 0 / ±1`):** `(+1, 0, +1)` → `phase === "easing_working"`, `confirmCount === 2`, `inOrder === true`; `(−1, 0, −1)` → `phase === "tightening_working"`, `confirmCount === 2`, `inOrder === true`.
5. **V2-5 (Полный перебор 27 комбинаций + теорема знака):** программный прогон всех 27 троек `(v1, v2, v3) ∈ {-1, 0, +1}³`:
   - 0 мёртвых зон;
   - ни одна фаза `easing_*` / `tightening_*` не имеет `stage_conflict` и всегда удовлетворяет `Math.sign(score) === dirSign`;
   - `(+1, −1, −1)` и `(−1, +1, +1)` дают `phase === "divergence"`, `divergences` содержит `"stage_conflict"`.
6. **V2-6 (Инвариант `0` look-ahead по всем 4 рядам):** prefix-тест для `zcyc`, `ru01y`, `keyRate`, `rgbi` (срез `k` и шок на `T + 1` в `keyRate` и `ru01y` не меняют ни одно поле точки `T`, включая `ksSpreadPp` и `anchorVeto`).
7. **V2-7 (Регрессии `TD-78` #1 и #6):**
   - `rawValue` строго конечное число (`!== null`, равно `bars[i].close`) у всех доступных стадий после прогрева;
   - `peakAbsSlopeSinceDir` не увеличивается от встречного всплеска во время `pendingStreak`.
8. **V2-8 (Тултип с единицами и фактическим знаком):** форматтер тултипа для всех 3 стадий содержит `п.п.`/`%`, корректный фактический знак `Δ20д` и строку `RU01Y − КС`.
9. **V2-9 (Усиленный рекурсивный `KC9` — `TD-78` #9):** рекурсивный обход всех строковых листьев `KS_CYCLE_UI_TEXT` + `interpretKsCycle` на всех 9 фазах, `anchorVeto: true` и всех 6 кодах расхождений → **`0`** совпадений с regex-замком.

### 3.2. `ks-cycle-live-bar.test.ts` + `chart-ks-cycle-vm.test.ts`
- **P2-A:** на 500 свечах, где первые 400 имеют `phase === "insufficient_data"`, `toKsCycleHistBars` возвращает ровно 100 баров (0 нулевых баров за период `insufficient_data`); если все точки `insufficient_data`, флаг открытия панели `false`.
- **P2-B + P2-C:** `pickKsCyclePointAt` при `index = 5` (где `aligned[5] === null` или `insufficient_data`) возвращает `null` (НЕ точку 2026 г.!); при `index = null` и на `index = last` возвращает `livePoint` с `isLiveBar === true`.
- **`TD-78` #5:** `resolveKsCycleLiveBarTime` на `W` в среду текущей недели возвращает понедельник текущей недели (`=== lastCandleDate`); в понедельник **новой** недели при необновлённых свечах возвращает понедельник новой недели (`> lastCandleDate`), аналогично на `M` (`1-е число нового месяца`).

---

## 4. Definition of Done (`AGENTS.md §9`, полный)

- [ ] Выполнен Шаг 0 (сверен `git log -5`, `wc -l`, шкала `RU01Y`/`KEYRATE` через `curl`, `bucketKey` в `candles-aggregate.ts`, все 10 пунктов `TD-78`, 3 места `as unknown as`)
- [ ] `pnpm run typecheck` **и** `pnpm run typecheck:node` — exit `0` **на Коммите A автономно** и **после Коммита B**
- [ ] `pnpm test` — все тесты зелёные (вкл. `ks-cycle-v2.test.ts`, `ks-cycle-indicator.test.ts`, `ks-cycle-live-bar.test.ts`, `chart-ks-cycle-vm.test.ts`) **на Коммите A** и **после Коммита B**
- [ ] `pnpm run build` succeeds → `dist/` + `dist/server/server.js`; `pnpm docs:sync && pnpm docs:check` — exit `0` на обоих коммитах
- [ ] `wc -l` всех новых и изменённых файлов строго **`< 300` строк**, все функции строго **`< 80` строк** (`ks-cycle-indicator.ts ≤ 210`, `ChartView.vue ≤ 294`, `useChartRender.ts ≤ 294`, `chart-view-model.test.ts` не тронут)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → `0`; `as unknown as` в `chart-render-panes.ts` → `0`; `v-html`/`innerHTML`/`alert()`/тихие `.catch(() => {})`/`onXxx` → `0`; `MaKey`/`MaStyle` — 1 SSOT
- [ ] `server/*`, схема SQLite, `package.json`, `macro-hist-specs.ts`, `useChartDrawings.ts`, 5-axis и секреты не затронуты (`TD-49`: `0` `SYN:*` в БД)
- [ ] Все UI-тексты в `KS_CYCLE_UI_TEXT`, 0 хардкода hex вне CSS-токенов, `TD-78` актуализирован/закрыт в `docs/tech-debt.md`
- [ ] **Ручной браузерный смок в ОБЕИХ темах (`dark` и `light` + `390px`, `0` ошибок консоли):**
  1. При `ksCycle === false` — **0** запросов `/api/chart` для цикла КС; при включении — подгрузка 4 рядов (или 3, если `KEYRATE` уже в кэше `loadMacroDaily`).
  2. На истории до конца 2020 г. (`RGBI` / `IMOEX` на `W`/`M`) в нижней панели **нет** нулевых баров `insufficient_data`; при наведении кроссхейра на 2005 г. бейдж **не** показывает декабрь 2026 г.
  3. На `28.01.2026` (или текущих датах с `RU01Y − КС < −1.0 п.п.`) фаза не выдаёт направленную `tightening_confirmed` — отображается янтарное `divergence` с чипом «вето якоря» и значением `RU01Y − КС` в п.п.
  4. В тултипах мини-стадий видны точные единицы (`п.п.` / `%`) и фактическое `Δ20д` с пояснением направления; при имитации отказа 2 из 3 рядов пустая нулевая панель не открывается.
  5. Смена `D ↔ W ↔ M` и `dark ↔ light` × 2 без скачка оси (`TD-56`), на `390px` 0 overflow.
- [ ] Диф минимален (`AGENTS.md §6.7`), ровно **2 поимённых коммита** (A и B), все новые `shortcut:` (если появятся) в `docs/tech-debt.md` (`§6.8`)
- [ ] Финальный отчёт кодера завершается списком **пропущенного и оставшихся рисков**
