# ТЗ — Итерация 2: Ledger, history-matrix, изъятия, Worker

> Роль: Architect (по утверждённым решениям владельца от 03.12.2026).
> Предусловия: Итерация 1 закрыта — `c473684` (215/215, APPROVE).
> Инвариант: приложение не торгует и не меняет политику автоматически; G8 остаётся
> `UNVERIFIED` до скрининга живых лотов (Итерация 3). Dev-only, Docker не собирать.

---

## 0. Решения владельца (обязательны, не пересматривать)

1. **TD-13:** сразу read + write API `/api/portfolio/*`; защита `requireWriteAccess` на все
   POST/PATCH/DELETE (и переиспользовать на `/api/fc/*`, `/api/sector/*`).
   `DATA_TOKEN` задан → `Authorization: Bearer <token>` (timingSafeEqual), иначе 401.
   Не задан → запись только с loopback, иначе 403. Токен читается только сервером из `.env`.
2. **TD-22:** `market_history_daily` в SQLite, 6 базовых рядов, дневные данные, живое окно
   **5 лет**, суточная инкрементальная догрузка; 2008/2014/2022 в `portfolio-presets.ts`
   остаются неизменяемым эталоном G3. Деградация: 200 + `stale: true`, никогда 500.
3. **TD-23:** формула ядра не меняется (номинальные рубли/год); в UI — три поля:
   изъятие, режим `real`/`nominal`, внешняя подушка. Подушка **не вычитается из капитала**,
   а уменьшает Контур А: `contourARub = min(capital, max(0, withdrawal·years − cushion))`.
4. **TD-24:** Web Worker (`new URL("./portfolio-gates.worker.ts", import.meta.url)`),
   синхронный fallback при `typeof Worker === "undefined"`; прогресс-бар не нужен.
5. **Границы:** 2a = P2-гарды + TD-23 + TD-24 + `market_history_daily` +
   `/api/portfolio/history-matrix`. 2b = Ledger SQLite + write-API + UI «Портфель»
   (включая «В портфель» из «Облигаций»/«Лестницы», закрытие TD-21). Ребалансировка —
   3, NAV/HWM и триггеры — 3–4.
6. **Миграция:** только идемпотентные `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT
   EXISTS` в `server/db.ts`; портфельные таблицы стартуют пустыми, backfill не нужен.

---

## 1. Запись и auth — `server/write-access.ts` (TD-13)

```ts
export interface WriteAccessInput {
  method: string;             // req.method
  dataToken?: string;         // process.env.DATA_TOKEN
  authorization?: string;     // req.headers.authorization
  remoteAddress?: string;     // req.socket.remoteAddress
}
export interface WriteAccessDecision {
  allowed: boolean;
  status: 401 | 403 | null;   // null при allowed
  reason: string;             // для 401/403 — короткая причина (не токен!)
}
export function decideWriteAccess(input: WriteAccessInput): WriteAccessDecision;
```

- `GET` / `HEAD` / `OPTIONS` → `allowed: true` (чтение не закрываем).
- `DATA_TOKEN` задан: парсим `Bearer <token>`; сравнение `crypto.timingSafeEqual` по
  `Buffer.from(..., "utf8")` **только при равной длине**; иначе 401.
- `DATA_TOKEN` не задан: loopback-множество
  `{ "127.0.0.1", "::1", "::ffff:127.0.0.1" }` → allowed, иначе 403.
- Express-обёртка `requireWriteAccess(req, res, next)` отвечает JSON
  `{ error: "write_forbidden", reason }` и не логирует заголовки.
- Монтируется **до** роутов: `app.use("/api/portfolio", requireWriteAccess, …)`,
  а также на `/api/fc`, `/api/sector`. Порядок: auth → JSON-404 → static → SPA.

**Тесты** (`server/__tests__/write-access.test.ts`, vitest include расширить на `server/**`):
GET без токена/loopback → allowed; POST без токена с `10.0.0.5` → 403; POST с loopback → allowed;
POST с неверным Bearer при заданном `DATA_TOKEN` → 401; верный → allowed; проверка, что
токен не попадает в `reason`.

---

## 2. `market_history_daily` и `/api/portfolio/history-matrix` (TD-22)

### 2.1. Схема (`server/db.ts`)

```sql
CREATE TABLE IF NOT EXISTS market_history_daily (
  series_id TEXT NOT NULL,
  trade_date TEXT NOT NULL,          -- YYYY-MM-DD (МСК)
  close REAL NOT NULL,
  source TEXT NOT NULL,              -- 'moex_iss' | 'cbr'
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (series_id, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_market_history_daily_date
  ON market_history_daily (trade_date);
```

