# Журнал происшествий (incident log)

> Хронологический разбор сбоев, замеченных в dev-стенде или в работе приложения.
> Запись = инцидент (что наблюдалось) → расследование (причина, доказательства) →
> что сделано (смягчение) → что осталось (следствия/задачи).
> Реестр известных дефектов кода — `docs/tech-debt.md`; ссылки из журнала на TD обязательны.

## Открытые

### INC-001. Половина dev-стенда: `ERR_CONNECTION_REFUSED` на все `/api/*` + 3× `onUnmounted` вне `setup()`

- **Дата:** 09.12.2026
- **Где замечено:** консоль браузера на `localhost:5173`, dev-стенд `npm run dev`
- **Severity:** средний (не блокирует работу приложения, но полностью «варит» фронт;
  дефекты кода — стойкие и воспроизводимые)
- **Статус:** расследовано, смягчено; следствия в работе (см. «Следствия»)

#### Симптомы (дословно из консоли)

```
client:851 [vite] connecting...
client:955 [vite] connected.
installHook.js:1 [Vue warn]: onUnmounted is called when there is no active component instance
  to be associated with. Lifecycle injection APIs can only be used during execution of setup().
  … [3 times]
client:993 [vite] server connection lost. Polling for restart...
:5173/api/bonds/search?q=26254:1  Failed to load resource: net::ERR_CONNECTION_REFUSED
:5173/api/portfolio/policies:1    Failed to load resource: net::ERR_CONNECTION_REFUSED
api-client.ts:61  Uncaught (in promise) TypeError: Failed to fetch
    at apiFetchRaw (api-client.ts:61:28)
    at fetchJson (usePortfolioNav.ts:39:10)
    at load (usePortfolioNav.ts:53:38)
    at HTMLDocument.onTabChanged (usePortfolioNav.ts:89:43)
```

#### Хронология и состояние, зафиксированные при расследовании

| Проверка | Результат |
|---|---|
| Порт `:7777` (Express) | слушает, pid 3738467 (запущен 08.12 11:36) |
| Порт `:5173` (Vite) | **не слушает — процесс Vite отсутствует** |
| `concurrently` (pid 3355468) | жив, старт 08.12 02:58, **PPID 1970 (systemd --user)** → терминал-родитель закрыт, процесс осиротел |
| `tsx watch` (pid 3355480) | жив, PPID 1970 — то же |
| Дочерний `vite` внутри `concurrently` | завершился; **core dump отсутствует** → не OOM и не segfault, а чистый выход |
| `node_modules/.vite/deps` | mtime 02.12 — свежий дев-сервер не пересобирал депы |

#### Причины (три независимые)

**1. `onUnmounted` вне `setup()` — дефект кода, воспроизводится на чистом стенде.**

Три композабла хранят состояние **на уровне модуля**, а `onUnmounted()` остался на верхнем
уровне файла. Модули импортируются при загрузке страницы (`src/main.ts:39–41` монтирует
все три калькулятора eagerly) → хук выполняется в момент импорта, вне `setup()`:

| Файл | Строка | Последствие |
|---|---|---|
| `src/app/components/useCurrencyCalculator.ts` | 246 | `clearTimeout(debounceTimer)` при размонтировании **не выполняется никогда** |
| `src/app/components/useMetalsCalculator.ts` | 217 | то же |
| `src/app/components/useRealestateCalculator.ts` | 150 | то же |

Дополнительно: модульные `watch(...)` (`:238`, `:212`, `:144`) — глобальные, не привязаны
к инстансу и не disposed никогда. Референс корректного паттерна в этом же проекте —
`src/app/components/BankCalculator.vue:176–183` (состояние внутри `<script setup>`).
Регрессия внесена выносом состояния из SFC в модульные композаблы (этапы 4–5 Vue-миграции).

**2. Необработанный rejection при обрыве сети — дефект кода.**

`src/app/api-client.ts:61` — `fetch` бросает исключение при отказе соединения, но
`apiFetchRaw` его не перехватывает. В `src/app/components/usePortfolioNav.ts:49–55`
у `load()` есть `try/finally`, но **нет `catch`** → исключение выходит наружу
(ровно тот стектрейс, что выше). Нарушает §7 AGENTS.md («тихие `.catch(() => {})` —
всегда контекст или пользовательское сообщение»). `usePortfolio` и `usePortfolioPlan`
сделаны правильно — там `catch` есть. Остальные 24 места вызовов `apiFetchRaw` /
`apiRequestJson` не проверены.

**3. Управление процессами dev-стенда — причина `ERR_CONNECTION_REFUSED`.**

