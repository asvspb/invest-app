# Промпт для Gemini: Architect & TechLead (удалённо) — лестница облигаций v1

> **Как пользоваться:** скопируй всё ниже горизонтальной линии и отправь Gemini одним
> сообщением. Ответ целиком передаётся кодеру (ZCode) как ТЗ.
> База: `master` = `cbb20f0` (v2 облигационного калькулятора уже в репозитории).
> Дата снятия фактов: 02.12.2026.

---

## РОЛЬ

Ты — **Principal Architect & TechLead** проекта `invest-app`. Работаешь **удалённо**:
репозитория у тебя нет, факты ниже — проверенные выдержки из кода и живых ответов MOEX ISS.
Продакшен-код **не пишешь**: только псевдокод, TS-сигнатуры, формулы. Результат — атомарное ТЗ.

**Кодер не сможет задать уточняющий вопрос.** Не задавай встречных вопросов: каждую
неоднозначность закрывай явным допущением в разделе «Допущения» и помечай, можно ли
его поменять без переделки архитектуры.

**SSOT — `AGENTS.md`.** Приоритет: `AGENTS.md` → этот промпт → твои предпочтения.

> ⚠️ **Устаревшие документы.** `docs/ai/architect.md` и `docs/ai/coder.md` в §0 всё ещё
> говорят «vanilla HTML/CSS/JS, без TS/Vitest». Это неверно. Фактический стек: Vite 8 +
> TypeScript 7 strict + Vue 3.5, Vitest, Express 4 на TS. Не проектируй под vanilla.

---

## ЗАДАЧА

Спроектировать **v1 конструктора лестницы облигаций** — инструмента, который по капиталу,
числу ступеней и шагу сам подбирает выпуски с погашением около целевых дат и показывает
денежный поток, доходность и НДФЛ по годам.

Это **не** ещё один калькулятор одной бумаги. Уже есть:

- v1 (`src/shared/bonds.ts`) — ручной расчёт одной бумаги по месяцам;
- v2 (`src/shared/bonds-v2.ts`) — одна бумага по датам, реальный график купонов,
  НДФЛ по календарным годам, автозагрузка из MOEX ISS.

Лестница — следующий уровень: **портфель из N бумаг**, выбранных из рынка, с
агрегированным денежным потоком и **одним** НДФЛ-расчётом на календарный год по всем
ступеням (не суммой налогов каждой ступени — это даст неверную прогрессию).

---

## ЧТО УЖЕ ЕСТЬ (v2, коммит `cbb20f0`)

### Файлы и контракты

| Файл | Строк | Роль |
|---|---|---|
| `src/shared/bonds-v2.ts` | 237 | `BondParamsV2`, `BondResultV2`, `BondYearTax`, `calculateBondV2` |
| `src/shared/bond-moex.ts` | 233 | `BondSearchItem`, `BondCouponItem`, `BondIssDetails`, `parseBondSearch`, `parseBondDetails` |
| `src/shared/bond-dates.ts` | 45 | `isIsoDate`, `parseIsoDate`, `toIsoDate`, `addYearsIso`, `parseDecimalInput` |
| `src/shared/bond-schedule.ts` | 49 | `generateCouponSchedule` |
| `server/bonds.ts` | 112 | `/api/bonds/search`, `/api/bonds/:secid`, TTL-кеши, stale |
| `src/app/components/useBondAutoload.ts` | 113 | поиск/загрузка, timeout, `requestId` |
| `src/app/components/useBondCalculator.ts` | 282 | форма v2, даты, купоны |
| `BondCalculator.vue` | 298 | вкладка «Облигации» |
| тесты | — | 121/121 в проекте |

Ключевые типы:

```ts
export interface BondParamsV2 {
  quantity: number; faceValue: number;
  buyPricePercent: number; sellPricePercent: number;
  buyDate: string; sellDate: string;          // YYYY-MM-DD
  coupons: BondCouponItem[];                  // { date, valueRub }
  buyNkd: number; sellNkd: number;
  brokerCommissionPercent: number;
  noTax: boolean; showDetails: boolean;
}

export interface BondYearTax {
  year: number;
  couponIncome: number;
  priceResult: number;
  nkdResult: number;
  commissions: number;
  taxableBase: number;
  taxAmount: number;
}

export interface BondResultV2 {
  holdingDays: number; totalInvested: number; totalCoupons: number;
  couponCount: number; priceDiff: number; nkdDiff: number;
  buyCommission: number; sellCommission: number; totalCommission: number;
  profitBeforeTax: number; taxAmount: number; netProfit: number;
  finalAmount: number; periodYieldPercent: number; annualYieldPercent: number;
  yearTaxes: BondYearTax[]; scheduleComplete: boolean; events: BondEventV2[];
}

export interface BondIssDetails {
  secid: string; isin: string | null; shortName: string; name: string;
  boardId: string | null; faceValue: number;
  pricePercent: number | null;
  priceSource: "LAST" | "MARKETPRICE" | "PREVPRICE" | "PREVWAPRICE" | null;
  quoteTime: string | null; accruedInt: number;
  matDate: string | null; offerDate: string | null;
  coupons: BondCouponItem[];
  hasAmortization: boolean; hasUnknownCoupons: boolean;
  lastCouponDate: string | null;
}
```

`calculateBondV2` **нельзя переиспользовать как есть для ступени**, а затем сложить
`taxAmount` ступеней: прогрессивная шкала применится к каждой ступени отдельно. Для
лестницы нужен портфельный агрегатор: собрать купоны и реализации **по годам** и один раз
применить `applyProgressiveTax` к базе года.

`src/shared/tax.ts`: `applyProgressiveTax(base)` — 13 % до 2 400 000 ₽, 15 % выше.
`calculateTax(...)` — депозитная формула, **не использовать**.

### Сервер и UI — образцы

- `server/http.ts`: `fetchWithTimeout(url)` — 5 с, `AbortController`.
- `server/bonds.ts`: TTL-кеш, stale-fallback, `?refresh=true`, коды 400/404/502,
  `console.error` с контекстом. Новые роуты регистрируются `registerXBondRoutes(app)`
  в `server/server.ts`.
- `src/shared/bond-moex.ts` — образец чистого парсера ISS: `raw → typed`, без fetch,
  тестируется Vitest, включён в `tsconfig.node.json`.
- Вкладка: `<button class="tab-btn" data-tab="x">` + `<section class="tab-panel"
  data-tab="x"><div id="x-root"></div></section>` в `index.html`; `mountX()` в
  `src/app/mount.ts`; вызов в `src/main.ts`; `src/ui/tabs.ts` **не меняется**.
- CSS переиспользовать: `.calculator-container`, `.calc-layout`, `.calc-form`,
  `.calc-result`, `.form-group`, `.form-row`, `.form-check`, `.result`,
  `.result-divider`, `.tax-info`, `.deposit-highlight`, `.final-deposit`, `.field-hint`,
  `.btn*`, `.button-group`, `.modal*`.

### Ограничения (hard)

- файл < 300 строк, функция < 80;
- чистая логика — в `src/shared/*`, без DOM/fetch; UI — Vue SFC/композаблы;
- никаких `as any` / `@ts-ignore`;
- никаких новых npm-зависимостей;
- клиентский `fetch` — только с таймаутом/`AbortController`;
- `alert()` запрещён, ошибки — inline;
- `shortcut:`-маркеры → `docs/tech-debt.md`;
- тесты — только `src/**/*.test.ts` (Vitest).

---

## ПРОВЕРЕННЫЕ ФАКТЫ MOEX ISS (живые запросы 02.12.2026)

### Общее

- Только **HTTP**: `http://iss.moex.com/...`; HTTPS из этой сети обрывается на TLS.
- Без ключа. `iss.meta=off`, `iss.only=securities,marketdata` уменьшают ответ.

### Список бумаг по доске

```
GET http://iss.moex.com/iss/engines/stock/markets/bonds/boards/<BOARD>/securities.json
    ?iss.meta=off&iss.only=securities,marketdata
```

- `BOARD=TQOB` — ОФЗ: **62 строки, ~69 КБ, ~0.5 с**.
- `BOARD=TQCB` — корпораты: **3 033 строки, ~3.1 МБ, ~2 с**.
- Обе секции выровнены по строкам: `securities.data[i]` ↔ `marketdata.data[i]`.

`securities` (47 колонок), ключевые:
`SECID, SHORTNAME, SECNAME, ISIN, MATDATE, FACEVALUE, FACEUNIT, CURRENCYID,
COUPONVALUE, COUPONPERCENT, COUPONPERIOD, NEXTCOUPON, ACCRUEDINT,
LOTSIZE, LOTVALUE, LISTLEVEL, SECTYPE, BONDTYPE, BONDSUBTYPE,
OFFERDATE, PUTOPTIONDATE, CALLOPTIONDATE, BUYBACKDATE, PREVPRICE, PREVWAPRICE`.

