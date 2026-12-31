# ТЗ: RMLI R4.2 — фикс пагинации MOEX ISS, меток блоков A–F, ERP/Brent в R4A, каузальной климатологии BSS и UX/кэш-хвостов

- **Статус:** утверждено архлидером (аудит R1–R4.1 + живая сверка MOEX ISS)
- **База:** `1cefdf1` (`origin/master`, 201 тест-файл / 1946 тестов, 19 таблиц SQLite, 68 маршрутов)
- **Объём:** **1 атомарный коммит** (`0` новых зависимостей, `0` миграций SQLite, `0` правок `.vue`/`.css`)
- **Цель:** закрыть 3 P1-дефекта и 4 P2-дефекта независимого аудита R1–R4.1 без ослабления OOS-гейтов и без нарушения инвариантов `AGENTS.md` / `TD-49`.

---

## Шаг 0 кодера (обязательно до первой правки)

1. `git log -5 --oneline` — убедиться, что HEAD = `1cefdf1` (или коммит добавления этого ТЗ поверх `1cefdf1`).
2. `wc -l server/rmli-iss-sync.ts server/rmli-extended.ts server/rmli-routes.ts src/shared/rmli-view-model.ts src/shared/rmli-incremental.ts src/shared/rmli-calibration.ts src/app/components/useRmliPanel.ts scripts/import-vintage-seed.mjs`.
3. Никакого `git add -A` / `git add .` — индексировать строго поимённо файлы из §1.

---

## 1. Карта изменений и бюджеты строк (жёсткий потолок `< 300` стр. / `< 80` стр. функция)

| Файл | Было | Бюджет | Суть изменений |
|---|---:|---:|---|
| `server/rmli-iss-sync.ts` | 173 | `≤ 190` | **P1-1:** `RUSFAR_MAX = 300`; `parseIssHistoryPage` возвращает `{ points, rawCount }`; `fetchAllPages` завершается строго по `rawCount < PAGE_SIZE` |
| `src/shared/rmli-view-model.ts` | 284 | `≤ 286` | **P1-2:** синхронизация `RMLI_BLOCK_LABELS` (`A–F`) с каноническим `RMLI_CORE10_SPECS` |
| `src/shared/rmli-incremental.ts` | 225 | `≤ 228` | **P1-3:** добавить `"brent_rub"` в `RmliDerivedId`; перевести `brent_rub` на `{ kind: "derived", derivedId: "brent_rub" }` и `transform: "log_ret_21d"` |
| `server/rmli-extended.ts` | 160 | `≤ 185` | **P1-3:** `erpProxy` вычитает `r / 100` (`PCT_TO_DECIMAL = 100`); `brentRub` (`cb.f × USDRUB.CBR`, `strictly_prior_day`); `MARKET_AGE_DAYS = 15` |
| `src/shared/rmli-calibration.ts` | 265 | `≤ 280` | **P2-1:** строго каузальная расширяющаяся климатология `pClimatology` (`s + h ≤ t`) в `annotateCausal` и `sliceMetrics` |
| `src/app/components/useRmliPanel.ts` | 121 | `≤ 125` | **P2-2:** локальный `const capturedHorizon = horizon.value` до `await` в `captureSnapshot()` |
| `server/rmli-routes.ts` | 181 | `≤ 186` | **P2-3:** сброс `clearRmliForecastCache(database)` в `GET /api/rmli/forecast` при `req.query.refresh === "1" \|\| req.query.refresh === "true"` |
| `scripts/import-vintage-seed.mjs` | 162 | `≤ 170` | **P2-4:** `loadToken` проверяет `.env` и `server/.env` (со снятием кавычек у значения) |
| `src/shared/__tests__/rmli-view-model.test.ts` | 175 | `≤ 190` | Обновить ожидание `tiles[0]` + тест инварианта 6 блоков `RMLI_CORE10_SPECS ↔ RMLI_BLOCK_LABELS` (**RM-T36**) |
| `src/shared/__tests__/rmli-incremental.test.ts` | 155 | `≤ 160` | Обновить `expect(bySource("derived")).toBe(7)` |
| `server/__tests__/rmli-r42-fixes.test.ts` *(новый)* | 0 | `≤ 210` | Golden-тесты **RM-T35, RM-T37, RM-T38, RM-T39, RM-T40** (`:memory:` SQLite, `0` сети) |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | auto | auto | Только вывод `pnpm docs:sync` (счётчик тест-файлов `201 → 202`) |

