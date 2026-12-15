# ТЗ: Stale-while-revalidate для `/api/chart` — мгновенное открытие тикера из БД + фоновое обновление

- **Роль:** Coder (исполнитель) · **Дата:** 2026-12-15 · **База:** `origin/master` HEAD `b8e62fd`
- **Диагноз/запрос:** `docs/ai/prompt-chart-stale-while-revalidate.md` (`b8e62fd`); **вердикт архлидера:** Вариант C (серверный SWR + ограниченный re-GET клиента), см. §0.
- **Новые npm-зависимости:** 0 · **Миграции SQLite:** 0 (только существующие `chart_candles_daily` / `chart_feed_meta`)
- **Гигиена:** файлы < 300 строк, функции < 80 строк (`AGENTS.md` §6.1); `git add` строго поимённо (без `git add -A` / `git add .`); WIP владельца не трогать.
- ⚠️ **Жалоба владельца (обоснование):** открытие тикера с историей в БД долгое — сервер синхронно ждёт провайдера (замер: `xauusd` 12,1 с, каскад Yahoo→Tiingo→FMP; `SBER.TQBR` 0,07 с — ISS быстрый), а клиент при смене тикера обнуляет `candles.value = []`. Нужно: график из БД мгновенно, обновление — фоном.

---

## Шаг 0 (обязательный, до правок кода)

1. Сверить HEAD и объёмы:
```bash
git log --oneline -10
wc -l server/chart-feed.ts server/chartRoutes.ts server/__tests__/chart-feed.test.ts \
      src/app/components/useChartData.ts src/app/components/ChartToolbar.vue \
      src/app/components/ChartView.vue src/shared/types.ts
```
(Внимание: `server/chart-feed.ts` уже у потолка ~289 стр., `loadChartSeriesInner` ~81 стр. — **вынос `server/chart-feed-swr.ts` обязателен**, дописывать SWR внутрь `chart-feed.ts` запрещено.)
2. Проверить в `server/chart-feed.ts`: как устроена запись `chart_feed_meta` (поля `lastErrorAt`, `earliestExhausted` / `requestedFrom` или аналог для `cachedCovers`); используется ли `db.transaction(...)` при upsert свечей и метаданных (если нет — обернуть в транзакцию); какие потребители кроме ChartView читают `/api/chart` (`grep -rn "/api/chart" src/ server/`) — новое опциональное поле `revalidating?: boolean` должно быть обратно совместимо со всеми.
3. Проверить, в какой CSS-файл (< 300 стр., **НЕ `chart-workspace.css`**!) положить 4–6 строк стилей для анимации иконки/бейджа в `ChartToolbar.vue`.

---

## §1. Blast Radius и бюджеты строк

| Файл | Бюджет | Изменения |
|---|---:|---|
| `server/chart-feed-swr.ts` | новый → < 140 | Реестр `inFlightByTicker: Map<string, InFlightEntry>` (ключ — строго `ticker`, без force), `lastBgAttemptAt: Map<string, number>`, счётчик `activeBgCount`, константы `MAX_BG_REVALIDATIONS = 3`, `BG_MIN_RETRY_MS = 60_000`; функции `isRevalidating(ticker)`, `runSerializedFetch(...)`, `tryStartBackgroundRevalidate(...)`, `resetSwrStateForTest()` |
| `server/chart-feed.ts` | < 270 (`loadChartSeriesInner` < 70) | Перевести `loadChartSeriesInner` на `chart-feed-swr.ts`; добавить `revalidating: boolean` в возвращаемый тип; ветка SWR при `stored.length > 0 && !force`; защита от вечного бэкфилла при `cachedCovers === false` |
| `server/chartRoutes.ts` | < +5 стр. | Пробросить `revalidating` в JSON-ответ `GET /api/chart` (если роут фильтрует поля) |
| `src/shared/types.ts` (или локальный интерфейс ответа `/api/chart`) | < +3 стр. | Добавить опциональное `revalidating?: boolean` |
| `src/app/components/chart-session-cache.ts` | новый → < 90 | LRU-кеш `MAX_SESSION_TICKERS = 20` (get/set/patchLastBar/clear), `hasCandlesChanged(prev, next)`, константа `REVALIDATE_DELAYS_MS = [2000, 4000, 6000, 10000]` |
| `src/app/components/useChartData.ts` | < 275 | Сессионный кеш без сброса `candles.value = []` при переключении; `revalidating = ref(false)`; ступенчатый re-GET по `REVALIDATE_DELAYS_MS` при `res.revalidating === true` с `requestSeq` и `AbortController`; no-op при `!hasCandlesChanged`; сохранение visibleRange при фоновом обновлении |
| `src/app/components/ChartToolbar.vue` + CSS | < 250 | Проп `revalidating: boolean`; мягкое вращение иконки «Обновить» при `revalidating`; спокойный индикатор «Кеш» (с tooltip даты последнего бара) при `stale && !revalidating` |
| `src/app/components/ChartView.vue` | < +5 стр. | Прокинуть `revalidating` из `useChartData` в `ChartToolbar` |
| `server/__tests__/chart-feed.test.ts` + клиентский тест | < 290 / новый < 140 | Фикс датозависимого `tradeDayLag` + 7 обязательных сценариев (см. §4) |

