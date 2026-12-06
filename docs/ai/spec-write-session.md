# ТЗ: Серверная сессия для write-access (`DATA_TOKEN` → HttpOnly cookie)

> Статус: ТЗ готово, ожидание передачи кодеру. Дата: 2026-12-06.
> Основание: закрытие TD-13 (`server/write-access.ts`), блокер записи из браузера при заданном `DATA_TOKEN`.
> Приоритет: **#0 (блокер)** — пока `DATA_TOKEN` задан в секретах среды, все `POST`/`PATCH`/`DELETE` из UI возвращают `401 write_forbidden`.

---

## 🏗 Архитектурный разбор & Blast Radius

### Проблема (факт)
`server/write-access.ts` (TD-13) защищает мутации на `/api/portfolio/*`, `/api/fc/*`, `/api/sector/*`:
- когда `DATA_TOKEN` задан, требуется `Authorization: Bearer <DATA_TOKEN>`;
- браузерный UI не хранит и не передаёт `DATA_TOKEN` (и не должен — секрет нельзя вшивать в клиентский бандл или `localStorage`).

В результате при заданном `DATA_TOKEN` чтение (`GET`) работает, но любая запись из интерфейса (утвердить политику, добавить/закрыть лот, пересчитать NAV, подтвердить ребалансировку, сохранить прогноз/факт, обновить маржу/событие сектора) падает с `HTTP 401 {"error":"write_forbidden","reason":"missing or invalid bearer token"}`.

### Решение (без новых npm-зависимостей)
1. **Серверная сессия в памяти процесса** (`server/write-session.ts`) на встроенном `node:crypto`:
   - `POST /api/auth/session` принимает `{ token: string }`, сверяет с `process.env.DATA_TOKEN` через `crypto.timingSafeEqual` (как в `write-access.ts`), генерирует случайный `sid` (`crypto.randomBytes(32).toString("base64url")`), хранит в `Map<string, SessionRecord>` с TTL (скользящий/абсолютный, по умолчанию 12 ч) и устанавливает `HttpOnly`-cookie `invest_wsid`.
   - `GET /api/auth/session` возвращает `{ required: boolean, authenticated: boolean, mode: "token" | "loopback" }` — **никогда** не возвращает сам токен или `sid`.
   - `DELETE /api/auth/session` удаляет `sid` из `Map` и сбрасывает cookie (`Max-Age=0`).
2. **Интеграция в `server/write-access.ts`**:
   - Существующий канал `Authorization: Bearer <DATA_TOKEN>` сохраняется полностью (для скриптов/curl/тестов).
   - Если `DATA_TOKEN` задан и Bearer отсутствует — проверяется cookie `invest_wsid` **плюс** обязательная CSRF-проверка (same-origin `Origin`/`Referer` + кастомный заголовок `X-Requested-With: fetch`).
   - При перезапуске контейнера `Map` очищается — пользователь заново вводит токен в UI (приемлемо для однопользовательского инструмента с эфемерным диском).
3. **Единый клиентский хелпер `src/app/api-client.ts`**:
   - Инкапсулирует `fetch` с `credentials: "include"`, `AbortController`-таймаутом, заголовком `X-Requested-With: fetch` на мутациях и единым событием `auth:required` при `401 write_forbidden`.
   - Все 7 клиентских модулей, выполняющих мутации, переходят на общий хелпер (без разбросанных `credentials: "include"` по компонентам).
4. **Минимальный UI входа в шапке (`#auth-root` в `.app-header`)**:
   - Индикатор статуса записи («Запись закрыта» / «Запись открыта») и компактная форма/модалка ввода токена (`type="password"`, `autocomplete="off"`), кнопка «Выйти». Если `required === false`, виджет скрыт или показывает нейтральный статус.

### Blast Radius (проверено по исходникам и `grep`)

**Сервер:**
- `server/write-session.ts` *(новый)* — чистый store сессий (in-memory `Map` + парсер заголовка `Cookie` + CSRF-проверка + фабрика `Set-Cookie`) и регистратор роутов `/api/auth/session`.
- `server/write-access.ts` — расширение `WriteAccessInput` и `decideWriteAccess` для проверки валидной сессии + CSRF при cookie-аутентификации (обратная совместимость с существующими тестами `write-access.test.ts`).
- `server/server.ts` — регистрация `registerWriteSessionRoutes(app)` до `404` по `/api` (маршруты `/api/auth/*` НЕ накрываются `requireWriteAccess`).
- `tsconfig.node.json` — `server/` уже включён целиком, правок не требует.

