# ARCHLEAD-MEMORY — invest-app (AI Studio копия)

> Оперативная память роли Architect & TechLead.
> Обновляется при смене статуса задач, блокеров и архитектурных решений.
> **Правило безопасности:** значения секретов (`DATA_TOKEN`, `METACULUS_TOKEN`, cookie/sid) сюда **никогда** не записываются.

---

## Текущее состояние (2026-12-07)

- **Текущая фаза:** Модернизация UI/UX — **Этап 4 («Данные»: 4A Рынок+Светофор, 4B Книга, 4C График) ЗАКРЫТ** (`5fe7a00` + фиксы смока владельца `9501120`; синхронизирован, пересобран, все гейты и живой смок `:3000` зелёные; пойман 1 минорный баг двойного минуса в `MarketDashboard.vue:23`, включён в Этап 5). Выпущено финальное **ТЗ Этапа 5 (`docs/ai/spec-ui-stage5-calculators-polish.md` — 5A унификация 7 калькуляторов + 5B inline-SVG визуализации, NAV hover, скелетоны, тосты, пустые состояния)** — ждёт коммита в `origin/master` и реализации локальным кодером.
- **Синхронизация с `origin/master`:** сверено по **`9501120`** (включая `81d33a7` с `<summary>` в `AdvisorCalculator.vue`, `5fe7a00` — 11 файлов Этапа 4, `9501120` — 3 фикса из смока владельца). Адаптации среды AI Studio сохранены (`node:sqlite`, `0.0.0.0:3000`, отложенный маунт `market`/`book`/`chart`, `<meta>` в `index.html`, `isHostCoolingDown` в `server/sector-data.ts`).
- **Блокер #0 («серверная сессия для write-access»):** **ЗАКРЫТ ОКОНЧАТЕЛЬНО (2026-12-07)** — живой клик-смок в iframe AI Studio пройден (`SameSite=None; Secure` работает).
- **Секреты:** `DATA_TOKEN` задан в секретах среды AI Studio; `METACULUS_TOKEN` не задан.
- **Сборка и тесты (на `9501120`):** `npm run build`, `npm run lint` (`typecheck` + `typecheck:node`) и `npm test` — **41 файл / 388 тестов зелёные**; `as any`/`@ts-ignore` = 0; `innerHTML` (Этап 4) = 0; `border-left` (`calculators.css`, `data-workspace.css`) = 0; хардкод hex в файлах Этапа 4 (включая `ChartView.vue`) = 0; все 9 файлов Этапа 4 `< 245` строк; живой `:3000` отдаёт `200 OK` по `/`, `/api/auth/session`, `/api/cbr-*`, `/api/sector/traffic-light`, `/api/fc/forecasts`, `/api/fc/score`, в собранном CSS подтверждены `data-workspace`, `market-top-grid`, `data-kpi-grid`, `data-seg-group`, `chart-legend`, `chart-canvas`.

---

## Открытые задачи (приоритеты)

1. **P0 — UI/UX Этап 5 (`docs/ai/spec-ui-stage5-calculators-polish.md`, финал родмапа `docs/plan-ui-modernization.md`):**
   - **5A:** унификация 7 калькуляторов (`.input-unit`, `.calc-checks`, `.calc-hero`, `.calc-kv-list`, кнопка «Детали расчёта» вместо чекбокса, debounced 150 мс автопересчёт, дефолты Вклада `100 000 ₽ / 12 мес`, ручной триггер в `BondLadder`, сжатие `useBondCalculator.ts` с 302 до `< 290` строк).
   - **5B:** `StackedBar.vue`, `CompareBars.vue`, сетка/min-max/hover-crosshair в `PortfolioNavPanel.vue`, `SkeletonBlock.vue`, `src/ui/toast.ts` + `ToastHost.vue` (`mountToastHost()` без правок `index.html`), `.empty-state`, 7 токенов `--color-series-1..7` в `tokens.css` (0 hex вне `tokens.css`) и 1-строчный фикс двойного минуса в `MarketDashboard.vue:23`.