`series_id` = `AssetClassId`: `money_market`, `ofz_pd_ladder`, `corporate_bonds`,
`replacement_bonds`, `gold`, `index_equities`. `bank_deposits` **не хранится** — производная
от `money_market` (как в пресетах).

### 2.2. Источники и загрузчик — `server/market-history.ts`

| series_id | источник | прокси/примечание |
|---|---|---|
| `money_market` | MOEX ISS `RUSFARIND` | дневной TR-индекс |
| `ofz_pd_ladder` | MOEX ISS `RGBITR` | дневной TR-индекс |
| `corporate_bonds` | MOEX ISS `RUCBITR1Y` | `RUCBITR` перестал публиковаться 31.05.2023; `RUCBITR1Y` — живой TR-прокси (все рейтинги, дюрация ≤ 1 года против ≤ 3 лет в плане) |
| `index_equities` | MOEX ISS `MCFTR` | дневной TR-индекс |
| `replacement_bonds` | ЦБ `XML_dynamic.asp` (USD) | прокси валютной компоненты; дисконты {0, 0.20, 0.35} остаются в `portfolio-stress.ts` |
| `gold` | ЦБ `XML_metall.asp` | учётная цена золота |

- `refreshMarketHistory({ full?: boolean })`: для каждого ряда берём `MAX(trade_date)` из
  SQLite; пусто или `full` → окно 5 лет (≈ 1 250 торговых дней), иначе — с `last + 1`.
  Запись `INSERT OR REPLACE`, батч в одной транзакции на ряд.
- **In-flight dedup:** модульная переменная `refreshPromise`; повторный вызов возвращает
  тот же Promise (закрывает TD-1-класс гонок и `?refresh=true`).
- **Расписание:** после `app.listen` — `void refreshMarketHistory()` в `setTimeout(…, 0)`
  (не блокирует старт) + `setInterval` раз в 24 ч с `.unref()` (иначе `tsx watch` не
  перезапускается — уже случалось в sector snapshots).
- Сеть: только через `fetchWithTimeout` (AGENTS §7); ошибки каждого ряда логируются с
  `console.error` и не роняют остальные.
- Парсеры ЦБ переиспользовать из `server/cbr-parse.ts`; ISS — из `server/moex.ts`/ISS-хелперов,
  без дублирования `fetchWithTimeout`.

### 2.3. Чистая сборка ответа — `assembleHistoryMatrix`

```ts
export interface HistoryMatrix {
  asOfDate: string;                 // последняя общая дата
  dates: string[];
  returns: Record<AssetClassId, number[]>;  // дневные доходности, доли
  source: "sqlite" | "snapshot_fallback";
  stale: boolean;
  staleReason?: "upstream_unavailable" | "empty_table" | "old_data";
}
export function assembleHistoryMatrix(
  rows: Array<{ series_id: string; trade_date: string; close: number }>,
  fallback: HistoryMatrix | null,      // снапшот из portfolio-presets
  options: { today: string; upstreamError?: string; minCommonDays?: number },
): HistoryMatrix;
```

- Выравнивание — **inner join по датам** (только даты, где есть все 6 рядов), сортировка,
  затем `returns[t] = close[t]/close[t−1] − 1`.
- `minCommonDays = 60`; меньше — считаем таблицу недостаточной.
- Нет данных/недостаточно и есть fallback → `source: "snapshot_fallback"`, `stale: true`,
  `staleReason: "empty_table"`, `asOfDate` снапшота. В fallback **`dates: []`** (снапшот хранит
  доходности без точных дат), `returns` — по индексам.
- Данные есть, но `upstreamError` или последняя дата старше 5 торговых дней → `stale: true`
  с причиной; **payload всё равно возвращается**.
- `GET /api/portfolio/history-matrix?days=1250&refresh=1`: `days` ограничить 60…1250
  (дефолт 1250); `refresh=1` — дернуть `refreshMarketHistory` и вернуть то, что есть.
  **Никогда не 500** из-за MOEX/ЦБ: максимум 200 + `stale: true`.
- `days` режет **хвост** после выравнивания (окно, не календарь).

**Тесты** (`server/__tests__/history-matrix.test.ts`): пустая таблица + ошибка источника →
`source: "snapshot_fallback"`, `stale: true`; строки + `upstreamError` → `source: "sqlite"`,
`stale: true`, данные непустые; свежие строки → `stale: false`; inner join отбрасывает даты,
где нет хотя бы одного ряда; `returns` соответствуют `close`-отношениям.