**Фронтенд (все 7 точек мутаций — проверено `grep`):**
- `src/app/api-client.ts` *(новый)* — единый хелпер `apiRequest` / `apiFetch` с `credentials: "include"`, таймаутом и хуком `401`.
- `src/app/components/SessionAuthControl.vue` + `useSessionAuth.ts` *(новые)* — виджет входа/выхода в шапке.
- `index.html` — один контейнер `<div id="auth-root"></div>` в `.app-header` рядом с `#themeToggle`.
- `src/app/mount.ts` + `src/main.ts` — `mountSessionAuth()`.
- Перевод мутаций на общий хелпер `api-client.ts`:
  1. `src/app/components/portfolio-handoff.ts` (`POST /api/portfolio/lots`)
  2. `src/app/components/useAdvisorGates.ts` (`POST /api/portfolio/policies`)
  3. `src/app/components/useForecastBook.ts` (`POST /api/fc/forecasts`, `DELETE /api/fc/forecasts/:id`, `POST /api/fc/observations`)
  4. `src/app/components/usePortfolio.ts` (`POST /api/portfolio/lots`, `DELETE /api/portfolio/lots/:id`)
  5. `src/app/components/usePortfolioNav.ts` (`POST /api/portfolio/nav/recompute`)
  6. `src/app/components/usePortfolioPlan.ts` (`POST /api/portfolio/rebalance/confirm`)
  7. `src/app/components/useSectorTrafficLight.ts` (`POST /api/sector/fundamentals`, `POST /api/sector/event`, `DELETE /api/sector/event`)

**Тесты и документация:**
- `server/__tests__/write-session.test.ts` *(новый)* — unit-тесты store, cookie-парсинга, TTL, CSRF-негативов, отсутствия утечки секретов в логи/ответы.
- `server/__tests__/write-access.test.ts` — расширение кейсами cookie-сессии + CSRF-негативами.
- `docs/tech-debt.md` — запись `TD-31` (отсутствие rate-limit на `POST /api/auth/session`).

**Новых npm-зависимостей:** нет (`node:crypto` + парсинг `req.headers.cookie` в ~15 строк; `cookie-parser` не нужен).

---

## 📋 Детальное ТЗ

### Часть 1. Хранилище сессий, CSRF и роуты (`server/write-session.ts`)

1. **Константы:**
   - `SESSION_COOKIE_NAME = "invest_wsid"`
   - `SESSION_TTL_MS = 12 * 60 * 60 * 1000` (12 ч)
   - `MAX_ACTIVE_SESSIONS = 32` (защита от неограниченного роста `Map` при многократных входах; при переполнении вытесняется старейшая запись)
   - `CSRF_HEADER_NAME = "x-requested-with"` (ожидаемое значение `"fetch"`, регистронезависимо)

2. **Чистые функции (экспортируются для unit-тестов):**
   - `parseCookieHeader(header: string | undefined, name: string): string | null`
     - аккуратный разбор `k=v; k2=v2` без regex-DoS; возврат `null`, если заголовка нет или имя не найдено.
   - `isSameOriginRequest(input: { origin?: string; referer?: string; host?: string; xForwardedHost?: string; xForwardedProto?: string; protocol?: string }): boolean`
     - вычислить ожидаемый origin по `xForwardedHost ?? host` (в lowercase, без пробелов);
     - если пришёл `origin`: распарсить `new URL(origin)`, сравнить `url.host.toLowerCase() === expectedHost`; если `origin === "null"` или невалидный URL → `false`;
     - иначе если пришёл `referer`: распарсить `new URL(referer)`, сравнить `url.host.toLowerCase() === expectedHost`;
     - если нет ни `origin`, ни `referer` → `false` (жёсткий fail-closed для cookie-мутаций!).
   - `validateCookieCsrf(input: CsrfCheckInput): { ok: boolean; reason: string }`
     - требует **оба** условия:
       1. `isSameOriginRequest(input) === true`;
       2. заголовок `x-requested-with` равен `"fetch"` (case-insensitive).
     - при провале возвращает `ok: false` с безопасной причиной (`"csrf_origin_mismatch"` или `"csrf_header_missing"`), **без** эха заголовков.
   - `buildSessionCookie(sid: string, options: { secure: boolean; maxAgeSeconds: number }): string`
     - `HttpOnly; Path=/api` (cookie не уходит на статику, только на `/api/*`);
     - если `secure === true` (HTTPS / `x-forwarded-proto === "https"`): добавить `Secure; SameSite=None` (критично для работы внутри iframe AI Studio Cloud Run);
     - если `secure === false` (локальный HTTP `localhost`): `SameSite=Lax` (без `Secure`, чтобы локальный dev работал на HTTP).
   - `createSessionStore(nowFn?: () => number)` — инкапсулирует `Map<string, { expiresAt: number }>`:
     - `issue(): string` — генерирует 32 байта `base64url`, чистит протухшие, при достижении `MAX_ACTIVE_SESSIONS` удаляет самую старую запись, сохраняет с `expiresAt = now() + SESSION_TTL_MS`.
     - `verify(sid: string | null): boolean` — ищет в `Map`; если протухла — удаляет и возвращает `false`; иначе `true`.
     - `revoke(sid: string | null): void` — удаляет из `Map`.
     - `clear(): void` — для тестов.