---

## §2. Алгоритм (псевдокод)

### 2.1 Серверная координация (`server/chart-feed-swr.ts`)

```
InFlightEntry = {
  promise: Promise<FetchOutcome>,
  provider: string | undefined,   // undefined = "auto"
  fromDate: string,
  isBackground: boolean,
}

// Синхронный путь (refresh=true ИЛИ stored.length === 0):
async function runSerializedFetch(ticker, reqProvider, reqFrom, fetcher):
  existing = inFlightByTicker.get(ticker)
  if existing:
    sameProvider = (reqProvider === undefined) || (existing.provider === reqProvider)
    coversRange  = existing.fromDate <= reqFrom
    if sameProvider && coversRange:
      return await existing.promise           // дедупликация с идущим фоном!
    // Другой провайдер или более глубокий диапазон → ждём завершения записи в SQLite:
    await existing.promise.catch(() => undefined)

  // После await проверяем снова на случай конкурентного запуска
  entry = createEntry(reqProvider, reqFrom, isBackground=false, fetcher)
  inFlightByTicker.set(ticker, entry)
  try:
    return await entry.promise
  finally:
    if inFlightByTicker.get(ticker) === entry:
      inFlightByTicker.delete(ticker)

// Фоновый SWR-путь (stored.length > 0 && !force):
function tryStartBackgroundRevalidate(ticker, reqProvider, reqFrom, now, fetcher) -> boolean:
  if inFlightByTicker.has(ticker):
    return true // фон или синхронный fetch уже идёт
  lastAttempt = lastBgAttemptAt.get(ticker) ?? 0
  if now - lastAttempt < BG_MIN_RETRY_MS:
    return false // анти-шторм cooldown 60 с
  if activeBgCount >= MAX_BG_REVALIDATIONS:
    return false // глобальный потолок фоновых задач (3)
  lastBgAttemptAt.set(ticker, now)
  activeBgCount += 1
  entry = createEntry(reqProvider, reqFrom, isBackground=true, async () => {
    try:
      return await fetcher() // внутри пишет в SQLite + writeFeedMeta (или error backoff)
    catch err:
      console.warn("[chart-feed] background revalidate failed:", ticker, err)
      return { ok: false, error: err }
    finally:
      activeBgCount = Math.max(0, activeBgCount - 1)
      if inFlightByTicker.get(ticker) === entry:
        inFlightByTicker.delete(ticker)
  })
  inFlightByTicker.set(ticker, entry)
  void entry.promise // ошибка уже перехвачена выше → 0 UnhandledPromiseRejection
  return true
```

### 2.2 Диспетчер (`server/chart-feed.ts` → `loadChartSeriesInner`)

```
1. Прочитать stored и meta из SQLite (как сейчас).
2. Вычислить ttl (FEED_TTL_MS / BEHIND_TTL_MS), isFresh = metaIsFresh(meta, ttl),
   inBackoff = isInErrorBackoff(meta, now, ERROR_BACKOFF_MS),
   covers = cachedCovers(stored, meta, reqFrom).
   // Защита от вечного бэкфилла: если meta уже фиксирует, что провайдер не дал
   // баров раньше stored[0].date при запросе <= reqFrom (и в пределах TTL), covers = true.

3. Ветка А — свежий кеш (без изменений):
   if !force && stored.length > 0 && isFresh && covers:
     return { ...fromStored, cached: true, stale: false, revalidating: false }

4. Ветка Б — SWR fast-path (НОВОЕ):
   if !force && stored.length > 0:
     if inBackoff && !isRevalidating(ticker):
       return { ...fromStored, cached: true, stale: true, revalidating: false }
     revalidating = tryStartBackgroundRevalidate(
       ticker, reqProvider, reqFrom, now, () => fetchFreshAndPersist(...)
     )
     return { ...fromStored, cached: true, stale: true, revalidating }

5. Ветка В — синхронный fetch (force === true ИЛИ stored.length === 0):
   outcome = await runSerializedFetch(
     ticker, reqProvider, reqFrom, () => fetchFreshAndPersist(...)
   )
   // При успехе: revalidating: false, stale: false (или как сейчас при lag).
   // При ошибке и stored.length > 0: вернуть stored с cached: true, stale: true, revalidating: false.
   // При ошибке и stored.length === 0: вернуть ошибку (как сейчас).
```

