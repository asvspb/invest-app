# Промпт для Gemini: Architect & TechLead (удалённо) — облигации v2: MOEX ISS + налог по годам

> **Как пользоваться:** скопируй всё ниже горизонтальной линии и отправь Gemini одним
> сообщением. Ответ целиком передаётся кодеру (ZCode) как ТЗ.
> База: `master` = `bd7b41d` (v1 облигационного калькулятора уже в репозитории).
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

Спроектировать **v2 калькулятора облигаций** с двумя новыми возможностями:

1. **Автозагрузка бумаги из MOEX ISS** по ISIN или коду бумаги: название, номинал,
   график купонов, текущая цена и НКД — с ручной правкой любого поля.
2. **Налоговая модель с разбивкой по календарным годам**: купоны, курсовая разница,
   НКД и комиссии распределяются по годам; НДФЛ 13/15 % считается **за каждый год
   отдельно** (а не одним проходом за весь срок, как в v1). Нужна таблица «год → база →
   налог» и сверка с v1 на однолетнем сценарии.

Это развитие уже существующего калькулятора, а не новый экран. Каркас, вкладка,
модалка и стили v1 переиспользуются.

---

## ЧТО УЖЕ ЕСТЬ (v1, коммит `bd7b41d`)

### Файлы

| Файл | Строк | Роль |
|---|---|---|
| `src/shared/bonds.ts` | 206 | `BondParams`, `BondEvent`, `BondResult`, `calculateBond` |
| `src/shared/__tests__/bonds.test.ts` | 172 | 14 тестов, все зелёные |
| `src/app/components/useBondCalculator.ts` | 195 | состояние формы, валидация, модалка |
| `src/app/components/BondCalculator.vue` | 210 | SFC: форма, результат, таблица детализации |
| `index.html` | — | вкладка `data-tab="bonds"`, корень `#bonds-root` |
| `src/app/mount.ts`, `src/main.ts` | — | `mountBondsCalculator()` |
| `docs/tech-debt.md` | — | TD-14 (календарь купонов), TD-15 (единая база), TD-16 (простая доходность) |

Всего тестов в проекте сейчас **97**.

### Контракт v1 (важно сохранить совместимость или явно мигрировать)

```ts
export type CouponFrequency = 1 | 2 | 4 | 12;

export interface BondParams {
  quantity: number;            // шт., целое ≥ 1
  faceValue: number;           // ₽ на 1 бумагу
  buyPricePercent: number;     // % от номинала
  sellPricePercent: number;    // % от номинала
  couponRate: number;          // % годовых (0 = дисконтная)
  couponsPerYear: CouponFrequency;
  holdingMonths: number;       // мес., целое ≥ 1
  buyNkd: number;              // ₽ на 1 бумагу
  sellNkd: number;             // ₽ на 1 бумагу
  brokerCommissionPercent: number;
  noTax: boolean;
  showDetails: boolean;
}

export interface BondEvent {
  index: number;
  type: "coupon" | "sell" | "tax";   // tax — отклонение от исходного ТЗ v1
  label: string;
  month: number;
  amount: number;
  cumulativeCashflow: number;
}

export interface BondResult {
  totalInvested: number; totalCoupons: number; couponCount: number;
  singleCouponTotal: number; priceDiff: number; nkdDiff: number;
  buyCommission: number; sellCommission: number; totalCommission: number;
  profitBeforeTax: number; taxableBase: number; taxAmount: number;
  netProfit: number; finalAmount: number;
  periodYieldPercent: number; annualYieldPercent: number;
  events: BondEvent[];
}

export function calculateBond(params: BondParams): BondResult;
```

Формулы v1 (проверены тестами): `profitBeforeTax = coupons + priceDiff + nkdDiff − commissions`;
налог = `applyProgressiveTax(max(0, profitBeforeTax))` **одним проходом за весь срок**;
`finalAmount = totalInvested + netProfit`.

`applyProgressiveTax(base)` из `src/shared/tax.ts`: 13 % до 2 400 000 ₽, 15 % выше.
`calculateTax(...)` — депозитная формула (1 млн × ключевая ставка), **для облигаций не использовать**.

