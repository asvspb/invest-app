# ARCHLEAD-MEMORY — invest-app (AI Studio копия)

> Оперативная память роли Architect & TechLead.
> Обновляется при смене статуса задач, блокеров и архитектурных решений.
> **Правило безопасности:** значения секретов (`DATA_TOKEN`, `METACULUS_TOKEN`, cookie/sid) сюда **никогда** не записываются.

---

## Текущее состояние (2026-12-07)

- **Текущая фаза:** Модернизация UI/UX — **Этап 2 (`App Shell`) ЗАКРЫТ** (`b3ec1ea`, `4e52d1a`, `8353f45` синхронизированы, пересобраны, все гейты и живой смок `:3000` зелёные). Выпущено **ТЗ Этапа 3A (`docs/ai/spec-ui-stage3a-portfolio.md`)** — ждёт коммита в `origin/master` и реализации локальным кодером.
- **Синхронизация с `origin/master`:** сверено по **`8353f45`** (включая `473913e` вторая волна фиксов калькуляторов, `4e52d1a` per-host cooldown, `b3ec1ea` Этап 2 App Shell, `8353f45` центрирование текста чекбоксов). Смержено с адаптациями среды AI Studio (`node:sqlite`, `0.0.0.0:3000`, отложенный маунт `market`/`book`, `<meta>` в `index.html`, `isHostCoolingDown` в `server/sector-data.ts`).
- **Блокер #0 («серверная сессия для write-access»):** **ЗАКРЫТ ОКОНЧАТЕЛЬНО (2026-12-07)** — живой клик-смок в iframe AI Studio пройден (`SameSite=None; Secure` работает).
- **Секреты:** `DATA_TOKEN` задан в секретах среды AI Studio; `METACULUS_TOKEN` не задан.
- **Сборка и тесты (на `8353f45`):** `npm run build`, `npm run lint` (`typecheck` + `typecheck:node`) и `npm test` — **41 файл / 388 тестов зелёные**; `as any`/`@ts-ignore` = 0; `innerHTML` = 0; `border-left` = 0; мёртвых ссылок на старую шапку = 0; живой `:3000` отдаёт новый App Shell и `200 OK` по всем API (включая `/api/portfolio/*` за 2–4 мс).

---

## Открытые задачи (приоритеты)

1. **P0 — UI/UX Этап 3A (`docs/ai/spec-ui-stage3a-portfolio.md`):** рабочее пространство «Портфель» (`1380px`, 4 KPI-карточки, 4 segmented-вкладки, `AppDrawer`, модалка закрытия лота, бар дрейфа, клиентский фильтр журнала). Ждёт коммита ТЗ в `origin/master` и реализации локальным кодером. Далее по утверждённому родмапу `docs/plan-ui-modernization.md`: `3A → 3B → 4 → 5`.
2. **P1 (параллельно) — `TD-31`** (`docs/tech-debt.md`): rate-limit на `POST /api/auth/session`.
3. **P1 (параллельно) — `docs/ai/coder.md`:** актуализировать описание стека под Vue 3 + Vite 8 + TS 7 + Express 4 + Vitest.
4. **P2 — Унификация 8 GET-only клиентских модулей** на `src/app/api-client.ts` (вне скоупа блокера #0, косметическая чистка).

---

## Журнал решений

- **2026-12-07 — Этап 2 (`App Shell`) и per-host cooldown закрыты на `8353f45`; выпущено ТЗ Этапа 3A (`docs/ai/spec-ui-stage3a-portfolio.md`).**
  Синхронизированы `473913e`, `4e52d1a`, `b3ec1ea`, `8353f45`. Ревью `tabs.ts` (174 стр.), `sidebar.css` (158 стр.), `layout.css` (238 стр.), `index.html` (286 стр.) — без дефектов; `build`, `typecheck ×2`, `388/388` тестов, grep-гейты и живой смок `:3000` зелёные. Выпущено ТЗ Этапа 3A с новым общим `AppDrawer.vue` (переиспользуется в 4A/4B), декомпозицией `PortfolioView.vue` на 3 целевых SFC (`< 220` строк каждый), 1-уровневым elevation (`.pf-workspace` без `.calculator-container`) и сохранением `usePortfolio*.ts` нетронутыми.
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
