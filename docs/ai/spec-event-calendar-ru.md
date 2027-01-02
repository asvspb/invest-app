# ТЗ-2 — Календарь событий (этап 1, контур РФ)

> **Статус:** ТЗ для кодера (второе в связке; стартует **после** принятия ТЗ-1 `docs/ai/spec-legislative-watch.md`).
> **Коммит-база:** `origin/master` `54e63f5` + принятый ТЗ-1.
> **Контекст и обоснование:** `docs/event-calendar-research.md`, `docs/ai/prompt-event-calendar-ru.md`.
> **Роль и формат:** `docs/ai/architect.md`, эталон `docs/ai/example-spec.md`, SSOT — `AGENTS.md` (при конфликте главнее `AGENTS.md`).

---

## 🏗 1. Архитектурный разбор, Blast Radius & стыковка с ТЗ-1

### Цель и ключевые решения

Нужен структурированный, привязанный к данным пользователя реестр запланированных событий РФ-контура, видимый там, где принимаются решения: **«Рынок»** (основная панель + фильтры), **«График»** (вертикальные метки/линии без сброса масштаба, чтобы отличать дивидендный гэп и решения ЦБ от рыночного движения) и **«Портфель»** (бейджи «событие через N дн.» в строках лотов).

**Архитектурные решения:**
1. **Без 13-й вкладки.** В приложении уже 12 вкладок, `index.html` = `284/300` строк. Календарь встраивается панелью `<EventCalendarPanel />` на вкладку «Рынок» (`MarketDashboard.vue`, `222L`), метками на «График» (`ISeriesPrimitive<Time>`) и бейджами в «Портфель» (`PortfolioPositionsTab.vue`, `141L`).
2. **Нулевая переделка ТЗ-1.** `legislative_watch` — один из источников календаря, а не отдельная копия: сервер на лету читает `legislative_watch` и вызывает чистый `projectLegislationToCalendarItems(row)` из ТЗ-1 (`src/shared/legislation-rules.ts`).
3. **Разделение ответственности с `GET /api/portfolio/events` (`server/portfolio-events.ts`).** Существующий `/api/portfolio/events` остаётся контуром операционных риск-алертов политики (`drawdown`, `stale`, `roll_down`, `key_rate`). Календарь отвечает за **датированное расписание** (ЦБ, купоны/оферты/амортизации/погашения, дивиденды, законы, налоги/ЛДВ, праздники/экспирации MOEX, отчётность/ГОСА) и переиспользует открытые лоты `portfolio_lots` без дублирования.
4. **Приватность (границы доступа).** Публичный календарь (ЦБ, MOEX, законодательство, налоги РФ, дивиденды 23 тикеров watchlist) отдаётся на `GET /api/calendar/events` **без авторизации**. Привязка к позициям владельца (`portfolio_lots`, облигационные потоки лотов, ЛДВ-даты, метаданные `portfolioMatch`) включается **строго** при `canReadPrivateProfile(req) === true` (переиспользуем `server/profile-routes.ts`: `DATA_TOKEN` Bearer, `invest_wsid` cookie или loopback). Переменные `PROFILE_*` и денежные суммы портфеля **никогда** не читаются и не отдаются календарём.
5. **Инварианты «Графика» (§12 `AGENTS.md` и LWC v5).** Слой событий на графике реализуется через `ISeriesPrimitive<Time>` (`chart-calendar-primitive.ts`) + отдельный композабл `useChartCalendar.ts`, подключаемый к `api` (`shallowRef<ChartRenderApi>`): **0 строк в `useChartRender.ts` (295/300L!)**, **без `setData` на живых тиках**, **без сброса зума/масштаба**, без дробных `logicalToCoordinate` (проекция строго через `timeScale.timeToCoordinate(date)` с fallback по `barDates` / `futureAxis`).
6. **Новых npm-зависимостей:** 0.

### Blast Radius и лимиты строк (проверено на `54e63f5`)

