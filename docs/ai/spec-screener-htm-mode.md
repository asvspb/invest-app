# ТЗ: Режим «Держу до погашения (HtM)» в рейтинге облигаций (ОФЗ, Корп. бонды, Замещающие)

- **Дата:** 2026-12-11
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **Базовый срез:** `origin/master` `ab4a71d` (55 тест-файлов / 522 теста).
- **Цель:** добавить в скринер («Рейтинг») переключатель стратегии **`Активная | До погашения (HtM)`** для облигационных сегментов (`ofz`, `corp_bonds`, `replacement`), чтобы для покупок «купил и держу до погашения» не отсекались надёжные бумаги с невысоким дневным оборотом, но строго проверялись чистый вход (спред, свежесть котировки), отсутствие call-оферты и соответствие срока горизонту `H`.

---

## Шаг 0 (обязательный, до первой правки кода)

```bash
git log --oneline -5
wc -l src/shared/screener-types.ts src/shared/screener-bonds.ts \
      server/screener-parse.ts server/screener-routes.ts \
      src/app/components/useScreener.ts src/app/components/ScreenerView.vue \
      src/shared/__tests__/screener-stage1.test.ts src/shared/__tests__/screener-stage2.test.ts
```

**Жёсткие запреты (`0` правок):**
- `index.html` (`290` стр.), `src/shared/screener-funds-gold.ts`, `src/shared/screener-equities.ts`, `src/shared/screener-indices.ts`, `package.json`.
- Каждый файл строго **`< 300` строк**, каждая функция — **`< 80` строк** (`AGENTS.md §6.1`).
- `as any` / `@ts-ignore` / `v-html` / `innerHTML` / `alert(` / Vue `onXxx`-пропы = `0`.

---

## 🏗 Карта файлов и бюджет строк

| Файл | Текущие стр. | Лимит | Что меняется |
|---|---:|---:|---|
| `src/shared/screener-types.ts` | 160 | < 300 | Добавить `ScreenerStrategyMode = "active" \| "htm"`, опциональное `strategyMode?: ScreenerStrategyMode` в `ScreenerEvalContext`, опциональные `callOfferDate?: string \| null`, `putOfferDate?: string \| null`, `lastTradeDate?: string \| null` в `RawBondCandidate` |
| `server/screener-parse.ts` | 192 | < 300 | В `parseBondsFromIss` отдельно сохранять `callOfferDate` (`CALLOPTIONDATE`), `putOfferDate` (`PUTOPTIONDATE`) и `lastTradeDate` (`PREVDATE` / `SYSTIME` → `YYYY-MM-DD`) |
| `src/shared/screener-bonds.ts` | 245 | < 300 | Поддержать `strategyMode === "htm"` в `Knock-Out` гейтах и весах скоринга (ОФЗ, корп. бонды, замещающие) |
| `server/screener-routes.ts` | 87 | < 300 | Принять query-параметр `mode=active\|htm` (дефолт `"active"`) и передать в `ctx.strategyMode` |
| `src/app/components/useScreener.ts` | 158 | < 300 | Реактивный `strategyMode` (с сохранением в `localStorage`), передача `&mode=...` в `/api/screener` |
| `src/app/components/ScreenerView.vue` | 126 | < 300 | Сегментированный переключатель `Активная | До погашения (HtM)` для `ofz \| corp_bonds \| replacement` |
| `src/shared/__tests__/screener-stage1.test.ts` | 236 | < 300 | TDD-тесты HtM-режима: низкий оборот 1.5 млн ₽ проходит в HtM, `CALLOPTIONDATE` → `REJECT`, `PUTOPTIONDATE` допустим, старая котировка `> 5` торг. дней → `REJECT` |

---

## 📋 Детальные правила режима «До погашения (HtM)» (`src/shared/screener-bonds.ts`)

Режим `active` (дефолт) **не меняется** — все существующие тесты должны остаться зелёными без правок.

### 1. Ступень 1: `Knock-Out` сито в режиме `htm`
1. **Оборот `VALTODAY`:** порог снижается с `20 млн ₽` (ОФЗ) / `5 млн ₽` (корпораты/ЗО) до **`1 000 000 ₽`** (проверка, что бумага не «мёртвая» — `dailyVolumeRub < 1_000_000 && !marketClosed` → `REJECT`).
2. **Свежесть котировки (новый гейт в `htm`):** если `lastTradeDate` старше **5 торговых дней** от `ctx.asOfDate` (и при этом стакан закрыт / нет `bid` и `ask`), присваивать `REJECT` с причиной `"Котировка устарела (> 5 торг. дней без сделок)"`.
3. **Спред стакана в моменте:** без изменений (ОФЗ ≤ 25 б.п., корпораты/ЗО ≤ 80 б.п.; при закрытом стакане — не `REJECT`, если свежая сделка ≤ 5 торг. дней).
4. **Оферты:**
   - **`callOfferDate !== null`** (колл-оферта эмитента) → **`REJECT`** (`"Есть call-оферта — эмитент может досрочно погасить выпуск"`);
   - **`putOfferDate !== null`** (пут-оферта владельца) → **допускается** в `htm`, эффективной датой погашения считается `putOfferDate` (если `putOfferDate < matDate`).
5. **Окно срока до погашения:**
   - минимум **`180` дней** (`< 180` дн. → `REJECT`, комиссии/округление съедают смысл HtM);
   - верхний ориентир **`horizonYears + 0.5` года** (бумаги с погашением позже `H + 6 мес.` получают штраф в скоринге и пометку `"Погашение позже горизонта H"`).
6. **Кредитные гейты и фиксированный купон:** без изменений (ОФЗ-ПД, листинг `≤ 2`, тир `AAA/AA`, спред к КС `≤ 600 б.п.`, отсутствие субординации).

### 2. Ступень 2: перестановка весов скоринга (`0–100`) в режиме `htm`
- **45 %** — `YTM` относительно КС ЦБ (главный источник доходности HtM);
- **25 %** — соответствие эффективного срока погашения целевому горизонту `H` (максимум при `|T_eff - H| ≤ 0.5` г.);
- **20 %** — дисконт к номиналу (`pull-to-par` / потенциал ЛДВ 3+ года) и кредитный тир (`AAA` > `AA`);
- **10 %** — мягкая проверка ликвидности (узкий спред `bid-ask` + оборот).

---

## ✅ Критерии приёмки (DoD)
1. `npm run typecheck`, `npm run typecheck:node`, `npm test`, `npm run build` — `0` ошибок.
2. Все файлы строго `< 300` строк, все функции `< 80` строк, `as any` / `@ts-ignore` / `onXxx`-пропы = `0`.
