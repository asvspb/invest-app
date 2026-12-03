# ТЗ — Итерация 3: переоценка, G8/ADV, Rebalance Planner, Roll-Engine

> Роль: Architect. Дата: 03.12.2026. Статус: **черновик для утверждения владельцем**.
> Предусловия: Итерация 2 закрыта — `2c58871` (Ledger, «Портфель», «В портфель»),
> 256/256, APPROVE.
> Инвариант итерации: **приложение не торгует**. Планировщик формирует только план
> действий; любая сделка и любое изменение политики — после явного подтверждения человеком.

---

## 0. Решения, которые нужно утвердить до кодинга

| № | Вопрос | Предлагаемый дефолт |
|---|---|---|
| 1 | Источник цены золота | `GLDRUB_TOM` (MOEX ISS), fallback — учётная цена ЦБ |
| 2 | Источник цен акций/фондов | MOEX ISS по тикеру лота (`TMOS`, `EQMX`, `LQDT`, `SBMM`) |
| 3 | Оценка вкладов | основной долг (`quantity × avg_buy_price`), без начисления процентов до Итерации 4 |
| 4 | Окно ADV | 60 торговых дней, порог позиции ≤ 10 % ADV |
| 5 | Коридор ребалансировки | `max(3 п.п., 0,25·w*)` + календарь 6/12 мес (методика §7) |
| 6 | Границы 3a/3b | 3a — переоценка + G8/ADV + P2; 3b — Planner + Roll-Engine/события |
| 7 | `portfolio_nav`/HWM | остаётся в Итерации 4 (не расширяем 3) |

Если хотя бы один дефолт не принят — меняется контракт соответствующего раздела.

---

## 1. Границы итерации

### 3a — живые цены и G8

- `GET /api/portfolio/valuation` — переоценка открытых лотов по живым котировкам.
- «Портфель»: дрейф считается по **рыночной** стоимости, а не по цене покупки; видна
  свежесть цены и источник по каждому лоту.
- `GET /api/portfolio/liquidity` — ADV на 60 дней; G8 перестаёт быть вечным
  `UNVERIFIED` и получает реальные статусы (см. §3).
- P2 из ревью 2c58871: выбор класса при «В портфель» (не только `SU26*`), флаг
  `approving`, автозагрузка данных при открытии вкладки «Портфель».

### 3b — план действий и события

- Чистый `src/shared/portfolio-rebalance.ts`: триггеры, воронка A/B/C, налоговые оценки.
- `GET /api/portfolio/rebalance-plan` — предпросмотр «До → После» + прогон гейтов.
- `POST /api/portfolio/rebalance/confirm` — **только после подтверждения человеком**:
  пишет `portfolio_transactions` и обновляет лоты одной транзакцией.
- `GET /api/portfolio/events` + блок событий в «Портфеле»/«Лестнице»: погашения, оферты,
  roll-down, ЛДВ, ставка, stale.

### Что НЕ входит

- Автоматические сделки, автоизменение политики, автосброс HWM — запрещены.
- Дневной `portfolio_nav`/HWM и триггеры просадки L1/L2 — Итерация 4.
- Скрининг новых выпусков (подбор замены) — остаётся ручным в «Лестнице».

---

## 2. Переоценка лотов

### 2.1. Контракт `GET /api/portfolio/valuation`

```ts
interface LotValuation {
  lotId: number;
  secid: string;
  quantity: number;
  priceRub: number;                 // за единицу
  valueRub: number;                 // quantity × price (с конвертацией)
  priceSource: "moex_iss" | "cbr_metal" | "cost_basis";
  /** Валюта номинала/цены из ISS FACEUNIT; "SUR" = рубли. */
  currency: string;
  /** Курс ЦБ, применённый к валютной позиции; 1 для рублёвых. */
  fxRateUsed: number;
  asOf: string;                     // YYYY-MM-DD
  stale: boolean;
}
interface ValuationResponse {
  asOfDate: string;
  lots: LotValuation[];
  totals: { marketValueRub: number; costBasisRub: number; pnlRub: number };
  byClass: Record<AssetClassId, { valueRub: number; share: number }>;
  stale: boolean;                   // хотя бы одна цена старше 5 торговых дней
}
```

- Цены берутся сервером, не браузером (CORS/ключи/таймауты — на сервере).
- Номинал и валюта облигаций — из ISS (`FACEVALUE`, `FACEUNIT = SUR/USD/EUR/CNY`);
  `portfolio_lots.face_value` — только fallback. `LotValuation` фиксирует `currency` и
  `fxRateUsed`.
- **Биржевой фонд на золото** (`GOLD`, `TGLD` и т.п. на TQTF) оценивается по собственному
  тикеру/цене пая, **не** умножением паёв на цену грамма `GLDRUB_TOM`. `GLDRUB_TOM`/ЦБ —
  только для граммовых позиций (`secid === "GLDRUB_TOM"`).