| Файл | Сейчас | План | Роль |
|---|---:|---|---|
| `src/shared/calendar-types.ts` | новый | ~130L | Контракты `CalendarEvent`, `CalendarEventType`, `CalendarCategory`, `CalendarQuery`, `CalendarResponse`, `CalendarSourceHealth` |
| `src/shared/calendar-core.ts` | новый | ~210L | Чистое ядро: нормализация, дедуп по `id`, применение ручных оверрайдов (`moved`/`cancelled`), сортировка, фильтры, расчёт `daysUntil` (TZ `Europe/Moscow`), `prevBusinessDay` (T−1 див-отсечка) |
| `src/shared/calendar-binding.ts` | новый | ~150L | Справочник 23 тикеров watchlist ↔ `SectorKey`, привязка событий к тикеру/сектору/лотам/`impact_rules`, фильтр релевантных событий для графика тикера |
| `src/shared/calendar-tax-dates.ts` | новый | ~110L | Чистый генератор налоговых дат РФ (`30.04` 3-НДФЛ, `15.07`, `01.12` ФНС, `31.12` ИИС-3) + квартальные ориентиры пересмотра индексов MOEX (`unconfirmed: true`) + даты 3-летнего ЛДВ по лотам |
| `server/calendar-schema.ts` | новый | ~60L | Идемпотентный DDL `calendar_manual_events` и `calendar_sync_cache` |
| `server/db.ts` | 92L (+3 ТЗ-1) | ~97L | +вызов `applyCalendarSchema(db)` |
| `server/calendar-cbr.ts` | новый | ~160L | Загрузка + чистый HTML-парсер `cbr.ru/dkp/cal_mp/` (заседания КС, опорные, резюме) + чтение факта КС из SQLite/кеша (`shortcut: TD-79`) |
| `server/calendar-iss.ts` | новый | ~220L | HTTP-only MOEX ISS (`http://iss.moex.com/iss`): `bondization` (`coupons,amortizations,offers` с пагинацией), `engines/stock.json` (`dailytable`), `FORTS RFUD` экспирации |
| `server/calendar-dividends.ts` | новый | ~165L | Чистый парсер будущих/прогнозных дивидендов `dohod.ru` (рядом с `chart-dividends.ts`, не ломая бэктест!) + батч-синк watchlist с лимитом concurrency ≤ 3 (`shortcut: TD-80`) |
| `server/calendar-store.ts` | новый | ~195L | CRUD `calendar_manual_events`, чтение/запись `calendar_sync_cache`, SWR-обновление в фоне с `inFlight`-дедупом |
| `server/calendar-service.ts` | новый | ~190L | Сборка ответа: слияние кешей ЦБ + MOEX + дивидендов + `legislative_watch` + налоговых дат + ручных событий + (при `canReadPrivateProfile`) лотов портфеля и облигаций |
| `server/calendarRoutes.ts` | новый | ~175L | `GET /api/calendar/events`, `GET /api/calendar/ticker/:ticker`, `POST /api/calendar/sync`, `POST/PATCH/DELETE /api/calendar/events` |
| `server/server.ts` | 281L (+4 ТЗ-1) | ~289L | +`app.use("/api/calendar", requireWriteAccess)` и `registerCalendarRoutes(app)` (**watch-list, строго ≤ 290L!**) |
| `src/app/components/useEventCalendar.ts` | новый | ~185L | Загрузка `/api/calendar/events`, фильтры (горизонт, категория, тикер, «мой портфель»), мутации ручных событий |
| `src/app/components/EventCalendarPanel.vue` | новый | ~240L | Панель ближайших событий на «Рынке» (список, фильтры, чипы статуса/переноса/неопределённости, кнопка «+ Событие») |
| `src/app/components/CalendarManualDrawer.vue` | новый | ~210L | Дровер ручного ввода (отчётность/ГОСА, консенсус ЦБ, инфляция Росстата, СД, перенос/отмена) |
| `src/app/components/MarketDashboard.vue` | 222L | ~230L | Врезка `<EventCalendarPanel />` |
| `src/app/components/chart-calendar-primitive.ts` | новый | ~195L | `ISeriesPrimitive<Time>`: вертикальные пунктиры + компактные верхние бейджи событий (дивиденд/ЦБ/ФЗ/экспирация) с клиппингом и темой |
| `src/app/components/useChartCalendar.ts` | новый | ~130L | Загрузка `/api/calendar/ticker/:ticker`, attach/detach примитива к `api.value.series` (**0 строк в `useChartRender.ts`!**) |
| `src/app/components/ChartView.vue` | 290L | ~296L | Подключение `useChartCalendar` + проброс тумблера (**watch-list, строго ≤ 296L!**) |
| `src/app/components/PortfolioPositionsTab.vue` | 141L | ~190L | Бейджи «через N дн.» в строках лотов + компактная полоса ближайших 3 событий портфеля |
| `src/app/components/usePortfolioCalendar.ts` | новый | ~95L | Ленивая загрузка ближайших событий портфеля (окно 30 дн.) и индексация по `secid` |
| `src/styles/event-calendar.css` | новый | ~160L | Стили панели, бейджей, дровера (подключается в `src/main.ts`, обе темы, `390px` без overflow) |
| `docs/tech-debt.md` | — | +2 записи | Регистрация `TD-79` (HTML ЦБ `cal_mp`) и `TD-80` (HTML `dohod.ru` для див-календаря) |

**Anti-scope (НЕ трогать):** `useChartRender.ts` (295L), `useChartData.ts` (283L), `useChartDrawings.ts` (299L), `usePortfolio.ts` (283L), `PortfolioView.vue` (272L), `server/bonds.ts` (293L), `server/portfolio-store.ts` (296L), `server/snapshots.ts` (293L), `server/chart-dividends.ts` (логика Total Return бэктеста не меняется!), `index.html` (284L).

---

## 📡 2. Матрица источников (живая проверка 2027-01-02)

Все URL проверены живыми запросами из среды на дату `2027-01-02`. В Node-сервере для MOEX ISS используется строго `http://iss.moex.com/iss` (причина: сертификат MOEX подписан «Russian Trusted Sub CA», отсутствует в стандартном trust store Node — см. `server/bonds.ts:12`).