### Anti-scope (`+0` строк — НЕ трогать)
- `src/shared/rmli-types.ts` (коды блоков `A–F` в `RMLI_CORE10_SPECS` — канон, не менять!), `src/shared/rmli-macro-state.ts`, `src/shared/rmli-ridge.ts`, `src/shared/rmli-stats.ts`, `server/rmli-dataset.ts`, `server/rmli-series.ts`, `server/rmli-forecast.ts`, `server/rmli-snapshot.ts`, `server/server.ts`, `server/db.ts`.
- Все `.vue` и `.css` файлы (включая `RmliPanel.vue`, `RmliMarketCard.vue`, `AdvisorRmliBridgeCard.vue`).
- Watch-list (`rmli-models.test.ts = 290/300`, `rmli-iss-sync.test.ts = 266/300`) — новые тесты класть в `server/__tests__/rmli-r42-fixes.test.ts`.
- Любые файлы GLI и `docs/plan-global-russia-transmission.md`.

---

## 2. Спецификация правок

### 2.1. P1-1 — Пагинация MOEX ISS и лимит `RUSFARCNY` (`server/rmli-iss-sync.ts`)

1. Поднять константу:
   ```ts
   /** Репо-ставка юаня в дефиците 2024 пробивала 100% годовых: допуск [-5..300]. */
   const RUSFAR_MIN = -5;
   const RUSFAR_MAX = 300;
```
Выделить чистый разбор страницы (экспортируемая сигнатура parseIssHistoryColumn сохраняется на 100% для обратной совместимости):
```ts
export interface IssParsedPage {
  points: Array<{ date: string; value: number }>;
  rawCount: number;
}

export function parseIssHistoryPage(
  raw: unknown,
  columnName: string,
  allowNonPositive = false,
): IssParsedPage {
  const table = historyTableOf(raw);
  const columns = Array.isArray(table.columns) ? table.columns as unknown[] : [];
  const rows = Array.isArray(table.data) ? table.data as unknown[] : [];
  // ... существующий цикл валидации строк без изменений ...
  return { points: out, rawCount: rows.length };
}

export function parseIssHistoryColumn(
  raw: unknown,
  columnName: string,
  allowNonPositive = false,
): Array<{ date: string; value: number }> {
  return parseIssHistoryPage(raw, columnName, allowNonPositive).points;
}
```
В fetchAllPages:
```ts
const { points, rawCount } = parseIssHistoryPage(await resp.json(), def.column, def.isRepoRate);
all.push(...points);
if (rawCount < PAGE_SIZE) return all;
```
Инвариант: если на странице 100 сырых строк и у всех YIELD === null (points.length === 0, rawCount === 100), пагинация продолжается на start += 100; аналогично при 1 отброшенном выбросе (points.length === 99, rawCount === 100). Остановка — строго при rawCount < PAGE_SIZE или page === MAX_PAGES - 1.
2.2. P1-2 — Синхронизация меток блоков A–F (src/shared/rmli-view-model.ts)
RMLI_CORE10_SPECS в src/shared/rmli-types.ts не меняется (RMLI_t и activeBlocks = 6/6 остаются инвариантными). Исправить RMLI_BLOCK_LABELS в src/shared/rmli-view-model.ts:92-99 в точное 1-к-1 соответствие фактическому составу блоков:
```ts
export const RMLI_BLOCK_LABELS: Readonly<Record<RmliBlockId, string>> = {
  A: "Кривая ОФЗ",            // ofz_10y, ofz_slope_10y2y
  B: "Ставка и ликвидность",  // rate_expect_1y, ruonia_spread
  C: "Инфляционные ожидания", // infl_expect
  D: "Валютный импульс",      // cny_rub_mom
  E: "Экспорт и нефть",       // fx_exporter_sales, urals_rub
  F: "Деньги и кредит",       // m2x_yoy, corp_gspread
};
```
Все 6 строк нейтральны и проходят существующий regex-замок RMLI_TONE_BANNED_RE.
2.3. P1-3 — Размерность erp_proxy и вычисление brent_rub (src/shared/rmli-incremental.ts, server/rmli-extended.ts)
В src/shared/rmli-incremental.ts:
Добавить "brent_rub" в union RmliDerivedId.
Заменить строку brent_rub в RMLI_EXTENDED_SPECS:
```ts
{ id: "brent_rub", labelRu: "Brent в рублях (cb.f × USD/RUB ЦБ)", source: { kind: "derived", derivedId: "brent_rub" }, transform: "log_ret_21d" },
```
В server/rmli-extended.ts:
Импортировать readCbrFxMap из ./rmli-series.
Константы: const MARKET_AGE_DAYS = 15; (выровнять с R4.1 под новогодние каникулы), const PCT_TO_DECIMAL = 100;.
В erpProxy: заменить - (r as number) на - (r as number) / PCT_TO_DECIMAL.
Проверка масштаба: ln(MCFTR_t/MCFTR_{t-252}) − ln(IMOEX_t/IMOEX_{t-252}) ≈ 0.09..0.11, RU05Y / 100 ≈ 0.14..0.16 → erpProxy ≈ −0.05 (доли, сопоставимые размерности).
Добавить brentRub(db, axis):
```ts
/** Brent в рублях: cb.f × USDRUB ЦБ (оба strictly_prior_day, TD-49 = 0). */
function brentRub(db: Database.Database, axis: readonly string[]): Array<number | null> {
  const brent = rawCandle(db, axis, "cb.f");
  const usdRub = projectDailyAsOf(readCbrFxMap(db, "USD"), axis, "strictly_prior_day", MARKET_AGE_DAYS);
  return axis.map((_, t) => {
    const b = brent[t];
    const fx = usdRub[t];
    return b !== null && b !== undefined && b > 0 && fx !== null && fx !== undefined && fx > 0
      ? b * fx
      : null;
  });
}
```
Подключить case "brent_rub": return brentRub(db, axis); в rawSeriesOf.
2.4. P2-1 — Строго каузальная расширяющаяся климатология для BSS (src/shared/rmli-calibration.ts)
В AnnotatedPoint добавить поле pClimatology: number.
В annotateCausal(points, horizonDays) в том же цикле while (queued < points.length && points[queued]!.t + horizonDays <= p.t) накапливать:
```ts
const done: number[] = [];
let doneYCount = 0;
let doneWins = 0;
let queued = 0;
return points.map((p) => {
  while (queued < points.length && points[queued]!.t + horizonDays <= p.t) {
    const prev = points[queued]!;
    if (prev.residual !== null) done.push(prev.residual);
    if (prev.y !== null) {
      doneYCount += 1;
      if (prev.y > 0) doneWins += 1;
    }
    queued += 1;
  }
  const eligible = done.length >= CAUSAL_MIN_RESIDUALS;
  const effN = Math.max(1, done.length / horizonDays);
  const interval = eligible ? computeConformalInterval(p.yhat, done, effN) : null;
  const pClimatology = doneYCount >= CAUSAL_MIN_RESIDUALS ? doneWins / doneYCount : 0.5;
  return {
    ...p,
    pCal: eligible ? computeCalibratedProbUp(p.yhat, done, effN) : 0.5,
    pClimatology,
    covered: interval !== null && p.y !== null ? p.y >= interval.p10 && p.y <= interval.p90 : null,
    conformalEligible: interval !== null,
  };
});
```
В sliceMetrics(points, horizonDays, market):
Заменить ex-post pBar * (1 - pBar) на строго каузальный Brier климатологии:
```ts
const brierClimatology = meanOf(rows.map((p) => (p.pClimatology - ((p.y as number) > 0 ? 1 : 0)) ** 2));
const brierModel = meanOf(rows.map((p) => (p.pCal - ((p.y as number) > 0 ? 1 : 0)) ** 2));
const bss = brierClimatology <= CLIMATOLOGY_FLOOR ? 0 : 1 - brierModel / brierClimatology;
```
Инвариант честности: pClimatology вычисляется строго на полной истории points до среза post2022 по фактам s + h ≤ t, то есть имеет ровно тот же каузальный горизонт информации, что и pCal. Пороги гейтов (bss > 0, net > 0, count ≥ 40) не ослабляются.
2.5. P2-2 — Захват горизонта до await (src/app/components/useRmliPanel.ts)
В captureSnapshot():
```ts
const capturedHorizon = horizon.value;
```
Передавать capturedHorizon в body: JSON.stringify({ horizon: capturedHorizon }) и в formatHorizonLabel(capturedHorizon) при статусе 201.
2.6. P2-3 — Поддержка ?refresh=1 на сервере (server/rmli-routes.ts)
В обработчике GET /api/rmli/forecast:
```ts
app.get("/api/rmli/forecast", (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const wantsRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    if (wantsRefresh) clearRmliForecastCache(database);
    res.json(buildRmliForecastPayload(database));
  } catch (err) {
    console.error("rmli forecast failed:", (err as Error).message);
    res.status(500).json({ error: "rmli_forecast_error" });
  }
});
```
2.7. P2-4 — Поиск .env в корне и в server/.env (scripts/import-vintage-seed.mjs)
В loadToken(args):
```js
const ENV_CANDIDATES = ['.env', 'server/.env'];
```
Перебрать for (const rel of ENV_CANDIDATES): если файл существует и содержит ^DATA_TOKEN=(.+)$, вернуть значение со снятием пробелов и опциональных обрамляющих кавычек (replace(/^["']|["']$/g, '')). В сообщении об ошибке упомянуть .env / server/.env.
3. Golden-тесты (обязательны, 0 сети, :memory: SQLite)
RM-T35 (server/__tests__/rmli-r42-fixes.test.ts):
(a) Пагинация через пустую по YIELD страницу: фейковый fetcher отдаёт на start=0 100 строк с YIELD = null, а на start=100 3 строки с YIELD = 17.78 → refreshRmliIssSeries не обрывается на странице 0 и записывает все 3 строки в rmli_iss_daily.
(б) Пик RUSFARCNY > 100 и пагинация с выбросом: на start=0 99 валидных баров (вкл. 185.5) + 1 невалидный (999), всего rawCount = 100; на start=100 ещё 2 бара (1.12) → все 99+2 = 101 бар записаны (пик 185.5 принят, 999 отброшен, вторая страница дочитана).
RM-T36 (src/shared/__tests__/rmli-view-model.test.ts):
Обновить tiles[0] ("Кривая ОФЗ"), проверить все 6 блоков A..F: каждый блок в RMLI_BLOCK_LABELS непуст в RMLI_CORE10_SPECS, tiles[1].label === "Ставка и ликвидность", tiles[2].label === "Инфляционные ожидания", tiles[3].label === "Валютный импульс", tiles[4].label === "Экспорт и нефть", tiles[5].label === "Деньги и кредит", и RMLI_TONE_BANNED_RE не срабатывает ни на одной метке.
RM-T37 (server/__tests__/rmli-r42-fixes.test.ts):
erp_proxy в долях: засеять MCFTR (+20% за 252 дн.), IMOEX (+10% за 252 дн.) и RU05Y = 15 (проценты) → сырой erp_proxy близок к ln(1.2) − ln(1.1) − 0.15 ≈ −0.063, а не −14.9; итоговая колонка erp_proxy в buildRmliExtendedColumns имеет конечные значения.
brent_rub без SYN:BRENT_RUB: засеять cb.f (80) и cbr_fx_history_daily USD (90) (при 0 строк SYN:BRENT_RUB в chart_candles_daily) → колонка brent_rub в buildRmliExtendedColumns непуста и имеет конечные Z-значения; TD-49 (SELECT COUNT(*) FROM chart_candles_daily WHERE ticker = 'SYN:BRENT_RUB') = 0.
RM-T38 (server/__tests__/rmli-r42-fixes.test.ts):
Каузальная климатология BSS (anti-look-ahead): синтетическая серия OOS-точек, где первые 40 точек имеют y < 0 (базовая доля 0), а следующие 60 точек (post-2022) имеют y > 0 в 80% случаев (резкая смена режима):
на первой точке нового режима pClimatology строго равно прошлой доле (0), а не будущему ex-post среднему 0.80;
изменение исходов будущих точек t > t0 не меняет pClimatology в точке t0 (побитовое равенство).
RM-T39 (server/__tests__/rmli-r42-fixes.test.ts):
?refresh=1 на GET /api/rmli/forecast: два подряд GET /api/rmli/forecast без refresh возвращают одинаковый generatedAt (кэш-хит), а GET /api/rmli/forecast?refresh=1 пересчитывает и возвращает новый generatedAt (используй задержку ≥ 2 мс или vi.useFakeTimers()/vi.advanceTimersByTime(5)).
RM-T40 (server/__tests__/rmli-r42-fixes.test.ts):
Проверка src/shared/__tests__/rmli-incremental.test.ts: expect(bySource("derived")).toBe(7) проходит без ошибок. (При желании — тест на useRmliPanel или проверка capturedHorizon статически + в ручном смоке.)
4. Definition of Done (обязательно перед сдачей)

pnpm typecheck и pnpm typecheck:node — exit 0

pnpm test — все тесты зелёные (202 файла)

pnpm build — exit 0

pnpm docs:sync && pnpm docs:check — актуально

grep -rn "as any\|@ts-ignore\|@ts-expect-error" src/ server/ → 0

Все изменённые и новые файлы строго в бюджетах §1 (< 300 стр. / < 80 стр. функция); anti-scope +0 строк

В коммит включены строго файлы §1 (никакого git add -A, без docs/plan-global-russia-transmission.md)
Пост-деплойный прогон владельца на живой БД (после коммита R4.2)
Вызвать POST /api/rmli/sync-iss с телом {"full": true} — убедиться, что YIELD:RUCBTRAA3YNS и RUSFARCNY (включая осенний пик 2024 и 2025–2026) загружены полностью.
Снять GET /api/rmli/forecast?refresh=1 → прислать архлидеру сводку по RMLI_t (10/10 факторов, 6/6 блоков, корректные подписи A–F), и таблицу OOS (BSS, NetAnn, HitRate, status) по всем 3 горизонтам h=21 / 63 / 126.
Прогнать npx tsx scripts/rmli-research-report.ts --incremental → проверить, что erp_proxy и brent_rub живые, и прислать топ кандидатов с вердиктом DM + BY-FDR.