2. **P1 (параллельно) — `TD-31`** (`docs/tech-debt.md`): rate-limit на `POST /api/auth/session`.
3. **P1 (параллельно) — `docs/ai/coder.md`:** актуализировать описание стека под Vue 3 + Vite 8 + TS 7 + Express 4 + Vitest.
4. **P2 — Унификация 8 GET-only клиентских модулей** на `src/app/api-client.ts` (вне скоупа блокера #0, косметическая чистка).

---

## Журнал решений

- **2026-12-07 — Этап 4 («Данные») закрыт на `9501120`; выпущено финальное ТЗ Этапа 5 (`docs/ai/spec-ui-stage5-calculators-polish.md`).**
  Синхронизированы `81d33a7` (закрыл P1 `<summary>` в `AdvisorCalculator.vue:192`), `5fe7a00` (4A Рынок+Светофор, 4B Книга, 4C График) и `9501120` (3 фикса смока владельца, в т.ч. двойной минус в `ChartView.vue:128`). Сборка, `typecheck ×2`, `388/388` тестов, grep-гейты и живой смок `:3000` зелёные. На параноид-ревью пойман 1 неблокирующий баг: `MarketDashboard.vue:23` (`deviationText` без `Math.abs(pct)` → `"−-X,XX %"`). Фикс включён прямо в ТЗ Этапа 5 (допускает 1 коммит или 2 коммита `5A → 5B`; 0 новых npm-пакетов; 0 правок `src/shared/*`, `server/*`, `index.html`, тестов).
- **2026-12-07 — Этап 3B («Советник») закрыт на `628ae32`; выпущено ТЗ Этапа 4 (`docs/ai/spec-ui-stage4-data.md`).**
  Синхронизированы `733beec` (2 минора 3A закрыты), `e6ed9c5` (Realestate) и `628ae32` (14 файлов 3B). Сборка, `typecheck ×2`, `388/388` тестов, grep-гейты и живой смок `:3000` зелёные; все 14 файлов 3B `< 245` строк.
- **2026-12-07 — Этап 3A («Портфель») закрыт на `90e3c60`; выпущено ТЗ Этапа 3B (`docs/ai/spec-ui-stage3b-advisor.md`).**
  Синхронизированы все 10 `src/` файлов `90e3c60`, `build`, `typecheck ×2`, `388/388` тестов и смок `:3000` зелёные; 2 минорных замечания по 3A закрыты локально в `733beec`.
- **2026-12-07 — Этап 2 (`App Shell`) и per-host cooldown закрыты на `8353f45`; выпущено ТЗ Этапа 3A (`docs/ai/spec-ui-stage3a-portfolio.md`).**
  Синхронизированы `473913e`, `4e52d1a`, `b3ec1ea`, `8353f45`; `build`, `typecheck ×2`, `388/388` тестов и живой смок `:3000` зелёные.
- **2026-12-07 — Этап 1 закрыт на `324c871`; выпущено ТЗ Этапа 2 (`docs/ai/spec-ui-stage2-app-shell.md`).**
  Синхронизированы все 6 фиксов `324c871`, 388/388 тестов и живой смок `:3000` зелёные; выпущено ТЗ Этапа 2 (`1d9a89a`).
- **2026-12-07 — Блокер #0 закрыт окончательно; утверждён родмап UI и выпущено ТЗ Этапа 1.**
  Владелец прошёл клик-смок `881eaf9` в живом iframe AI Studio (`SameSite=None` подтверждён). Утверждён порядок этапов `docs/plan-ui-modernization.md` (`1 → 2 → 3A/3B → 4 → 5`; `TD-31` и `coder.md` параллельно). Выпущено `docs/ai/spec-ui-stage1-design-system.md` (`1c34827`, `e115a55`).
- **2026-12-06 — Синхронизация `881eaf9` и HTTP/E2E-смок в AI Studio.**
  Подтянуты 15 файлов серверных сессий (`server/write-session.ts`, `src/app/api-client.ts`, `SessionAuthControl.vue`, 7 модулей мутаций), 388/388 тестов зелёные; подтверждён E2E-цикл с эмуляцией `X-Forwarded-Proto: https` и 0 утечек токена в логи.
- **2026-12-06 — Зафиксирована процедура обмена артефактами с `origin/master`.**
  В контейнере AI Studio нет учётных данных для `git push`. Все создаваемые/изменяемые документы репо (ТЗ, планы, реестры, память) выдаются **полным текстом в чат** (путь + содержимое); коммит и пуш в `origin/master` выполняет локальная сторона, реализация кодера возвращается через `origin`.
- **2026-12-06 — `DATA_TOKEN` задан в секретах AI Studio (форма не приняла пустое).**
  Bearer-токен из клиентского JS запрещён (`AGENTS.md` §7), поэтому серверная HttpOnly-сессия (`docs/ai/spec-write-session.md`) получила приоритет #0; rate-limit осознанно отложен в `TD-31`.

---

## Отличия копии AI Studio от локального репозитория

- **SQLite:** вместо нативного `better-sqlite3` используется `server/sqlite-compat.ts` поверх встроенного `node:sqlite` (`DatabaseSync`), бэкапы в `scripts/backup-db.mjs` также на `node:sqlite`. Диск контейнера эфемерен (БД и in-memory сессии сбрасываются при рестарте).
- **Рантайм и пакетный менеджер:** `npm` вместо `pnpm`, один процесс `0.0.0.0:3000` (`vite build && tsx server/server.ts`), SPA fallback в `server/server.ts`.
- **Прогрев и холодный старт:** `market`, `book` и `chart` монтируются отложенно (`src/app/mount.ts`), `ensureWeekSnapshot()` (`server/sectorRoutes.ts`) распараллелен и дедуплицирован; `server/sector-data.ts` использует `isHostCoolingDown` из `server/http.ts` для быстрого выхода при недоступности MOEX из облака.
