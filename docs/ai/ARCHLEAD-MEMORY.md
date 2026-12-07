# ARCHLEAD-MEMORY — invest-app (AI Studio копия)

> Оперативная память роли Architect & TechLead.
> Обновляется при смене статуса задач, блокеров и архитектурных решений.
> **Правило безопасности:** значения секретов (`DATA_TOKEN`, `METACULUS_TOKEN`, cookie/sid) сюда **никогда** не записываются.

---

## Текущее состояние (2026-12-07)

- **Текущая фаза:** Модернизация UI/UX — **Этап 3B («Советник») ЗАКРЫТ** (`628ae32`, включая `733beec` с 2 минорами 3A и `e6ed9c5` фикс недвижимости, синхронизирован, пересобран, все гейты и живой смок `:3000` зелёные; зафиксировано 1 минорное замечание). Выпущено **ТЗ Этапа 4 (`docs/ai/spec-ui-stage4-data.md` — 4A Рынок+Светофор, 4B Книга, 4C График)** — ждёт коммита в `origin/master` и реализации локальным кодером. По родмапу остались Этапы 4 и 5.
- **Синхронизация с `origin/master`:** сверено по **`628ae32`** (Этап 3B: 11 `Advisor*.vue` + `advisor-workspace.css` + `advisor.css` + `gates.css`; а также `733beec` и `e6ed9c5` — `PortfolioAddLotDrawer.vue`, `PortfolioPositionsTab.vue`, `RealestateCalculator.vue`). Адаптации среды AI Studio сохранены (`node:sqlite`, `0.0.0.0:3000`, отложенный маунт `market`/`book`/`chart`, `<meta>` в `index.html`, `isHostCoolingDown` в `server/sector-data.ts`).
- **Блокер #0 («серверная сессия для write-access»):** **ЗАКРЫТ ОКОНЧАТЕЛЬНО (2026-12-07)** — живой клик-смок в iframe AI Studio пройден (`SameSite=None; Secure` работает).
- **Секреты:** `DATA_TOKEN` задан в секретах среды AI Studio; `METACULUS_TOKEN` не задан.
- **Сборка и тесты (на `628ae32`):** `npm run build`, `npm run lint` (`typecheck` + `typecheck:node`) и `npm test` — **41 файл / 388 тестов зелёные**; `as any`/`@ts-ignore` = 0; `innerHTML` = 0; `border-left` = 0; хардкод hex в файлах 3B = 0; все файлы `< 300` строк; живой `:3000` отдаёт `200 OK` по `/`, `/api/auth/session`, `/api/cbr-*`, `/api/portfolio/policies`, `/api/sector/traffic-light`, `/api/fc/forecasts`, в собранном CSS подтверждены классы `adv-workspace`, `adv-kpi-grid`, `adv-tabs`, `adv-preset-active`, `adv-alloc-sum`, `gates-weights-grid`.

---

## Открытые задачи (приоритеты)

1. **P0 — UI/UX Этап 4 (`docs/ai/spec-ui-stage4-data.md`):** редизайн раздела «Данные» (`1380px`, `.data-workspace`, 4A Рынок + Светофор с `SectorActionDrawer`, 4B Книга прогнозов с 4 KPI + 2 вкладками + фильтром + `ForecastFormDrawer`, 4C График с segmented-контролами, легендой SMA-200, полной темизацией через CSS-токены по `theme:changed` и синхронизацией осей `mainChart ↔ rsChart`). Далее последний этап родмапа `docs/plan-ui-modernization.md`: **Этап 5 (калькуляторы + inline-SVG + скелетоны/тосты)**.
2. **P1 (микро-чистка по Этапу 3B, 1 строка, не блокирует Этап 4):**
   - `src/app/components/AdvisorCalculator.vue:191–193` — добавить `<summary>Показать текст отчёта</summary>` внутрь `<details class="adv-report">`, чтобы браузер не рендерил дефолтную подпись «Details»/«Подробнее».
3. **P1 (параллельно) — `TD-31`** (`docs/tech-debt.md`): rate-limit на `POST /api/auth/session`.
4. **P1 (параллельно) — `docs/ai/coder.md`:** актуализировать описание стека под Vue 3 + Vite 8 + TS 7 + Express 4 + Vitest.
5. **P2 — Унификация 8 GET-only клиентских модулей** на `src/app/api-client.ts` (вне скоупа блокера #0, косметическая чистка).

---

## Журнал решений

- **2026-12-07 — Этап 3B («Советник») закрыт на `628ae32`; выпущено ТЗ Этапа 4 (`docs/ai/spec-ui-stage4-data.md`).**
  Синхронизированы `733beec` (2 минора 3A закрыты), `e6ed9c5` (Realestate) и `628ae32` (14 файлов 3B). Сборка, `typecheck ×2`, `388/388` тестов, grep-гейты и живой смок `:3000` зелёные; все 14 файлов 3B `< 245` строк. На параноид-ревью поймано 1 неблокирующее замечание (`AdvisorCalculator.vue:191–193`: `<details class="adv-report">` без `<summary>`). Выпущено единое ТЗ Этапа 4 (4A/4B/4C, допускает 1 коммит или серию `4A → 4B → 4C`) поверх общего `src/styles/data-workspace.css` и `AppDrawer`, без изменений в `use*`-композаблах, `src/shared/*`, `server/*` и `mount.ts`.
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
- **Прогрев и холодный старт:** `market` и `book` монтируются отложенно (`src/app/mount.ts`), `ensureWeekSnapshot()` (`server/sectorRoutes.ts`) распараллелен и дедуплицирован; `server/sector-data.ts` использует `isHostCoolingDown` из `server/http.ts` для быстрого выхода при недоступности MOEX из облака.