### Известные упрощения v1, которые v2 должен закрыть или переосмыслить

- **TD-14:** число купонов = `floor(months × freq / 12)`, без календаря выплат.
- **TD-15:** одна налоговая база за весь срок, без разбивки по годам.
- **TD-16:** простая годовая доходность, без XIRR (можно оставить в v2 — реши явно).

---

## ПРОВЕРЕННЫЕ ФАКТЫ MOEX ISS (живые запросы 02.12.2026)

### Общее

- Доступ **только по HTTP**: `http://iss.moex.com/...`. HTTPS из этой сети обрывается
  на TLS (подтверждено в `server/moex.ts` и `docs/data-sources.md`). Не предлагай HTTPS.
- Ключ/авторизация не нужны. Формат — JSON. `iss.meta=off` убирает метаданные,
  `iss.only=...` — лишние секции.
- Числа приходят числами, даты — строками `YYYY-MM-DD`, возможны `null`.
- Цены облигаций на ISS — **в процентах от номинала** (ОФЗ 26238 торгуется около 50.8).

### 1. Поиск бумаги

```
GET http://iss.moex.com/iss/securities.json?q=<ISIN|SECID|название>&iss.meta=off&is_trading=1
```

Секция `securities`, колонки (lowercase):
`secid, shortname, regnumber, name, isin, is_traded, emitent_id, emitent_title,
emitent_inn, emitent_okpo, type, group, primary_boardid, marketprice_boardid`.

Пример: `q=RU000A1038V6` → `["SU26238RMFS4","ОФЗ 26238","26238RMFS",
"ОФЗ-ПД 26238 15/05/2041","RU000A1038V6",1,...,"ofz_bond","stock_bonds","TQOB","TQOB"]`.

**Ловушка:** параметр `group=stock_bonds` в запросе **не фильтрует** — поиск по слову
«Самолет» вернул и индекс, и акцию, и облигацию. Фильтровать ответ на сервере по
`group === "stock_bonds"` (или `type` ∈ `ofz_bond` / `exchange_bond`), иначе в списке
кандидатов окажутся акции.

### 2. Текущие параметры и котировка

```
GET http://iss.moex.com/iss/engines/stock/markets/bonds/securities/<SECID>.json
    ?iss.meta=off&iss.only=securities,marketdata
```

Секция `securities` (проверено на `SU26238RMFS4`, ОФЗ 26238):
`SECID, BOARDID, SHORTNAME, SECNAME, ISIN, FACEVALUE, FACEUNIT, MATDATE,
COUPONVALUE, COUPONPERCENT, COUPONPERIOD, NEXTCOUPON, ACCRUEDINT, PREVPRICE,
PREVWAPRICE, YIELDATPREVWAPRICE, LOTSIZE, LISTLEVEL, SECTYPE, BONDTYPE, BONDSUBTYPE,
OFFERDATE, CALLOPTIONDATE, PUTOPTIONDATE, BUYBACKDATE, ISSUESIZE, ...`.

Фактические значения ОФЗ 26238: `FACEVALUE=1000`, `ACCRUEDINT=0.19`,
`COUPONVALUE=35.4`, `COUPONPERCENT=7.1`, `COUPONPERIOD=182`,
`NEXTCOUPON=2027-06-02`, `MATDATE=2041-05-15`.

Секция `marketdata`: `LAST, MARKETPRICE, CLOSEPRICE, WAPRICE, YIELD, DURATION,
UPDATETIME, ...`. У ОФЗ 26238: `LAST=50.835`, `MARKETPRICE=50.733`, `YIELD=16.49`.

`ACCRUEDINT` — **текущий** НКД на 1 бумагу в ₽, не исторический.

Котировку конкретной доски можно взять отдельно:

```
GET http://iss.moex.com/iss/engines/stock/markets/bonds/boards/<BOARDID>/securities/<SECID>.json
    ?iss.meta=off&iss.only=marketdata
```

`BOARDID` брать из `primary_boardid` (ОФЗ — `TQOB`, корпораты — `TQCB`).

### 3. График купонов и амортизации

```
GET http://iss.moex.com/iss/securities/<SECID>/bondization.json
    ?iss.meta=off&iss.only=coupons,amortizations
```