---

## 3. TD-23 — изъятие, подушка, preserveMode

### 3.1. Ядро

`src/shared/portfolio-profile.ts`, `splitAlmContours`:

```ts
const cushion = nonNegative(profile.externalCushionRub);
const need = Math.max(0, withdrawal * years - cushion);
const contourARub = Math.min(capital, need);
```

`monthsCovered` считается от `contourARub` (как сейчас). Формулы `calcRequiredReturn` и
`calcRiskCapacity` **не меняются** — изъятие номинальное.

### 3.2. UI «Советник»

Три поля над аллокацией (подписи без двусмысленности):

- «Годовое изъятие, ₽/год (номинал)» — number, дефолт `0`, подсказка: «не индексируется;
  в режиме real инфляция уже учтена в требуемой доходности»;
- «Режим сохранения» — select `real` (сохранить реальную стоимость, дефолт) / `nominal`;
- «Внешняя подушка, ₽» — number, дефолт `0`, подсказка: «уменьшает Контур А, из капитала
  не вычитается».

`AdvisorInputs` расширяется тремя полями; `buildProfile` в `useAdvisorGates` пробрасывает
их в `RiskProfileInput` (сейчас `annualNetWithdrawalRub: 0`, `externalCushionRub: 0`,
`preserveMode: "real"` — TD-23 закрывается). Значения входят в ключ пересчёта гейтов.

**Тесты:** `splitAlmContours` — подушка 1,2 млн, изъятие 0,6 млн/год, 2 года → A = 0;
подушка 0,3 млн → A = 0,9 млн; подушка больше потребности не делает A отрицательным;
подушка не увеличивает B сверх капитала. UI-кейс — в браузерном смоуке.

---

## 4. TD-24 — Worker для гейтов

### 4.1. Извлечение расчёта

Новый чистый модуль `src/shared/portfolio-gates-run.ts` (< 300 строк):

```ts
export interface GatesRunRequest {
  mode: "express" | "full";
  weights: Weights;
  profile: RiskProfileInput;
  keyRatePercent: number;
  horizonYears: number;
}
export interface GatesRunResult {
  report: CanonicalStressReport;
  options: OptimizerResult[];
  thresholds: { dCapacity: number; dTolerance: number; dTest: number };
  bootstrapLabel: string;
}
export function runGates(request: GatesRunRequest): GatesRunResult;
```

Переносит тело текущего `compute()` (стресс, бутстрэп, оптимизаторы, `buildGateInputs`) без
Vue и DOM. `useAdvisorGates` вызывает его **только** через worker; синхронный путь — fallback.

### 4.2. Worker и протокол — `src/app/workers/portfolio-gates.worker.ts`

- `self.onmessage = (event: MessageEvent<{ runId: number } & GatesRunRequest>)` →
  `postMessage({ runId, result })`; ошибка → `postMessage({ runId, error: string })`.
- Создание: `new Worker(new URL("./portfolio-gates.worker.ts", import.meta.url), { type: "module" })`
  — Vite 8 собирает без новых зависимостей.
- Композабл: `runId`-счётчик, ответы с устаревшим `runId` игнорируются; `gatesBusy = true`
  до ответа; при `error` — `console.error` с контекстом и синхронный `runGates` fallback.
- Если `typeof Worker === "undefined"` — синхронный путь сразу (без падения).
- Дебаунс 250 мс остаётся; «Полный прогон» отправляет `mode: "full"` и не плодит Worker'ов.
- `onUnmounted` — `worker.terminate()`.

**Тесты:** `runGates` детерминирован (два вызова express бит-в-бит), `mode: "full"` даёт
`paths: 10 000`/метку полного прогона; payload/result сериализуемы (`structuredClone`).

---

## 5. P2-гарды Итерации 1

1. `solveErc` (`portfolio-optimizer.ts`): при `b[i] <= 0` → `y[i] = 0` (нулевой бюджет —
   нулевой вес, без `0/0`); ветка `2b/(a+root)` выполняется только при `b[i] > 0`, где
   знаменатель строго положителен. Тест: бюджет `[0, 1, …]` → вес класса 0, остальные без
   `NaN`/`Infinity`.
2. `applyOptimizerWeights`: проверка `option?.feasible` внутри композабла (не только
   `:disabled`). Вынести `toAllocation` в чистую `weightsToAllocation` (shared) и вернуть
   `null` для несовместного кандидата; тест на `feasible: false`.

---

## 6. Итерация 2b — Ledger (контракт, реализация отдельным диффом)