3. **Роуты `registerWriteSessionRoutes(app: Express)`:**
   - `GET /api/auth/session`:
     - `const required = Boolean(process.env.DATA_TOKEN?.trim());`
     - если `!required` → `{ required: false, authenticated: true, mode: "loopback" }`;
     - если `required`: извлечь `sid` из `req.headers.cookie`, проверить `sessionStore.verify(sid)` → `{ required: true, authenticated, mode: "token" }`.
   - `POST /api/auth/session`:
     - **обязательное дополнение — `shortcut: TD-31`:** в коде над обработчиком оставить маркер
       `// shortcut: TD-31 — без rate-limit на POST /api/auth/session (однопользовательский инстанс, timingSafeEqual) → docs/tech-debt.md`
     - если `DATA_TOKEN` не задан → `200 { required: false, authenticated: true, mode: "loopback" }`.
     - проверить CSRF (`validateCookieCsrf`): при провале → `403 { error: "csrf_forbidden", reason }`.
     - проверить `typeof req.body?.token === "string"` и непустую строку; иначе `400 { error: "token_required" }`.
     - сравнить `req.body.token.trim()` с `process.env.DATA_TOKEN.trim()` через `crypto.timingSafeEqual` (с предварительной проверкой длины буферов, как в `write-access.ts`).
     - при несовпадении → `401 { error: "invalid_token" }` (без логирования введённого значения!).
     - при совпадении → `sid = sessionStore.issue()`, выставить `Set-Cookie: buildSessionCookie(sid, ...)`, вернуть `200 { required: true, authenticated: true, mode: "token" }`.
   - `DELETE /api/auth/session`:
     - проверить CSRF (`validateCookieCsrf`): при провале → `403 { error: "csrf_forbidden", reason }`.
     - удалить `sid` из `sessionStore`, выставить `Set-Cookie: buildSessionCookie("", { secure, maxAgeSeconds: 0 })`, вернуть `200 { required, authenticated: false }`.

4. **Правило определения `isSecureRequest(req)`:**
   - `req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0]?.trim() === "https"`.

### Часть 2. Интеграция в `server/write-access.ts`

1. Расширить `WriteAccessInput` опциональными полями (сохранив 100% обратную совместимость старых вызовов):
   ```ts
   export interface WriteAccessInput {
     method: string;
     dataToken?: string;
     authorization?: string;
     remoteAddress?: string;
     sessionValid?: boolean;
     csrfValid?: boolean;
     csrfReason?: string;
   }
   ```
2. Алгоритм `decideWriteAccess(input)` при заданном `expectedToken`:
   - Шаг A: если пришёл `Authorization: Bearer ...` — сравнить через `timingSafeEqual`:
     - совпал → `{ allowed: true, status: null, reason: "bearer_token" }` (CSRF не требуется, т.к. браузер не шлёт Bearer автоматически);
     - не совпал → `{ allowed: false, status: 401, reason: "missing or invalid bearer token" }`.
   - Шаг B: если `Authorization` отсутствует и `input.sessionValid === true`:
     - проверить `input.csrfValid === true`:
       - если `false` → `{ allowed: false, status: 403, reason: input.csrfReason ?? "csrf_forbidden" }`;
       - если `true` → `{ allowed: true, status: null, reason: "session_cookie" }`.
   - Шаг C: иначе → `{ allowed: false, status: 401, reason: "missing or invalid bearer token" }`.