`coupons` — колонки:
`isin, name, issuevalue, coupondate, recorddate, startdate, initialfacevalue,
facevalue, faceunit, value, valueprc, value_rub, secid, primary_boardid`.

- `coupondate` — дата выплаты; `startdate` — начало купонного периода;
- `value_rub` — сумма купона **на 1 бумагу в ₽** (это то, что нужно для расчёта);
- `valueprc` — **годовая** ставка купона в % (ОФЗ 26238: `valueprc=7.1` при выплате
  35.4 ₽ на 1000 ₽ дважды в год), не путать с суммой за период;
- `facevalue` — номинал на момент выплаты (меняется у амортизируемых бумаг).

`amortizations` — колонки:
`isin, name, issuevalue, amortdate, facevalue, initialfacevalue, faceunit,
valueprc, value, value_rub, data_source, secid, primary_boardid`.

У обычной бумаги там одна строка с `data_source="maturity"`; у амортизируемой —
несколько частичных погашений.

### 4. Критическое ограничение, проверенное на живой бумаге

`RU000A107RZ0` («СамолетP13»): `MATDATE=2027-01-24`, но график купонов в bondization
заканчивается **2025-10-01** (20 выплат, 2024-03-10…2025-10-01), при
`COUPONVALUE=17.26`, `COUPONPERCENT=21`, `COUPONPERIOD=30`.

Вывод: **расписание может не покрывать срок до погашения**. Это не ошибка запроса —
так отдаёт ISS (известные купоны на горизонте / оферта / ступенчатый купон). ТЗ обязано
определить поведение: блокировать автозагрузку, экстраполировать по текущему купону
(с явной пометкой «оценка») или просить пользователя ввести недостающие купоны вручную.
Молча достраивать будущие выплаты нельзя.

---

## АРХИТЕКТУРА ПРОЕКТА И ОГРАНИЧЕНИЯ

### Сервер

- `server/http.ts`: `fetchWithTimeout(url)` — 5 с, `AbortController`, `User-Agent`;
  `isRecord(value)`. Переиспользовать, не писать новый fetch.
- `server/moex.ts` — образец: TTL-кеш, stale-fallback, `?refresh=true`, коды 400/502,
  `console.error` с контекстом. Новый роут регистрируется функцией
  `registerBondRoutes(app)` в `server/server.ts` рядом с `registerMoexRoutes(app)`.
- Express 4, dev-only, без аутентификации (TD-13 — отдельная тема, не здесь).
- Новых npm-зависимостей — **нет**.
- Файл < 300 строк, функция < 80.

### Контракты и тесты

- Данные server↔client описываются в `src/shared/types.ts` (AGENTS §6.5).
- Vitest берёт только `src/**/*.test.ts`. Если хочешь тестировать нормализацию ISS,
  вынеси чистые функции в `src/shared/bond-moex.ts` (без `Request`/`Response`) и добавь
  файл в `include` файла `tsconfig.node.json` — прецедент: `src/shared/sector-rules.ts`.
  Иначе нормализация живёт в `server/` и проверяется только `curl` (как `parseIssMarketData`).
- Никаких `as any` / `@ts-ignore`.

### Клиент

- Vue 3 SFC + композаблы; файл < 300, функция < 80.
- `fetch` на клиенте обязан иметь таймаут/`AbortController` (AGENTS §7). Существующие
  `src/cbr.ts` этого не делают — не копируй их как образец; предложи общий helper или
  `AbortSignal.timeout`.
- Гонка запросов: счётчик `requestId` (прецедент — `useCurrencyCalculator.ts`), последний
  ответ побеждает.
- Ошибки — inline-сообщение в `.field-hint`, без `alert()`. Загрузка — состояние кнопки,
  не блокировка всего экрана.
- Переиспользовать CSS-классы v1: `.calculator-container`, `.calc-layout`, `.calc-form`,
  `.calc-result`, `.form-group`, `.form-row`, `.form-check`, `.field-hint`, `.result`,
  `.result-divider`, `.tax-info`, `.deposit-highlight`, `.final-deposit`, `.modal`,
  `.modal-content`, `.close`, `.btn*`, `.button-group`. Новые стили — минимально,
  `<style scoped>`.