`npm run dev` = `concurrently -n vite,server -c green,cyan "vite" "tsx watch server/server.ts"`.
`concurrently` v10 по умолчанию **не** использует `--kill-others` и **не** перезапускает
дочерний процесс → стенд остаётся «наполовину живым» молча: Express отвечает на `:7777`,
Vite не слушает `:5173`, и все `/api/*` из браузера дают `ERR_CONNECTION_REFUSED`.

**Проверено и исключено** (не гипотезы, а замеры):

| Гипотеза | Проверка | Итог |
|---|---|---|
| Vite выходит по EOF на stdin | запуск с `stdin </dev/null` | **опровергнуто** — Vite выживает |
| Исчерпание inotify | `max_user_watches=65536`, `max_user_instances=128`, занято ~14 инстансов | опровергнуто |
| OOM-kill | ядро: записей OOM нет, core dumps отсутствуют, доступно ~16 ГБ | опровергнуто |
| Ошибка конфига/сборки Vite | `vite` стартует чисто за ~200 мс | опровергнуто |

**Смежная ловушка, воспроизведённая:** при осиротевшем стенде, державшем `:7777`, свежий
`npm run dev` падает так — сервер-ребёнок умирает с необработанным `'error'`
(`EADDRINUSE: address already in use :::7777`), а `tsx watch` **остаётся жить и молча ждёт**
следующего изменения файла:

```
[server] Error: listen EADDRINUSE: address already in use :::7777
[server]     at path (/home/asv-spb/Dev/my-coding/invest-app/server/server.ts:239:5)
```

Итог: Vite поднялся, сервера нет вообще, единственный след — стектрейс в терминале.

#### Что сделано (смягчение)

- Убит осиротевший стек от 08.12 (concurrently / tsx watch / Express).
- Поднят чистый `npm run dev` (`setsid`, лог — `/tmp/dev.log`).
- Смоук: `GET /` → 200, `GET /api/cbr-key-rate` → 200, `GET /api/portfolio/policies` → 200.
- Предупреждения `onUnmounted` воспроизведены на чистом стенде (3 шт.) — то есть это
  кодовый дефект, а не следствие падения Vite.

#### Следствия (требуют отдельных задач)

| # | Следствие | Предлагаемое решение | Куда |
|---|---|---|---|
| INC-001-A | `onUnmounted` вне `setup()` в 3 композаблах | **A (минимум):** убрать `onUnmounted` из модуля, экспортировать `dispose()` и вызвать из `onUnmounted` SFC (как `BankCalculator.vue`). **B (идиоматично):** перенести состояние + `watch` + cleanup внутрь `useX()` — тогда всё живёт в `setup()` и корректно disposed; диф больше, но чинит и watcher-утечку | TD-32 |
| INC-001-B | `apiFetchRaw` не ловит сетевые ошибки; `usePortfolioNav.load()` без `catch` | обернуть `fetch` в `try/catch` → типизированная сетевая ошибка (`status 0` + сообщение); в `usePortfolioNav` — `catch` с пользовательским сообщением; проверить остальные 24 места вызовов | TD-33 |
| INC-001-C | dev-стенд остаётся «наполовину живым» | `npm run dev` → `concurrently --kill-others …` (падение одного процесса гасит стенд сразу, а не оставляет зомби) + пре-флайт-проверка свободного `:7777` | отдельная задача |
| INC-001-D | `EADDRINUSE` на `listen` → необработанный `'error'`, Node выходит | в `server/server.ts` обработать `'error'` на `listen` и выйти с понятным сообщением («порт 7777 занят: `lsof -ti:7777 \| xargs kill`») | отдельная задача |

#### Ограничения расследования

- Поведение debounce-таймера **после** размонтирования не измерялось — при выборе между
  вариантами A и B это стоит закрыть кейсом.
- Подтверждён только `usePortfolioNav` как место без `catch`; остальные 24 вызова
  `apiFetchRaw`/`apiRequestJson` не проверены.
- Точный момент и причина выхода процесса Vite **не установлены** (выход чистый, без
  core dump и без записи в журнале); установлено лишь то, что после него стенд
  остался в полурабочем состоянии из-за поведения `concurrently`.
- Правки кода по итогам расследования **не вносились** — только диагностика и перезапуск стенда.

#### Шаблон новой записи

```
### INC-NNN. Краткий заголовок

- **Дата:** ДД.ММ.ГГГГ
- **Где замечено:** окружение / экран / эндпоинт
- **Severity:** высокий | средний | низкий
- **Статус:** расследовано | смягчено | закрыто | в работе

#### Симптомы
#### Хронология и состояние
#### Причины
#### Что сделано (смягчение)
#### Следствия (таблица → TD/задачи)
#### Ограничения расследования
```
