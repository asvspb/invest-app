# AGENTS.md — Invest App

> **Единый источник правды (SSOT) для ИИ-агентов.** Если любой ролевой промпт
> (`docs/ai/*.md`) конфликтует с этим файлом — **главнее этот файл**.
> Все роли читают его целиком до начала работы.

---

## 1. Что за проект

Инвестиционный калькулятор: **банковский**, **розничный**, **валютный** и **драгметаллов**
(Au/Ag/Pt/Pd) калькуляторы с расчётом прибыли, доходности и НДФЛ (прогрессивные ставки).
**Vite + TypeScript** фронт (модульный `src/`) + Express-прокси на TypeScript к официальным
данным ЦБ РФ. Деплой — Docker (multi-stage).

Подробно: `README.md`.

## 2. Стек (фактический, из `package.json` и исходников)

| Слой | Технологии |
|---|---|
| Фронт | **Vite 8 + TypeScript 7** (strict) + **Vue 3** (`@vitejs/plugin-vue`): калькуляторы, советник, «Портфель», «Рынок», «Книга», «График» — SFC + композаблы в `src/app/` |
| Бэк | **Node 22 + Express 4** на TypeScript (`server/server.ts`), компилируется в CJS `dist/server/server.js`, порт `process.env.PORT \|\| 7777` |
| Интеграции | ЦБ РФ (ставка/курсы/металлы), MOEX ISS (котировки, индексы, история, ADV), Polymarket/Metaculus (опц.); книга, светофор и портфель — SQLite |
| Дев-режим | `npm run dev` = Vite `:5173` (HMR) + `tsx watch server/server.ts`; Vite проксирует `/api/*` → Express `:7777` |
| Деплой | Docker multi-stage (`Dockerfile`), `docker-compose.yml`; runtime-образ = prod-deps + `dist/` |
| Дев-зависимости | `vite`, `typescript`, `tsx`, `concurrently`, `vitest`, `@vitejs/plugin-vue`, `@types/node`, `@types/express` |

## 3. Структура репозитория

```
src/                          # TypeScript-исходники фронта (entrypoint: src/main.ts)
├── shared/                   # чистая логика: tax, asset, deposit, realestate, retail-*,
│                             #   fx/metals-channels, advisor-*, portfolio-* (profile/matrix/
│                             #   stress/optimizer/gates/rebalance/nav), sector-rules
├── app/                      # Vue: mount.ts, components/ — все вкладки, советник,
│                             #   «Недвижимость», «Портфель», «Рынок», «Книга», «График»
│                             #   (+ композаблы)
├── ui/                       # табы, тема
├── cbr.ts                    # fetchCbrRate/fetchCbrRateValue/fetchCbrRatesValue, CBR_RATE_INPUTS
└── main.ts                   # entrypoint: bootstrap — стили, монтирование Vue, привязка кнопок
server/
├── server.ts                 # Express на TS → компилируется в dist/server/server.js
├── db.ts                     # SQLite (better-sqlite3): forecasts/observations/sector_*
├── forecastRoutes.ts         # REST /api/fc/* + скоринг
├── snapshots.ts              # часовые снапшоты ЦБ/MOEX/Polymarket/Metaculus
├── sectorRoutes.ts           # светофор /api/sector/*, недельные снапшоты
├── sector-data.ts            # ISS: текущие значения и истории секторов
├── portfolio-*.ts            # ledger, valuation/G8, history-matrix, rebalance, events, nav
├── write-access.ts           # requireWriteAccess (DATA_TOKEN или loopback)
├── market-history.ts         # market_history_daily, ADV
└── cbr-parse.ts, http.ts, moex.ts, moex-gold.ts, score.ts
index.html                    # корневой шаблон Vite (type=module src=/src/main.ts)
styles.css                    # стили (импортируется в main.ts)
vite.config.ts                # proxy /api → :7777, alias @shared/@calc
tsconfig.json                 # фронт: strict, DOM-libs, noUncheckedIndexedAccess
tsconfig.node.json            # сервер: NodeNext, компиляция в dist/
Dockerfile                    # multi-stage: builder (build) → runtime (dist/ + prod-deps)
docker-compose.yml
docs/                         # планы задач (plan-*.md) + docs/ai/ (ролевые промпты и ТЗ)
                              # docs/data-sources.md — реестр источников данных и логика
                              # docs/investment-plan-v2.md — SSOT утверждённого портфеля (план v2.1)
                              # docs/portfolio-construction-methodology.md — методика сборки портфеля
                              # docs/tech-debt.md — реестр долга (правило §6.8)
                              # docs/incident-log.md — журнал происшествий (разборы сбоев)
                              # docs/audit-gemini-carbon-2026-12-10.md — внешний аудит ядра
                              #   и стресс-тестов (не верифицирован локально)
scripts/                      # бэктест, стресс-история, backup-db.mjs (SQLite backup + integrity_check)
```

