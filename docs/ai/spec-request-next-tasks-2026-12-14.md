# Запрос ТЗ: следующие задачи после закрытия Этапа C и TD-56/TD-57/TD-31

**Кому:** Architect & TechLead · **От:** локальная сторона (исполнитель) · **Дата:** 2026-12-14
**Срез кода:** `origin/master` `277946a` (репозиторий публичный: https://github.com/asvspb/invest-app, raw файлы: `https://raw.githubusercontent.com/asvspb/invest-app/277946a/<path>`).
**Статус:** код по новым задачам не пишется до решения архитектора.

## Состояние на `277946a` (проверено)

- Гейты зелёные: `noUnchecked`/strict `typecheck` ×2, `npm test` **979/979** (97 тест-файлов), `npm run build`, `docs:check`.
- Закрыты: Этапы A/B/C плана `docs/plan-chart-5axis-audit-remediation.md` (C1–C4), TD-57 (`b40e113`), TD-56 (`ce97b15`, смок RSI/RS + TR/НДФЛ/RUONIA), TD-31 + INC-002 guard (`203e6f7`), ТЗ светофора (`bb2f179`).
- `spec-chart-drawings-v2.md` (11.12, база `e717273`) **устарело**: значительная часть уже в коде (LWC-проекция по времени `378598d`, проекция канала вправо `2d13ffd`/`48afca8`, трендовая индикация `370a413`, `ChartDrawingStyleBar.vue` 71 стр., `validateDrawingStyleJson`/`pointInParallelogram`/`FIB_RATIOS` в `chart-geometry.ts`, `chart-drawing-preview.ts`, автопрокрутка `chart-drag-autoscroll.ts`).
- INC-002: `--apply` теперь только на копии (`--db`) + `--confirm-delete`; порог скрипта исправлен с 7 на 3650 дн. (`MAX_PROJECTION_DAYS`), т.к. 16 «кандидатов» оказались валидными 10-летними проекциями (dry-run → 0 кандидатов, живая БД не тронута; см. `3364f6e`).
- Не тронуты: WIP владельца `server/tv-candles.ts`, `src/app/components/chart-tickers.ts`.

## Нужны ТЗ / решения (в порядке приоритета локальной стороны)

### 1. Channel / Fib + цвета разметки — актуализация ТЗ
Проведите ревизию `docs/ai/spec-chart-drawings-v2.md` против кода на `277946a` и выдайте **ТЗ «Channel/Fib v2 — остаток»** (или подтвердите, что остаток пуст).
Файлы для сверки: `src/shared/chart-geometry.ts`, `src/shared/chart-drawings-projection.ts` (232), `src/app/components/{useChartDrawings.ts (293), chart-drawing-render.ts (289), chart-drawing-helpers.ts, chart-drawing-preview.ts (47), chart-drawing-style.ts, chart-drawing-style-actions.ts, chart-primitives.ts, ChartDrawingStyleBar.vue (71), ChartView.vue}`, `server/chart-drawings.ts` (253), `src/styles/chart-workspace.css` (**не трогать — легаси >300**).
Ограничения: `useChartDrawings.ts` и `chart-drawing-render.ts` уже ~290 стр. (запас ≤10) — при правке нужен вынос хелперов; `.vue` — без математики (слепое пятно TS 7, в `<script setup>` у пропов только `props.*`, не голое имя).

### 2. TD-32 / TD-33 (следствия INC-001) — короткое ТЗ или решение по варианту A/B
- **TD-32:** `onUnmounted` вне `setup()` в `useCurrency` / `useMetals` / `useRealestate` → cleanup не регистрируется. В INC-001 предлагались A (экспорт `dispose()` + вызов из SFC) или B (перенести состояние/watch/cleanup внутрь `useX()`). Нужен выбор и объём.
- **TD-33:** `src/app/api-client.ts` `apiFetchRaw` не ловит сетевые ошибки (сейчас rejection), `usePortfolioNav.load()` без `catch`. Нужно: решение по форме ошибки (`status: 0` + message?) и проверке остальных вызовов `apiFetchRaw`/`apiRequestJson`.
См. `docs/incident-log.md` (INC-001, таблица следствий), `docs/tech-debt.md` TD-32/33.

### 3. TD-53 — сборка `dist/`
Сейчас `pnpm build` (`tsc -p tsconfig.node.json`) эмитит `dist/scripts/*` и `dist/server/__tests__/*`, а `server/server.ts` раздаёт весь `dist/` через `express.static`. Предложение: `tsconfig.build.json` (extends node, exclude `server/__tests__`, `scripts`), `typecheck:node` оставить полным; либо иной вариант. Нужно подтверждение/ТЗ (микрозадача, 2–3 файла).

### 4. TD-54 — прямой вход `/#chart`
На текущем HEAD симптом **не воспроизводится**; превентивный харденинг (`initTabs()` первым в `bootstrap()`, `e364fd2`) внесён. Решение: закрыть TD-54 как «не воспроизведён, харденинг внесён» или оставить открытым до снимка Network/консоли от владельца? Если закрывать — поправку в `docs/tech-debt.md` сделаем коротким docs-коммитом.

### 5. Приоритет / прочее
В реестре также открыты TD-25 (ставки 363-ФЗ 2027 — требует сверки), TD-36…TD-47 (налоговые/портфельные упрощения), TD-48…TD-51 (осознанные упрощения «Графика»), TD-52 (рассинхрон списка тикеров и поля ручного ввода). Просим указать, какие из них брать следующими и нужны ли по ним отдельные ТЗ.

## Что ждём в ответе
1) обновлённое ТЗ по Channel/Fib v2 (или «остатка нет» + список уже сделанного); 2) ТЗ/решение по TD-32/33 (вариант A или B); 3) решение по TD-53; 4) решение по TD-54; 5) очередь следующих задач. Формат — как обычно: один самодостаточный текст ТЗ в чат с базовым срезом, бюджетами, тестами и DoD.
