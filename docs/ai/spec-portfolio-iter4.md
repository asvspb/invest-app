# ТЗ — Итерация 4: дневной NAV, HWM и триггеры просадки

> Роль: Architect. Дата: 04.12.2026. Статус: **черновик для утверждения владельцем**.
> Предусловия: Итерация 3 закрыта — `21ea8ff` (valuation, G8/ADV, planner, confirm,
> events), 286/286.
> Инвариант: приложение не торгует и не меняет политику автоматически. Триггеры
> просадки только информируют и предлагают план; решение за владельцем.

---

## 0. Дефолты, которые нужно утвердить

| № | Вопрос | Предлагаемый дефолт |
|---|---|---|
| 1 | Время дневного расчёта | после закрытия MOEX, **19:30 МСК** в торговый день; пропуск выходных |
| 2 | Источник NAV | существующий `getValuation()` (ISS/ЦБ, cost-basis fallback) |
| 3 | Внешние потоки | `portfolio_transactions`: `deposit_in` (+), `withdraw` (−); купоны, погашения, buy/sell, rebalance — **внутренние**, в поток не входят |
| 4 | База TR-индекса | TWR: `TR_D = TR_{D−1} · (1 + (NAV_D − flow_D)/NAV_{D−1} − 1)`; старт `TR = 1` в первый день |
| 5 | HWM | на TR-индексе; `HWM_D = max(HWM_{D−1}, TR_D)`; **никогда не уменьшается** |
| 6 | Пороги L1/L2 | L1: `drawdown ≥ D_test = D_stop − dBuffer`; L2: `drawdown ≥ D_stop` |
| 7 | Подтверждение | **2 последовательных торговых дня** ниже порога → алерт |
| 8 | Stale-день | `valuation_stale = 1`: TR/HWM/счётчики **не двигаются**, день помечается; алерт не срабатывает |
| 9 | Сброс HWM | только новый максимум TR; **никакого программного сброса**, включая утверждение политики |
| 10 | История | бессрочно в `portfolio_nav`; назад не реконструируем — первый день = день включения |
| 11 | D_stop | из активной `policy_versions` (`d_stop`), при отсутствии — из профиля советника |

Если хотя бы один пункт меняется — меняется расчёт drawdown и/или счётчиков.

---

## 1. Границы

- `portfolio_nav` в SQLite, дневная запись, серия для графика.
- `GET /api/portfolio/nav` — серия TR/HWM/drawdown, текущие счётчики L1/L2.
- Триггеры просадки: статус `normal` / `L1` / `L2` + рекомендация (без исполнения).
- UI: график NAV/TR и плашка статуса в «Портфеле».
- **Не входит:** автосброс HWM, автоторговля, автоизменение политики, бэкфилл
  исторического NAV за прошлые годы, налоговые расчёты по NAV.

---

## 2. Схема `portfolio_nav`

```sql
CREATE TABLE IF NOT EXISTS portfolio_nav (
  as_of_date TEXT PRIMARY KEY,            -- YYYY-MM-DD (МСК)
  total_value_rub REAL NOT NULL,
  external_flow_rub REAL NOT NULL DEFAULT 0,
  total_return_index REAL NOT NULL,
  hwm_peak REAL NOT NULL,
  drawdown REAL NOT NULL,                 -- >= 0
  days_below_d_test INTEGER NOT NULL DEFAULT 0,
  days_below_d_stop INTEGER NOT NULL DEFAULT 0,
  valuation_stale INTEGER NOT NULL DEFAULT 0,
  computed_at TEXT NOT NULL
);
```

- Индексы не нужны: PK по дате, запросы — диапазон по дате.
- `external_flow_rub` сохраняется для аудита и пересчёта.

---

## 3. Чистое ядро `src/shared/portfolio-nav.ts`