| Приоритет / Событие | Источник и проверенный URL | Живой результат (2027-01-02) | Формат и извлекаемые поля | Частота / лимиты / TTL кеша | Статус в Этапе 1 и `shortcut:` |
|---|---|---|---|---|---|
| **P1 · Заседания ЦБ (КС) и публикации (Резюме / Комментарий)** | `https://www.cbr.ru/dkp/cal_mp/` | **HTTP 200**, 143 KB, ~790 ms. На 2027 г. — **16 дат** (8 заседаний КС: `12.02`, `19.03`, `30.04`, `11.06`, `30.07`, `10.09`, `22.10`, `17.12` + 8 публикаций резюме); на 2026 г. — 16 дат | HTML `<div class="calendar-main-events">` → `<div class="main-events_day">` (`date`, `title`/`info`, `<div class="icon-important">` = опорное). Время: `13:30` релиз / `15:00` пресс-конф. `Europe/Moscow`. Ставка на момент — из локальной БД `KEYRATE`/кеша | Обновляется 1–2 раза в год (перенос редко). **TTL 24 ч**, SWR + stale-fallback | **Авто** + маркер `shortcut: TD-79` в `docs/tech-debt.md` (HTML-парсинг со строгим guard-маркером) |
| **P1 · Макро-опрос ЦБ (консенсус КС/ИПЦ)** | `https://www.cbr.ru/statistics/ddkp/mo_br/` | **HTTP 200**, 240 KB, ~1005 ms. Календарь публикаций в PDF (`Survey_calendar_2027(rus).pdf`) и архив в `full.xlsx` | PDF/XLSX (без лёгкого JSON) | 8 раз в год | **Ручной ввод** (`type: 'cbr_survey'`, без PDF/XLSX-парсера в Этапе 1) |
| **P1 · Инфляция Росстата** | `https://rosstat.gov.ru/` и `/calendar` | **HTTP 403** (WAF / гео-фильтр), ~680 ms | Недоступно машиночитаемо из среды | Еженедельно / ежемесячно | **Ручной ввод** (`type: 'rosstat_cpi'`, честная фиксация) |
| **P1 · Облигации портфеля и лестницы (купоны, погашения, оферты, амортизации, `recorddate`)** | `http://iss.moex.com/iss/securities/{secid}/bondization.json?iss.meta=off&iss.only=coupons,amortizations,offers&limit=100&start={N}` | **HTTP 200**, ~376 ms (`RU000A107RZ0`: 36 купонов, 1 амортизация, 2 оферты) | JSON: `coupons` (`coupondate`, **`recorddate`**, `value`, `valueprc`, `value_rub`, `faceunit`), `amortizations` (`amortdate`, `value`, `value_rub`, `data_source='maturity'` vs частичная), `offers` (`offerdate`, `offerdatestart`, `offerdateend`, `price`, `offertype`) | Пагинация по 100 (до 10 стр.); concurrency ≤ 3. **TTL 24 ч** на `secid`, stale-fallback | **Авто** (JSON ISS). Если `value === null` (флоатер / после оферты) → `unconfirmed: true` |
| **P2 · Дивиденды watchlist (23 акции) и портфеля** | ~~`iss.moex.com/iss/securities/{secid}/dividends.json`~~ → **`https://www.dohod.ru/ik/analytics/dividend/{secid}`** | **ISS:** HTTP 200, но ключи `['description','boards']` (**таблица `dividends` удалена MOEX**!). **dohod.ru:** HTTP 200, 40 KB (`SBER`: `20.07.2027 (прогноз) · 45.2`, `20.07.2026 · 37.64`) | HTML таблица «Все выплаты»: `Дата объявления`, `Дата закрытия реестра`, `Год`, `Дивиденд`. Строки с `(прогноз)` или `n/a` → `unconfirmed: true`, `forecast`. Подтверждённые → `unconfirmed: false`. Последний день с дивом = `prevBusinessDay(registryCloseDate, moexHolidays)` (T−1) | Батч watchlist concurrency ≤ 3, пауза 250 мс. **TTL 24 ч**, stale-fallback | **Авто** + маркер `shortcut: TD-80` в `docs/tech-debt.md`. Рекомендации СД до отсечки — через ручной ввод (`dividend_board`) |
| **P2 · Законодательство и налоги** | Локальная SQLite `legislative_watch` (ТЗ-1) + генератор `calendar-tax-dates.ts` + `portfolio_lots` (ЛДВ) | 0 HTTP, < 5 ms | Прямая проекция `projectLegislationToCalendarItems` + годовые даты НК РФ (`30.04`, `15.07`, `01.12`, `31.12`) + `buy_date + 3y` для `BROKER`-лотов | На лету (без кеша) | **Авто (локально)** |
| **P3 · Праздники / нерабочие дни MOEX** | `http://iss.moex.com/iss/engines/stock.json?iss.meta=off&iss.only=dailytable` | **HTTP 200**, ~210 ms, 86 строк (`date`, `is_work_day`, `start_time`, `stop_time`). Ограничение: на 02.01.2027 последняя дата `2027-01-01` (MOEX дописывает по мере утверждения графика) | JSON: `is_work_day === 0` → выходной/праздник; `is_work_day === 1` при нестандартном `stop_time` → короткая/особая сессия | **TTL 24 ч**, stale-fallback | **Авто (JSON ISS)** + ручное дополнение переносов при необходимости |
| **P3 · Экспирации FORTS** | `http://iss.moex.com/iss/engines/futures/markets/forts/boards/RFUD/securities.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME,LASTTRADEDATE,ASSETCODE` | **HTTP 200**, ~201 ms, 516 контрактов. Примеры 2027: `MIX`/`MXI`/`RTS`/`CNY` (`18.03`, `17.06`, `16.09`, `16.12`), `GOLD` (`19.03`, `18.06`, `17.09`, `17.12`), `BR` (ежемесячно) | JSON: фильтрация по allowlist `ASSETCODE ∈ {MIX, MXI, RTS, Si, CNY, GOLD, BR}`, отсечение вечных (`LASTTRADEDATE >= '2099-01-01'`), группировка контрактов одной даты | **TTL 24 ч**, stale-fallback | **Авто (JSON ISS)** |
| **P3 · Пересмотр индексов MOEX** | `iss/statistics/.../index/analytics/IMOEX/dates.json` — только история (`2001-01-03..2026-12-30`), будущих дат нет | **HTTP 200**, 705 ms (история) | Расчёт по регламенту MOEX: 3-я пятница марта/июня/сентября/декабря с `unconfirmed: true` | На лету (0 HTTP) + ручное подтверждение | **Ориентир + ручной контур** |
| **P4 · Отчётность / ГОСА эмитентов** | Бесплатного структурированного API нет (`iss/events.json` вернул `TOTAL: 0`) | `iss/events.json`: **HTTP 200, 0 строк** | — | — | **Ручной ввод** (`earnings`, `agm`) |

