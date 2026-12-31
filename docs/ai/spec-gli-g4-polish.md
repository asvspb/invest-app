# Микро-ТЗ: Полиш GLI G4 — приоритет slug и `TRIM(author)` в Polymarket-резолвере + HTTP-тест `resolve-events { sync: true }`

- **Базовый коммит:** `c8d6780` (`origin/master`; 212 файлов / 2037 тестов, 75 маршрутов, 115 SFC, max `TD-77`)
- **Роль-автор:** Architect & TechLead
- **Поставка:** **1 коммит** (`fix(gli): G4 P2 polish — notes-first slugOf, TRIM(author) SQL и HTTP-тест resolve-events sync`)
- **Зависимости / БД / UI / TD:** `0` новых npm-зависимостей, `0` миграций SQLite, `0` правок UI/CSS, `0` новых маршрутов, `0` новых `TD-*`

---

## Шаг 0 (обязательно для исполнителя до правок)

1. Проверить чистое рабочее дерево поверх коммита с этим ТЗ (`c8d6780` + ТЗ).
2. Не использовать `git add -A` / `git add .` — индексировать только поименованные файлы из §1.

---

## 1. Blast Radius и бюджеты строк (`< 300` / файл, `< 80` / функция)

| Файл | Было (`c8d6780`) | Цель | Суть изменений |
|---|---:|---:|---|
| `server/polymarket-resolve.ts` | 152 | ≤ 165 | `SLUG_RE`, приоритет `notes` в `slugOf`, валидация слага из `author`, `TRIM(f.author)` в SQL |
| `server/gli-routes.ts` | 158 | ≤ 162 | Проброс `syncOptions?.fetcher` в `handleResolveEvents` → `resolveClosedPolymarketEvents` |
| `server/__tests__/gli-polymarket-resolve.test.ts` | новый | ≤ 130 | Кейсы `GL-T30`: приоритет `notes`-слага, отклонение заголовка в `author`, `TRIM(f.author)`, HTTP-тест `POST /api/gli/resolve-events { sync: true }` |
| `AGENTS.md`, `README.md`, `docs/project-state.md` | — | авто | Только через `pnpm docs:sync` (обновление счётчика тестов) |

**Anti-Scope (строго `+0` строк):** все остальные файлы репозитория, включая `server/__tests__/gli-stage4.test.ts` (`274L`, не доводить до watch-list), `server/snapshots.ts` (`292L`), `server/score.ts`, `src/**`, `docs/tech-debt.md`.

---

## 2. Спецификация изменений (псевдокод)

### 2.1. `server/polymarket-resolve.ts`

1. Добавить константу валидации слага вверху модуля:
   `SLUG_RE = /^[a-z0-9][a-z0-9-]*$/`
2. Обновить `slugOf(row: PendingEventRow): string | null` (разрешается экспортировать для прямого юнит-теста или проверять через `resolveClosedPolymarketEvents`):
   ```text
   func slugOf(row) -> string | null:
     // 1. Сначала искать явный slug в notes (slug=... или /market(s)/<slug>)
     notes = row.notes ?? ""
     для каждого re из NOTES_SLUG_PATTERNS:
       m = re.exec(notes)
       если m[1] непуст:
         candidate = m[1].toLowerCase()
         если SLUG_RE.test(candidate) -> вернуть candidate

     // 2. Fallback: из author после префикса "polymarket" — ТОЛЬКО если это валидный slug
     если row.author !== null:
       trimmed = row.author.trim()
       если trimmed.toLowerCase().startsWith("polymarket"):
         fromAuthor = trimmed.slice("polymarket".length).replace(/^[:\s]+/, "").trim()
         если SLUG_RE.test(fromAuthor) -> вернуть fromAuthor

     вернуть null
   ```
   Эффект: человекочитаемый author = "Polymarket: Gold > $4000" больше не перебивает `/markets/will-gold-hit-4000` из notes, а без слага в notes строка безопасно попадает в skipped вместо мусорного HTTP-запроса к Gamma API.