### 2.3 Клиент (`chart-session-cache.ts` + `useChartData.ts`)

При смене ticker (не force):
1. Увеличить `requestSeq`; отменить активный `AbortController` и таймер re-GET (`clearRevalidateTimer`).
2. Проверить `sessionCache.get(ticker)`:
   - Если **ЕСТЬ** в сессионном кеше: сразу подставить `cached.candles` (0 мс, БЕЗ `candles.value = []` и БЕЗ полноэкранного loading), поставить `stale.value = cached.stale`, `revalidating.value = true` (до ответа GET).
   - Если **НЕТ** в сессионном кеше: не обнулять старые candles мгновенно, если не требуется очисткой графика, либо оставить мягкий loading-флаг (ответ из SQLite придёт за ~10 мс); после ответа заменить на новые.
3. Выполнить GET `/api/chart?ticker=...` (без `refresh=true`):
   - Если `requestSeq` устарел (пользователь уже ушёл на другой тикер): обновить `sessionCache.set(reqTicker, data)`, но **НЕ трогать активные refs**! Выход.
   - Записать `sessionCache.set(ticker, data)`.
   - Если `prevTicker === ticker && !hasCandlesChanged(candles.value, data.points)`: обновить только флаги `stale` / `revalidating` / `provider` (без перезаписи `candles.value`!).
   - Иначе обновить `candles.value = data.points` (если это фоновый re-GET того же тикера — не вызывать fit/reset, сохранить текущий visibleRange как в TD-56).
4. Если `data.revalidating === true`:
   - Поставить `revalidating.value = true`.
   - Запланировать следующий re-GET через `REVALIDATE_DELAYS_MS[attempt]` (2s → 4s → 6s → 10s).
   - После исчерпания 4 попыток: `revalidating.value = false`; если `stale === true`, передать управление существующему `scheduleStaleRetry` (если он включён).
5. Если `data.revalidating === false`: `revalidating.value = false`; `clearRevalidateTimer()`.
6. При явном `refresh(force=true)` или выборе провайдера: отменить таймер re-GET; сделать синхронный GET с `refresh=true`; обновить sessionCache и `candles.value`.
7. В `onUnmounted` / `onScopeDispose`: отменить таймер re-GET и AbortController.

---

## §3. Граничные случаи и защита архитектуры

- **Гонка записи в SQLite:** ключ `inFlightByTicker` строго по `ticker` (без `force` и без `provider`), а разные provider сериализуются последовательно — смешивание баров разных провайдеров (PK `(ticker, trade_date)`) и гонка `writeFeedMeta` исключены. Upsert свечей и `writeFeedMeta` — в транзакции SQLite.
- **Тихие сбои и утечки промисов:** внутри `tryStartBackgroundRevalidate` исключения перехватываются с `console.warn` + записью `ERROR_BACKOFF_MS` в `chart_feed_meta`; счётчик `activeBgCount` и `inFlightByTicker` чистятся в `finally`. Никаких `.catch(() => {})` (`AGENTS.md` §7).
- **Защита от вечного бэкфилла (`cachedCovers === false`):** если провайдер уже опрошен с глубиной `<= reqFrom`, но вернул самую раннюю дату позже `reqFrom` (молодой инструмент), повторный запрос в пределах TTL обязан считать покрытие достаточным (`revalidating: false`), а не зацикливать фоновую догрузку.
- **Стабильность экрана при приходе фоновых баров:** при фоновом обновлении не сбрасывать масштаб/зум/прокрутку пользователя (если бары добавились слева при бэкфилле — проверить, чтобы `useChartRender` не перепрыгивал в начало истории, а сохранял видимое окно справа).
- **Чистый UI (`ChartToolbar.vue`):** при `stale === false && revalidating === false` никаких лишних бейджей; при `revalidating === true` — вращение иконки «Обновить» (aria-busy / title); при `stale === true && !revalidating` — спокойный бейдж «Кеш» с title (дата последнего бара + подсказка «Обновить»). Никаких `v-html`, `alert()`, `onXxx`-пропов и правок `chart-workspace.css`.
- **Совместимость со сторонними вызовами `/api/chart`:** ленивый бенчмарк IMOEX (`useChartData`) и все остальные потребители `/api/chart` автоматически ускоряются, т.к. `revalidating` — опциональное поле, а формат `points` не меняется.

---

## §4. Обязательные тесты

**Фикс датозависимого теста (`server/__tests__/chart-feed.test.ts`):**
`tradeDayLag("IMOEX", "2026-12-11")` — передать явный `now` (или зафиксировать `vi.useFakeTimers()` / `vi.setSystemTime`), проверить зелёный прогон на любой системной дате (включая 2026-12-15 и выходные).

