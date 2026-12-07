# ARCHLEAD-MEMORY — invest-app (AI Studio копия)

> Оперативная память роли Architect & TechLead.
> Обновляется при смене статуса задач, блокеров и архитектурных решений.
> **Правило безопасности:** значения секретов (`DATA_TOKEN`, `METACULUS_TOKEN`, cookie/sid) сюда **никогда** не записываются.

---

## Текущее состояние (2026-12-06)

- **Синхронизация с `origin/master`:** подтянут коммит **`881eaf9`** (`feat(server): блокер #0 — серверная HttpOnly-сессия для write-access`), смержен с адаптациями среды AI Studio (`node:sqlite`, `0.0.0.0:3000`, отложенный маунт `market`/`book`, параллельный `ensureWeekSnapshot`).
- **Блокер #0 («серверная сессия для write-access»):** **СНЯТ** (код, тесты и HTTP-смок подтверждены; финальный клик-смок в живом iframe браузера с реальным `DATA_TOKEN` — за владельцем).
- **Секреты:** `DATA_TOKEN` задан в секретах среды AI Studio; на живом сервере `:3000` `GET /api/auth/session` возвращает `{"required":true,"authenticated":false,"mode":"token"}`.
- **Сборка и тесты:** `npm run build`, `npm run lint` (`typecheck` + `typecheck:node`) и `npm test` — **41 файл / 388 тестов зелёные** (+26 тестов по `write-session` и `write-access`).
- **UI/UX родмап:** проведён аудит интерфейса и составлен полный 5-этапный план модернизации `docs/plan-ui-modernization.md` (ожидает выбора этапа владельцем для выпуска ТЗ кодеру).

---

## Результаты смока `881eaf9` в среде AI Studio

1. **Живой сервер (`127.0.0.1:3000`, реальный `DATA_TOKEN` из секретов — значение не читалось):**
   - `GET /` содержит `#auth-root` (`200`).
   - `GET /api/auth/session` → `200 {"required":true,"authenticated":false,"mode":"token"}`.
   - `POST /api/fc/forecasts` без авторизации → `401 write_forbidden`.
   - `POST /api/auth/session` с чужим `Origin` → `403 csrf_origin_mismatch`.
   - `POST /api/auth/session` с неверным токеном → `401 invalid_token`.
2. **Полный E2E-цикл с эмуляцией HTTPS-прокси AI Studio (`X-Forwarded-Proto: https`, `X-Forwarded-Host`, временный инстанс `:3099` с тестовым токеном и изолированной БД):**
   - Вход `POST /api/auth/session` → `200`, `Set-Cookie: invest_wsid=<REDACTED>; HttpOnly; Path=/api; Max-Age=43200; Secure; SameSite=None`.
   - Проверка `GET /api/auth/session` с cookie → `200 authenticated: true`.
   - CSRF-негатив (валидная cookie + чужой `Origin`) → `403 csrf_origin_mismatch`.
   - Мутация `POST /api/fc/forecasts` → `201`, очистка `DELETE /api/fc/forecasts/:id` → `204`.
   - Выход `DELETE /api/auth/session` → `200 authenticated: false` + `Set-Cookie` с `Max-Age=0; Secure; SameSite=None`.
   - Повторная мутация со старой cookie → `401 write_forbidden`.
   - Проверка логов сервера на утечку тестового токена → 0 совпадений.
3. **Остаток проверки:** интерактивный клик-смок в живом браузерном iframe AI Studio (ввод реального `DATA_TOKEN` в шапке → сохранение/удаление записи → перезагрузка страницы → выход → `401`) подтверждается владельцем.

---

## Очередь следующих задач (бэклог)

1. **UI/UX модернизация (`docs/plan-ui-modernization.md`)** — 5 этапов (Этап 1 P0: дизайн-система/фикс 10 CSS-багов/распил `advisor.css`/`AppModal` → Этап 2 P0: Sidebar + Fluid Workspace → Этап 3 P1: Портфель + Советник → Этап 4 P1: Рынок/Светофор/Книга/График → Этап 5 P2: 7 калькуляторов + SVG-визуализации + скелетоны/тосты). Следующий шаг — ТЗ на Этап 1 (`docs/ai/spec-ui-stage1-design-system.md`).
2. **`TD-31`** (`docs/tech-debt.md`) — rate-limit на `POST /api/auth/session` (можно параллельно с UI-этапами).
3. **`docs/ai/coder.md`** — актуализировать описание стека (сейчас устаревшее vanilla JS вместо Vue 3 + Vite 8 + TS 7 + Express 4 + Vitest).
4. **Унификация 8 GET-only клиентских модулей** на `src/app/api-client.ts` (вне скоупа блокера #0, косметическая/архитектурная чистка).

---

## Факты и инварианты копии AI Studio

- **SQLite:** вместо нативного `better-sqlite3` используется `server/sqlite-compat.ts` поверх встроенного `node:sqlite` (`DatabaseSync`), бэкапы в `scripts/backup-db.mjs` также на `node:sqlite`. Диск контейнера эфемерен.
- **Прогрев и загрузка фронта:** `market` и `book` монтируются отложенно (`src/app/mount.ts`), `ensureWeekSnapshot()` (`server/sectorRoutes.ts`) распараллелен и дедуплицирован.
- **Процедура обмена артефактами с `origin/master` (зафиксировано 2026-12-06):**
  - В контейнере AI Studio нет учётных данных для `git push`.
  - Все создаваемые/изменяемые файлы репо (ТЗ, реестры, память) выдаются **полным текстом в чат** (путь + полное содержимое).
  - Коммит и пуш в `origin/master` выполняет локальная сторона; реализация кодера возвращается через `origin`.