3. В middleware `requireWriteAccess(req, res, next)`:
   - извлечь `sid = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME)`;
   - `sessionValid = sessionStore.verify(sid)`;
   - `csrf = validateCookieCsrf(...)`;
   - передать в `decideWriteAccess`;
   - **строгий запрет логирования:** не логировать `req.headers.cookie`, `req.headers.authorization`, `sid`, `DATA_TOKEN`, `req.body`.

### Часть 3. Общий клиентский хелпер (`src/app/api-client.ts`)

1. Единый модуль для всех клиентских запросов к `/api/*` с записью (и авторизацией):
   ```ts
   export interface ApiRequestOptions extends RequestInit {
     timeoutMs?: number;
     retries?: number; // только для GET при таймауте
   }
   export interface ApiResponse<T> {
     status: number;
     ok: boolean;
     body: T | null;
   }
   export async function apiFetchRaw<T>(url: string, options?: ApiRequestOptions): Promise<ApiResponse<T>>
   export async function apiRequestJson<T>(url: string, options?: ApiRequestOptions): Promise<T>
   ```
2. Поведение хелпера:
   - **Всегда** передаёт `credentials: "include"` — гарантирует отправку `HttpOnly` cookie и в same-origin, и в iframe-прокси.
   - Для мутирующих методов (`POST`, `PATCH`, `PUT`, `DELETE`) автоматически добавляет заголовок `"X-Requested-With": "fetch"` (не затирая переданные `headers`).
   - Управляет `AbortController` + `setTimeout(timeoutMs ?? 20_000)` с обязательным `clearTimeout` в `finally`.
   - При ответе `status === 401` и `body?.error === "write_forbidden"` диспатчит `document.dispatchEvent(new CustomEvent("auth:required"))` — виджет в шапке открывает подсказку/форму входа.
   - Никогда не логирует заголовки, cookie или тело запроса с токеном.
3. Перевести на `api-client.ts` **все 7 модулей мутаций**:
   - `portfolio-handoff.ts`, `useAdvisorGates.ts`, `useForecastBook.ts`, `usePortfolio.ts`, `usePortfolioNav.ts`, `usePortfolioPlan.ts`, `useSectorTrafficLight.ts`.
   - Удалить дублирующиеся локальные обёртки `request()` / `apiFetch()` / `fetchJson()` в этих файлах, чтобы `credentials: "include"` и `X-Requested-With` жили ровно в одном месте.

### Часть 4. UI разблокировки записи (`SessionAuthControl.vue` + `useSessionAuth.ts`)

1. В `index.html` внутри `.app-header` (рядом с `#themeToggle`) добавить `<div id="auth-root"></div>`.
2. `useSessionAuth.ts`:
   - На маунте вызывает `GET /api/auth/session` через `api-client.ts`.
   - Слушает `document.addEventListener("auth:required", ...)` (с обязательным `removeEventListener` в `onUnmounted`!) → автоматически открывает форму ввода токена и показывает inline-подсказку «Для сохранения данных введите токен записи».
   - `login()`: отправляет `POST /api/auth/session` с `{ token }`, сразу очищает локальный `ref` токена (даже при ошибке, или при успехе — чтобы токен не висел в памяти/DOM), обновляет `authenticated = true`, закрывает форму.
   - `logout()`: отправляет `DELETE /api/auth/session`, переводит `authenticated = false`.
   - Ошибки (`401 invalid_token`, `403 csrf_forbidden`, сетевые) отображаются inline в компоненте (никаких `alert()`, никаких `console.log(token)`).
3. `SessionAuthControl.vue` (< 120 строк):
   - Если `!required` — ничего не рендерит (`v-if="required"`), не загромождая локальный режим.
   - Если `required && !authenticated` — кнопка «🔒 Войти для записи» → раскрывает компактную форму (`<input type="password" autocomplete="off">`, кнопка «Войти», inline-ошибка).
   - Если `required && authenticated` — индикатор «🔓 Запись открыта» + кнопка «Выйти».

---

## 🛡 Граничные случаи & Защита архитектуры

