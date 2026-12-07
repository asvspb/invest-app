# ARCHLEAD-MEMORY — invest-app (AI Studio копия)

> Оперативная память роли Architect & TechLead.
> Обновляется при смене статуса задач, блокеров и архитектурных решений.
> **Правило безопасности:** значения секретов (`DATA_TOKEN`, `METACULUS_TOKEN`, cookie/sid) и точные суммы приватного профиля владельца (`PROFILE_*`) сюда **никогда** не записываются.

---

## Текущее состояние (2026-12-07)

- **Текущая фаза:**
  - **Приватность публичного репо (P0):** выпущено **ТЗ `docs/ai/spec-privacy-profile-env.md`** («Приватный профиль владельца — env вместо git»): серверный `GET /api/profile` (9 env-переменных `PROFILE_*` + defense-in-depth по `DATA_TOKEN`/сессии/loopback + `Cache-Control: no-store`), клиентский `useAdvisorProfile.ts` + очистка хардкода в `useAdvisor.ts` и скрытой утечки в `AdvisorSummary.vue:40`, санитизация `docs/` (с обязательным Шагом 0 — `grep`-аудитом локального `HEAD` поверх `bffaf8d`), расширение `AGENTS.md §7` и `.env.example`. Ждёт коммита в `origin/master` и реализации локальным кодером.
  - **Модернизация UI/UX:** **Этап 4 («Данные»: 4A Рынок+Светофор, 4B Книга, 4C График) ЗАКРЫТ** (`5fe7a00` + фиксы смока владельца `9501120`). Выпущено финальное **ТЗ Этапа 5 (`docs/ai/spec-ui-stage5-calculators-polish.md`)** — ждёт коммита/реализации локальным кодером.
- **Синхронизация с `origin/master`:** копия AI Studio сверена по **`9501120`**. На локальном `master` есть более свежий коммит **`bffaf8d`** (правки `docs/investment-plan-v2.md`), ещё не подтянутый в контейнер AI Studio. Адаптации среды AI Studio сохранены (`node:sqlite`, `0.0.0.0:3000`, отложенный маунт `market`/`book`/`chart`, `<meta>` в `index.html`, `isHostCoolingDown` в `server/sector-data.ts`).
- **Блокер #0 («серверная сессия для write-access»):** **ЗАКРЫТ ОКОНЧАТЕЛЬНО (2026-12-07)** — живой клик-смок в iframe AI Studio пройден (`SameSite=None; Secure` работает).
- **Секреты:** `DATA_TOKEN` задан в секретах среды AI Studio; `METACULUS_TOKEN` не задан; после реализации `spec-privacy-profile-env.md` владелец задаст `PROFILE_*` в секретах AI Studio / локальном `.env`.
- **Сборка и тесты (на `9501120`):** `npm run build`, `npm run lint` (`typecheck` + `typecheck:node`) и `npm test` — **41 файл / 388 тестов зелёные**; `as any`/`@ts-ignore` = 0; живой `:3000` отдаёт `200 OK` по `/`, `/api/auth/session`, `/api/cbr-*`, `/api/sector/traffic-light`, `/api/fc/forecasts`, `/api/fc/score`.

---

## Открытые задачи (приоритеты)

1. **P0 — Приватный профиль владельца в `env` (`docs/ai/spec-privacy-profile-env.md`):**
   - Сервер `server/profile-routes.ts` (`GET /api/profile`, 9 `PROFILE_*`, проверка сессии/`Bearer` при `DATA_TOKEN` или loopback, `Cache-Control: no-store`, без значений в логах).
   - Фронт `useAdvisorProfile.ts`, очистка `useAdvisor.ts` (лимит `< 280` строк) и `AdvisorSummary.vue:40`, `auth:changed` из `useSessionAuth.ts`.
   - Санитизация `docs/` (начиная с Шага 0 — `grep`-аудита локального `HEAD` с учётом `bffaf8d`), расширение `AGENTS.md §7` (и §4/§9) и `.env.example`.
   - Жёсткий Anti-Scope: `src/shared/*`, тесты (`*.test.ts`), `package.json`, git-история — 0 правок.
2. **P0 — UI/UX Этап 5 (`docs/ai/spec-ui-stage5-calculators-polish.md`, финал родмапа `docs/plan-ui-modernization.md`):**
   - **5A:** унификация 7 калькуляторов (`.input-unit`, `.calc-checks`, `.calc-hero`, `.calc-kv-list`, кнопка «Детали расчёта», debounced 150 мс автопересчёт, дефолты Вклада, сжатие `useBondCalculator.ts` `< 290` строк).
   - **5B:** `StackedBar.vue`, `CompareBars.vue`, hover-crosshair в `PortfolioNavPanel.vue`, `SkeletonBlock.vue`, `ToastHost.vue`, `.empty-state`, `--color-series-1..7` и фикс двойного минуса в `MarketDashboard.vue:23`.
3. **P1 (параллельно) — `TD-31`** (`docs/tech-debt.md`): rate-limit на `POST /api/auth/session`.
4. **P1 (параллельно) — `docs/ai/coder.md`:** актуализировать описание стека под Vue 3 + Vite 8 + TS 7 + Express 4 + Vitest.
5. **P2 — Унификация 8 GET-only клиентских модулей** на `src/app/api-client.ts`.

### Открытые вопросы владельцу

- **Git history-rewrite (2026-12-07):** переписывать ли прошлую git-историю (`git filter-repo` / BFG / force-push) ради сокрытия уже запушенных личных цифр (в т.ч. коммитов 07–08.12 / `bffaf8d` и ранних коммитов плана), или считать историю раскрытой и чистить только будущее? В `docs/ai/spec-privacy-profile-env.md` зафиксировано как **non-goal** до решения владельца.