## 4. ⚠️ Чего в проекте НЕТ (не галлюцинируй эти инструменты)

Этого **нет** (и ссылки на это в промптах/ТЗ — критический дефект):

- **Миграция UI завершена:** все экраны на Vue 3 (SFC + композаблы, отдельный `createApp`
  на блок), TD-11 закрыт. **React/Svelte в чужих ТЗ — дефект; Vue 3 — действующий стек.**
- ORM и миграционного фреймворка: хранилище — `better-sqlite3` (`data/invest.db`, WAL),
  схема создаётся `CREATE TABLE IF NOT EXISTS` при старте сервера
- ESLint, Prettier (форматирование — ручное); `tsconfig` **есть**, но только для TS-компиляции
- Тест-раннера для **Vue-компонентов (калькуляторы и советник) и сервера**; `vitest`
  покрывает чистые `src/shared/*` и `server/*` (442 теста на 10.12.2026; TD-4 закрыт 02.12.2026); e2e и coverage нет
- CI/CD (`.github/` отсутствует), Sonar, depcruise, Codegraph MCP
- `.env`, секретов, API-ключей — **всё состояние публичное**, кроме исключений на сервере:
  `DATA_TOKEN` (запись в SQLite), `METACULUS_TOKEN` (решение владельца 02.12.2026, Forecast
  Book) и приватного профиля владельца `PROFILE_*` (точные суммы капитала/резерва/ИИС-3/
  изъятий/цели — только серверный `.env`, вне git, `public/` и клиентского бандла;
  отдаются только через `GET /api/profile` по границе доступа)
- i18n-фреймворка, логгера (Pino/Winston) — только голый `console.*`

> **Историческая справка:** до миграции (см. `docs/plan-vite-ts-migration.md`) проект был на
> vanilla-JS без сборщика. TS/Vite теперь **разрешены и активны** — не отвергай их на ревью.

## 5. Команды (только РЕАЛЬНО работающие)

| Действие | Команда | Что проверяет |
|---|---|---|
| Дев | `npm run dev` | Vite `:5173` (HMR) + tsx-watch сервер `:7777`; `/api` проксируется |
| Сборка | `npm run build` | `vite build` (фронт → `dist/`) + `tsc` (сервер → `dist/server/`) |
| Запуск (прод) | `npm start` (=`node dist/server/server.js`) | сервер на :7777, раздаёт `dist/` + `/api/*` |
| Бэкап БД | `npm run db:backup` | online-копия SQLite + `integrity_check`, ротация `BACKUP_KEEP` |
| Проверка типов | `npm run typecheck` / `npm run typecheck:node` | TS strict на фронте / сервере — **главный статический шлюз** |
| Тесты | `npm test` (=`vitest run`) | 438 тестов на `src/shared/*` и чистые `server/*` (на 10.12.2026): `tax`, `asset`, `fx-channels`, `retail-tax`, `advisor`, `deposit`, `bonds`, `bonds-v2`, `bond-moex`, `bond-board`, `bond-ladder`, `bond-ladder-rung`, `bond-ladder-modes`, `retail-metrics`, `metals-channels`, `realestate`, `sector-rules`, `portfolio-profile`, `portfolio-stats`, `portfolio-presets`, `portfolio-mu`, `portfolio-projection`, `portfolio-stress`, `portfolio-optimizer`, `portfolio-gates`, `portfolio-gate-inputs`, `portfolio-gates-run`, `portfolio-rebalance`, `portfolio-nav`, `advisor-stress-presets` (TD-4) |
| Сборка образа | `docker build .` | **не используется** в текущем режиме (dev-only с 02.12.2026); только по отдельной задаче о деплое |
| Smoke эндпоинтов | `curl -s localhost:7777/api/cbr-key-rate` и `/api/cbr-rates`, `/api/cbr-metals` | ручная проверка прокси |

`npm test` = `vitest run`; тесты покрывают **чистые функции** `src/shared/*` (расчётное ядро).
Vue-компоненты и серверные `/api/*` тестами не покрыты → их изменения проверяются
**ручными кейсами** (входные числа → ожидаемые суммы) и `npm run typecheck`.
При правке расчётной логики: сначала тест (кейс с ожидаемым числом), затем код — тест
не подгонять под текущее поведение, а расхождение оформлять находкой (§6.7).

## 6. Конвенции кода (Hard rules)

1. **Размер:** новый/изменённый файл **< 300 строк**, функция **< 80 строк** — иначе реджект.
   Все модули `src/` < 300 строк (крупнейшие: `app/components/useAdvisor.ts` 247,
   `app/components/useCurrencyCalculator.ts` 236).