**Серверные тесты SWR (`server/__tests__/chart-feed.test.ts` или `chart-feed-swr.test.ts`):**
1. SWR fast-path: устаревший кеш (`stored.length > 0`, `!force`) с управляемым deferred-фетчером → `loadChartSeries` резолвится **до** завершения фетчера с `{ points: stored, cached: true, stale: true, revalidating: true }`; после резолва фонового фетчера следующий вызов отдаёт свежие свечи с `{ stale: false, revalidating: false }`.
2. Пустая БД: `stored.length === 0` → ждёт фетчер синхронно, отдаёт свежие свечи с `revalidating: false`.
3. Дедупликация auto + `refresh=true`: активный фон по xauusd + параллельный `refresh=true` с тем же провайдером → фетчер вызван 1 раз, `refresh=true` ждёт его результата.
4. Сериализация смены провайдера: активный фон по xauusd (провайдер A) + `refresh=true` (провайдер B) → старт B строго после завершения A (порядок событий `["A:start", "A:end", "B:start", "B:end"]`).
5. Ошибка фона + `ERROR_BACKOFF_MS`: фоновый фетчер падает → нет `UnhandledPromiseRejection`, повторный запрос отдаёт stored с `{ stale: true, revalidating: false }` и не дёргает фетчер.
6. Лимит `MAX_BG_REVALIDATIONS = 3`: при 3 висящих фоновых тикерах 4-й устаревший тикер сразу отдаёт stored с `revalidating: false` (4-й фетчер не стартует); явный `refresh=true` на 4-м тикере выполняется синхронно.
7. Бэкфилл `cachedCovers === false`: непустая БД → мгновенный ответ с `revalidating: true` + фоновый бэкфилл; при исчерпанной глубине «молодого» тикера повторный вызов не запускает бесконечный ревалидейт.

**Клиентский тест (`src/app/components/__tests__/chart-session-cache.test.ts`):**
- LRU-вытеснение при > 20 тикерах;
- `hasCandlesChanged`: идентичный массив → false; изменение close последнего бара / добавление бара / расширение слева → true;
- `REVALIDATE_DELAYS_MS = [2000, 4000, 6000, 10000]`.

---

## §5. Definition of Done (AGENTS.md §9, полный)

- [ ] `npm run typecheck` и `npm run typecheck:node` — exit 0
- [ ] `npm test` — все тесты зелёные (включая починенный `tradeDayLag` и все новые тесты SWR/кеша)
- [ ] `npm run build` succeeds → `dist/` + `dist/server/server.js` созданы
- [ ] dev-smoke: `pnpm dev` поднимает `:5173` и `:7777`; `GET /` = 200, `/api/*` отвечают
- [ ] `docker build .` — не требуется (dev-only)
- [ ] Ручной смок «Графика» (обе темы):
  - открытие `xauusd` с истёкшим TTL → график рендерится < 200 мс из БД (`revalidating: true`), иконка «Обновить» мягко вращается; после завершения фонового FMP-запроса (через 2–12 с) свечи тихо обновляются без скачка масштаба и вращение останавливается;
  - переключение `xauusd` → `SBER.TQBR` → `xauusd` → мгновенно без кадра пустого экрана (сессионный кеш);
  - клик «Обновить» (`refresh=true`) → синхронное обновление;
  - при сбое провайдера (`stale: true, revalidating: false`) → график из БД виден, в тулбаре спокойный индикатор «Кеш» с датой последнего бара, цикл re-GET не крутится бесконечно.
- [ ] Все 4 калькулятора и остальные вкладки без регрессий; в `index.html` нет лишних id
- [ ] Все новые/изменённые файлы строго < 300 строк, функции < 80 строк; `chart-workspace.css` не затронут
- [ ] `grep -rn "as any\|@ts-ignore" src/ server/` → 0; `v-html` = 0; тихих `.catch(() => {})` = 0; новых npm-зависимостей = 0
- [ ] Секреты только из `.env` и только на сервере; в ответах `/api` их нет
- [ ] Коммит строго поимённым `git add` (не трогать чужой WIP); диф минимален (§6.7); любые `shortcut:` зафиксированы в `docs/tech-debt.md` (§6.8)
- [ ] Отчёт кодера завершается списком пропущенного и оставшихся рисков

---

## §6. Вне объёма

- SSE / новые транспорты уведомлений (отклонены архитектором, `AGENTS.md` §6.7).
- Смена TTL (`FEED_TTL_MS`/`BEHIND_TTL_MS`) — не менять, это контракт.
- UI-бейджи для других вкладок (Рынок и т.п.) — только «График».