### Налоговый хелпер

`applyProgressiveTax(base)` — единственный допустимый способ считать НДФЛ 13/15 %.
Применять **к базе каждого календарного года отдельно**.

---

## ГРАНИЦЫ v2

### Входит

- Поиск по ISIN/SECID, список кандидатов, загрузка параметров бумаги.
- График купонов из ISS, ручная правка/дополнение.
- Даты покупки и продажи/погашения.
- Расчёт по фактическому графику купонов (не по `months × frequency`).
- Налог по календарным годам + таблица в UI.
- Обработка ошибок ISS, пустых/неполных данных, таймаутов.
- Тесты чистых функций + ручные кейсы.

### Не входит

- Портфель из нескольких бумаг, ребалансировка, ИИС/ЛДВ, сальдирование между годами.
- Валютные облигации и переоценка валюты.
- Кредитный риск, рейтинги, дефолты.
- Серверная БД, хранение истории, авторизация.
- XIRR — только если явно решишь и обоснуешь; иначе оставь TD-16 открытым.

---

## ЧТО ТЫ ОБЯЗАН РЕШИТЬ (по каждому пункту — выбор + причина)

1. **Модель времени.** Заменяет ли v2 `holdingMonths` на `buyDate`/`sellDate` полностью,
   или сохраняет ручной режим? Как мигрируют 14 тестов v1 и `BondParams`?
2. **Контракт v2.** Новый `BondParamsV2` / `BondResultV2` или расширение существующих?
   Полные TS-интерфейсы с единицами и комментариями.
3. **Источник купонов.** Только `bondization.coupons`? Что делать, если расписание
   не покрывает `[buyDate, sellDate]`: блок / ручной ввод / экстраполяция с пометкой?
4. **НКД.** Остаётся ручным (v1) или считается из `startdate`/`coupondate`? Если считается —
   какая конвенция дней (actual/actual, 30/360) и как это переживает выходные?
   Помни: ISS даёт только **текущий** `ACCRUEDINT`.
5. **Налог по годам.** Одна совокупная база за год или две (купон / реализация)?
   Как распределяются комиссии и НКД? Что с убытком года — 0 и без переноса?
6. **Сверка с v1.** На однолетнем сценарии сумма годовых налогов должна совпасть с v1;
   на многолетнем — законно отличаться. Опиши, какой кейс это доказывает.
7. **Амортизация.** Поддерживать частичные погашения или блокировать бумагу с внятным
   сообщением? Если поддерживать — как меняется `priceDiff` и денежный поток.
8. **Плавающий/ступенчатый купон.** Ступенчатый с известным графиком — ок; неизвестный
   будущий купон — блок/предупреждение. Дай правило детекции.
9. **Оферта/пут.** Если `OFFERDATE`/`PUTOPTIONDATE` попадает в срок удержания — предупреждать
   или считать погашением по оферте? Не выдумывай исход.
10. **Цена.** `LAST` или `MARKETPRICE` в приоритете? Что считать «текущей» ценой для
    подстановки в форму и как показывать время котировки.
11. **Серверный API.** Один эндпоинт `/api/bonds/:secid` или search + details? Точные
    query/params, коды ошибок, TTL кешей (статика/котировка), stale-fallback.
12. **Нормализация ISS.** Где живёт (server vs `src/shared/bond-moex.ts`), какие поля
    обязательны, что делать с `null`, как отбрасывать не-облигации из поиска.
13. **Клиент.** Где состояние автозагрузки: новый `useBondAutoload.ts` или расширение
    `useBondCalculator.ts`? Не превысить 300 строк.
14. **UI.** Точная структура блока автозагрузки, таблицы налогов по годам, предупреждений;
    какие поля блокируются после загрузки, какие остаются ручными.
15. **TD-14/15/16.** Что закрывается в v2, что остаётся; обнови формулировки.

---

## ТРЕБОВАНИЯ К НАЛОГОВОЙ МОДЕЛИ (ключевое)

Модель должна быть **чистой функцией**, детерминированной, без `Date.now()` внутри
(даты приходят параметрами).

