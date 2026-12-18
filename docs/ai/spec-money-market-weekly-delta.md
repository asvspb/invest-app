# ТЗ: перенос блока «Денежный рынок» ниже светофора + недельная динамика implied-ставки

- **Статус:** **УТВЕРЖДЕНО ВЛАДЕЛЬЦЕМ (2026-12-18):** В1 = `1б` (относительный % за неделю), В2 = `2б` (сводка только по 1 году в подзаголовке), В3 = `3а` (7 календарных дней, кап 21). Готово к передаче кодеру.
- **Дата:** 2026-12-18
- **База:** локальный `HEAD 93747b1` = `origin/master` (139 файлов / 1288 тестов, все гейты зелёные)
- **Роль-автор:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Ограничения:** `0` новых npm-зависимостей, `0` миграций SQLite, `0` новых внешних HTTP-запросов/провайдеров, все файлы `< 300` строк, все функции `< 80` строк, `0` `as any` / `@ts-ignore` / `v-html` / `alert()` / тихих `.catch` / hex-хардкода / `onXxx`-пропсов
- **Разбиение:** 2 атомарных поимённых коммита — **Коммит A** (чистое ядро `src/shared/implied-money-rate.ts` + `server/money-market.ts` + TDD-тесты shared и server) и **Коммит B** (перестановка секции + колонка/сводка динамики в `MarketDashboard.vue` + синхронизация типа в `useMarketSnapshot.ts` + `pnpm docs:sync`)

---

## 0. Шаг 0 (разведка и инвентаризация фактов)

### 0.1. Проверенные факты (контейнер архитектора vs локальный `HEAD 93747b1`)

> **Примечание о среде:** контейнер AI Studio находится на срезе `9501120` без `.git`, `src/shared/implied-money-rate.ts`, `server/money-market.ts` и `pnpm docs:sync`. Ниже чётко разведены факты, проверенные архитектором в исходниках контейнера, и факты локального `HEAD 93747b1` (обязательно перепроверяются Кодером в §0.2 до первой правки).

**Проверено напрямую в файлах контейнера:**
1. **`src/styles/data-workspace.css` (`180` стр.) и `src/styles/components.css`:**
   - Существующие токены и классы уже покрывают всю задачу (`0` строк нового CSS, `0` hex-хардкода):
     - `.data-section`, `.data-section-head`, `.data-section-sub` (`:15–30`)
     - `.data-table`, `th.num` / `td.num` с `text-align: right; font-variant-numeric: tabular-nums` (`:33–51`)
     - `.num-pos { color: var(--color-success); }` и `.num-neg { color: var(--color-danger); }` (`:58–59`) — с явным правилом в комментарии: *«никогда только цвет — знак текстом обязателен»*
     - `.table-scroll` (`src/styles/components.css:61`) — горизонтальный скролл таблиц на узких экранах (`390px`)
2. **`src/shared/format.ts` (`58` стр.):**
   - `formatDecimal(num)` возвращает `num.toFixed(2)` с точкой (разделитель тысяч — пробел), сохраняя знак `-` для отрицательных чисел.
   - **Найденная ловушка в `MarketDashboard.vue:23`:** существующий `deviationText` делает `(pct < 0 ? "−" : "") + formatDecimal(pct)`, что для отрицательных чисел даёт двойной минус (`"−-1.23"`). **Запрещено** копировать этот паттерн для новой динамики — форматировать строго `Math.abs(rounded)` через чистую тестируемую функцию в `src/shared/implied-money-rate.ts` (исправление старого `deviationText` вне скоупа, `AGENTS.md §6.7`).
3. **`src/app/components/MarketDashboard.vue` и `useMarketSnapshot.ts` (структура вкладки «Рынок»):**
   - `<div class="data-workspace">` → `.data-header` → `.market-top-grid` → дочерние секции (`.data-section` и `<SectorTrafficLight />`).
   - Вкладка независима по группам загрузки: сбой одного источника не обнуляет остальные.