2. **Чистая бизнес-логика.** Функции-расчётчики (`calculateTax`, `calculateAssetRoundTrip`,
   `calculateRetailMetrics`) принимают число/объект, возвращают типизированный объект и **не трогают**
   `document.*`. Образец — `src/shared/tax.ts`, `src/shared/asset.ts`. DOM читается/пишется
   только в Vue-компонентах через `ref`/`v-model` (прямого `document.*` нет).
3. **DOM-ID не используется как контракт.** `index.html` содержит только табы и корни
   монтирования (`#bank-root`, `#retail-root`, `#currency-root`, `#metals-root`,
   `#advisor-root`); id внутри компонентов служат лишь для `label for` и не читаются
   из JS — данные идут через `ref`/`v-model`.
4. **Магические числа → именованные константы** вверху модуля. Образец: `TAX_FREE_MAX = 1_000_000`,
   `RATE_13 = 0.13` (`src/shared/tax.ts`). Дефолты сервера (`DEFAULT_PORT = 7777`, `cachedKeyRate = 21`,
   `CBR_UA`, `CBR_TIMEOUT_MS`) — то же самое (`server/server.ts`).
5. **Типы — контракт.** Все данные между слоями (server↔client, shared↔calculators) описаны
   интерфейсами в `src/shared/types.ts` (`TaxResult`, `AssetRoundTripResult`, `CbrMetalsResponse` и др.).
   Запрещены `as any` / `@ts-ignore` — реджект на ревью.
6. **UI-текст без хардкода вразброс** — единый объект `const UI_TEXT = {...}` (без i18n-фреймворка;
   сейчас строки локализованы inline, централизация — future task).
7. **Минимальный диф (ponytail-правило).** Перед сдачей ответь себе: «что в этом диффе можно
   НЕ писать?» — переиспользуй существующие хелперы/типы/константы вместо новых; вычеркни код,
   без которого задача работает. Но **не резать**: валидацию, обработку ошибок, таймауты внешних
   вызовов, доступность. Код мал, потому что необходим, — не «загольфен».
8. **Осознанные упрощения — маркер `shortcut:` (ponytail-debt).** Пошёл на компромисс (отложенная
   ветка, временный хак, «проще, но хуже») — оставь в коде комментарий
   `// shortcut: <что и почему> → docs/tech-debt.md` и заведи/обнови запись в `docs/tech-debt.md`
   (реестр: `grep -rn "shortcut:" src/ server/`). Упрощение без записи в реестре — потерянный
   долг, дефект на ревью.

## 7. Запреты (редижект на ревью)

- `alert()` в продакшен-путях (валидация форм) → заменить на inline-сообщение в DOM.
- `element.innerHTML = ...` с непроверенным/пользовательским/внешним контентом.
- `fetch(...)` без `AbortController`/таймаута — внешние вызовы могут зависнуть.
- Тихие `.catch(() => {})` — всегда контекст или пользовательское сообщение.
- `console.log` пользовательских данных (PII).
- Секреты/env в `public/` — попадут в браузер. Секреты (`DATA_TOKEN`, `METACULUS_TOKEN`)
  и приватные данные профиля владельца (`PROFILE_*`: точные суммы капитала, резерва,
  ИИС-3, изъятий, целевой суммы, внепортфельных активов и доходов) живут только в
  серверных env / `.env`, вне git, `public/` и клиентского бандла.
  `.env.example` содержит только имена переменных (`DATA_TOKEN=`, `METACULUS_TOKEN=`,
  `PROFILE_*=`) с пустыми значениями. Значения секретов и `PROFILE_*` запрещено логировать
  (`console.*`) и сохранять в localStorage/sessionStorage; `GET /api/profile` отдаёт значения
  из env только при валидной сессии/Bearer (если задан `DATA_TOKEN`) или с loopback
  (если `DATA_TOKEN` не задан), с `Cache-Control: no-store`. В публичных документах
  (`docs/`) для профиля владельца допустимы только диапазоны и доли (%) со ссылкой на env.

## 8. Известные дефекты / техдолг (по приоритету)

> История закрытия: §8.1/§8.2/§8.5/§8.3 и §8.6 закрыты миграцией на Vite+TS + предшествующими задачами.

1. ✅ ~~`fetch` к ЦБ без `AbortController`/таймаута~~ — закрыто: все 3 fetch защищены через
   `fetchWithTimeout()` (`server/server.ts`).
2. ✅ ~~`/api/cbr-rates` бьёт ЦБ на каждый запрос (нет кеша)~~ — закрыто: TTL-кеш + stale-fallback.
3. ✅ ~~`showModal()` льёт строку в `innerHTML`~~ — закрыто: DOM API (`createTextNode`), XSS невозможен по построению.
4. ⬜ Гонка `?refresh=true` на `cachedKeyRate`/`ratesCache`/`metalsCache` (параллельные запросы) —
   low-risk для справочных данных; in-flight Promise-dedup как future task.