- **Stale — это только `asOf` старше 5 торговых дней** (как в history-matrix). Свежий
  `PREVPRICE` вчерашнего закрытия — `stale: false`; иначе G8 падал бы каждые выходные и
  до 10:00 МСК.
- Ошибка источника по лоту не валит ответ: `priceRub = cost basis`, `stale: true`,
  `priceSource: "cost_basis"`.
- Депозиты и любые лоты без `secid` в ISS — `cost_basis` (до Итерации 4).

### 2.2. Маппинг классов

| Класс | Инструмент лота | Цена |
|---|---|---|
| `ofz_pd_ladder`, `corporate_bonds`, `replacement_bonds` | SECID облигации | ISS marketdata: LAST → MARKETPRICE → PREVPRICE (как в `moex.ts`) |
| `index_equities` | тикер фонда | ISS LAST/PREVPRICE |
| `money_market` | тикер ФДМ | ISS LAST/PREVPRICE |
| `gold` | `GLDRUB_TOM` (граммы) или тикер фонда на TQTF | ISS LAST/PREVPRICE по тикеру лота; ЦБ — только для `GLDRUB_TOM` |
| `bank_deposits` | без тикера | `cost_basis` |

- Номинал облигации: `pricePercent × face_value / 100`; НКД для оценки **не** добавляем
  (консервативно), политика пересмотра — Итерация 4.
- Валютные замещающие: цена в валюте номинала; конвертация в ₽ по курсу ЦБ на дату
  оценки — обязательна, иначе дрейф класса занижен/завышен. Курс — существующий
  `/api/cbr-rates`.

---

## 3. G8: ликвидность и исполнимость

### 3.1. `GET /api/portfolio/liquidity?secids=...`

```ts
interface LiquidityRow {
  secid: string;
  advRub: number;          // средний дневной оборот, ₽
  windowDays: 60;
  source: "moex_iss";
  asOfDate: string;
  stale: boolean;
}
```

- ADV = среднее `VALUE` по дневной истории ISS за 60 торговых дней; пагинация — как в
  `chartRoutes.ts`, лимит страниц обязателен.
- Данных меньше 20 дней → `stale: true`, G8 по этому лоту = `UNVERIFIED`.

### 3.2. Статусы G8

- **PASS** — все открытые торгуемые лоты существуют на ISS, цены не stale,
  `Σ valueRub(secid) / advRub ≤ 0.10` (суммарно по всем лотам одного secid — разбивка
  на ИИС-3 + БС не обходит лимит).
- **FAIL** — лот не найден на ISS, или `Σ value(secid) / ADV > 0.10`, или ADV недоступен
  и данных нет вовсе.
- **UNVERIFIED** — данных меньше 20 дней (stale), цены stale, **или в портфеле ноль
  торгуемых лотов** (пустой портфель / только вклады) — это не «vacuous PASS».
- Вклады в G8 не входят (не торгуются).
- G8 остаётся в общем агрегате: любой FAIL → FAIL; иначе любой UNVERIFIED → UNVERIFIED.
- «Советник» при моделировании целевых весов (лотов ещё нет) держит G8 = `UNVERIFIED`
  с явной подписью; реальные статусы G8 — в «Портфеле» по текущим N лотам.

---

## 4. Rebalance Planner (3b)

### 4.1. Чистое ядро `src/shared/portfolio-rebalance.ts`

Вход: текущие веса (по рыночной оценке), целевые веса активной политики, свободный кэш,
купоны/погашения на горизонте, счета лотов, даты покупки (ЛДВ), налоговая шкала.

Триггер:
- `|w_fact − w*| > max(0,03; 0,25·w*)` по любому классу, **или**
- плановая календарная сверка (6/12 мес от `approved_at`).

Воронка:
- **A. Cash-Flow First:** свободный кэш и купоны → недовешенные классы (0 ₽ НДФЛ).
- **B. ИИС-3:** перекладывание внутри счёта (НДФЛ не удерживается до закрытия).
- **C. Брокерский счёт (LDV-aware):** продажи сортируются по налоговому ущербу —
  убыточные → лоты старше 3 лет → минимальная прибыль; за `< 180` дней до 3-летия —
  флаг `LDV_AT_RISK` и запрет автоматической продажи (только предложение подождать).
- Ограничения: `Duration(w) ≤ D_max`, `Σw = 1`, боксы политики, `issuer`-лимит, если
  задан; при нарушении — план помечается `feasible: false` и причинами, без тихого
  обрезания.

### 4.2. Контракт плана

```ts
interface RebalanceOrder {
  lotId: number | null;
  accountType: AccountType;
  secid: string;
  side: "buy" | "sell";
  quantity: number;
  amountRub: number;
  estimatedTaxRub: number;
  feeRub: number;
  reason: string;             // "drift", "cash_flow", "ldv"
  warnings: string[];         // LDV_AT_RISK и пр.
}
interface RebalancePlan {
  asOfDate: string;
  trigger: "drift" | "calendar" | "none";
  before: Record<AssetClassId, number>;
  after: Record<AssetClassId, number>;
  orders: RebalanceOrder[];
  gatesAfter: CanonicalStressReport;
  feasible: boolean;
  violations: string[];
  disclaimerRu: string;       // план, не рекомендация; решение за владельцем
}
```