---

## Журнал решений

- **2026-12-07 — Решение владельца о приватном профиле в `env`; выпущено ТЗ `docs/ai/spec-privacy-profile-env.md`.**
  Причина: репозиторий публичный, в `docs/investment-plan-v2.md` (в т.ч. `bffaf8d`), `docs/consensus/*`, `docs/prompts/*` и `useAdvisor.ts` (`DEFAULTS`) раскрыты точные личные финансовые цифры владельца; на аудите также найдена скрытая утечка раскладки внешнего резерва в `AdvisorSummary.vue:40`. Решение: перевести рабочие дефолты «Советника» в серверные `PROFILE_*` env (9 переменных) через `GET /api/profile` с границей доступа по `DATA_TOKEN`/HttpOnly-сессии (или loopback в dev) и `Cache-Control: no-store`; вынести загрузку в `useAdvisorProfile.ts` (чтобы `useAdvisor.ts` остался `< 280` строк); санитизировать `docs/` до диапазонов/долей; обновить `AGENTS.md §7` и `.env.example`. `src/shared/*`, тесты (`388/388`) и новые npm-пакеты — 0 правок. Вопрос о history-rewrite оставлен открытым за владельцем.
- **2026-12-07 — Этап 4 («Данные») закрыт на `9501120`; выпущено финальное ТЗ Этапа 5 (`docs/ai/spec-ui-stage5-calculators-polish.md`).**
  Синхронизированы `81d33a7`, `5fe7a00` (4A/4B/4C) и `9501120` (3 фикса смока владельца). Сборка, `typecheck ×2`, `388/388` тестов, grep-гейты и живой смок `:3000` зелёные. Пойман 1 неблокирующий баг `MarketDashboard.vue:23` (двойной минус) — включён в ТЗ Этапа 5.
- **2026-12-07 — Этап 3B («Советник») закрыт на `628ae32`; выпущено ТЗ Этапа 4 (`docs/ai/spec-ui-stage4-data.md`).**
  Синхронизированы `733beec`, `e6ed9c5` и `628ae32` (14 файлов 3B); все гейты и смок `:3000` зелёные.
- **2026-12-07 — Этап 3A («Портфель») закрыт на `90e3c60`; выпущено ТЗ Этапа 3B (`docs/ai/spec-ui-stage3b-advisor.md`).**
  Синхронизированы 10 файлов `90e3c60`, все гейты и смок `:3000` зелёные; 2 минора закрыты в `733beec`.
- **2026-12-07 — Этап 2 (`App Shell`) и per-host cooldown закрыты на `8353f45`; выпущено ТЗ Этапа 3A (`docs/ai/spec-ui-stage3a-portfolio.md`).**
  Синхронизированы `473913e`, `4e52d1a`, `b3ec1ea`, `8353f45`; сборка, тесты и смок `:3000` зелёные.
- **2026-12-07 — Этап 1 закрыт на `324c871`; выпущено ТЗ Этапа 2 (`docs/ai/spec-ui-stage2-app-shell.md`).**
  Синхронизированы 6 фиксов `324c871`, 388/388 тестов и смок `:3000` зелёные.
- **2026-12-07 — Блокер #0 закрыт окончательно; утверждён родмап UI и выпущено ТЗ Этапа 1.**
  Владелец прошёл клик-смок `881eaf9` в живом iframe AI Studio (`SameSite=None` подтверждён). Утверждён порядок `docs/plan-ui-modernization.md` (`1 → 2 → 3A/3B → 4 → 5`).
- **2026-12-06 — Синхронизация `881eaf9` и HTTP/E2E-смок в AI Studio.**
  Подтянуты 15 файлов серверных сессий (`server/write-session.ts`, `src/app/api-client.ts`, `SessionAuthControl.vue`, 7 модулей мутаций), 388/388 тестов зелёные; 0 утечек токена в логи.
- **2026-12-06 — Зафиксирована процедура обмена артефактами с `origin/master`.**
  В контейнере AI Studio нет учётных данных для `git push`. Все создаваемые/изменяемые документы репо (ТЗ, планы, реестры, память) выдаются **полным текстом в чат** (путь + содержимое); коммит и пуш в `origin/master` выполняет локальная сторона, реализация кодера возвращается через `origin`.
- **2026-12-06 — `DATA_TOKEN` задан в секретах AI Studio (форма не приняла пустое).**
  Bearer-токен из клиентского JS запрещён (`AGENTS.md` §7), поэтому серверная HttpOnly-сессия (`docs/ai/spec-write-session.md`) получила приоритет #0; rate-limit осознанно отложен в `TD-31`.

---

## Отличия копии AI Studio от локального репозитория

- **SQLite:** вместо нативного `better-sqlite3` используется `server/sqlite-compat.ts` поверх встроенного `node:sqlite` (`DatabaseSync`), бэкапы в `scripts/backup-db.mjs` также на `node:sqlite`. Диск контейнера эфемерен (БД и in-memory сессии сбрасываются при рестарте).
- **Рантайм и пакетный менеджер:** `npm` вместо `pnpm`, один процесс `0.0.0.0:3000` (`vite build && tsx server/server.ts`), SPA fallback в `server/server.ts`.
- **Прогрев и холодный старт:** `market`, `book` и `chart` монтируются отложенно (`src/app/mount.ts`), `ensureWeekSnapshot()` (`server/sectorRoutes.ts`) распараллелен и дедуплицирован; `server/sector-data.ts` использует `isHostCoolingDown` из `server/http.ts` для быстрого выхода при недоступности MOEX из облака.