---

## 📋 3. Схема БД/кеша, контракты типов и API

### 3.1. Схема БД (`server/calendar-schema.ts`)

```sql
CREATE TABLE IF NOT EXISTS calendar_manual_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  override_event_id TEXT,               -- если заполнен, патчит авто-событие (перенос/отмена/факт)
  event_date TEXT NOT NULL,             -- YYYY-MM-DD (Europe/Moscow)
  time_msk TEXT,                        -- 'HH:MM' или NULL
  event_type TEXT NOT NULL,             -- CalendarEventType
  importance TEXT NOT NULL DEFAULT 'med', -- 'high'|'med'|'low'
  status TEXT NOT NULL DEFAULT 'planned', -- 'planned'|'done'|'moved'|'cancelled'
  unconfirmed INTEGER NOT NULL DEFAULT 0, -- 0|1
  moved_from_date TEXT,                 -- YYYY-MM-DD при status='moved'
  title TEXT NOT NULL,
  details TEXT,
  tickers TEXT,                         -- CSV нормализованных тикеров
  sectors TEXT,                         -- CSV SectorKey
  impact_rules TEXT,                    -- CSV LegalRuleKey
  source_name TEXT NOT NULL DEFAULT 'Вручную',
  source_url TEXT,                      -- только http(s):// или NULL
  forecast TEXT,
  actual TEXT,
  previous TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cal_manual_date ON calendar_manual_events(event_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cal_manual_override
  ON calendar_manual_events(override_event_id) WHERE override_event_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS calendar_sync_cache (
  source_key TEXT PRIMARY KEY,          -- 'cbr:cal_mp', 'moex:holidays', 'moex:forts',
                                        -- 'bond:<SECID>', 'div:<SECID>'
  payload_json TEXT NOT NULL,           -- JSON-массив нормализованных CalendarEvent[]
  fetched_at TEXT NOT NULL,             -- ISO UTC
  last_error TEXT                       -- последняя ошибка (NULL при успехе)
);
```

**Что НЕ храним в `calendar_*` (считаем на лету):**
- записи `legislative_watch` (читаем из таблицы ТЗ-1);
- налоговые дедлайны РФ (`buildRuTaxDeadlines`) и ориентиры пересмотра индексов MOEX;
- привязку к `portfolio_lots` и ЛДВ-даты (читаем при `canReadPrivateProfile(req)` — никогда не попадают в публичный кэш!).

### 3.2. Контракт типов (`src/shared/calendar-types.ts`)

```ts
export type CalendarCategory = "dkp" | "bonds" | "dividends" | "legislation" | "moex" | "corporate";
export type CalendarImportance = "high" | "med" | "low";
export type CalendarStatus = "planned" | "done" | "moved" | "cancelled";
export type CalendarSourceKind = "cbr" | "moex_iss" | "dohod" | "legislation" | "tax_rule" | "portfolio" | "manual";

export type CalendarEventType =
  | "cbr_rate" | "cbr_publication" | "cbr_survey" | "rosstat_cpi"
  | "bond_coupon" | "bond_maturity" | "bond_offer" | "bond_amortization"
  | "dividend_ex" | "dividend_record" | "dividend_board"
  | "legislation" | "tax_deadline" | "ldv_date"
  | "moex_holiday" | "moex_expiration" | "moex_index_review"
  | "earnings" | "agm";

export interface CalendarPortfolioMatch {
  lotCount: number;                     // только счётчик лотов — НИКАКИХ сумм и PROFILE_*!
  accounts: string[];                   // уникальные типы счетов ('IIS3' | 'BROKER' | 'DEPOSIT')
  secids: string[];                     // совпавшие SECID портфеля
}

export interface CalendarEvent {
  id: string;                           // детерминированный ключ дедупа
  date: string;                         // YYYY-MM-DD (Europe/Moscow)
  timeMsk: string | null;               // '13:30' или null
  timezone: "Europe/Moscow";
  type: CalendarEventType;
  category: CalendarCategory;
  importance: CalendarImportance;
  status: CalendarStatus;
  unconfirmed: boolean;
  movedFromDate: string | null;
  title: string;
  details: string | null;
  tickers: string[];
  sectors: SectorKey[];
  impactRules: LegalRuleKey[];
  sourceKind: CalendarSourceKind;
  sourceName: string;
  sourceUrl: string | null;
  forecast: string | null;
  actual: string | null;
  previous: string | null;
  recordDate?: string | null;           // дата фиксации купона (bondization.recorddate)
  daysUntil?: number;                   // вычисляется относительно todayMsk
  portfolioMatch?: CalendarPortfolioMatch | null;
  manualId?: number | null;             // id в calendar_manual_events для редактирования/удаления
}
```

### 3.3. Чистое ядро (`src/shared/calendar-core.ts`, `calendar-binding.ts`, `calendar-tax-dates.ts`)