```ts
export interface NavPoint {
  asOfDate: string;
  totalValueRub: number;
  externalFlowRub: number;
  totalReturnIndex: number;
  hwmPeak: number;
  drawdown: number;
  daysBelowDTest: number;
  daysBelowDStop: number;
  valuationStale: boolean;
}

export interface NavStepInput {
  asOfDate: string;
  totalValueRub: number;
  externalFlowRub: number;
  dStop: number;
  dBuffer: number;
  valuationStale: boolean;
  previous: NavPoint | null;
  confirmedDays?: number;   // дефолт 2
}

export function computeNavStep(input: NavStepInput): NavPoint;
export function drawdownTrigger(point: NavPoint, dStop: number, dBuffer: number):
  { level: "normal" | "L1" | "L2"; active: boolean; days: number; reasonRu: string };
```

Правила:

- Первый день: `TR = 1`, `HWM = 1`, `drawdown = 0`, счётчики 0.
- `dailyReturn = (NAV − flow) / NAV_prev − 1`; защита `NAV_prev > 0`.
- **После stale-дня** базой служит последняя не-stale точка, а поток суммируется за весь
  интервал `(lastValidDate, date]`; иначе деление на деградированный NAV даёт ложный скачок.
- `totalValueRub <= 0` (нет лотов) — день не пишется; при `NAV_prev <= 0` или
  `NAV − flow <= 0` `dailyReturn = 0` и `valuation_stale = true`, TR никогда не ≤ 0/NaN.
- Знак потока: `+Math.abs(amount)` для `deposit_in`, `−Math.abs(amount)` для `withdraw`.
- Поток в первый день не создаёт доходность (TR = 1).
- `drawdown = max(0, (HWM − TR)/HWM)`; `HWM = max(prev.HWM, TR)`.
- L1-счётчик: `drawdown ≥ max(0, dStop − dBuffer)`; L2: `drawdown ≥ dStop`; иначе 0.
- Stale: `totalValueRub` текущего дня не используется для TR; сохраняется прошлый TR/HWM,
  счётчики как в предыдущем дне, `valuation_stale = 1`.
- `drawdownTrigger`: `active` только при `days ≥ confirmedDays`; L2 доминирует над L1.

---

## 4. Сервер

### 4.1. Дневной расчёт

- `server/portfolio-nav.ts`: `computeAndStoreNav(date, { force })`.
  1. Берём предыдущую запись `portfolio_nav` (по дате < date).
  2. `valuation = await getValuation(false)`; `stale = valuation.stale`.
  3. Внешний поток за день: `SELECT kind, SUM(amount_rub) FROM portfolio_transactions`
     где `kind IN ('deposit_in','withdraw')` и дата `ts` = date (− для withdraw).
  4. `computeNavStep(...)`, `INSERT OR REPLACE` (идемпотентно; повторный запуск за день
     пересчитывает, но **не уменьшает исторический HWM** задним числом — если TR пересчитан
     ниже, HWM остаётся максимумом по всем известным TR).
- Планировщик: `setInterval` проверяет раз в 10 минут, что сегодня торговый день, время
  ≥ 19:30 МСК и записи за сегодня нет → расчёт. `unref()`, не блокирует старт.
- Ручной запуск: `POST /api/portfolio/nav/recompute` (под `requireWriteAccess`) принимает
  **только сегодняшнюю дату МСК** (прошлая/будущая → 400): `getValuation()` отдаёт текущие
  котировки, а не исторические. При повторном расчёте
  `hwm = max(step.hwm, SELECT MAX(hwm_peak))`, чтобы HWM не снизился.
- Даты транзакций хранятся в UTC ISO, а `as_of_date` — МСК: `ts` приводится к МСК-дате
  в JS (`Europe/Moscow`), не через `substr` в SQL.

### 4.2. `GET /api/portfolio/nav?days=365`

```ts
interface NavResponse {
  points: NavPoint[];
  current: NavPoint | null;
  trigger: { level: "normal" | "L1" | "L2"; active: boolean; days: number; reasonRu: string };
  dStop: number;
  dBuffer: number;
  policyVersionId: number | null;
  stale: boolean;
}
```

