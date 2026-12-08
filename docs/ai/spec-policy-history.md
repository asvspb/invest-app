# ТЗ: История политик и быстрое переключение (`PATCH /api/portfolio/policies/:id/activate` + UI в Портфеле)

- **Дата:** 2026-12-07
- **Роль:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`)
- **База (ориентир):** `origin/master HEAD` (после закрытия Этапа 5 `c537d37`, приватного профиля в env `1c63039`, доната аллокации `a3ce6be` и кнопки «Очистить» `9df4e81`). Аудит архитектуры выполнен по срезу контейнера `9501120` + параметрам живой БД `:7777`; **Шаг 0 кодера обязателен** для сверки точных строк и `wc -l` на локальном `HEAD`.
- **Ограничения (hard):**
  - `src/shared/*` — **0 правок**.
  - Тесты (`*.test.ts`) — **0 правок** (все существующие тесты остаются зелёными; ручные curl- и браузерные кейсы ниже обязательны).
  - Новые npm-пакеты — **0** (`package.json` не трогаем).
  - Существующие контракты `GET /api/portfolio/policies` и `POST /api/portfolio/policies` — **без ломающих изменений**.
  - Каждый новый и изменённый файл `< 300` строк, каждая функция `< 80` строк (`AGENTS.md §6.1`).
  - `as any` / `@ts-ignore` = 0; `alert()` / `v-html` / `innerHTML` = 0; без секретов/PII/`profile_json` в логах (`AGENTS.md §7`).

---

## Шаг 0 (обязательный, до первой правки кода)

Локальный `origin/master HEAD` впереди среза аудита (`9501120`). Перед началом правок кодер обязан выполнить:

```bash
git log --oneline -10
wc -l server/portfolio-store.ts server/portfolio-routes.ts \
      src/app/components/usePortfolio.ts src/app/components/PortfolioView.vue \
      src/styles/portfolio-workspace.css
И проверить на актуальном HEAD:
Точный путь и сигнатуру тост-хелпера из Этапа 5 (c537d37, ориентир src/ui/toast.ts → showToast) и как он уже подключён в PortfolioView.vue.
Текущую разметку .pf-header / .pf-actions в PortfolioView.vue (с учётом c537d37, a3ce6be, 9df4e81).
Текущий размер server/portfolio-store.ts (на 9501120 — 268 строк) и src/app/components/usePortfolio.ts (на 9501120 — 281 строка): если portfolio-store.ts на HEAD уже > 278 строк — проверь, чтобы после добавления activatePolicy файл остался < 298 строк (при риске превышения — вынеси activatePolicy в локальный хелпер или уплотни повторы без изменения контрактов).
Проверить, какие CSS-токены предупреждения (--color-warn* / --warning* и т.п.) определены в src/styles/tokens.css, чтобы не вводить хардкод hex-цветов.
🏗 Архитектурный разбор и решения по открытым вопросам
1. Фактический аудит БД и потребителей is_active = 1
Схема policy_versions (server/portfolio-schema.ts:9-23) уже готова, DDL-миграции не требуются:
Поля: id, version_label (UNIQUE), approved_at, as_of_date, anchor_key_rate, d_stop, d_buffer, profile_json, weights_json, gates_json, notes, is_active (INTEGER NOT NULL DEFAULT 0), индекс idx_policy_active(is_active).
listPolicies(db) возвращает все строки ORDER BY approved_at DESC, id DESC.
approvePolicy(db, input) атомарно в db.transaction(...) сбрасывает is_active = 0 и вставляет новую строку с is_active = 1.
Все 4 серверных потребителя читают активную политику живым SQL-запросом из БД (кэша активной политики в памяти сервера нет):
GET /api/portfolio/policies → шапка Портфеля, целевые доли, дрейф «Факт vs Политика», аллокация.
GET /api/portfolio/rebalance-plan (server/portfolio-rebalance.ts) → целевые веса, профиль, якорная ставка. При попытке подтвердить устаревший план POST /api/portfolio/rebalance/confirm уже проверяет active.id !== input.policyVersionId и возвращает 409 Conflict (встроенная защита от гонки).
GET /api/portfolio/events (server/portfolio-events.ts) → события по дрейфу ключевой ставки (anchor_key_rate) и дюрации.
GET /api/portfolio/nav (server/portfolio-nav.ts) → пересчитывает trigger (normal/L1/L2) по d_stop/d_buffer активной политики относительно последнего NAV. Исторические строки portfolio_nav и hwm_peak при этом не сбрасываются.
Middleware безопасности: app.use("/api/portfolio", requireWriteAccess) в server/server.ts уже покрывает все не-GET/HEAD/OPTIONS запросы, включая PATCH. На клиенте src/app/api-client.ts уже включает "PATCH" в MUTATING_METHODS (автоматически добавляет credentials: "include" и X-Requested-With: fetch, а на 401 write_forbidden отправляет событие auth:required).
2. Решения по открытым вопросам (а), (б), (в)
(а) Размещение секции «История политик»
Решение: Внутри вкладки «Портфель», непосредственно под шапкой .pf-header, в виде сворачиваемой панели, открываемой по кнопке «Политики (N)» в .pf-actions.
Обоснование:
Близость причины и следствия: переключение активной политики мгновенно меняет KPI «Политика и G8», дрейф «Факт vs Политика», диаграмму аллокации, план ребалансировки, события и триггер стопа NAV. Делать это внутри «Портфеля» позволяет сразу видеть новый результат; переключение из «Советника → Гейты» меняло бы другую вкладку вслепую.
Разделение ролей экранов: «Советник» — песочница проектирования и утверждения новых версий (POST). «Портфель» — операционный пульт, где владелец выбирает, какая из утверждённых политик сейчас применяется к реальным позициям (PATCH).
Нулевой визуальный шум по умолчанию: панель свёрнута по умолчанию (historyOpen = false), поэтому KPI-карточки остаются в верхней части экрана. В 1 клик из любой подвкладки Портфеля («Позиции и дрейф», «Динамика NAV», «Ребалансировка», «Журнал») владелец открывает список всех версий. Выносить в 5-ю подвкладку TABS хуже: политика влияет на все 4 подвкладки сразу, а не является отдельной сущностью рядом с журналом.
(б) Активация старой версии: «как есть» или с дисклеймером
Решение: Разрешить активацию любой сохранённой версии «как есть», но в модалке подтверждения обязательно показывать:
Компактный diff «Текущая → Выбранная» (изменённые целевые доли по классам активов, d_stop, d_buffer, anchor_key_rate, as_of_date) — считается чисто на клиенте из уже загруженных PolicyRow (без новых эндпоинтов и без правок src/shared/*).
Явный предупреждающий блок (дисклеймер), если target.as_of_date < active.as_of_date или возраст среза target.as_of_date превышает STALE_POLICY_DAYS = 30 дней: доли и якорная ключевая ставка рассчитаны на старом срезе рынка и могут быть устаревшими; при необходимости стоит утвердить свежую политику в Советнике.
Постоянное пояснение области влияния: пересчитаются «Факт vs Политика», план ребалансировки, события и пороги стопа NAV; исторический HWM и журнал операций не затрагиваются.
Обоснование: запрет отката сломал бы реальные сценарии (случайно утверждена ошибочная версия, аудит дрейфа против прошлой политики). При этом защищённый CTA с явным diff и предупреждением о дате среза исключает случайную активацию устаревшей раскладки.
(в) Удаление / архивирование политик
Решение: Только переключение; удаление и архивирование не реализуются (вынесены в Non-goals).
Обоснование: policy_versions — неизменяемый журнал аудита, на policy_versions.id ссылаются portfolio_transactions.policy_version_id и rebalance_confirmations.policy_version_id. Удаление нарушит ссылочную целостность истории операций, а version_label имеет UNIQUE-ограничение.
🎯 Blast Radius (файлы и лимиты)
Файл	Действие	Бюджет строк	Назначение
server/portfolio-store.ts	изменить	< 295	Добавить activatePolicy(db, policyId) (транзакция, 404, идемпотентность)
server/portfolio-routes.ts	изменить	< 215	Добавить PATCH /api/portfolio/policies/:id/activate + строгая валидация :id
src/app/components/usePortfolio.ts	изменить (+2 стр.)	< 295	Добавить опциональные anchor_key_rate?: number, notes?: string | null в PolicyRow (policies уже экспортируется!)
src/app/components/usePolicyHistory.ts	новый	< 140	Вызов PATCH .../activate через apiFetchRaw, стейт activatingId/policyError, чистые локальные хелперы парсинга weights_json/gates_json, diff и проверки устаревания среза
src/app/components/PortfolioPolicyHistory.vue	новый	< 230	Секция «История политик» + защищённая модалка подтверждения (AppModal) с diff, дисклеймером и inline-ошибкой (в т.ч. 401)
src/app/components/PortfolioView.vue	изменить (+18 стр.)	< 275	Деструктурировать policies, кнопка «Политики (N)» в .pf-actions, смонтировать <PortfolioPolicyHistory>, колбэк полного обновления + showToast
src/styles/portfolio-workspace.css	изменить	без хардкода hex	Стили компактной панели истории, бейджа «Активна», diff-списка и блока предупреждения через CSS-токены из tokens.css
Anti-Scope (строго НЕ трогать):
src/shared/* — 0 правок.
*.test.ts — 0 правок.
package.json, package-lock.json, pnpm-lock.yaml — 0 правок.
server/portfolio-schema.ts, server/portfolio-nav.ts, server/portfolio-rebalance.ts, server/portfolio-events.ts — 0 правок.
GET /api/portfolio/policies и POST /api/portfolio/policies — контракт не меняется.
Удаление/архивирование/редактирование политик и сброс HWM — не реализуются.
📋 Детальное ТЗ (псевдокод и контракты)
Часть 1. Сервер: PATCH /api/portfolio/policies/:id/activate
1.1. server/portfolio-store.ts
Добавить локальный интерфейс (или возвращаемый тип) и функцию activatePolicy:
Text
interface ActivatePolicyResult:
  policy: PolicyRow
  changed: boolean

function activatePolicy(db: Database.Database, policyId: number): ActivatePolicyResult:
  if !Number.isInteger(policyId) || policyId <= 0:
    throw StoreError(400, "invalid policy id")

  tx = db.transaction(() => {
    target = SELECT * FROM policy_versions WHERE id = ?  (param: policyId)
    if !target:
      throw StoreError(404, "policy not found")

    if target.is_active === 1:
      return { policy: target, changed: false }  // идемпотентный no-op, без лишних записей

    UPDATE policy_versions SET is_active = 0 WHERE is_active = 1
    UPDATE policy_versions SET is_active = 1 WHERE id = ?  (param: policyId)
    updated = SELECT * FROM policy_versions WHERE id = ?   (param: policyId)
    return { policy: updated, changed: true }
  })
  return tx()
Требования:
Все SQL-запросы строго параметризованные (?).
Деактивация старой и активация новой выполняются в одной SQLite-транзакции (db.transaction) — инвариант «не более одной is_active = 1» не может сломаться даже при ошибке посередине.
Никаких console.log с profile_json или другими данными политики.
1.2. server/portfolio-routes.ts
Добавить хелпер строгой валидации числового path-параметра (можно переиспользовать с lotIdOf, чтобы не плодить дубли по правилу §6.7):
Text
function parsePositiveId(req: Request, label: string): number:
  raw = String(req.params.id ?? "")
  if !/^\d+$/.test(raw):
    throw StoreError(400, `invalid ${label} id`)
  id = Number(raw)
  if !Number.isSafeInteger(id) || id <= 0:
    throw StoreError(400, `invalid ${label} id`)
  return id
Добавить маршрут рядом с GET/POST /api/portfolio/policies:
Text
app.patch("/api/portfolio/policies/:id/activate", (req, res) => {
  try:
    id = parsePositiveId(req, "policy")
    result = activatePolicy(db, id)
    res.json(result)          // HTTP 200: { policy: PolicyRow, changed: boolean }
  catch (err):
    handleError(res, err)     // 400 / 404 / 500 как в остальных роутах
})
Важные детали:
Не вызывать bodyOf(req): PATCH .../activate не требует тела запроса (пустой body должен приниматься без 400).
Защита requireWriteAccess уже смонтирована на /api/portfolio в server/server.ts — дополнительно проверь на Шаге 0, что app.use("/api/portfolio", requireWriteAccess) по-прежнему охватывает PATCH (метод не входит в READ_METHODS).
Часть 2. Клиентский слой: usePortfolio.ts + usePolicyHistory.ts
2.1. src/app/components/usePortfolio.ts (минимальная правка, +2 строки)
В существующий export interface PolicyRow добавить два уже приходящих с сервера поля:
anchor_key_rate?: number;
notes?: string | null;
Больше usePortfolio.ts не менять (он уже возвращает policies, activePolicy и load).
2.2. src/app/components/usePolicyHistory.ts (новый модуль, < 140 строк)
Именованные константы вверху файла (AGENTS.md §6.4):
STALE_POLICY_DAYS = 30
WEIGHT_EPSILON = 0.0005 (порог отображения доли и diff, 0.05 п.п.)
UI_TEXT = { ... } (AGENTS.md §6.6) — локализованные сообщения об ошибках (включая 401, 403, 404, сетевую ошибку) и тексты предупреждений.
Чистые хелперы (без DOM):
parseWeights(weightsJson: string): Partial<Record<AssetClassId, number>> — безопасный JSON.parse в try/catch, валидирует объект с конечными числами; при битом JSON возвращает {}.
parseGateStatus(gatesJson: string): string — безопасный JSON.parse в try/catch, извлекает overallStatus (если строка — возвращает её, иначе "—").
formatCompactWeights(weightsJson: string): string — проходит по ASSET_ORDER (из @shared/advisor-portfolio), берёт классы с долей > WEIGHT_EPSILON, форматирует короткую строку через ASSET_CLASSES[id].label (или короткое имя из ASSET_CLASSES) и Math.round(w * 100)%, соединяет ·. Если пусто — "—".
computePolicyDiff(current: PolicyRow | null, target: PolicyRow): PolicyDiff:
weightChanges: массив { id, label, fromPct, toPct, deltaPct } для всех классов из ASSET_ORDER, где |targetW - currentW| > WEIGHT_EPSILON (если current === null, все ненулевые доли target с fromPct: 0).
stopChanged, fromStopPct, toStopPct (d_stop * 100, округление до 2 знаков).
bufferChanged, fromBufferPct, toBufferPct (d_buffer * 100).
keyRateChanged, fromKeyRate, toKeyRate (если anchor_key_rate задано).
isOlderThanActive: Boolean(current && target.as_of_date < current.as_of_date).
isStale: разница в днях между сегодняшней UTC-датой (YYYY-MM-DD) и target.as_of_date строго > STALE_POLICY_DAYS (при невалидной дате — false).
Композабл usePolicyHistory(onActivated: () => Promise<void>):
Стейт: activatingId = ref<number | null>(null), policyError = ref("").
clearError(): void
activatePolicy(policy: PolicyRow): Promise<{ ok: boolean; changed: boolean }>:
Гард от двойного клика: если activatingId.value !== null → вернуть { ok: false, changed: false }.
activatingId.value = policy.id; policyError.value = "";
Вызов apiFetchRaw(\/api/portfolio/policies/${policy.id}/activate`, { method: "PATCH" })`.
Обработка ошибок (всегда inline в policyError.value, никогда не тост):
res.status === 401 → UI_TEXT.authRequired («Нет доступа на запись: откройте сессию в шапке и повторите»); напоминание: apiFetchRaw сам уже отправил auth:required.
res.status === 403 → UI_TEXT.csrfForbidden («Запрос отклонён защитой CSRF — обновите страницу»).
res.status === 404 → UI_TEXT.notFound («Политика не найдена — обновите список»).
Любой другой !res.ok или catch (сеть/таймаут) → текст из JSON-ответа error (если есть и короткий) или UI_TEXT.networkError.
Вернуть { ok: false, changed: false }.
Успех (200 OK): разобрать { changed }, выполнить await onActivated(), вернуть { ok: true, changed: Boolean(data?.changed) }.
finally: activatingId.value = null.
Часть 3. UI: PortfolioPolicyHistory.vue + интеграция в PortfolioView.vue
3.1. src/app/components/PortfolioPolicyHistory.vue (новый компонент, < 230 строк)
Пропсы:
policies: PolicyRow[]
activePolicy: PolicyRow | null
onActivated: () => Promise<void>
События:
close: [] (кнопка «Свернуть» в шапке секции)
activated: [payload: { versionLabel: string; changed: boolean }] (для вызова showToast в родителе PortfolioView.vue)
Структура разметки (без v-html, только безопасные текстовые биндинги {{ }}):
Карточка-секция <section class="pf-policy-history" aria-label="История политик">:
Шапка: заголовок История политик ({{ policies.length }}) + кнопка Свернуть.
Пустое состояние (если policies.length === 0): .empty-state — «Сохранённых политик пока нет. Утвердите первую политику на вкладке «Советник → Гейты».»
Список/таблица сохранённых версий (от новых к старым — порядок уже задан сервером):
Версия: {{ p.version_label }} + бейдж Активна (если p.is_active === 1) + бейдж статуса гейтов (PASS/WARN/FAIL из parseGateStatus(p.gates_json)).
Даты и стоп: «утверждена YYYY-MM-DD · срез as_of_date · стоп X%» (плюс КС Y%, если anchor_key_rate задан).
Доли (компактно): {{ formatCompactWeights(p.weights_json) }} (в одну-две строки, tabular-nums).
Действие:
Для активной версии (p.is_active === 1): спокойный текстовый маркер «Текущая активная» (без кнопки активации).
Для неактивных версий: кнопка Сделать активной (btn btn-secondary btn-sm, :disabled="activatingId !== null", клик открывает модалку подтверждения pendingPolicy = p и очищает policyError).
Защищённая модалка подтверждения <AppModal :open="pendingPolicy !== null" ...> (переиспользуем ./ui/AppModal.vue):
Заголовок: Активировать политику {{ pendingPolicy?.version_label }}?
Предупреждение о дате среза (если diff.isOlderThanActive || diff.isStale): заметный блок .pf-policy-warn с role="note" — объясняет, что выбранная версия старше текущей / срез старше 30 дней, доли и якорная ставка могут не соответствовать текущему рынку.
Блок сравнения «Текущая → Новая»:
Заголовок: {{ activePolicy?.version_label ?? "нет активной" }} → {{ pendingPolicy.version_label }}.
Компактный список изменённых долей (tabular-nums): ОФЗ-ПД: 40% → 35% (−5 п.п.) (или «Целевые доли не меняются», если diff по долям пуст).
Изменения параметров, если есть: Срез: … → …, Стоп: … → …, Якорная КС: … → ….
Постоянная заметка о последствиях: «После переключения пересчитаются «Факт vs Политика», план ребалансировки, события и пороги стопа NAV. Исторический HWM и журнал операций сохранятся.»
Inline-ошибка: <p v-if="policyError" class="form-error" role="alert">{{ policyError }}</p> — отображается прямо внутри модалки! При 401 (или любой ошибке) модалка не закрывается, чтобы пользователь видел причину и мог разблокировать сессию в шапке и нажать «Подтвердить» повторно.
Кнопки (.pf-modal-actions):
Отмена (btn btn-secondary, :disabled="activatingId !== null", закрывает модалку).
Сделать активной (btn btn-primary, :disabled="activatingId !== null", текст во время запроса: Переключение…).
При { ok: true, changed }: закрыть модалку (pendingPolicy = null), эмитить activated с { versionLabel: target.version_label, changed }.
3.2. src/app/components/PortfolioView.vue (точечная правка, +15..20 строк)
В деструктуризации usePortfolio() добавить policies.
Добавить const historyOpen = ref(false);.
В .pf-actions добавить кнопку перед «Обновить» (или между «Обновить» и «+ Добавить лот»):
<button type="button" class="btn btn-secondary" :aria-expanded="historyOpen" @click="historyOpen = !historyOpen">Политики ({{ policies.length }})</button>
Сразу после .pf-header (и строки ошибок/загрузки) смонтировать:
<PortfolioPolicyHistory v-if="historyOpen" :policies="policies" :active-policy="activePolicy" :on-activated="onPolicyActivated" @close="historyOpen = false" @activated="onPolicySwitched" />
Обработчики:
async function onPolicyActivated(): Promise<void>: await Promise.all([load(false), refreshAll(), loadNav()]); — обновляет список политик/активную политику/дрейф/аллокацию, план ребалансировки/события и пороги стопа NAV. (Используем load(false), чтобы не дёргать лишний ?refresh=true к MOEX при смене политики.)
function onPolicySwitched(payload: { versionLabel: string; changed: boolean }): void: вызывает существующий showToast(...) из Этапа 5 (payload.changed ? \Активна политика ${payload.versionLabel}` : `Политика ${payload.versionLabel} уже активна``).
🛡 Граничные случаи и защита архитектуры
Кейс	Ожидаемое поведение
PATCH /api/portfolio/policies/abc/activate, 0, -5, 1.5	400 { error: "invalid policy id" }, БД не тронута
PATCH /api/portfolio/policies/999999/activate	404 { error: "policy not found" }, текущая активная не сброшена
Повторный PATCH на уже активную политику	200 { policy, changed: false }, транзакция делает ранний выход без лишних UPDATE
Инвариант БД при ошибке/параллельных запросах	db.transaction(...) гарантирует, что в policy_versions ровно одна строка имеет is_active = 1
401 write_forbidden (закрытая сессия / нет Bearer при заданном DATA_TOKEN)	apiFetchRaw шлёт auth:required; в модалке показывается inline .form-error, модалка остаётся открытой, тост не показывается
403 csrf_forbidden (невалидный/отсутствующий CSRF-заголовок)	inline .form-error в модалке, тост не показывается
Двойной клик по «Сделать активной»	Кнопка заблокирована через activatingId !== null + ранний гард в activatePolicy()
Битый weights_json или gates_json в старой строке БД	parseWeights / parseGateStatus перехватывают исключение, возвращают {} / "—", UI не падает
Открыт старый план ребалансировки в другой вкладке/окне	При нажатии «Подтвердить план» сервер уже вернёт 409 "policy changed since the plan was built"; в текущей вкладке refreshAll() мгновенно перестроит план под новую политику
В БД 0 политик	Кнопка показывает Политики (0), при открытии — .empty-state с подсказкой перейти в Советник
Безопасность данных	Никакого v-html/innerHTML; profile_json, токены и cookie не попадают в console.*; точные суммы владельца не хардкодятся
🧪 Проверочные кейсы (выполнить вручную после реализации)
Серверные кейсы (curl против живого dev-сервера :7777 или :3000)
Невалидный ID → 400:
PATCH /api/portfolio/policies/abc/activate → HTTP 400
PATCH /api/portfolio/policies/0/activate → HTTP 400
Несуществующий ID → 404:
PATCH /api/portfolio/policies/999999/activate (с валидной авторизацией / с loopback) → HTTP 404, активная политика в БД не изменилась.
Неавторизованный запрос (если DATA_TOKEN задан и запрос без cookie/Bearer с не-loopback или без X-Requested-With):
PATCH /api/portfolio/policies/9/activate → HTTP 401 / 403.
Переключение активной политики → 200 + инвариант БД:
Исходно GET /api/portfolio/policies → активна v2.4 (id 10).
PATCH /api/portfolio/policies/9/activate (с X-Requested-With: fetch и валидной сессией/loopback) → HTTP 200, changed: true, policy.id === 9, policy.is_active === 1.
GET /api/portfolio/policies → ровно 1 строка с is_active === 1 (id 9), у id 10 is_active === 0.
GET /api/portfolio/rebalance-plan → policyVersionId === 9 (если план доступен).
GET /api/portfolio/nav → пороги dStop/dBuffer соответствуют id 9, hwm_peak не изменился.
Идемпотентность → 200:
Повторный PATCH /api/portfolio/policies/9/activate → HTTP 200, changed: false, policy.is_active === 1.
Возврат к актуальной:
PATCH /api/portfolio/policies/10/activate → HTTP 200, changed: true (вернуть рабочую политику v2.4 активной).
Браузерные кейсы (вкладка «Портфель»)
Открытие/сворачивание секции: в шапке отображается «Политики (3)»; по клику секция раскрывается прямо под шапкой, видны v2.4 («Активна»), v2.3, v2.2 с датами утверждения, срезами, стопами и компактными долями.
Отмена переключения: клик «Сделать активной» у v2.3 → открывается модалка с diff «v2.4 → v2.3» и дисклеймером о более раннем срезе → «Отмена» закрывает модалку без запроса в сеть.
Успешное переключение: подтвердить v2.3 → запрос PATCH /api/portfolio/policies/9/activate 200 OK → модалка закрывается → появляется тост «Активна политика v2.3» → шапка Портфеля, «Факт vs Политика», диаграмма аллокации, план ребалансировки и пороги NAV обновляются без перезагрузки страницы. Затем переключить обратно на v2.4 и проверить обратное обновление.
Обработка 401 (при заданном DATA_TOKEN и закрытой сессии): попытка подтвердить переключение → модалка остаётся открытой, внутри модалки видна inline .form-error, тост не появляется, в шапке срабатывает приглашение разблокировать сессию. После разблокировки повторный клик «Сделать активной» проходит с 200 OK.
✅ Definition of Done (AGENTS.md §9)

Выполнен Шаг 0 (git log -10, wc -l, проверка showToast и токенов на HEAD).

npm run typecheck и npm run typecheck:node (или pnpm) — exit 0.

npm test — все существующие тесты зелёные (0 правок в src/shared/* и *.test.ts).

npm run build — dist/ и dist/server/server.js собраны без ошибок.

Все изменённые/новые файлы < 300 строк, функции < 80 строк.

grep -rn "as any\|@ts-ignore" src/ server/ → 0.

grep -rn "v-html\|innerHTML\|alert(" src/app/components/PortfolioPolicyHistory.vue src/app/components/usePolicyHistory.ts → 0.

Никаких новых npm-зависимостей; GET/POST /api/portfolio/policies не сломаны.

Пройдены все серверные (curl) и браузерные проверочные кейсы выше (рабочая активная политика возвращена в исходное состояние после теста).

Диф проверен по ponytail-правилу (§6.7): переиспользованы AppModal, apiFetchRaw, ASSET_CLASSES/ASSET_ORDER, showToast, requireWriteAccess, handleError.

Все shortcut:-комментарии (если появятся) занесены в docs/tech-debt.md (§6.8).

В финальной реплике кодера указан список пропущенного и оставшихся рисков.
🚫 Non-goals и частые ловушки
Non-goals (не делать в этой задаче):
Удаление, архивирование или редактирование существующих версий политик.
Создание/утверждение новой политики из вкладки «Портфель» (остаётся в «Советнике → Гейты»).
Перезапись или сброс исторического portfolio_nav / hwm_peak при переключении политики.
Изменение src/shared/* или перенос типов в src/shared/types.ts.
Ловушки, которых нужно избежать:
Не переполнить usePortfolio.ts (> 300 строк): он уже ~281 строка на 9501120; логику активации и diff обязательно вынести в usePolicyHistory.ts.
Не вызывать bodyOf(req) в PATCH .../activate: клиент шлёт PATCH без тела; вызов bodyOf(req) может вернуть 400 на пустом теле.
Не показывать тост на 401: по требованию владельца и конвенции приложения 401 показывается только inline в модалке (+ авто-событие auth:required из api-client.ts).
Не вызывать load(true) при смене политики: load(false) обновляет политики, лоты и переоценку без принудительного сброса кеша котировок MOEX.
Не забыть обновить все 3 источника Портфеля: load(false) + refreshAll() + loadNav() — иначе план ребалансировки или порог стопа NAV останутся от старой политики.
