# ТЗ — Vue 3, этап 4: калькулятор валюты

> Роль: Architect. Дата: 02.12.2026.
> Предусловия: этапы 1–3 — `e8fddf3`, `e5740d1`, `c72414d`.
> Исполнитель: Coder. Остался currency → metals.

---

## 🏗 Границы

Самый сложный этап: **два режима в одном компоненте** (цены сделки / банк против биржи),
два асинхронных «↻» (ЦБ и MOEX), предупреждение о перепутанных курсах. Всё это сегодня
разбросано по `currency.ts` (193) и `fx-compare.ts` (147) с `initFxMode()` на listener'ах.

Один коммит: секция валюты → `<div id="currency-root">`, компонент `CurrencyCalculator.vue`,
удаление обоих DOM-модулей и их записей в `ACTIONS`/`init.ts`.

**Не меняется:** `shared/fx-channels.ts` (8 тестов), `shared/asset.ts` (9 тестов),
`shared/tax.ts`, `shared/format.ts`, сервер. Новых чистых функций этап не добавляет —
тестовое число остаётся 58.

---

## 📋 Детальное ТЗ

### 1. `src/calculators/currency.ts` и `fx-compare.ts` — удалить

Обязанности переходят в компонент:

| Было | Стало |
|---|---|
| `lastCbrExchangeRate` + `setLastCbrExchangeRate` | `ref cbrRate` в компоненте |
| `fetchCbrRates()` (DOM-запись в поля) | `fetchCbrRatesValue()` в `cbr.ts` + установка ref'ов |
| `calculateCurrency()` / `clearCurrencyForm()` | методы компонента |
| `initFxMode` / `applyFxMode` / `isCompareMode` / `hasExchangePair` | `ref mode`, `computed hasExchangePair`, `watch` |
| `fetchFxRate()` / `calculateFxCompare()` | методы компонента |

В `src/cbr.ts` добавить:
```ts
export async function fetchCbrRatesValue(): Promise<CbrRatesResponse> {
  const resp = await fetch("/api/cbr-rates");
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as CbrRatesResponse;
}
```
(`fetchCbrRate` и `fetchCbrRateValue` не трогать — ими пользуются банк и советник.)

### 2. `src/app/components/CurrencyCalculator.vue`

Состояние (`ref`): `code` (USD), `mode` (`"trade" | "compare"`), `amount`, `holdPeriod` (1),
`hasDocs` (true), `sellRate`, `buyRate`, `cbrRate`, `cbrDate`, `cbrStale`, `cbrLoading`,
`marketPrice`, `marketHint`, `marketLoading`, `bankSpread` (2), `brokerFee` (0.05),
`warning`, `result`, `compare`.

Правила:
- **`watch(code)`**: очистить `marketPrice`, `marketHint`, `warning`, `result`, `compare`
  и пересобрать `hasExchangePair` — это тот самый дефект из TD-2-этапа, терять его нельзя.
- **`watch(mode)`**: скрыть/показать блоки и сбросить результат; цену MOEX **не** сбрасывать.
- Переключение режима и валюты — без перезагрузки страницы и без дублирующих обработчиков
  (в Vue обработчики шаблона, `bound`-флаг не нужен).
- `hasExchangePair = ["USD", "EUR", "CNY"].includes(code)`.
- **«↻ ЦБ»**: `fetchCbrRatesValue()` → `sellRate = buyRate = formatRate(rate)`,
  `cbrDate`/`cbrStale` — в подсказку; ошибка — сообщение, поле не портится.
- **«↻ MOEX»** (только в compare и только для трёх валют): `AbortController` 8 с,
  `/api/moex-rate?code=…`; `marketPrice = formatRate(price)`, подсказка с датой/временем/stale;
  `400/502` → «биржа недоступна, введите цену вручную».
- **«Рассчитать» (trade)**: валидация сумма/курсы inline (тексты как сейчас);
  `suspectSwapped = holdPeriod ≤ 2 && buyRate > sellRate` → неблокирующее предупреждение;
  `calculateAssetRoundTrip` без изменений; те же строки результата (bought, sold, yields,
  спреды/маржи, налог, итого).
- **«Рассчитать» (compare)**: `compareFxChannels`; та же таблица (Банк/Биржа: покупка,
  продажа, издержки ₽ и %, итог), «Выгоднее», break-even. При `hasExchangePair = false` —
  сообщение «нет биржевой пары», результата нет.