- `days` ограничить 30…3650, дефолт 365.
- Read-only; при отсутствии точек — `points: []`, `current: null`, `trigger.normal`.
- Триггер считается от последней точки и `d_stop` активной политики.

### 4.3. Безопасность

- Все write-эндпоинты — под уже смонтированным `requireWriteAccess`.
- HWM-сброс отсутствует как операция; ни один endpoint не позволяет его обнулить.
- `portfolio_nav` пишется только серверным расчётом, не из браузера.

---

## 5. UI «Портфель»

- Блок «Динамика портфеля»: линия TR (или NAV) за выбранный период + отметка HWM,
  точки stale серым.
- Плашка статуса: `normal` / `L1` / `L2` с днями и рекомендацией:
  - L1 — «заморозить докупку риска, разобрать декомпозицию по классам»;
  - L2 — «диагностика: кредитный слом vs системная переоценка; план возврата 3 траншами».
- Никаких кнопок «сбросить HWM» и «продать автоматически».
- График — лёгкий inline-SVG (линия TR, пунктир HWM, серые stale-точки), без
  lightweight-charts в основном бандле.
- Активный триггер L1/L2 дублируется в `GET /api/portfolio/events` (warning/critical),
  чтобы все алерты были в одной ленте.

---

## 6. P2 из ревью 3b (забрать в 4)

- `portfolio-rebalance.ts`: при `initialCash > 0` базой для `after` считать доли от
  `total + initialCash` (сейчас `before` — доли от старого total).
- Пробросить `input.ldvWarnDays ?? LDV_WARN_DAYS` в `rankCandidates`.
- Разделять бюджет покупок по счёту выручки при смешанных продажах IIS3 + BROKER
  (деньги БС не переходят на ИИС-3).

---

## 7. Тесты и DoD

- [ ] `computeNavStep`: первый день TR = 1; доходность без потоков; пополнение **не**
      поднимает TR/HWM; изъятие **не** создаёт ложную просадку; HWM монотонен;
      stale-день не двигает TR/счётчики.
- [ ] `drawdownTrigger`: 1 день ниже D_test → не активен; 2 дня → L1; L2 доминирует;
      `D_test = dStop − dBuffer` c floor 0.
- [ ] сервер: идемпотентный пересчёт за день; повторный запуск не сбрасывает HWM;
      внешние потоки учитываются только из `deposit_in`/`withdraw`; `GET /nav` read-only.
- [ ] UI: график и плашка; stale-точки видны; кнопок сброса HWM нет.
- [ ] `npm test`, `typecheck` ×2, `build`, файлы < 300, функции < 80,
      `as any`/`@ts-ignore` = 0.
- [ ] Браузерный смоук: серия NAV строится; пополнение не раздувает HWM; изъятие не
      даёт ложный L2; reload сохраняет историю.

## ⚠️ Риски

- **Первый день** всегда TR = 1: если включить расчёт после просадки, HWM будет занижен
  до первого максимума — это честно, но пользователь должен видеть дату старта.
- **Пропуск дня** (сервер лежал): следующий расчёт использует последнюю запись; при
  большом разрыве доходность «смазывается» — в ответе помечать `gapDays`.
- **Внешние потоки** распознаются только по `kind`; ручной ввод `deposit_in` без
  фактического перевода исказит TR — UI должен предупреждать.
- **Stale**: если ISS недоступен неделями, TR стоит; после восстановления резкий скачок
  NAV может дать ложную просадку — при `gapDays > 5` день помечается stale, счётчики
  не двигаются.
- **HWM и смена политики**: утверждение новой политики HWM не сбрасывает (осознанно).

## Что не входит

- Автоторговля, автоизменение политики, автосброс HWM.
- Бэкфилл NAV за прошлые годы и импорт внешних брокерских отчётов.
- Налоговый учёт по NAV.