1. **Обязательное дополнение №1 — CSRF-защита и негативные тесты:**
   - Cookie-сессия **никогда** не проходит без обоих условий: same-origin (`Origin`/`Referer` совпадает с `Host`/`X-Forwarded-Host`) **и** заголовок `X-Requested-With: fetch`.
   - При наличии `Origin: https://evil.example` (даже с валидной cookie и `X-Requested-With`) → `403 csrf_origin_mismatch`.
   - При отсутствии `Origin` и `Referer` (с валидной cookie) → `403`.
   - При `Origin: null` (sandboxed iframe атака) → `403`.
   - При отсутствии `X-Requested-With: fetch` (простая HTML `<form>` с того же origin или cross-site) → `403 csrf_header_missing`.
   - Bearer-токен не подвержен CSRF и продолжает работать для CLI/скриптов без `Origin` и `X-Requested-With`.
2. **Обязательное дополнение №2 — Запрет логирования секретов и cookie:**
   - Ни один `console.*` в `write-session.ts`, `write-access.ts`, `api-client.ts`, `useSessionAuth.ts` не должен получать `req.headers`, `req.headers.cookie`, `req.headers.authorization`, `req.body`, `sid`, `token`, `DATA_TOKEN`.
   - В ответах API (`GET/POST/DELETE /api/auth/session`, `401`/`403` из `requireWriteAccess`) запрещено возвращать `token`, `sid` или исходные значения заголовков.
   - В `write-session.test.ts` закрепить явный тест: ни ответ `POST /api/auth/session`, ни `reason` ошибки, ни шпион `console.log`/`console.error`/`console.warn` не содержат переданный токен и `sid`.
3. **Обязательное дополнение №3 — `credentials: "include"` через общий хелпер:**
   - Прямой вызов `fetch(...)` для мутаций в 7 клиентских модулях запрещён — только `src/app/api-client.ts`.
   - Проверка на ревью: `grep -rn 'method: *"POST"\|method: *"DELETE"\|method: *"PATCH"' src/` должен попадать только в вызовы `api-client.ts` (и в сам `api-client.ts`).
4. **AI Studio iframe & HTTPS-прокси:**
   - За Cloud Run TLS-прокси `req.secure === false`, но `x-forwarded-proto: https` — обязательно проверять `x-forwarded-proto`, чтобы выставлять `Secure; SameSite=None` (иначе в iframe cookie не сохранится и не отправится).
5. **Очистка ресурсов:**
   - `useSessionAuth` обязан снимать `auth:required` в `onUnmounted`.
   - `api-client.ts` обязан очищать `setTimeout` в `finally`.
6. **Осознанный shortcut (`TD-31`):**
   - Rate-limit на `POST /api/auth/session` в этом ТЗ **не реализуется** (однопользовательский инструмент, `timingSafeEqual` закрывает timing-атаки, подбор сложного токена вне скоупа текущей задачи) — фиксируется как `TD-31` в `docs/tech-debt.md` и помечается в коде маркером `// shortcut: TD-31`.

---

## 🧪 Проверочные кейсы (unit + ручной smoke)

### Автотесты (`server/__tests__/write-session.test.ts` + `write-access.test.ts`)
| # | Сценарий | Ожидание |
|---|---|---|
| 1 | `issue()` → `verify(sid)` до TTL | `true` |
| 2 | `verify(sid)` после истечения TTL (mock `now`) | `false`, запись удалена |
| 3 | `revoke(sid)` → `verify(sid)` | `false` |
| 4 | Выпуск > `MAX_ACTIVE_SESSIONS` (33 шт.) | первая сессия вытеснена, размер `Map` ≤ 32 |
| 5 | `parseCookieHeader("a=1; invest_wsid=abc123; b=2", "invest_wsid")` | `"abc123"`; при отсутствии → `null` |
| 6 | Валидная cookie + same-origin `Origin` + `X-Requested-With: fetch` | `decideWriteAccess` → `allowed: true, reason: "session_cookie"` |
| 7 | **CSRF-негатив #1:** валидная cookie + чужой `Origin: https://evil.test` + `X-Requested-With: fetch` | `allowed: false, status: 403` |
| 8 | **CSRF-негатив #2:** валидная cookie + `Origin: null` + `X-Requested-With: fetch` | `allowed: false, status: 403` |
| 9 | **CSRF-негатив #3:** валидная cookie + нет `Origin` и нет `Referer` | `allowed: false, status: 403` |
| 10 | **CSRF-негатив #4:** валидная cookie + same-origin `Origin`, но НЕТ `X-Requested-With: fetch` | `allowed: false, status: 403` |
| 11 | **CSRF-негатив #5:** `POST /api/auth/session` или `DELETE /api/auth/session` с чужим `Origin` | `403 csrf_forbidden` |
| 12 | Bearer-токен без `Origin` и `X-Requested-With` | `allowed: true, reason: "bearer_token"` (обратная совместимость) |
| 13 | Невалидная/протухшая cookie без Bearer | `allowed: false, status: 401` |
| 14 | **Отсутствие утечек в логи/ответы:** при валидном и невалидном токене/cookie | `console.*` и тело ответа не содержат `DATA_TOKEN`, введённый токен и `sid` |
| 15 | `buildSessionCookie` для `secure: true` vs `secure: false` | `HttpOnly; Path=/api; Secure; SameSite=None` vs `HttpOnly; Path=/api; SameSite=Lax` |