Таблицы — по `docs/portfolio-lifecycle-architecture.md` §3: `policy_versions`,
`portfolio_lots`, `portfolio_transactions` (+ `portfolio_nav` — Итерация 4, не сейчас).
Идемпотентные `CREATE TABLE IF NOT EXISTS`; пустые при старте.

| Эндпоинт | Методы | Правила |
|---|---|---|
| `/api/portfolio/policies` | GET, POST | POST: `version_label` unique, `weights_json`/`gates_json` обязательны, новая активная версия снимает `is_active` с прежней в одной транзакции |
| `/api/portfolio/lots` | GET, POST | POST: `account_type ∈ {IIS3, BROKER, DEPOSIT}`, `quantity > 0`, `buy_date` ISO; `status` = `open` |
| `/api/portfolio/lots/:id` | PATCH, DELETE | PATCH только `closed`/заметки/даты, `DELETE` — мягкое закрытие с причиной в `portfolio_transactions` |
| `/api/portfolio/transactions` | GET, POST | POST: `kind ∈ {buy, sell, coupon, maturity, deposit_in, withdraw, rebalance}`, `amount_rub` |

UI 2b: секция «Портфель» — карточка активной политики, лоты по счетам, журнал операций,
«Факт vs Политика» (дрейф `|w_fact − w*|` и коридор `max(3 п.п., 0,25·w*)`), кнопка
«В портфель» из «Облигаций»/«Лестницы» (TD-21). Серверные суммы — строки в SQLite
(`INTEGER` id), деньги — `REAL`, даты — ISO `YYYY-MM-DD`.

**Границы 2b:** без Rebalance Planner, без NAV/HWM, без событийной ленты.

---

## 7. Definition of Done (Итерация 2)

- [ ] `npm test` — зелёные; добавлены: `decideWriteAccess` (loopback / 401 / 403),
      `assembleHistoryMatrix` (fallback, stale, join), `splitAlmContours` с подушкой,
      `solveErc` с нулевым бюджетом, `weightsToAllocation`/feasible-гард.
      Vitest include расширен на `server/**/*.test.ts` (серверные тесты — только чистые
      функции, без `listen` и сети).
- [ ] `npm run typecheck`, `npm run typecheck:node`, `npm run build` — exit 0.
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0; все файлы < 300 строк.
- [ ] `DATA_TOKEN` только из `.env`, не в `/api`, не в логах; без токена write с внешнего
      IP → 403, с loopback → работает.
- [ ] `/api/portfolio/history-matrix`: 200 + `stale: true` при недоступном MOEX/ЦБ и при
      пустой таблице (`source: "snapshot_fallback"`); данные из SQLite при наличии.
- [ ] «Советник»: три поля изъятия/подушки/режима влияют на `D_cap`, `r_req` и гейты;
      «Полный прогон (10 000)» считается в Worker, UI не фризится, `gatesBusy` виден.
- [ ] 2b: лот добавляется, переживает перезагрузку; политика утверждается и активна одна.
- [ ] G8 остаётся `UNVERIFIED`; дисклеймер фальсификации на месте.
- [ ] Браузерный смоук: изъятие/подушка → пересчёт; Worker полный прогон; добавление лота
      и сохранение после reload; консоль без ошибок.
- [ ] TD-13, TD-21 (2b), TD-22, TD-23, TD-24 закрыты отдельными записями с хешами коммитов.

## ⚠️ Риски

- **ISS/CBR XML**: схемы ответов меняются; парсеры — с проверкой формы и явной ошибкой,
  без «тихих» нулей. При смене формата — stale, не 500.
- **5-летнее окно**: бутстрэп перестаёт быть «5 лет 2022»; G3 по-прежнему на эталонах
  2008/2014/2022 — не смешивать источники в одном расчёте.
- **Worker и structuredClone**: `Weights`/отчёт — простые объекты; не передавать классы и
  функции. При ошибке сериализации — синхронный fallback, не пустой экран.
- **DATA_TOKEN**: при заданном токене локальный UI без заголовка перестанет писать —
  это ожидаемо; в dev токен не задаём. Документировать в README/`.env.example`.
- **Worker в проде**: `type: "module"` поддерживается Vite 8; проверить `npm run build` —
  отдельный чанк воркера, а не инлайн в основной бандл.

## Что не входит

- Rebalance Planner (Cash-Flow → ИИС-3 → БС), Roll-Engine, NAV/HWM, события — Итерации 3–4.
- Скрининг ADV ≤ 10 % и валидация лотов по ISS (G8) — Итерация 3.
- Автоматические сделки/изменение политики без человека — запрещено архитектурой.