1. **Нормализация и дедуп `mergeAndNormalizeEvents(autoEvents, manualEvents, todayMsk)`:**
   - Авто-события индексируются по детерминированному `id` (`cbr:rate:2027-02-12`, `div:SBER:ex:2027-07-20`, `bond:SU26238RMFS4:coupon:2027-05-19`, `leg:1:effective`, `moex:exp:2027-03-18`, `tax:ndfl:2027-12-01`).
   - Ручное событие с `override_event_id` перекрывает поля авто-события (`status`, `date`, `movedFromDate`, `unconfirmed`, `actual`, `forecast`, `details`) с сохранением `manualId`.
   - Автоматический статус: если `status === "planned"` и `date < todayMsk` и событие из авто-источника (`cbr`, `moex_iss`, `tax_rule`) → выставляется `status = "done"` (для `unconfirmed: true` статус остаётся `planned` с пометкой просрочки, чтобы не выдать неподтверждённый прогноз за факт!).
   - Расчёт `daysUntil = daysBetween(todayMsk, event.date)` (отрицательные для прошедших, `0` — сегодня, `> 0` — впереди).
   - Сортировка: `date ASC` → `timeMsk ASC NULLS LAST` → `importance (high → med → low)` → `id ASC`.
2. **Расчёт последнего дня с дивидендом (`prevBusinessDay`):**
   - В режиме `T+1` на MOEX `lastCumDivDate` = ближайший торговый день строго раньше `registryCloseDate` (пропуск субботы, воскресенья и дат `moex_holiday` с `is_work_day === 0`).
   - Для каждой дивидендной выплаты генерируем событие `dividend_ex` на дату `lastCumDivDate` (на графике гэп происходит на следующий торговый день после `lastCumDivDate`, т.е. на `registryCloseDate`!) с полем `recordDate = registryCloseDate` и явным пояснением в `details`: `«Последний день с дивидендом (T−1 от реестра DD.MM.YYYY), размер X ₽»`.
3. **Окна и фильтры `filterCalendarEvents(events, query)`:**
   - Диапазон `[from, to]` или окно `windowDays` (`7 | 30 | 90 | 365`, от `todayMsk`), фильтр по `categories[]`, `types[]`, `ticker`, `sector`, `onlyPortfolio`, `includePast`, `includeCancelled`.

### 3.4. API-маршруты (`server/calendarRoutes.ts`)

В `server/server.ts`: `app.use("/api/calendar", requireWriteAccess)` (все `GET` открыты; `POST/PATCH/DELETE` защищены `requireWriteAccess`).

| Метод и путь | Назначение и приватность |
|---|---|
| `GET /api/calendar/events?from=&to=&windowDays=&category=&ticker=&sector=&onlyPortfolio=&bondSecids=` | Основной фид календаря (`Cache-Control: no-store`). **Публичный доступ:** ЦБ, MOEX, законодательство, налоги РФ, дивиденды watchlist, ручные события. **Приватный слой:** только если `canReadPrivateProfile(req) === true` → добавляет купоны/оферты/амортизации/погашения и ЛДВ-даты по открытым лотам `portfolio_lots` и проставляет `portfolioMatch`. Если `onlyPortfolio=true`, а `canReadPrivateProfile(req) === false` → возвращает `200 { events: [], portfolioLocked: true, ... }` (без утечки факта наличия лотов!). `bondSecids` (опц., ≤ 30 шт., для ступеней «Лестницы») валидируются regex `^[A-Z0-9_-]{3,20}$`. При протухшем кеше отдаёт кеш немедленно (`stale: true`, `revalidating: true`) и запускает SWR-обновление в фоне (`inFlight`-дедуп). |
| `GET /api/calendar/ticker/:ticker?from=&to=` | Лёгкий эндпоинт для «Графика»: возвращает только события, релевантные `ticker` (см. §4), в диапазоне дат графика. `Cache-Control: no-store`. |
| `POST /api/calendar/sync` | Ручной форс-синк внешних источников (`{ sources?: ('cbr'|'moex'|'dividends'|'bonds')[] }`), защищён `requireWriteAccess` + cooldown 60 с. Возвращает `{ synced, errors, health }`. |
| `POST /api/calendar/events` | Создать ручное событие или оверрайд авто-события (`overrideEventId`). Валидация всех enum, дат, URL (`http(s)`), тикеров/секторов/правил. Защищён `requireWriteAccess`. `201`. |
| `PATCH /api/calendar/events/:id` | Изменить ручное событие (вкл. перевод в `moved` с обязательным `movedFromDate`, `cancelled`, заполнение `actual`). Защищён `requireWriteAccess`. `200`. |
| `DELETE /api/calendar/events/:id` | Удалить ручное событие (`204`, `404` если нет). Защищён `requireWriteAccess`. |

---

## 🔗 4. Правила привязки событий и UI-интеграции

### 4.1. Матрица привязки (`src/shared/calendar-binding.ts`)