### Ручной smoke в браузере (с заданным `DATA_TOKEN`)
1. Открыть приложение → в шапке видна кнопка «🔒 Войти для записи»; все вкладки чтения работают (`GET` = 200).
2. Попытаться создать прогноз без входа → `401`, автоматически раскрывается форма ввода токена.
3. Ввести неверный токен → inline-ошибка `401`, cookie не ставится, в консоли нет введённого токена.
4. Ввести верный `DATA_TOKEN` → `200`, статус «🔓 Запись открыта», поле токена очищено.
5. Создать и удалить прогноз в «Книге», создать и закрыть лот в «Портфеле», сохранить маржу в «Рынке» → все мутации проходят (`200`/`201`/`204`).
6. Перезагрузить страницу → сессия сохраняется (`GET /api/auth/session` → `authenticated: true`).
7. Нажать «Выйти» → `DELETE /api/auth/session`, следующая мутация снова даёт `401`.

---

## DoD (из `AGENTS.md` §9)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0
- [ ] `npm test` — все существующие 362 теста + новые кейсы `write-session.test.ts` и `write-access.test.ts` (включая CSRF-негативы и проверку логов) зелёные
- [ ] `npm run build` succeeds → `dist/` (фронт) + `dist/server/server.js` созданы
- [ ] live-smoke на порту 3000: `GET /` = 200, `/api/auth/session` + запись в `/api/fc/*`, `/api/portfolio/*`, `/api/sector/*` проходят после входа и возвращают `401` до входа / после выхода
- [ ] все 7 клиентских модулей мутаций используют `src/app/api-client.ts` с `credentials: "include"` (нет разрозненных `fetch` для `POST`/`PATCH`/`DELETE`)
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] `DATA_TOKEN` и `sid` нигде не логируются, не отдаются в JSON-ответах и не сохраняются в `localStorage`/`sessionStorage`
- [ ] маркер `// shortcut: TD-31` в `server/write-session.ts` соответствует записи `TD-31` в `docs/tech-debt.md`
- [ ] размер каждого нового/изменённого файла соблюдает лимиты (< 250–300 строк)
- [ ] в отчёте кодера явно перечислены оставшиеся риски и пропущенное (включая `TD-31` и сброс in-memory сессий при рестарте контейнера)

---

## Не входит (non-goals)

- Rate-limit / lockout на `POST /api/auth/session` → вынесено в `TD-31`.
- Персистентное хранение сессий в SQLite / Redis (при эфемерном контейнере и одном пользователе `Map` в памяти достаточен).
- Многопользовательские аккаунты, роли (RBAC), OAuth, смена пароля.
- Защита `GET`-эндпоинтов (чтение остаётся открытым по контракту TD-13).

## Ловушки

- **Cookie в iframe AI Studio:** без `SameSite=None; Secure` (определяемого через `x-forwarded-proto: https`) браузер молча отбросит `Set-Cookie` в cross-site iframe, и вход будет выглядеть «успешным», а следующий запрос снова вернёт `401`.
- **Порядок middleware в `server/server.ts`:** `registerWriteSessionRoutes(app)` регистрируется **отдельно** от `app.use("/api/portfolio" | "/api/fc" | "/api/sector", requireWriteAccess)`, но **до** финального `app.use("/api", 404)`.
- **Файлы `usePortfolio.ts` и `useForecastBook.ts` близки к лимиту строк:** замена локальных `request()`/`apiFetch()` на импорт из `src/app/api-client.ts` должна **уменьшить** их размер, не раздувая.
- **Проверка `req.body`:** `app.use(express.json())` уже стоит в начале `server/server.ts`, но при `POST /api/auth/session` с пустым телом `req.body` может быть `undefined` — проверять безопасно (`isRecord(req.body)`).