- `GET /api/portfolio/rebalance-plan` — только чтение, без записи в БД.
- `POST /api/portfolio/rebalance/confirm` — принимает `planId`/подписанный список
  ордеров, проверяет, что политика не менялась с момента плана, и в одной транзакции
  пишет `portfolio_transactions` + обновляет `portfolio_lots` (partial sell/close/buy).
- Идемпотентность переживает рестарт: таблица
  `rebalance_confirmations(plan_id TEXT PRIMARY KEY, policy_version_id INTEGER NOT NULL,
  confirmed_at TEXT NOT NULL)`. В одной транзакции проверяются: `policyVersionId ===
  activePolicy.id` (иначе 409), отсутствие `plan_id` (иначе 409), `sell.quantity ≤
  lot.quantity` (иначе 400).

---

## 5. Roll-Engine и события (3b)

`GET /api/portfolio/events` — приоритизированная очередь:

| Событие | Источник | Порог |
|---|---|---|
| Погашение | `portfolio_lots.maturity_date` | 90 / 30 / 7 дней |
| Оферта | `offer_date` | 60 / 14 дней |
| Roll-down | текущая дюрация по ISS vs `D_target` | ниже `D_target − 0.5` или выше `D_max` |
| ЛДВ | `buy_date` | за 30 дней до 3-летия |
| КС ЦБ | `observations`; если пуст/stale — текущая `cachedKeyRate` | `|КС − activePolicy.anchor_key_rate| ≥ 2 п.п.` |
| Свежесть | `asOf` источников | старше 5 торговых дней |

- Источники `D_target`/`D_max` для Roll-down: `activePolicy.profile_json`
  (`maxDurationYears`) и `d_stop`/`d_buffer` версии политики.
- События только информируют и предлагают действие (открыть «Лестницу», показать план);
  ничего не исполняют.
- UI: блок в «Портфеле»; ссылки ведут в «Облигации»/«Лестницу» с предзаполнением.

---

## 6. P2 из ревью Итерации 2 (забрать в 3a)

- `portfolio-handoff.ts`: выбор `assetClass` в UI перед отправкой (по умолчанию
  `SU26*` → ОФЗ, иначе корпораты) — замещающие и прочие серии больше не уезжают молча
  в корпораты.
- `useAdvisorGates.approveCurrentPolicy`: флаг `approving` + disabled кнопки.
- «Портфель»: автозагрузка при активации вкладки (событие `tab:changed` или
  `IntersectionObserver`, без постоянного polling).
- `BondCalculator.vue` 291 строка — при любой правке сначала вынести хендофф/форму.

---

## 7. Тесты и DoD

- [ ] `valuation`: цена из ISS, fallback `cost_basis`, валютная конвертация, stale.
- [ ] ADV: среднее за 60 дней, `<20` дней → stale/UNVERIFIED; лимит страниц.
- [ ] G8: PASS/FAIL/UNVERIFIED по правилам §3.2; вклады исключены.
- [ ] Rebalance: триггер дрейфа и календаря; воронка A→B→C; LDV_AT_RISK; `feasible:false`
      с причинами; план не пишет в БД; confirm идемпотентен (409 на повтор).
- [ ] Events: 90/30/7 и 60/14, roll-down, ЛДВ, КС, stale.
- [ ] G8 больше не «вечный UNVERIFIED» — есть реальные статусы; агрегат G1–G8 сохраняет
      правило «FAIL доминирует».
- [ ] `npm test` (все прежние + новые), `typecheck` ×2, `build`, файлы < 300, функции < 80,
      `as any`/`@ts-ignore` = 0.
- [ ] Браузерный смоук: переоценка видна, дрейф по рынку; план строится и **не**
      исполняется без подтверждения; подтверждение пишет сделки; reload сохраняет.
- [ ] TD-реестр: закрыть/завести записи; G8-статусы отражены в панели гейтов.

## ⚠️ Риски

- **ISS не отдаёт цену вне сессии** — `PREVPRICE/PREVDATE` — валидная цена закрытия,
  `stale: false`; stale только при отставании `asOf` > 5 торговых дней.
- **Валютные лоты**: без конвертации дрейф замещающих искажён в разы — конвертация
  обязательна, курс фиксируется в ответе.
- **ADV на тонких выпусках**: 60-дневное среднее может быть нулевым; такие лоты → FAIL
  G8, но не запрет владения.
- **План ≠ исполнение**: confirm меняет лоты; ошибка в ордере необратима без ручной
  правки — обязательна проверка «политика не менялась» и idempotency key.
- **Налоги в плане оценочные** (TD-17): не налоговая консультация, помечать в UI.

## Что не входит

- Автоторговля, автоизменение политики, автосброс HWM.
- Дневной NAV/HWM и триггеры просадки — Итерация 4.
- Подбор новых выпусков вместо погашенных — вручную в «Лестнице».