| Сущность | Как привязывается к событиям |
|---|---|
| **Акция `<SECID>.TQBR` (на «Графике» и в «Портфеле»)** | Прямое совпадение `tickers` (дивиденды `dividend_ex`, отчётность `earnings`, ГОСА `agm`, целевые законы) **+** события её сектора из таблицы `WATCHLIST_TICKER_SECTOR` (23 тикера из `docs/monitoring-watchlist.md` ↔ `SectorKey`, напр. `SBER.TQBR → finance`, `LKOH.TQBR → oilgas`) **+** макро-события ДКП (`cbr_rate`) **+** квартальные экспирации `MIX/MXI`. |
| **Облигация (`<SECID>` в «Портфеле» / «Лестнице»)** | Прямое совпадение `tickers` (`bond_coupon`, `bond_offer`, `bond_amortization`, `bond_maturity`, `ldv_date`) **+** `cbr_rate` **+** законы с `impactRules` из налоговых/облигационных ключей (`ndfl_rate`, `ndfl_scale_2027`, `iis3`, `ldv_min_period`). |
| **Индекс / макро-тикер (`IMOEX`, `MCFTR`, `RGBI`, `KEYRATE`, `RU01Y..RU10Y`, `USDRUB.*`, `MOEX*`)** | `IMOEX`/`MCFTR`: `cbr_rate`, `moex_expiration` (`MIX/MXI`), `moex_index_review`, `moex_holiday`, общеэкономические законы. `RGBI`/`KEYRATE`/`RU*Y`: `cbr_rate`, `cbr_publication`, `cbr_survey`, `rosstat_cpi`, налоговые законы. Отраслевой `MOEX*` / `MREFTR`: события этого `SectorKey` + `cbr_rate`. |
| **Правила расчётов (`impact_rules`)** | Событие с непустым `impactRules` (из `legislative_watch` или `tax_deadline`) несёт теги правил (`ndfl_scale_2027`, `iis3`, `ldv_min_period`, `deposit_tax`, `zipif_tax`), отображается в фильтре «Законы и налоги» и на карточке события указывает затронутый раздел («Советник», «Облигации», «Вклады», «Портфель»). |

### 4.2. Отображение в UI (3 точки интеграции)

1. **«Рынок» → `<EventCalendarPanel />` (`MarketDashboard.vue`):**
   - Шапка: заголовок «Календарь событий (РФ)», индикатор свежести (`Обновлено HH:MM` / `stale` по источникам), кнопки «Обновить» (`POST /api/calendar/sync`, активна при сессии) и «+ Событие» (`CalendarManualDrawer.vue`).
   - Фильтры: горизонт (`7 дн.` / `30 дн.` / `90 дн.` / `Год`), чипы категорий (`Все / ДКП / Облигации / Дивиденды / Законы / MOEX / Эмитенты`), чекбокс «Только портфель» (при `portfolioLocked` показывает подсказку «Откройте сессию для привязки к портфелю»), поиск по тикеру.
   - Строка события: дата + время МСК (`12.02 · 13:30 МСК`), бейдж «через N дн.» / «сегодня», цветная точка важности, тип + заголовок, привязка (тикеры/секторы/бейдж «В портфеле»), прогноз/факт (где применимо), **явные бейджи неопределённости** (`не подтверждено`, `перенесено с DD.MM`, `отменено`), внешняя ссылка-источник (`rel="noopener noreferrer"`).
2. **«График» → `chart-calendar-primitive.ts` + `useChartCalendar.ts`:**
   - Тумблер «События» включён по умолчанию (`true`, сохраняется в `chart-settings`), при этом по умолчанию на графике отображаются **только `high`-события** (`cbr_rate`, `dividend_ex`, `legislation`), чтобы не зашумлять график; `med`/`low` включаются отдельным переключателем «Показать все» в тулбаре/поповере.
   - `ISeriesPrimitive<Time>` рисует поверх pane 0 (ниже кроссхейра): тонкую вертикальную пунктирную линию `1px` + компактный верхний чип-лейбл (`ЦБ`, `Див −37,6₽`, `ФЗ`, `Эксп`, с пометкой `?` если `unconfirmed === true`) и клиппингом по `paneWidth`.
   - При наведении кроссхейра на дату события (или при клике по чипу) — компактная строка в легенде/тултипе без перекрытия свечей.
   - **Жёсткие инварианты LWC v5:**
     - никогда не вызывает `setData()` на основной серии;
     - не меняет `visibleRange` / `rightOffset` при загрузке событий;
     - X-координата: `timeScale.timeToCoordinate(date as Time)`; если дата на выходном/между барами или на `futureAxis`, берётся ближайший бар справа через целочисленный индекс `barDates` (никакого дробного `logicalToCoordinate`!).
3. **«Портфель» → `PortfolioPositionsTab.vue` + `usePortfolioCalendar.ts`:**
   - Дифференцированный горизонт бейджей в строках открытых лотов (именованные константы в `calendar-core.ts`, синхронно с `portfolio-events.ts`): **`≤ 60` дней** для оферты и погашения (`bond_offer`, `bond_maturity`) и **`≤ 30` дней** для купонов, дивидендов и ЛДВ (`bond_coupon`, `dividend_ex`, `ldv_date`).
   - В таблице открытых лотов (колонка «Инструмент»): если по `lot.secid` есть событие в окне своего типа, вывести компактный бейдж `«Купон через 5 дн.»` / `«Оферта через 45 дн.»` / `«Див через 12 дн.»` / `«ЛДВ через 21 дн.»` (`title` с датой, размером и пометкой неопределённости).
   - Над таблицей лотов (если есть ближайшие события портфеля): компактная строка «Ближайшие события портфеля (до 3 шт.)» с датой и обратным отсчётом.

---

## 🛡 5. Граничные случаи & Защита архитектуры