3. В SQL-запросе `resolveClosedPolymarketEvents`:
   - `AND LOWER(TRIM(f.author)) LIKE 'polymarket%'`
   - в `NOT EXISTS`: `AND o.source = 'event_res:' || TRIM(f.author)` (1-к-1 с `eventResolutionSource(author)`).

### 2.2. `server/gli-routes.ts`

Обновить сигнатуру `handleResolveEvents`:

```text
func handleResolveEvents(db, syncOptions, req, res):
  ...
  если body?.sync === true:
    resolveClosedPolymarketEvents(db, syncOptions?.fetcher)
      .then((summary) => res.status(200).json({ mode: "sync", ...summary }))
      .catch(...)
    return
```

В `registerGliRoutes` (строка 156) передать `syncOptions` в `handleResolveEvents(database, syncOptions, req, res)` — ровно по тому же паттерну, что уже используется в `handleSyncVintages`.

---

## 3. Проверочные кейсы GL-T30 (`server/__tests__/gli-polymarket-resolve.test.ts`)

- **Приоритет notes над человекочитаемым author:**
  запись: `author = "Polymarket: Gold > $4000"`, `notes = "https://polymarket.com/market/will-gold-hit-4000"`;
  `resolveClosedPolymarketEvents` запрашивает `slug=will-gold-hit-4000` (не `Gold > $4000`), сохраняет `outcome = 1` под `event_res:Polymarket: Gold > $4000`.
- **Человекочитаемый author без слага в notes → skipped, 0 HTTP-вызовов:**
  запись: `author = "Polymarket: Gold > $4000"`, `notes = "без ссылки"`;
  `summary.checked === 0`, `summary.skipped === 1`, `calls.length === 0`.
- **Пробелы по краям author (`TRIM(f.author)`):**
  запись: `author = " polymarket:will-gold-trim "`, `target_date <= today`;
  1-й вызов резолвит (`resolved === 1`), 2-й вызов исключает запись ещё на уровне SQL `NOT EXISTS` (`checked === 0`, `calls.length === 1`).
- **Сквозной HTTP-тест `POST /api/gli/resolve-events { sync: true }` с инъекцией `syncOptions.fetcher`:**
  - поднять тестовый Express app с `registerGliRoutes(app, db, { fetcher })`;
  - с валидным токеном (или loopback) отправить `POST /api/gli/resolve-events` с `{ sync: true }`;
  - проверить: HTTP 200, `Cache-Control: no-store`, тело `{ mode: "sync", checked: 1, resolved: 1, skipped: 0, errors: [] }`, повторный вызов → `checked: 0, resolved: 0`, а `GET /api/gli/book-audit` возвращает ненулевой `brierSample === 1` и точный `avgBrier`.

---

## 4. Definition of Done (AGENTS.md §9)

- [ ] `pnpm typecheck` и `pnpm typecheck:node` — exit 0
- [ ] `pnpm test` — все тесты зелёные (включая GL-T28b без регрессий и новые GL-T30)
- [ ] `pnpm build` — exit 0
- [ ] `pnpm docs:sync` + `pnpm docs:check` — exit 0
- [ ] Все изменённые/новые файлы < 300 строк, функции < 80 строк
- [ ] Anti-scope строго +0, `grep -rn "as any\|@ts-ignore" src/ server/` → 0
- [ ] 1 чистый коммит с поименованным `git add`
- [ ] Финальный отчёт кодера завершается списком пропущенного и оставшихся рисков

---

### Оставшиеся риски

1. Живой формат ответа Gamma API (`outcomePrices` и `slug`) и ветка `rmli_cny_rub_proxy` на стенде останутся непроверенными до первого реального синка закрытого контракта и выхода `cny_rub` из `abstain` в RMLI.
2. Повторная валидация `SLUG_RE` строчными буквами предполагает, что слаги в `author` в нижнем регистре; если историческая запись содержит `polymarket:Will-Gold-X` в верхнем регистре, она уйдёт в `skipped` (при желании можно делать `.toLowerCase()` до `SLUG_RE.test`, но в текущей БД слаги нижнерегистровые).
