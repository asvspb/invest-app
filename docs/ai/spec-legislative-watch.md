# ТЗ — Legislative Watch: мониторинг законодательства

> Третье приложение к `docs/ai/spec-forecast-book.md` (БД, прогнозная книга) и
> `docs/ai/spec-sector-monitor.md` (светофор секторов). Формат — эталон
> `docs/ai/example-spec.md`. Задача из обсуждения 16.10.2026.

---

## 🏗 Архитектурный разбор & Blast Radius

**Проблема.** Законодательные изменения ловятся по факту (новость → удивление).
Между тем у законопроекта есть жизненный цикл с месяцами до вступления в силу —
это единственный слой анализа, где будущее известно заранее с датой.

**Принцип.** Двухфазность: пока законопроект движется — это вероятностный прогноз
(запись в книгу, Brier-скоринг); с момента подписания — детерминированный факт
(дата вступления в силу → конкретные действия подсистем). Дизайн избегает
главной ловушки — автоматического парсера чужого HTML: у СОЗД нет официального
API, pravo.gov.ru без программного контракта (перепроверить при реализации), а
вёрстка меняется без предупреждения. Поэтому: **ручное еженедельное ревью по
чек-листу + API для занесения**, автоматизация — v2 и только по факту
жизнеспособности ручного контура.

**Blast radius:**
- `server/db.ts` — +1 таблица.
- `server/legislationRoutes.ts` — новый модуль (REST + маппинг impact).
- `server/legislationRules.ts` — чистая функция `mapLegislationToImpact` (без `req/res`).
- `server/sectorRoutes.ts` — светофор читает законодательный горизонт (модификация).
- `src/shared/types.ts` — +`LegislativeRow`, `LegislativeImpact`.
- Промпт советника / калькуляторы — **вне задачи** (§7, v2).

**Сущностей: 5. Новых зависимостей нет.**

---

## 📋 Детальное ТЗ

### 1. Схема БД (`server/db.ts`)

```sql
CREATE TABLE IF NOT EXISTS legislative_watch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,               -- «повышение НДФЛ до 16% для доходов свыше X»
  source_url TEXT NOT NULL,
  stage TEXT NOT NULL,               -- 'introduced'|'first_reading'|'second_reading'
                                     -- |'passed'|'signed'|'in_force'|'rejected'
  stage_date TEXT NOT NULL,          -- ISO-дата перехода на текущую стадию
  probability REAL,                  -- NULL | 0..1 — оценка принятия (для книги)
  effective_date TEXT,               -- дата вступления в силу (обязательна при signed/in_force)
  impact_sectors TEXT,               -- CSV ключей из SECTOR_WATCHLIST ('metals,oilgas')
  impact_rules TEXT,                 -- CSV затронутых правил: 'ndfl_rate','iis3',
                                     -- 'ldv_min_period','deposit_tax','margin_rules',...
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_leg_stage ON legislative_watch(stage, stage_date);
```

### 2. Классы мониторинга (константа-чеклист для ручного ревью)

```ts
// server/legislationRules.ts — справочник, не код логики
const LEGAL_CATEGORIES = [
  { key: 'tax',       rules: ['ndfl_rate','iis3','ldv_min_period','deposit_tax'],
    sources: 'СОЗД (комитет по бюджету и налогам), pravo.gov.ru, письма ФНС' },
  { key: 'sectoral',  rules: ['export_duty','windfall_tax','tariffs'],
    sources: 'СОЗД, Минфин, Минпромторг, решения ФАС' },
  { key: 'instruments', rules: ['margin_rules','qualified_investor','precious_metals'],
    sources: 'пресс-релизы ЦБ, консультативные доклады ЦБ, указы' },
  { key: 'infrastructure', rules: ['depository','sanctions','transfer_limits'],
    sources: 'указы, подзаконные акты, ЦБ' },
] as const;
```

### 3. REST API (`server/legislationRoutes.ts`)