- **Таймауты и устойчивость (SWR):** все внешние запросы (`cbr.ru`, `iss.moex.com`, `dohod.ru`) идут через `fetchWithTimeout` (`AbortController`, `10–15 с`) с `isHostCoolingDown`. Падение любого одного источника **не роняет** `/api/calendar/events`: отдаются свежие данные остальных источников + последний `calendar_sync_cache` упавшего с `stale: true` и `health[source].error`.
- **Защита HTML-парсеров (`TD-79`, `TD-80`):** при изменении вёрстки/капче/WAF парсер бросает ошибку (проверка маркера страницы и `events.length > 0`) — существующий валидный кэш в `calendar_sync_cache` **никогда** не перезаписывается пустым массивом!
- **Защита от перегрузки апстримов:** фоновый прогрев watchlist `dohod.ru` и `bondization` идёт очередью с `concurrency = 3` и паузой `250 мс`; `POST /api/calendar/sync` имеет in-memory cooldown `60 с` + `inFlight` Promise-dedup (гонка исключена).
- **Приватность и XSS:** `canReadPrivateProfile(req)` проверяется на сервере до любого чтения `portfolio_lots`; суммы/количества лотов и `PROFILE_*` не включаются в ответ; `sourceUrl` валидируется на `http:`/`https:`; в Vue запрещены `v-html`/`innerHTML`.
- **Честная неопределённость:** неподтверждённые даты (`unconfirmed: true`) и переносы (`status: 'moved'`, `movedFromDate`) имеют отдельные визуальные маркеры и никогда не переводятся автоматически в `done`.
- **Watch-list лимиты:** `server/server.ts ≤ 290L`, `ChartView.vue ≤ 296L`, `useChartRender.ts` = `+0L`, `PortfolioView.vue` = `+0L`, `usePortfolio.ts` = `+0L`. Все новые файлы `< 300L`, функции `< 80L`.

---

## 🧱 6. План поимённых коммитов

1. **`feat(calendar): pure core, tax deadlines, ticker binding and unit tests`** — `src/shared/calendar-types.ts`, `src/shared/calendar-core.ts`, `src/shared/calendar-binding.ts`, `src/shared/calendar-tax-dates.ts`, `src/shared/__tests__/calendar-core.test.ts`, `src/shared/__tests__/calendar-binding.test.ts`.
2. **`feat(calendar): sqlite cache, CBR/ISS/dohod adapters and REST API`** — `server/calendar-schema.ts`, `server/db.ts`, `server/calendar-cbr.ts`, `server/calendar-iss.ts`, `server/calendar-dividends.ts`, `server/calendar-store.ts`, `server/calendar-service.ts`, `server/calendarRoutes.ts`, `server/server.ts`, `server/__tests__/calendar-parsers.test.ts`, `server/__tests__/calendar-routes.test.ts`, `docs/tech-debt.md` (`TD-79`, `TD-80`).
3. **`feat(calendar): Market calendar panel and manual event drawer`** — `src/app/components/useEventCalendar.ts`, `src/app/components/EventCalendarPanel.vue`, `src/app/components/CalendarManualDrawer.vue`, `src/app/components/MarketDashboard.vue`, `src/styles/event-calendar.css`, `src/main.ts`.
4. **`feat(calendar): Chart LWC event primitive and Portfolio countdown badges`** — `src/app/components/chart-calendar-primitive.ts`, `src/app/components/useChartCalendar.ts`, `src/app/components/ChartView.vue`, `src/app/components/usePortfolioCalendar.ts`, `src/app/components/PortfolioPositionsTab.vue`, `pnpm docs:sync`.

---

## 🧪 7. Проверочные кейсы (вход → ожидаемое)

| ID | Вход / сценарий | Ожидаемый результат |
|---|---|---|
| C1 | Парсер `parseCbrCalendarHtml` на фикстуре `cbr.ru/dkp/cal_mp/` (2027) | 16 событий: 8 `cbr_rate` (`timeMsk='13:30'`, `importance='high'` для 4 опорных с `icon-important`, даты `2027-02-12`, `2027-03-19`, …, `2027-12-17`) + 8 `cbr_publication` (`2027-02-25`, …, `2027-12-29`) |
| C2 | `parseCbrCalendarHtml("<html>captcha</html>")` | Бросает `Error`, кэш в `calendar_sync_cache` остаётся нетронутым, API возвращает `stale: true` |
| C3 | `parseIssBondizationEvents` на `RU000A107RZ0` (36 купонов, 1 погашение, 2 оферты) | События `bond_coupon` с заполненным `recordDate`, `bond_maturity` (`data_source='maturity'`), `bond_offer` (`2025-02-05`, `2026-02-03`); для купона с `value: null` → `unconfirmed: true`, `forecast: null` |
| C4 | `prevBusinessDay('2027-07-19', holidays)` (понедельник, без праздников) и `prevBusinessDay('2027-05-04', ['2027-05-03'])` | `2027-07-16` (пятница) и `2027-04-30` (пропуск выходных и праздника `2027-05-03`) |
| C5 | `parseDohodCalendarDividends` на SBER (`20.07.2027 (прогноз) 45.2` + `20.07.2026 37.64`) | Для `2027-07-20`: `unconfirmed: true`, `forecast: '45.2 RUB'`, `date = prevBusinessDay('2027-07-20') = '2027-07-19'`, `recordDate: '2027-07-20'`; для `2026-07-20`: `unconfirmed: false`, `actual: '37.64 RUB'` |
| C6 | `parseIssFortsExpirations` на списке с `MXH7 (2027-03-18)`, `MMH7 (2027-03-18)`, `GLDRUBF (2100-01-01)` | `GLDRUBF` отброшен; `MXH7` и `MMH7` сгруппированы в 1 событие `moex:exp:2027-03-18` с `tickers: ['IMOEX']` |
| C7 | Стыковка с ТЗ-1: в `legislative_watch` лежит `LW-001` (`in_force`, `effective_date='2027-01-01'`, `impact_sectors='finance'`) | `GET /api/calendar/events?from=2027-01-01&to=2027-12-31` содержит `id='leg:1:effective'`, `category='legislation'`, `sectors=['finance']`, `status='done'`, `unconfirmed=false`; `GET /api/calendar/ticker/SBER.TQBR` включает это событие |
| C8 | Ручной перенос (`POST /api/calendar/events` с `overrideEventId='cbr:rate:2027-03-19'`, `event_date='2027-03-26'`, `status='moved'`, `moved_from_date='2027-03-19'`) | В выдаче ровно 1 событие `cbr:rate:2027-03-19` на дату `2027-03-26`, `status='moved'`, `movedFromDate='2027-03-19'` (без дубля на `19.03`) |
| C9 | Приватность: `DATA_TOKEN` задан; анонимный `GET /api/calendar/events` vs авторизованный (Bearer / cookie) | Анонимный: `200`, только публичные события, `portfolioLocked: true`, 0 лотов и 0 `portfolioMatch`; авторизованный: `200`, `portfolioLocked: false`, купоны/оферты/ЛДВ по открытым лотам, без сумм в ₽ и без `PROFILE_*` |
| C10 | `buildRuTaxDeadlines(2027)` | 4 события: `2027-04-30` (3-НДФЛ), `2027-07-15` (уплата 3-НДФЛ), `2027-12-01` (уведомление ФНС / вклады / 363-ФЗ), `2027-12-31` (ИИС-3) |
| C11 | `daysUntil` при `todayMsk='2027-02-07'` для события `2027-02-12` и `2027-02-07` | `5` и `0` соответственно |
| C12 | Смок «Графика» (`SBER.TQBR` и `IMOEX`): переключение `D/W/M`, live-тик, зум/пан, смена темы dark↔light | Вертикальные линии и чипы рисуются без сброса масштаба, 0 вызовов `setData` на живом тике, 0 ошибок консоли |
| C13 | Смок «Портфеля»: лот `SU26238RMFS4` (купон через 12 дн.), лот `RU000A107RZ0` (оферта через 45 дн., купон через 40 дн.) | Для `SU26238RMFS4` — бейдж `«Купон через 12 дн.»`; для `RU000A107RZ0` — бейдж `«Оферта через 45 дн.»` (окно ≤ 60 дн.), а купон через 40 дн. не показывается (> 30 дн.); на `390px` нет горизонтального overflow |