**Факты локального `HEAD 93747b1` (по сводке, верифицировать в §0.2):**
1. **`src/app/components/MarketDashboard.vue` (`174` стр.):** порядок секций — `.market-top-grid` → `<section class="data-section">` («Денежный рынок: implied-ставка из КБД», 4 колонки: `Горизонт | ОФЗ (КБД) | Премия за срок | Implied ставка`) → `<SectorTrafficLight />`.
2. **`src/app/components/useMarketSnapshot.ts` (`222` стр.):** `loadMoneyMarket` → `GET /api/money-market/implied`, контракт `MoneyMarketPayload { asOf, items: ImpliedMoneyRateRow[] }`.
3. **`src/shared/implied-money-rate.ts` (`55` стр.):** `IMPLIED_TENORS = [1, 2, 3, 5, 10]`, `TERM_PREMIUM_PP`, `computeImpliedMoneyRates(ytmByTenor)`, строка `{ tenorYears, ytmPercent, premiumPp, impliedPercent }`, округление до `0.01` п.п.
4. **`server/money-market.ts` (`48` стр.):** `readMoneyMarket` вызывает `readDailyCandles(db, ticker)` для `RU01Y`, `RU02Y`, `RU03Y`, `RU05Y`, `RU10Y` и сейчас берёт **только последнюю** свечу.
5. **История в `chart_candles_daily`:** уже хранит `~1520` дневных точек по каждому из 5 тикеров (`2020-12-03 … 2026-12-17`; например, `RU01Y`: `2026-12-17 = 14.42`, `2026-12-11 = 14.59`). Новых таблиц, миграций и внешних запросов не требуется.
6. **Тесты:** существует `src/shared/__tests__/implied-money-rate.test.ts`; авто-блоки `AGENTS.md` / `docs/project-state.md` обновляются через `pnpm docs:sync`.

### 0.2. Обязательный Шаг 0 кодера на локальном `HEAD 93747b1` (до первой правки)