| Метод/путь | Назначение |
|---|---|
| `POST /api/legislation` | создать/обновить запись (валидация: stage из enum, `effective_date` обязательна при `signed`/`in_force`, `probability` 0..1, `impact_sectors`/`impact_rules` — из справочников) |
| `GET /api/legislation?stage=&sector=` | список; `sector=` фильтрует по `impact_sectors` |
| `POST /api/legislation/:id/stage` | перевод стадии (`{stage, stage_date}`) — все переходы логируются |
| `DELETE /api/legislation/:id` | только для ошибок ввода; `rejected` — законный статус, не удаление |

### 4. Маппинг воздействия (`server/legislationRules.ts`, чистая функция)

`mapLegislationToImpact(row: LegislativeRow): LegislativeImpact`:

- при `stage ∈ {passed, signed, in_force}` **и** `impact_sectors` непуст →
  `{ sectorFlags: [{sector, level: 'red', note}], forecastBookEntry: true }`:
  светофор сектора получает **pre-red** — законопроект на поздней стадии красит
  сектор как регуляторное событие **до** вступления в силу;
- при `stage='signed'` → запись в `forecasts` (книга): `source='legislation'`,
  `metric='event'`, `probability` (если была оценка — она и скорится Brier'ом),
  `target_date=effective_date`, `notes=title`;
- при `stage='in_force'` **и** `impact_rules` содержит налоговые ключи →
  `{ ruleUpdateTask: '<правило>: обновить константу в src/shared/tax.ts по ТЗ' }` —
  **задача для кодера, не автоправка**: расчётные константы меняются только через ТЗ
  и ручные кейсы (§9 SSOT).

### 5. Врезка в светофор (`server/sectorRoutes.ts`)

`GET /api/sector/traffic-light` дополнительно возвращает по каждому сектору блок
`legislativeHorizon`: активные записи (не `rejected`/`in_force`) из
`legislative_watch` с `impact_sectors` этого сектора — `{title, stage, probability,
effective_date}`. Правило слияния: поздняя стадия (`passed`/`signed`) с
`probability >= 0.7` приравнивается к `regulatory_flag` сектора (§5 spec-sector-monitor)
и красит в red немедленно; ранние стадии — только показ в горизонте, без окраски.

### 6. Ручной контур (процедура, не код)

Еженедельно (чек-лист §2, ~15 минут): просмотр источников по категориям →
`POST /api/legislation` для нового / `POST .../stage` для движения. Ответственность
владельца; приложение напоминает — `GET /api/legislation?stage=` отдаёт поле
`lastUpdatedDays` (дней с последнего занятия/движения), и если > 10 — секторный
эндпоинт добавляет предупреждение `staleData: true`.

## 🧪 Проверочные кейсы (ручные)

| Шаг | Ожидание |
|---|---|
| `POST` запись stage=introduced, impact_sectors='metals' | 201; в traffic-light сектора metals — строка горизонта, цвет не меняется |
| перевод в stage=passed, probability=0.8 | сектор metals → red (pre-red), немедленно, без provisional |
| stage=signed, effective_date=2027-01-01 | в `forecasts` появилась запись source='legislation' с target_date |
| stage=in_force, impact_rules='ndfl_rate' | ответ содержит `ruleUpdateTask` (задача на версионирование tax.ts) |
| `POST` stage=foo | 400 со списком стадий |
| `POST` stage=signed без effective_date | 400 |
| `probability=1.5` | 400 |
| `grep -rn "as any" src/ server/` | 0 |

## DoD (из AGENTS.md §9)

- [ ] typecheck + typecheck:node + build + `npm start` + smoke `/api/legislation/*`
- [ ] кейсы таблицы зелёные
- [ ] `spec-sector-monitor.md` не изменяется — интеграция описана здесь (§5)
- [ ] AGENTS.md §3 дополнена новыми модулями
- [ ] реплика со списком пропущенного и рисков

---

## v2 (вне задачи, фиксация намерений)

- Автоматический poller СОЗД/pravo.gov.ru — **только после** трёх месяцев живого
  ручного контура (если ручной не выжил, парсер не спасёт).
- LLM-классификация impact по тексту законопроекта (советник предлагает
  `impact_sectors`/`impact_rules`, человек подтверждает).
- Версионированные налоговые константы в `src/shared/tax.ts`: периоды действия
  `[from, to)` — ретроспективная корректность ЛДВ/НДФЛ-расчётов для любой даты сделки.