---

## DoD (из `AGENTS.md` §9)

- [ ] `pnpm typecheck` **и** `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая `calendar-core`, `calendar-binding`, `calendar-parsers`, `calendar-routes`, `docs-freshness`)
- [ ] `pnpm docs:sync` + `pnpm docs:check` — exit 0
- [ ] `pnpm build` succeeds → `dist/` + `dist/server/server.js`
- [ ] dev-smoke: `/api/calendar/events` (анонимный и с сессией), `/api/calendar/ticker/SBER.TQBR`, `POST /api/calendar/events`, проверка «Рынка», «Графика» (обе темы, зум/пан, смена TF) и «Портфеля» (бейджи, `390px`)
- [ ] все новые и изменённые файлы `< 300` строк, функции `< 80` строк; `useChartRender.ts` / `usePortfolio.ts` / `index.html` не раздуты
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] секреты и `PROFILE_*` не попадают в `/api/calendar/*`, логи и клиентский бандл
- [ ] диф минимален (§6.7), `TD-79` и `TD-80` записаны в `docs/tech-debt.md` с маркерами `shortcut:` в коде (§6.8)
- [ ] реплика исполнителя заканчивается списком пропущенного и оставшихся рисков

---

## 🚫 8. Явно вне Этапа 1 (зафиксировано на Этапы 2–3)

1. **Глобальный контур (Этап 2):** заседания ФРС (FOMC), CPI/NFP США, встречи ОПЕК+, ЕЦБ, Банк Китая (для золота/нефти/DXY/CNY).
2. **Event study «событие → реакция цены» (Этап 3):** автоматическая таблица реакций `1/5/20` торговых дней по свечам IMOEX/RGBI/USDRUB и Brier-скоринг сюрпризов относительно консенсуса.
3. **Общая новостная лента и TradingView:** авто-агрегатор новостей без структуры/лицензии; любые внутренние эндпоинты TradingView (запрещено решением владельца 2026-12-13).
4. **Автоматический парсинг отчётности/ГОСА/PDF/WAF:** парсинг `e-disclosure.ru`, сайтов эмитентов, PDF-календаря макро-опроса ЦБ и обход HTTP 403 на `rosstat.gov.ru`.
5. **Push / Telegram / email-уведомления и iCal `.ics` экспорт:** рассматриваются после обкатки панели в браузере.

---

## ✅ 9. Принятые решения по уточнениям (зафиксировано 2027-01-02)

1. **Тумблер «События» на «Графике» по умолчанию:** `true`, но по умолчанию отображаются **только `high`-события** (`cbr_rate`, `dividend_ex`, `legislation`); события `med`/`low` включаются по переключателю.
2. **Макро-опрос ЦБ и инфляция Росстата:** на Этапе 1 **достаточно ручного дровера** (`0` новых deps, Росстат отдаёт `HTTP 403`, PDF-календарь хрупок); CLI-импорт JSON — отдельным этапом, если ручной контур приживётся.
3. **Порог бейджей в «Портфеле»:** **дифференцированный** — `≤ 60` дн. для оферты и погашения (`bond_offer`, `bond_maturity`), `≤ 30` дн. для купонов, дивидендов и ЛДВ (`bond_coupon`, `dividend_ex`, `ldv_date`).
4. **Перевод рублёвых «Облигаций» (`src/shared/bonds-v2.ts`) на шкалу НДФЛ 2027:** **вынесен отдельной задачей после ТЗ-1** — сначала ручная сверка п. 1.1 ст. 224 НК РФ, без автоправки расчётных констант в рамках ТЗ-1.