```bash
git status -sb && git log -5 --oneline
wc -l src/app/components/MarketDashboard.vue \
      src/app/components/useMarketSnapshot.ts \
      src/shared/implied-money-rate.ts \
      server/money-market.ts \
      src/shared/__tests__/implied-money-rate.test.ts
ls -la server/__tests__/ | grep -i money || true
grep -rn "money-market\|ImpliedMoneyRate\|MoneyMarketPayload\|readMoneyMarket" src/ server/
Обязательно сверить и зафиксировать в отчёте сдачи:
Точные поля возврата readDailyCandles(db, ticker) (название поля даты — date или trade_date, поля значения — close, гарантирован ли порядок ORDER BY date ASC).
Точную сигнатуру и валидацию в server/money-market.ts (как выбирается общий asOf, как обрабатываются невалидные/пустые свечи, как подключён роут GET /api/money-market/implied в server/server.ts).
Формат чисел в текущей таблице «Денежный рынок» в MarketDashboard.vue (точка или запятая в десятичной части, пробел перед %), чтобы новая колонка совпадала по стилю 1:1.
Git-гигиена: никогда не использовать git add -A / git add . — стейджить только свои файлы поимённо.
1. Открытые вопросы владельцу (В1–В3) — закрыть до старта кодинга
#	Вопрос	Варианты	Рекомендация архитектора
В1	Единица недельной динамики implied-ставки?	(1а) Δ в п.п. (implied_сейчас − implied_неделю_назад, напр. −0,17 п.п.).
(1б) Относительный % ((сейчас / неделю_назад − 1) × 100, напр. −1,17 %).
(1в) Оба (в ячейке п.п. и относительный %, напр. −0,17 п.п. (−1,17 %), или п.п. в ячейке + % в title-подсказке).	(1а) Δ в п.п. — отраслевой стандарт для процентных ставок (ставка уже в % годовых, падение с 14.59% до 14.42% читается однозначно как −0,17 п.п., а не как относительные −1,17%). При этом сервер возвращает оба поля (deltaWeekPp и deltaWeekPct), так что переключение на (1б) или (1в) — косметика UI без переделки API.
В2	По каким горизонтам показывать динамику?	(2а) Колонка «Δ за неделю» по каждой строке таблицы (1 / 2 / 3 / 5 / 10 лет).
(2б) Сводка только по короткому концу (1 год) в подзаголовке секции рядом с датой asOf (таблица остаётся из 4 колонок).
(2в) Оба (колонка по всем 5 строкам + краткий маркер 1 г. в подзаголовке).	(2а) Колонка по всем 5 строкам — сразу видна динамика всей кривой (1–10 лет: параллельный сдвиг vs изменение наклона), не добавляет вертикальной высоты и безопасно скроллится через .table-scroll на 390px.
В3	Правило выбора опорной даты «неделю назад»?	(3а) 7 календарных дней назад: последняя доступная свеча с date <= currDate − 7 календарных дней (и защитным порогом давности lagDays <= 21, чтобы пережить новогодние каникулы 10–11 дн., но не считать «недельной» дельту за 2 месяца).
(3б) 5 торговых дней назад: элемент candles[last - 5] строго по индексу торговых дней.	(3а) 7 календарных дней (<= currDate − 7d, cap 21d) — на обычной неделе совпадает с 5 торговыми днями (Чт → прошлый Чт), не разъезжается между сроками при пропуске отдельной даты, прозрачно переживает праздники РФ и показывает фактическую дату сравнения в title (10.12 → 17.12).
**Ответы владельца (2026-12-18, зафиксированы):**
- **В1 = (1б):** в UI показывается относительный % за неделю `(implied_сейчас / implied_неделю_назад − 1) × 100`; API возвращает оба поля `deltaWeekPp` и `deltaWeekPct`.
- **В2 = (2б):** таблица остаётся из 4 колонок; сводка только по короткому концу (1 год) в `.data-section-sub` рядом с датой `asOf`.
- **В3 = (3а):** база — последняя свеча с `date <= currDate − 7 кал. дней`, с порогом давности `lagDays <= 21`.

2. Архитектурный разбор & Blast Radius
2.1. Ключевые проектные решения
Перестановка блока — строго template MarketDashboard.vue:
Секция <section class="data-section"> («Денежный рынок: implied-ставка из КБД») переносится ниже <SectorTrafficLight />.
Итоговый порядок на вкладке «Рынок»:
.data-header («Рынок и светофор» + кнопка «Обновить»)
.market-top-grid («Ключевая ставка ЦБ» | «Валюты» | «Драгметаллы»)
<SectorTrafficLight /> («Светофор секторов»)
<section class="data-section"> («Денежный рынок: implied-ставка из КБД»)
Загрузка loadMoneyMarket, AbortController, таймауты и <SectorTrafficLight /> не затрагиваются.
Расчёт недельной динамики — чистое ядро + 0 новых запросов к БД:
server/money-market.ts уже вызывает readDailyCandles(db, ticker) для всех 5 тикеров RU01Y..RU10Y. Вместо взятия только .at(-1) сервер передаёт историю (или пару (currPoint, prevPoint), выбранную чистым хелпером) в src/shared/implied-money-rate.ts.
Дельта считается строго по implied-ставке с применением той же премии TERM_PREMIUM_PP[tenor] к обеим датам (через единый computeImpliedMoneyRates, без дублирования формулы премии).
Арифметическая согласованность: deltaWeekPp считается от уже округлённых impliedPercent текущей и базовой дат (round2(curr.impliedPercent - prev.impliedPercent)), чтобы видимая в таблице разность всегда сходилась до 0.01 п.п. без ±0.01 артефакта.
Аддитивный обратно-совместимый контракт GET /api/money-market/implied: все существующие поля (asOf, tenorYears, ytmPercent, premiumPp, impliedPercent) остаются без изменений; новые поля добавляются поверх (prevAsOf, prevDate, prevImpliedPercent, deltaWeekPp, deltaWeekPct).
Единые типы контракта (ImpliedMoneyRateRow, MoneyMarketPayload) живут в src/shared/implied-money-rate.ts (SSOT между server/money-market.ts и useMarketSnapshot.ts, AGENTS.md §6.5).
Обработка пропусков, выходных и null:
При отсутствии базовой свечи (история < 7 дн., разрыв > 21 дн., пустая серия или prevImpliedPercent <= 0 для относительного %) поле дельты = null (никогда не 0!).
В UI null отображается строго как — без цветных классов и с пояснением в title.
Нулевая / микро-дельта (|rounded| === 0, включая -0.001) нормализуется к 0 (формат 0,00 п.п. / 0,00 % без −0,00 и без num-pos/num-neg).
Вся логика выбора базовой точки и форматирования дельты выносится в .ts (src/shared/implied-money-rate.ts) — защита от слепого пятна TS 7 внутри .vue (vue-shim.d.ts).
2.2. Blast Radius и бюджеты строк (< 300 файл, < 80 функция)
Коммит	Файл	Было (93747b1)	Цель	Изменение
A	src/shared/implied-money-rate.ts	55	< 160	Константы WEEK_LOOKBACK_DAYS = 7, MAX_WEEK_LAG_DAYS = 21; типы DailyYieldPoint, расширенный ImpliedMoneyRateRow, MoneyMarketPayload; чистые функции pickWeekBasePoint, computeImpliedMoneyRatesWithDelta, formatImpliedWeekDelta
A	src/shared/__tests__/implied-money-rate.test.ts	сущ.	+90..120 (итого < 220)	TDD-тесты на выбор опорной даты, праздники, лаг > 21д, расчёт deltaWeekPp / deltaWeekPct, prev <= 0, −0,00, форматирование; существующие тесты не ломать
A	server/money-market.ts	48	< 110	В readMoneyMarket(db) из уже прочитанных readDailyCandles(db, ticker) извлекать последнюю и опорную («неделю назад») точки, вызывать computeImpliedMoneyRatesWithDelta, возвращать аддитивные поля (prevAsOf, prevDate, prevImpliedPercent, deltaWeekPp, deltaWeekPct)
A	server/__tests__/money-market.test.ts	новый (сверить в Шаге 0)	< 130	Тесты readMoneyMarket на in-memory SQLite (chart_candles_daily): полный набор 5 сроков, выходной/праздничный сдвиг, частичный пропуск по 1 сроку → null только там, пустая таблица, провал давности > 21д
B	src/app/components/useMarketSnapshot.ts	222	~222	Переиспользовать/синхронизировать MoneyMarketPayload из @shared/implied-money-rate; логика loadMoneyMarket не меняется
B	src/app/components/MarketDashboard.vue	174	< 205	1) Перенести <section class="data-section"> «Денежный рынок» строго ниже <SectorTrafficLight />; 2) Вывести недельную динамику implied-ставки (согласно В1–В2) с num-pos/num-neg, title, единицей в заголовке
B	AGENTS.md, docs/project-state.md	авто	pnpm docs:sync	Актуализация счётчиков тест-файлов и тестов
Что НЕ трогаем (инварианты и watch-list):
package.json, server/db.ts, src/app/components/SectorTrafficLight.vue, src/styles/*.css (0 правок, кроме опционального утилитарного штриха только если реально потребуется на 390px).
Watch-list (advisor-iis3-compare.ts, useChartDrawings.ts, useChartRender.ts, useBondCalculator.ts, screener-bpif-history.ts).
3. Детальное ТЗ (контракты и псевдокод)
Коммит A — Чистое ядро + серверный GET /api/money-market/implied + TDD-тесты
A1. Контракты и чистые функции в src/shared/implied-money-rate.ts
Константы (вверху модуля, AGENTS.md §6.4):
export const WEEK_LOOKBACK_DAYS = 7; (при В3 = 3а)
export const MAX_WEEK_LAG_DAYS = 21; (переживает новогодние каникулы 10–11 дн.; при В3 = 3б — WEEK_TRADING_DAYS = 5 и всё равно ограничивать календарный лаг <= MAX_WEEK_LAG_DAYS, чтобы не сравнить с прошлогодней дырой)
Контракты (обратно-совместимое расширение):
Ts
export interface DailyYieldPoint {
  readonly date: string;   // YYYY-MM-DD
  readonly ytm: number;    // % годовых
}

export interface ImpliedMoneyRateRow {
  readonly tenorYears: ImpliedTenor;
  readonly ytmPercent: number;
  readonly premiumPp: number;
  readonly impliedPercent: number;
  // Аддитивные поля недельной динамики (null при отсутствии валидной базы):
  readonly prevDate: string | null;
  readonly prevImpliedPercent: number | null;
  readonly deltaWeekPp: number | null;   // round2(impliedPercent - prevImpliedPercent)
  readonly deltaWeekPct: number | null;  // round2((impliedPercent / prevImpliedPercent - 1) * 100), null если prevImpliedPercent <= 0
}

export interface MoneyMarketPayload {
  readonly asOf: string | null;
  readonly prevAsOf: string | null;      // наиболее частая/поздняя prevDate среди строк или null
  readonly items: readonly ImpliedMoneyRateRow[];
}
(Существующая computeImpliedMoneyRates(ytmByTenor) сохраняет прежнюю сигнатуру и поведение — существующие тесты в implied-money-rate.test.ts не ломаются! Новые поля добавляются отдельной чистой функцией computeImpliedMoneyRatesWithDelta или опциональным вторым аргументом prevYtmByTenor, чтобы не сломать ни одного существующего вызова.)
Псевдокод pickWeekBasePoint(points, currentDate) (< 40 строк):
Text
// points: отсортированы по date ASC (если не гарантировано — отфильтровать валидные YYYY-MM-DD + finite ytm и отсортировать)
// Вариант В3 = (3а) — 7 календарных дней (рекомендуемо):
targetDate = shiftIsoDateUtc(currentDate, -WEEK_LOOKBACK_DAYS)
найти последнюю (максимальную по date) точку p с p.date <= targetDate и p.date < currentDate
если такой нет → return null
lagDays = diffIsoDaysUtc(currentDate, p.date)
если lagDays > MAX_WEEK_LAG_DAYS → return null
return p

// Вариант В3 = (3б) — 5 торговых дней (если выберет владелец):
idx = последний индекс с date === currentDate (или points.length - 1)
baseIdx = idx - 5
если baseIdx < 0 → return null
p = points[baseIdx]
если diffIsoDaysUtc(currentDate, p.date) > MAX_WEEK_LAG_DAYS → return null
return p
Важно: арифметику дат shiftIsoDateUtc / diffIsoDaysUtc делать строго через Date.UTC(y, m - 1, d) (без локальной таймзоны и DST-сдвигов!).
Псевдокод computeImpliedMoneyRatesWithDelta(currentByTenor, prevByTenor) (< 50 строк):
Text
currentRows = computeImpliedMoneyRates(currentYtmMap)
prevRows = computeImpliedMoneyRates(prevYtmMap)  // та же TERM_PREMIUM_PP и округление 0.01!
prevMap = Map(prevRows.map(r => [r.tenorYears, r]))

для каждой row из currentRows:
  prevRow = prevMap.get(row.tenorYears)
  prevDate = prevByTenor[row.tenorYears]?.date ?? null
  если !prevRow:
    вернуть { ...row, prevDate: null, prevImpliedPercent: null, deltaWeekPp: null, deltaWeekPct: null }
  deltaWeekPp = normalizeZero(round2(row.impliedPercent - prevRow.impliedPercent))
  deltaWeekPct = prevRow.impliedPercent > 0
    ? normalizeZero(round2((row.impliedPercent / prevRow.impliedPercent - 1) * 100))
    : null
  вернуть { ...row, prevDate, prevImpliedPercent: prevRow.impliedPercent, deltaWeekPp, deltaWeekPct }
где normalizeZero(x) = x === 0 ? 0 : x (гарантирует отсутствие -0).
Псевдокод форматирования formatImpliedWeekDelta(value, unit) (< 25 строк, unit: "pp" | "pct"):
Text
если value === null || !Number.isFinite(value) → return "—"
rounded = normalizeZero(round2(value))
sign = rounded > 0 ? "+" : rounded < 0 ? "−" : ""   // типографский U+2212
num = Math.abs(rounded).toFixed(2)                   // синхронизировать '.' или ',' с текущим форматом таблицы из Шага 0!
suffix = unit === "pp" ? " п.п." : " %"
return `${sign}${num}${suffix}`
И хелпер класса: impliedDeltaClass(value): "num-pos" | "num-neg" | "" (rounded > 0 → "num-pos", rounded < 0 → "num-neg", иначе "").
A2. Сервер server/money-market.ts
В readMoneyMarket(db):
Для каждого тенора из IMPLIED_TENORS прочитать свечи через существующий readDailyCandles(db, ticker) (как сейчас — 0 новых запросов к БД и 0 внешних вызовов).
Отфильтровать валидные точки (date + Number.isFinite(close) + существующее правило валидации YTM из Шага 0).
Взять последнюю свечу curr → записать в currentByTenor[tenor] и обновить asOf (сохраняя текущую логику выбора asOf).
Вызвать pickWeekBasePoint(validPoints, curr.date) → если найдена, записать { date: base.date, ytm: base.close } в prevByTenor[tenor] и обновить prevAsOf (максимальная из найденных prevDate, либо null).
Вызвать computeImpliedMoneyRatesWithDelta(currentByTenor, prevByTenor).
Вернуть { asOf, prevAsOf, items } типа MoneyMarketPayload.
Роут GET /api/money-market/implied сохраняет свой URL, HTTP-коды, обработку ошибок и отсутствие секретов.
Коммит B — UI вкладки «Рынок» + перестановка секции + docs:sync
B1. src/app/components/useMarketSnapshot.ts
Импортировать MoneyMarketPayload / ImpliedMoneyRateRow из @shared/implied-money-rate (если сейчас объявлены локально — заменить дубликат импортом, AGENTS.md §6.5, §6.7).
Логику loadMoneyMarket, refreshAll, AbortController, таймауты и обработку ошибок не менять.
B2. src/app/components/MarketDashboard.vue
Перестановка блока (требование № 1):
Переместить <section class="data-section"> («Денежный рынок: implied-ставка из КБД») целиком ниже <SectorTrafficLight />.
Убедиться, что никаких других изменений в <SectorTrafficLight /> и .market-top-grid не внесено.
Отображение недельной динамики (требование № 2, строго по ответам В1–В2):
Импортировать formatImpliedWeekDelta, impliedDeltaClass из @shared/implied-money-rate.
Завести единый объект подписей MONEY_MARKET_TEXT (AGENTS.md §6.6) или согласовать с существующим стилем файла.
При В2 = (2а) (колонка по всем строкам):
В <thead> добавить 5-ю колонку <th class="num" :title="deltaHeaderTitle"> с явной единицей:
при В1 = (1а): Δ за неделю, п.п. (или За неделю, п.п.)
при В1 = (1б): За неделю, %
при В1 = (1в): За неделю (в ячейке п.п. и относительный %)
В <tbody> добавить <td class="num" :class="impliedDeltaClass(metricValue(row))" :title="deltaRowTitle(row)">:
текст ячейки — formatImpliedWeekDelta(...) ("—" при null, никогда 0 и никогда двойной минус −-);
deltaRowTitle(row): при наличии базы — к ${row.prevDate}: было ${prevImplied}% → стало ${implied}% (+ при В1 = (1а) можно добавить относительный % в tooltip, если не null); при отсутствии базы — Нет данных за прошлую неделю.
При В2 = (2б) (только 1 год):
Таблица остаётся из 4 колонок; в .data-section-sub рядом с asOf вывести компактный маркер 1 г. за неделю: <дельта> с impliedDeltaClass и title.
В подзаголовке секции .data-section-sub сохранить на {{ moneyMarket.data.asOf }} (при наличии prevAsOf можно показать дату сравнения в title или компактно к {{ prevAsOf }}).
Таблица остаётся внутри .table-scroll → адаптивность на 390px без горизонтального переполнения страницы.
B3. Синхронизация авто-документации
Выполнить pnpm docs:sync и проверить pnpm docs:check (exit 0).
4. Граничные случаи & Защита архитектуры
Выходные и длинные праздники РФ (новогодние каникулы 10–11 дн.): при asOf = 2026-01-09 цель asOf − 7d = 2026-01-02 попадает на каникулы → pickWeekBasePoint берёт 2025-12-30 (lagDays = 10 <= 21), в title показана фактическая дата 2025-12-30.
Устаревшая/рваная история (lagDays > 21): pickWeekBasePoint возвращает null, дельта = null, UI показывает —.
Холодная или частично пустая chart_candles_daily: 0 свечей → { asOf: null, prevAsOf: null, items: [] }; если у RU10Y только 3 дня, null только у RU10Y, остальные 4 срока считаются штатно.
Нулевая/отрицательная базовая implied-ставка (prevImpliedPercent <= 0): deltaWeekPp считается, deltaWeekPct === null (защита от Infinity/NaN/инверсии знака).
Околонулевая дельта и -0: -0.001 после round2 → строго 0, формат 0.00 п.п. (без −0.00), класс "".
Двойной минус (−-): исключён по построению (Math.abs(rounded)).
Таймзоны/DST: shiftIsoDateUtc и diffIsoDaysUtc только через Date.UTC.
Слепое пятно TS 7 в .vue (vue-shim.d.ts): вся математика и форматирование в src/shared/implied-money-rate.ts, шаблон проверяется через pnpm build и браузерный смок.
Безопасность (AGENTS.md §7): 0 v-html/innerHTML/alert(), 0 секретов/PII, 0 новых внешних fetch.
5. Проверочные кейсы (TDD + ручной/браузерный смок)
5.1. Юнит-тесты (TDD — сначала тесты, потом код)
src/shared/__tests__/implied-money-rate.test.ts (добавить, старые кейсы не трогать):
Контрольный кейс RU01Y: ytm(2026-12-17) = 14.42, ytm(2026-12-10) = 14.59 → deltaWeekPp = -0.17, deltaWeekPct = round2((impliedNow / impliedPrev - 1) * 100), prevDate = "2026-12-10".
Рост ставки: 14.00 → 14.35 → deltaWeekPp = +0.35, deltaWeekPct = +2.5, formatImpliedWeekDelta(0.35, "pp") = "+0.35 п.п.", impliedDeltaClass(0.35) = "num-pos".
Падение ставки: -0.17 → formatImpliedWeekDelta(-0.17, "pp") = "−0.17 п.п." (один типографский минус, нет −-), impliedDeltaClass(-0.17) = "num-neg".
Нулевое/околонулевое изменение (0, -0.001) → deltaWeekPp = 0 (!Object.is(d, -0)), формат без знака, impliedDeltaClass = "".
Выходной/праздничный сдвиг: currentDate = "2026-01-09", точки ["2025-12-30", "2026-01-09"] (lagDays = 10 <= 21) → выбирается "2025-12-30".
Устаревшая база: currentDate = "2026-12-17", предыдущая "2026-11-20" (lagDays = 27 > 21) → null, формат "—".
Недостаточно истории (1 точка или все точки в окне < 7 дн.) → null, формат "—".
Защита от prevImpliedPercent <= 0: deltaWeekPp посчитана, deltaWeekPct === null.
NaN/Infinity в точках → безопасно отфильтрованы.
server/__tests__/money-market.test.ts (in-memory SQLite):
Полный набор 5 тикеров RU01Y..RU10Y с историей за 14 дней → asOf, prevAsOf, непустые deltaWeekPp и deltaWeekPct у всех 5 строк.
Выходной/праздник на asOf − 7d → корректный откат на предыдущий торговый день (lag <= 21).
Частичный пропуск (у RU10Y только 1 свеча) → null только у RU10Y, остальные 4 срока рассчитаны штатно.
Пустая chart_candles_daily → { asOf: null, prevAsOf: null, items: [] }.
5.2. Ручной и браузерный смок (dark и light, 1440px и 390px)
#	Сценарий	Как проверить	Ожидаемый результат
С1	API smoke	curl -s localhost:7777/api/money-market/implied | jq .	HTTP 200, есть asOf, prevAsOf, у 5 строк impliedPercent, prevDate, prevImpliedPercent, deltaWeekPp, deltaWeekPct
С2	Порядок блоков на «Рынке»	Открыть вкладку «Рынок» (1440px)	Сверху вниз: .market-top-grid → «Светофор секторов» → «Денежный рынок: implied-ставка из КБД»
С3	Таблица и доступность	Проверить таблицу «Денежный рынок»	Знак +/− текстом, классы num-pos/num-neg, единица в заголовке, title с опорной датой и сравнением
С4	Кнопка «Обновить»	Нажать «Обновить» в шапке «Рынка»	Блок «Денежный рынок» перезагружается без ошибок и остаётся ниже светофора
С5	Темы и 390px	Переключить dark ↔ light, проверить ширину 390px	Читаемый контраст без hex-хардкода, скролл внутри .table-scroll без переполнения страницы, 0 ошибок консоли
6. Definition of Done (AGENTS.md §9, полный)

Получены и зафиксированы ответы владельца на В1–В3

Кодер выполнил Шаг 0 на HEAD 93747b1 (приведены wc -l, структура readDailyCandles и формат чисел таблицы)

pnpm typecheck и pnpm typecheck:node — exit 0

pnpm test — все существующие (1288) + новые тесты (implied-money-rate.test.ts и money-market.test.ts) зелёные

pnpm docs:sync + pnpm docs:check — exit 0

pnpm build — dist/ + dist/server/server.js собраны без ошибок

Все новые/изменённые файлы < 300 строк, все функции < 80 строк (watch-list не затронут)

grep -rn "as any\|@ts-ignore" src/ server/ → 0; 0 v-html/innerHTML/alert()/тихих .catch/onXxx-пропсов/hex-хардкода

0 новых npm-зависимостей, 0 миграций SQLite, 0 секретов в ответах /api и логах

Пройдены ручные и браузерные смоки С1–С5 (dark и light, 1440px и 390px, 0 ошибок консоли)

2 атомарных поимённых коммита (без git add -A): Коммит A (ядро + сервер + тесты), Коммит B (UI + перенос блока + docs:sync)

Отчёт исполнителя завершается честным списком пропущенного и оставшихся рисков
7. Риски и допущения этого ТЗ
Рассинхрон контейнера архитектора с HEAD 93747b1: точные имена полей readDailyCandles, текущие константы TERM_PREMIUM_PP и десятичный разделитель (. vs ,) в таблице «Денежный рынок» Кодер обязан сверить в Шаге 0 до правки кода.
Семантика цвета для ставки: принято стандартное правило интерфейса (> 0 → num-pos зелёный, < 0 → num-neg красный, + обязательный текстовый знак +/−), что совпадает с интуицией для вкладчика/денежного рынка («ставка выросла = доходность кэша выше»). Если нужен нейтральный цвет — снимается удалением 1 класса.
Если chart_candles_daily не обновлялась > 21 дня: deltaWeekPp/deltaWeekPct честно вернут null (—), вместо того чтобы выдавать многомесячное изменение за недельное.