Обязательный результат по годам:

```ts
export interface BondYearTax {
  year: number;              // календарный год
  couponIncome: number;      // купоны, выплаченные в этом году, ₽
  priceResult: number;       // курсовая разница, отнесённая к году продажи, ₽
  nkdResult: number;         // сальдо НКД, отнесённое к году продажи, ₽
  commissions: number;       // комиссии, отнесённые к году, ₽
  taxableBase: number;       // max(0, ...) по выбранной модели
  taxAmount: number;         // applyProgressiveTax(base) за этот год
}
```

Правила, которые нужно зафиксировать в ТЗ:

- купон относится к году `coupondate`; включать только выплаты в интервале
  `buyDate < coupondate ≤ sellDate` (или иной интервал — обоснуй, учитывая record date);
- курсовая разница, НКД и комиссии относятся к году продажи/погашения;
- налог каждого года считается отдельно `applyProgressiveTax`;
- итоговый налог = сумма по годам; `netProfit = profitBeforeTax − Σ taxAmount`;
- убыток года → база 0, налог 0, **без переноса на следующий год** (если решишь иначе —
  это уже другая модель, обоснуй);
- НДФЛ — **оценочная модель, не налоговая консультация**; фактический агент удерживает
  налог с купонов при выплате и с реализации отдельно. Это должно быть в UI и в рисках.

---

## ФОРМАТ ОТВЕТА (строго)

Один markdown-документ, начиная с `# ТЗ — калькулятор облигаций v2`. Без преамбул и вопросов.

1. **🏗 Blast Radius** — таблица файл → создать/изменить → что именно.
2. **🧮 Финансовая и налоговая модель** — формулы, распределение по годам, границы
   применимости, отличия от v1.
3. **📋 Детальное ТЗ по файлам** — TS-интерфейсы, псевдокод, импорты, точки интеграции
   (`server/server.ts`, `tsconfig.node.json`, `index.html` не трогать без нужды).
4. **🌐 MOEX ISS** — точные URL, поля, нормализация, кеш, ошибки, что делать с неполным
   расписанием/амортизацией/флоатером.
5. **🖥 UI** — структура формы, автозагрузка, таблица налогов по годам, состояния
   загрузки/ошибки/предупреждения.
6. **🧪 Проверочные кейсы** — ≥10, с числами: однолетний (сверка с v1), двухлетний,
   переход через 2,4 млн в одном году, убыточный год, неполное расписание, амортизация,
   нулевой купон. Для двух кейсов — полная выкладка.
7. **🛡 Граничные случаи** — ISS недоступен/таймаут/пустой ответ/`null`, не-облигация
   в поиске, несколько кандидатов, дата продажи раньше покупки, пустые даты, очень
   длинный срок, 29 февраля, смена года между покупкой и первой выплатой.
8. **✅ DoD** — из `AGENTS.md` §9, адаптированный: `typecheck`, `typecheck:node`,
   `npm test` (было 97), `npm run build`, `curl` новых эндпоинтов, dev-smoke с реальным
   ISIN (`RU000A1038V6`), лимиты 300/80, `grep as any`, записи `shortcut:`.
9. **⚠️ Риски и допущения** — включая юридическую оговорку по НДФЛ и ограничения ISS.
10. **🔁 Handoff** — упорядоченные шаги и commit message.

---

## КРИТЕРИИ ОТКЛОНЕНИЯ ТЗ

- готовый продакшен-код вместо псевдокода;
- HTTPS к ISS, новая зависимость, серверный эндпоинт без обоснования;
- молчаливая экстраполяция будущих купонов;
- налог считается одним проходом за весь срок (это v1, а не v2);
- `calculateTax` (депозитная формула) для купонов;
- отсутствие распределения по годам или отсутствие сверки с v1;
- игнорирование того, что расписание ISS может кончаться раньше погашения;
- поиск без фильтра `group === "stock_bonds"` (в кандидатах окажутся акции);
- клиентский `fetch` без таймаута/`AbortController`;
- превышение 300/80 без декомпозиции.

---

**Начни ответ с `# ТЗ — калькулятор облигаций v2` и сразу переходи к разделу 1.**