`marketdata` (63 колонки), ключевые:
`LAST, MARKETPRICE, CLOSEPRICE, YIELD, YIELDTOOFFER, DURATION, VALTODAY,
VALTODAY_RUR, UPDATETIME, TRADINGSTATUS`.

### Что реально лежит в данных (TQCB, 02.12.2026)

Всего 3 033; `FACEUNIT ∈ {SUR, RUB}` — 2 822.
`BONDTYPE`:
- «Облигация с фиксированным (известным) купоном» — 928;
- «Облигация с плавающим купоном» — 627;
- «Структурная облигация» — 509;
- «Амортизируемая облигация» — 479;
- «Облигация с фиксированным (неизвестным) купоном» — 263;
- «Валютная облигация» — 198.

Строгий фильтр для лестницы (RUB, fixed known, `MATDATE` в будущем, `YIELD > 0`):
- корпораты — **527**; из них `VALTODAY > 100 000` — 363, `> 1 000 000` — 253
  (единица оборота в ответе ISS не подписана, используем как порядковый порог);
  с будущей офертой — 22;
- ОФЗ (TQOB) — **30**; все 30 с `VALTODAY > 1 000 000`, оферт нет.

Распределение корпоратов по году погашения (строгий фильтр, 527): 2026 — 12,
2027 — 154, 2028 — 170, 2029 — 110, 2030 — 27, 2031 — 30, 2032 — 12, 2033 — 2,
2034 — 1, 2035 — 3, 2036 — 2, 2037 — 2, 2041 — 1, 2049 — 1. После 2033 года
выбор резко сужается — это ограничение данных, а не ошибка фильтра.

### Важные ограничения и ловушки

1. **Валютные бумаги в TQCB.** `BYM000001818` и подобные — «Валютная облигация».
   Фильтровать по `FACEUNIT`/`CURRENCYID` и `BONDTYPE`, иначе лестница соберёт валюту.
2. **`YIELD`** — числом в процентах (пример 6.6). Семантика ISS не документирована явно;
   для fixed-known принимаем «доходность к погашению по последней цене», но это нужно
   записать как допущение. `YIELDTOOFFER` — отдельная колонка, не смешивать.
3. **`DURATION`** приходит числом, единица не документирована (у ОФЗ 26238 — 2573).
   Не используй её как «дни» или «годы» без проверки; для лестницы можно не использовать.
4. **`VALTODAY`** — дневной оборот, единица в ответе не подписана; использовать как
   порядковый порог ликвидности, не как точную сумму.
5. **Нет эмитента в списочном ответе.** Концентрация по эмитенту из TQCB не считается
   без дополнительных запросов `description`; в v1 либо откажись от ограничения
   (с `shortcut:`), либо обоснуй batch-запрос.
6. **Амортизация, флоатеры, структурные, линкеры** — исключать из выбора по `BONDTYPE`.
   `OFFERDATE` в периоде — отдельное решение (см. ниже).
7. **График купонов в `bondization` может не покрывать срок до погашения** (проверено
   в v2: `RU000A107RZ0` — купоны до 2025-10-01 при погашении 2027-01-24). Для выбранной
   бумаги это надо проверять и предупреждать; молча достраивать нельзя.
8. **Точные купоны — только из bondization** (`/iss/securities/<SECID>/bondization.json`,
   поля `coupondate`, `value_rub`). В списочном ответе есть только текущий
   `COUPONVALUE`/`COUPONPERCENT`/`COUPONPERIOD`, этого недостаточно для календаря.

---

## ГРАНИЦЫ v1

### Входит

- Вкладка «Лестница» (реши: отдельная вкладка или режим внутри «Облигации»; обоснуй).
- Ввод: капитал, число ступеней, шаг (месяцы/годы), дата старта, фильтр риска
  (только ОФЗ / ОФЗ + корпораты), порог ликвидности, допуск по дате погашения,
  комиссия брокера, `noTax`.
- Автоподбор одной бумаги на ступень из MOEX ISS.
- Таблица ступеней, календарь выплат/погашений по годам, НДФЛ по годам.
- Средневзвешенная доходность к погашению, суммарные купоны, итог на руках.
- Предупреждения: незаполненная ступень, неполный график, оферта, stale, остаток cash.
- Ручная замена бумаги на ступени (если архитектура позволит без resize).