5. ✅ ~~Валидация форм через `alert()`~~ — закрыто: inline-сообщения в DOM (`messageEl.textContent`).
6. ✅ ~~`script.js` 741 строка — дробить~~ — закрыто: разбит на 11 модулей `src/` (все < 300 строк).

**Открытые (не из §8)** — вынесены в реестр `docs/tech-debt.md` (правило §6.8), дублируются здесь
для видимости:
- ✅ ~~`onclick="..."` → `addEventListener`~~ — закрыто 02.12.2026: inline-обработчики и
  `window`-реестр удалены; после миграции на Vue кнопки — обработчики в SFC.`
- ✅ ~~README и второй обзорный документ описывали старый стек~~ — закрыто 02.12.2026: обзор удалён, README переписан под Vue 3.

## 9. Definition of Done (обязательно для исполнителя)

- [ ] `npm run typecheck` **и** `npm run typecheck:node` — exit 0 (главный статический шлюз)
- [ ] `npm test` — все тесты зелёные (442 на 10.12.2026); при правке `src/shared/*` — добавлен кейс
- [ ] `npm run build` succeeds → `dist/` (фронт) + `dist/server/server.js` созданы
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `/api/*` отвечают
      (`npm start` и прод-сервер в текущем режиме не запускаются)
- [ ] `docker build .` — **не требуется** (dev-only с 02.12.2026); только по явной задаче о деплое
- [ ] все 4 калькулятора пересчитывают; модалка «Показать вычисление» открывается
- [ ] в `index.html` нет id, кроме корней монтирования; компоненты проверяются ручными кейсами
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0 (нет заглушек типов)
- [ ] секреты только из `.env` и только на сервере (`PORT`, `DATA_DIR`, `DATA_TOKEN`,
      `METACULUS_TOKEN`, `PROFILE_*` — секреты не отдаются в `/api`; `PROFILE_*` отдаются
      только через `GET /api/profile` по границе доступа; значений нет в git, `public/`
      и логах; `.env.example` — только имена без значений);
      в git, `public/` и ответах `/api` их нет
- [ ] для правок **расчётной логики** — ручные кейсы «входные числа → ожидаемые суммы»
- [ ] диф минимален: проверено, что переиспользованы существующие хелперы/типы, ничего лишнего
      не написано (§6.7)
- [ ] все `shortcut:`-маркеры из диффа имеют записи в `docs/tech-debt.md` (§6.8)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков
      (что не сделано, что не проверено, где может сломаться) — не только «всё готово»

## 10. Роли (см. `docs/ai/`)

| Роль | Файл | Зона |
|---|---|---|
| Architect & TechLead | `docs/ai/architect.md` | анализ, blast radius, ТЗ, параноид-ревью. **Кода не пишет.** |
| Coder (исполнитель) | `docs/ai/coder.md` | пишет код строго по ТЗ архитектора. **Архитектуру не ломает.** |

Эталонный ТЗ (few-shot): `docs/ai/example-spec.md`.

## 11. Migration notes (Vite + TypeScript)

> Проект мигрирован с vanilla-JS на Vite 8 + TypeScript 7 (см. `docs/plan-vite-ts-migration.md`).
> Этот раздел — для агентов, которые могут помнить старую структуру.

- **Фронт:** `index.html` содержит табы и корни монтирования (`#bank-root`, `#retail-root`,
  `#currency-root`, `#metals-root`, `#realestate-root`) + секцию советника. Все четыре калькулятора — Vue 3
  (`src/app/components/*.vue` + композаблы `use*Calculator.ts`), каждый монтируется
  отдельным `createApp` из `src/app/mount.ts`. `src/app/vue-shim.d.ts` **обязателен**:
  `vue-tsc` несовместим с TS 7, поэтому `.vue` типизируется шимом, а SFC проверяется сборкой.
- **Советник на Vue** вместе с калькуляторами (`AdvisorCalculator.vue` + `useAdvisor.ts`);
  `src/calculators/` и `src/ui/actions.ts` удалены — все кнопки живут в SFC.
  `window`-реестра и inline `onclick` нет (TD-2 закрыт 02.12.2026).
- **Бэк** — `server/server.ts`, компилируется в CJS `dist/server/server.js`.
- **Dev = 2 процесса:** Vite `:5173` (HMR) + `tsx watch` сервер `:7777`, `/api/*` проксируется.
  **Prod = 1 процесс:** `npm build` → `dist/`, `npm start` раздаёт статику + `/api/*`.
- **`type="module"` = CORS на `file://`** — фронт работает только через dev-server или
  собранный `dist/`, не через прямой `file://`-доступ.