- **«Очистить»**: amount 0, hold 1, docs true, курсы 0, результат/предупреждение сброшены;
  `code` и `mode` **не** сбрасывать (как в старом `clearCurrencyForm`).
- Период и чекбокс документов в режиме compare остаются видимыми и не влияют на расчёт —
  сохранить текущее поведение, не «улучшать» молча.

**Бюджет размера.** `CurrencyCalculator.vue` ≤ 300 строк. Если не влезает — вынести
таблицу результата сравнения в `FxCompareResult.vue` (props: `FxChannelsResult`),
не резать логику и не склеивать строки.

### 3. Точка монтирования и удаления

1. `index.html`: секция целиком →
   ```html
   <section class="tab-panel" data-tab="currency">
       <div id="currency-root"></div>
   </section>
   ```
2. `src/app/mount.ts`: `mountCurrencyCalculator()` с явной ошибкой при отсутствии узла;
   `src/main.ts` — вызов после `mountRetailCalculator()`.
3. `src/ui/actions.ts`: убрать `fetch-cbr-rates-btn`, `fx-fetch-rate`, `currency-calculate`,
   `currency-clear` и импорты обоих модулей.
4. `src/init.ts`: убрать `currency-amount` из `amountInputs`; `currency-sell-rate`,
   `currency-buy-rate` из `percentIds`.
5. В `src/` не должно остаться `initFxMode`, `applyFxMode`, `setLastCbrExchangeRate`.

---

## ✅ Критерии готовности

1. Trade, USD 100 000, 82,5 / 77,5, 1 день → **−6 061 ₽**, 1 212,12 USD, 93 939 ₽.
2. CNY + «↻ ЦБ» → 4 знака в полях и в подсказке, дата МСК.
3. Compare, USD 83,39, s=2, c=0,05 → банк 84,22 / 82,56 / 1,98 %, биржа 83,43 / 83,35 /
   0,10 %, «Биржа, экономия ≈ 1 880 ₽», break-even +2,02 % / +0,10 %.
4. Compare + «↻ MOEX» → цена с ISS, подсказка с датой/временем; `GBP` → «нет биржевой пары».
5. USD 80 / 82, 1 день → результат **есть** + предупреждение о путанице.
6. **Смена валюты после «↻ MOEX»**: цена и подсказка пусты, результата нет.
7. Переключение trade ↔ compare с введённой вручную ценой — цена сохраняется, результат сброшен.
8. «Очистить» → нули, период 1, docs отмечен; валюта и режим прежние.
9. Остальные вкладки: банк 160 000 ₽, ретейл 350 000 ₽, металлы −5 600 ₽, советник 14 —
   регрессия; консоль 0 ошибок.

## Definition of Done

- [ ] `npm test` — 58/58 без изменений (новых чистых функций нет)
- [ ] `npm run typecheck`, `npm run typecheck:node` — exit 0
- [ ] `npm run build`; `npm start`; кейсы 1–9, числа в ответе
- [ ] `docker build .` — ok, `GET /` → 200, `#currency-root` в `dist`
- [ ] `grep -rn "initFxMode\|applyFxMode\|setLastCbrExchangeRate" src/` → 0
- [ ] `git diff --stat -- src/shared server` → 0
- [ ] `CurrencyCalculator.vue` ≤ 300 строк (при выносе таблицы — каждый файл ≤ 300)
- [ ] AGENTS.md §3: `calculators/` → только `metals.ts`; §4 — фраза про DOM-калькуляторы

## ⚠️ Риски

- **Размер SFC** — главный: два режима + результаты. Заранее вынести таблицу сравнения,
  если порог близко.
- **Сброс при смене валюты** — реальный дефект, который уже ловили; кейс 6 обязателен.
- **Два fetch** — не смешивать `cbrRates` и `moexRate`; каждый со своим loading и ошибкой.
- **Один раз смонтировать**: `mountCurrencyCalculator` вызывается один раз в `bootstrap()`.
- **Удаление модулей** — после него не должно остаться импортов в `actions.ts`/`main.ts`.

## Что не входит

- metals (следующий этап), Pinia, общий App-роутинг.
- Изменение формул `fx-channels`/`asset`, налогов, текстов валидации.