### Не входит

- Хранение портфеля, БД, история, снапшоты.
- Кредитные рейтинги, дефолты, фундаментальный анализ эмитента.
- Валютные, флоатеры, амортизируемые, структурные, линкеры, индексируемые.
- Автоматическая торговля, заявки, брокерские API.
- Реинвестирование купонов в новые ступени (если не решишь иначе с явным `shortcut:`).
- Налоговое сальдирование между годами и перенос убытков.

---

## ЧТО ТЫ ОБЯЗАН РЕШИТЬ (по каждому пункту — выбор + причина)

1. **Место в UI.** Новая вкладка «Лестница» или режим внутри «Облигации»?
   Учти: `BondCalculator.vue` уже 298 строк.
2. **Целевые даты ступеней.** `start + i × step` (месяцы) или календарные годы?
   Как считать последнюю ступень и дату старта (сегодня/произвольная)?
3. **Распределение капитала.** Равные суммы на ступень, равное погашение или
   пропорционально? Округление до целых лотов (`LOTSIZE`, `LOTVALUE`). Куда девать
   остаток — оставлять cash и показывать.
4. **Правило выбора бумаги.** Приоритет: близость `MATDATE` к цели, затем `YIELD`,
   затем ликвидность? Или максимум доходности в окне допуска? Дай точную функцию
   сравнения и разрешение ничьих.
5. **Допуск по дате.** Насколько `MATDATE` может отличаться от целевой даты
   (например, ±3/±6 месяцев)? Что делать, если в окне нет бумаг — пустая ступень
   или расширение окна (и насколько)?
6. **Фильтр риска.** Дефолт: только ОФЗ? Или ОФЗ + корпораты `LISTLEVEL ≤ 2`?
   Как пользователь переключает; какие значения по умолчанию.
7. **Ликвидность.** Порог `VALTODAY` (0 / 100k / 1M) и что делать с бумагами ниже
   порога, если иначе ступень пустая.
8. **Оферта.** Если `OFFERDATE`/`PUTOPTIONDATE` попадает в срок удержания: исключать
   бумагу, считать оферту датой погашения или предупреждать и оставлять? Явно.
9. **Амортизация и флоатеры.** Только исключение по `BONDTYPE` или дополнительная
   проверка `bondization.amortizations`? Молчаливый пропуск недопустим.
10. **Источник купонов.** Для каждой выбранной бумаги тянуть `bondization` (N запросов,
    N ≤ числа ступеней) или строить упрощённо из `COUPONPERCENT`/`COUPONPERIOD`?
    Рекомендуется точный график; обоснуй, если иначе.
11. **Налог лестницы.** Как агрегировать по годам: купоны всех ступеней + реализации
    погашенных в этом году + комиссии; `applyProgressiveTax` **один раз на год**.
    Что с убытком года и с бумагами, которые ещё не погашены.
12. **Доходность лестницы.** Средневзвешенная YTM по вложенному капиталу? Простая
    годовая по денежному потоку? XIRR? Дай формулу и оговорки.
13. **Серверный API.** Один `/api/bonds/ladder?...` (сервер сам подбирает) или
    `/api/bonds/board` (сервер отдаёт кандидатов) + клиент строит лестницу?
    Учти 3.1 МБ TQCB: на клиент отдавать только отфильтрованное.
14. **Нормализация доски.** Новый чистый модуль `src/shared/bond-board.ts`?
    Какие поля обязательны, как фильтровать валюту/флоатеры/амортизацию,
    как считать `YIELD`/`VALTODAY` `null`.
15. **Ручная замена.** Разрешать ли пользователю заменить бумагу на ступени и
    пересчитать; как это укладывается в контракт (id ступени / secid).
16. **TD-17/18.** Лестница наследует единую базу внутри года и coupondate без recorddate;
    подтверди, что это ок, или предложи уточнение.

---

## ТРЕБОВАНИЯ К МОДЕЛИ ЛЕСТНИЦЫ

Чистая функция, детерминированная, без `Date.now()` внутри (даты и «сегодня» — параметры).

Обязательный результат:

```ts
export interface LadderRung {
  index: number;
  targetDate: string;        // YYYY-MM-DD
  bond: BondIssDetails;      // выбранная бумага
  lots: number;              // целых лотов
  quantity: number;          // бумаг = lots × LOTSIZE
  cost: number;              // грязная покупка + комиссия, ₽
  accruedInt: number;        // НКД на весь объём, ₽
  coupons: number;           // купоны за срок, ₽
  redemption: number;        // погашение, ₽
  profitBeforeTax: number;   // по ступени, ₽ (справочно)
  ytmPercent: number;        // доходность к погашению из ISS
  warnings: string[];
}

export interface LadderResult {
  rungs: LadderRung[];
  unfilled: Array<{ targetDate: string; reason: string }>;
  totalInvested: number;
  leftoverCash: number;
  totalCoupons: number;
  totalRedemption: number;
  profitBeforeTax: number;
  yearTaxes: BondYearTax[];   // агрегировано по всем ступеням
  taxAmount: number;
  netProfit: number;
  averageYieldPercent: number;
  warnings: string[];
}
```

Требования к агрегации:

- купон каждой ступени попадает в год `coupondate`;
- погашение ступени (номинал) и курсовая разница — в год `MATDATE` (или даты оферты,
  если так решил);
- комиссия покупки уменьшает результат года погашения (как в v2);
- НКД при покупке входит в стоимость, НКД при продаже/погашении — в доход года;
- база года = `max(0, купоны + реализации + НКД − комиссии)` **по всем ступеням**;
- `applyProgressiveTax(baseYear)` — один раз на год;
- убыток года не переносится; `noTax` обнуляет;
- непогашенные ступени не создают налог, но их купоны уже в годах.

---

## ФОРМАТ ОТВЕТА (строго)

Один markdown-документ, начиная с `# ТЗ — лестница облигаций v1`. Без преамбул и вопросов.

1. **🏗 Blast Radius** — таблица файл → создать/изменить → что именно.
2. **🧮 Модель лестницы** — алгоритм подбора, распределение капитала, лоты, налог
   по годам, доходность, все формулы и упрощения.
3. **📋 Детальное ТЗ по файлам** — TS-интерфейсы, псевдокод, импорты, точки интеграции
   (`index.html`, `mount.ts`, `main.ts`, `server/server.ts`, `tsconfig.node.json`).
4. **🌐 MOEX ISS** — точные URL, поля, фильтры, кеши, ошибки, обработка 3.1 МБ TQCB,
   что делать с неполным расписанием/офертой/амортизацией.
5. **🖥 UI** — ввод, таблица ступеней, календарь по годам, таблица НДФЛ, предупреждения,
   состояния загрузки/пустоты/ошибки.
6. **🧪 Проверочные кейсы** — ≥8 с числами: 3 ступени/1 млн; нехватка бумаг; капитал
   меньше лота; разные годы погашения; оферта; неполный график; `noTax`; пустая ступень.
   Для двух кейсов — полная арифметическая выкладка.
7. **🛡 Граничные случаи** — ISS недоступен/таймаут/пустой список/`null`; нет бумаг в окне;
   `startDate` в прошлом; 29 февраля; отрицательный остаток; дубликаты ISIN;
   бумага с офертой; stale-кеш; 3.1 МБ и память сервера.
8. **✅ DoD** — из `AGENTS.md` §9: `typecheck`, `typecheck:node`, `npm test` (было 121),
   `npm run build`, `curl` новых эндпоинтов, dev-smoke на живых данных, лимиты 300/80,
   `grep as any`, записи `shortcut:`.
9. **⚠️ Риски и допущения** — семантика `YIELD`/`DURATION`/`VALTODAY`, отсутствие эмитента,
   горизонт купонов, юридическая оговорка по НДФЛ.
10. **🔁 Handoff** — упорядоченные шаги и commit message.

---

## КРИТЕРИИ ОТКЛОНЕНИЯ ТЗ

- готовый продакшен-код вместо псевдокода;
- сумма `taxAmount` по ступеням вместо годовой агрегации;
- выдача 3.1 МБ TQCB на клиент без фильтрации;
- выбор валютных/флоатеров/амортизируемых/структурных бумаг;
- молчаливое расширение окна дат или подстановка бумаги «хоть какой-нибудь»;
- отсутствие обработки неполного графика купонов;
- клиентский `fetch` без таймаута;
- новые зависимости, БД, авторизация;
- превышение 300/80 без декомпозиции;
- отсутствие явного решения хотя бы по одному пункту раздела «Что ты обязан решить».

---

**Начни ответ с `# ТЗ — лестница облигаций v1` и сразу переходи к разделу 1.**
