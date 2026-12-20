Роадмап и ТЗ: Сохранённые эталоны в «Модельном конструкторе»
Путь ТЗ в репо: docs/ai/spec-sandbox-presets.md · База: asvspb/invest-app, master HEAD 8feb335 (151 файл / 1426 тестов) · Дата: 2026-12-20
Ограничения: 0 новых npm-зависимостей · 0 правок server/* и SQLite · 0 миграций invest_sandbox_draft_v2 · 2 атомарных коммита (поимённый git add).
🗺 Роадмап по этапам
Этап 1 (Коммит 1 — feat(sandbox): чистое ядро и стор сохранённых эталонов конструктора):
Вынос единого чистого санитайзера черновика в src/shared/sandbox-draft-sanitize.ts (одновременно разгружает src/app/sandbox-store.ts с 287 до ~195 строк и снимает его с watch-list).
Чистое ядро эталонов src/shared/sandbox-presets.ts (типы, встроенный BUILTIN_V24_PRESET, валидация, CRUD, сериализация v1, isDraftMatchingPreset).
Добавление applyDraftSnapshot(...) в src/app/sandbox-store.ts с корректным пробросом прогноза КС в key-rate-forecast-store.ts.
Клиентский стор src/app/sandbox-presets-store.ts (localStorage["invest_sandbox_presets_v1"], обработка QuotaExceededError с откатом, кросс-вкладочный storage-синк, in-memory undoLastLoad).
TDD-тесты: src/shared/__tests__/sandbox-presets.test.ts + src/app/__tests__/sandbox-presets-store.test.ts (существующий sandbox-store.test.ts остаётся зелёным без ломки контрактов).
Этап 2 (Коммит 2 — feat(ui): выбор и сохранение эталонов в Модельном конструкторе):
Выделенная полоса src/app/components/SandboxPresetsBar.vue прямо над <SandboxMacroBar> в PortfolioSandboxView.vue.
Модалка src/app/components/SandboxPresetModal.vue на базе существующего AppModal.vue (режимы: «Сохранить как новый / Перезаписать», «Переименовать», «Удалить»).
Облегчение src/app/components/SandboxBasketTable.vue (287 → ~281 стр.): удаление одиночной кнопки «Эталон v2.4» и presetV24 emit (единый источник правды — селектор в SandboxPresetsBar).
Стили .sbx-presets-* в src/styles/sandbox.css строго на токенах tokens.css + обязательный браузерный смок в обеих темах (dark / light) и на 390px.
**Этап 3 (Опциональный / отложенный, НЕ делать
в этом заходе):**
Экспорт / импорт библиотеки эталонов в JSON ({ schema: "invest.sandbox.presets", version: 1, exportedAt, presets }, лимит 64 КБ, защита от prototype pollution) и/или серверный кросс-девайс синк — только по отдельному запросу владельца.
ТЗ для кодера (docs/ai/spec-sandbox-presets.md)
0. Шаг 0 кодера (ОБЯЗАТЕЛЕН до первой правки кода)
До начала реализации локально выполни:
Bash
git status --short && git log -5 --oneline
wc -l src/app/sandbox-store.ts src/app/key-rate-forecast-store.ts \
      src/app/components/useSandboxPortfolio.ts src/app/components/PortfolioSandboxView.vue \
      src/app/components/SandboxBasketTable.vue src/app/components/SandboxMacroBar.vue \
      src/app/components/ui/AppModal.vue src/styles/sandbox.css \
      src/app/__tests__/sandbox-store.test.ts
grep -rn "presetV24\|applyPresetV24\|PLAN_V24_SANDBOX_ROWS\|SANDBOX_STORAGE_KEY" src/
Сверь по факту локального HEAD:
Все потребители SandboxDraftState, PLAN_V24_SANDBOX_ROWS, MAX_SANDBOX_ROWS, defaultSandboxState, applyPresetV24 — после переноса чистой санитизации в src/shared/sandbox-draft-sanitize.ts все эти экспорты обязаны реэкспортироваться из src/app/sandbox-store.ts (0 ломающих изменений для существующих импортов и sandbox-store.test.ts).
useSandboxPortfolio.ts делает return { ...store, ... } — проверь, что applyDraftSnapshot автоматически пробросится в PortfolioSandboxView.vue без правок в useSandboxPortfolio.ts.
Токены в src/styles/tokens.css (--color-surface, --color-surface-hover, --color-divider, --color-text, --color-text-muted, --color-warning-text, --color-danger).
🏗 1. Архитектурные решения по 5 вопросам брифа и Blast Radius
Решения по 5 вопросам
Что входит в эталон и поведение при загрузке:
В эталоне хранится полный снимок конструктора: rows (secid, weightPercent, account) + params (capitalRub, horizonYears, iisOpenYear, reinvestMode, taxScaleMode, customKeyRatePercent, keyRatePreset, customKeyRatePoints, macroPreset, customFxCagrPercent, customXauUsdCagrPercent). Живые котировки specs и asOfDate не сохраняются — при смене состава срабатывает существующий watch в useSandboxPortfolio.ts:147 и тянет свежие спеки с /api/sandbox/resolve.
Встроенный builtin:v2.4 хранит params: null и rows = PLAN_V24_SANDBOX_ROWS — как и раньше, заменяет только состав корзины, не трогая капитал и макро-параметры пользователя.
Загрузка пользовательского эталона — 2 режима (переключатель ☑ С параметрами, включён по умолчанию):
applyMode = "full" (по умолчанию): заменяет rows и все поля params, включая синхронизацию keyRatePreset/customKeyRatePoints в общий key-rate-forecast-store.ts (через setKeyRateForecast с защитой от повторной записи в watch).
applyMode = "basket_only" (чекбокс снят): заменяет только rows, оставляя текущие капитал, горизонт, ИИС-3, реинвест, шкалу НДФЛ, прогноз КС и макро-параметры нетронутыми — удобно сравнивать разные корзины в одинаковых макро-условиях.
Защита от случайной перезаписи черновика: перед применением любого эталона текущий черновик запоминается в памяти (undoDraftSnapshot) → появляется компактная кнопка «Отменить загрузку» (1 клик возвращает прежний черновик без назойливых модалок подтверждения при каждом переключении).
Где хранить, синхронизация, миграция, лимиты:
localStorage под отдельным версионированным ключом invest_sandbox_presets_v1 ({ version: 1, presets: SandboxPreset[] }). 0 серверных правок, 0 миграций SQLite, работает мгновенно без DATA_TOKEN / write-session.
Миграция invest_sandbox_draft_v2 НЕ нужна: существующий ключ черновика остаётся 100% обратно-совместимым (не затрагивает fetchProfileCapital() и существующие тесты). Чистая санитизация выносится в один модуль src/shared/sandbox-draft-sanitize.ts и используется обоими ключами (единый SSOT валидации, включая legacy customKeyRatePercent и normalizeKeyRatePoints).
Межвкладочная синхронизация: подписка window.addEventListener("storage", ...) на invest_sandbox_presets_v1 — изменения в одной вкладке видны в другой без F5.
Экспорт/импорт и меж-девайс синк: вынесены в отложенный Этап 3 (не раздуваем релиз, AGENTS.md §6.7).
Лимиты (именованные константы):
MAX_SANDBOX_PRESETS = 30 (~45 КБ макс., < 1% квоты localStorage);
MAX_PRESET_NAME_LEN = 60 (trim + схлопывание пробелов);
MAX_PRESET_NOTE_LEN = 160 (опциональная заметка);
MAX_SANDBOX_ROWS = 25 (уникальные secid, веса [0, 100]);
при QuotaExceededError / недоступном localStorage — никаких тихих .catch(() => {}) (AGENTS.md §7): явный откат in-memory списка и inline-ошибка в модалке.
UX и CRUD:
Размещение: новая компактная полоса <SandboxPresetsBar> вверху PortfolioSandboxView.vue, прямо над <SandboxMacroBar> (сразу под .sbx-top-meta). Причины: (а) визуальный охват соответствует фактическому (эталон включает и параметры SandboxMacroBar, и корзину SandboxBasketTable); (б) разгружает SandboxBasketTable.vue (287 → ~281 стр.) вместо его переполнения.
Выбор и загрузка: <select> с двумя группами — <optgroup label="Встроенные"> (Эталон v2.4 (состав, 6 бум.)) и <optgroup label="Сохранённые (N)"> (отсортированы по updatedAt DESC) + явная кнопка «Загрузить» (навигация стрелками в <select> не перетирает черновик!). Рядом — чекбокс С параметрами (активен для пользовательских эталонов; для builtin:v2.4 отключён с подсказкой «Встроенный эталон содержит только состав»).
Статус-индикатор и метаданные: строка-подпись под селектором показывает дату обновления (DD.MM.YYYY), число бумаг, заметку (если есть) и спокойный маркер изменён, если текущий черновик отличается от последнего загруженного эталона (isDraftMatchingPreset === false).
CRUD-сценарии (всё через <SandboxPresetModal> на базе AppModal.vue, 0 alert() / window.confirm()):
Сохранить как новый: имя (обязательно, 1..60 симв.), заметка (опционально, 0..160 симв.), превью снимка (N бум. · сумма X,X % · капитал · H л. · КС).
Перезаписать существующий: переключатель режима внутри той же модалки сохранения (если есть ≥ 1 пользовательский эталон), выбор целевого пользовательского эталона (builtin:v2.4 исключён!), редактируемая заметка; сохраняет createdAt, обновляет updatedAt и snapshot.
Переименовать: для выбранного пользовательского эталона — правка name и note.
Удалить: для выбранного пользовательского эталона — подтверждение в AppModal; удаление эталона не очищает текущий черновик в конструкторе.
Валидация и крайние состояния корзины:
Пустая корзина (rows.length === 0) → сохранение запрещено (empty_basket, кнопка «Сохранить…» disabled с title + проверка в чистом ядре).
Сумма весов ≤ 0 % → сохранение запрещено (zero_weights, inline-ошибка).
Сумма весов ≠ 100 % (но > 0 %) → сохранение разрешено с мягким предупреждением в модалке («Сумма долей X,X % отличается от 100 % — эталон сохранится как есть», т.к. свободный кэш под 0 % — валидный сценарий конструктора).
Есть missingSecids → сохранение разрешено с мягким предупреждением в модалке.
Дубликаты имени → проверка без учёта регистра и повторных пробелов (normalizePresetNameKey), в том числе запрет коллизии с «Эталон v2.4».
Лимит 30 эталонов → блокирует «Сохранить как новый» с inline-подсказкой, но оставляет доступным «Перезаписать существующий».
Отличие встроенного v2.4: отдельная <optgroup label="Встроенные">, пометка встроенный в мета-строке, кнопки «Переименовать» и «Удалить» скрыты, в списке перезаписи отсутствует (source === "builtin").
Связь с существующим (0 дублирования):
Политики «Портфеля» (policy_versions SQLite, включая Эталон v2.8 id 14): утверждённые стратегические доли по классам активов, пороги d_stop/d_buffer и аудит-журнал боевого ребаланса. Не пересекаются с локальными тикерными эталонами конструктора; в UI используем формулировку «Эталон конструктора», чтобы терминологически развести сущности.
Кнопка «Перенести в боевой портфель» (SandboxSummaryPanel.vue): без изменений — переносит целые лоты текущей модельной корзины в portfolio_lots.
«Эталон v2.4» (PLAN_V24_SANDBOX_ROWS): остаётся встроенным неизменяемым эталоном в общем списке; экспорты PLAN_V24_SANDBOX_ROWS и applyPresetV24 в sandbox-store.ts сохраняются для обратной совместимости.
Метаданные эталона: id, name, note, source: "builtin" | "user", createdAt, updatedAt, snapshot.
Blast Radius, DAG и бюджеты строк (< 300 стр. / < 80 стр. на ф-ю):
Text
@shared/sandbox-types + @shared/key-rate-curve
                     ↑
      src/shared/sandbox-draft-sanitize.ts   (новый, < 160 стр.)
           ↑                        ↑
src/shared/sandbox-presets.ts   src/app/sandbox-store.ts  (287 → ~195 стр.)
    (новый, < 210 стр.)                  ↑
           ↑                    src/app/components/useSandboxPortfolio.ts (0 правок!)
src/app/sandbox-presets-store.ts         ↑
    (новый, < 160 стр.)                  ↑
           └──────────→ PortfolioSandboxView.vue (144 → ~215 стр.)
                          ├── SandboxPresetsBar.vue   (новый, < 180 стр.)
                          ├── SandboxPresetModal.vue  (новый, < 210 стр.)
                          └── SandboxBasketTable.vue  (287 → ~281 стр.)
Этап	Файл	Действие	Бюджет строк	Назначение
1	src/shared/sandbox-draft-sanitize.ts	новый	< 160	SandboxDraftState, SandboxDraftParams, PLAN_V24_SANDBOX_ROWS, MAX_SANDBOX_ROWS, defaultSandboxState, sanitizeSandboxRows, sanitizeSandboxParams, sanitizeSandboxDraft
1	src/shared/sandbox-presets.ts	новый	< 210	Типы, константы (MAX_SANDBOX_PRESETS=30, MAX_PRESET_NAME_LEN=60, MAX_PRESET_NOTE_LEN=160), BUILTIN_V24_PRESET, валидация, чистый CRUD, parseSandboxPresetsStorage, serializeSandboxPresetsStorage, isDraftMatchingPreset
1	src/app/sandbox-store.ts	изменить	287 → ~195	Делегировать санитизацию в sandbox-draft-sanitize.ts (реэкспорт всех прежних имён!), добавить applyDraftSnapshot(rows, params) с синхронизацией setKeyRateForecast
1	src/app/sandbox-presets-store.ts	новый	< 160	Реактивный стор invest_sandbox_presets_v1, откат при QuotaExceededError, storage-синк, undoLastLoad, isActiveModified
1	src/shared/__tests__/sandbox-presets.test.ts	новый	< 260	TDD-тесты чистой логики, миграции/битых данных, валидации, CRUD, лимита, isDraftMatchingPreset
1	src/app/__tests__/sandbox-presets-store.test.ts	новый	< 180	Тесты стора с моком localStorage, full/basket_only, builtin:v2.4, undoLastLoad, синка КС, QuotaExceededError, storage-event
2	src/app/components/SandboxPresetsBar.vue	новый	< 180	Компактная панель выбора, чекбокс С параметрами, кнопки CRUD + Отменить загрузку, строка метаданных и маркер изменён
2	src/app/components/SandboxPresetModal.vue	новый	< 210	Модалка на AppModal.vue: save (новый / перезаписать), rename, delete, превью снимка, предупреждения, inline .form-error
2	src/app/components/SandboxBasketTable.vue	изменить	287 → ~281	Удалить кнопку Эталон v2.4 и emit presetV24; обновить текст пустой корзины
2	src/app/components/PortfolioSandboxView.vue	изменить	144 → ~215	Подключить useSandboxPresetsStore, смонтировать SandboxPresetsBar над SandboxMacroBar и SandboxPresetModal, тосты через showToast
2	src/styles/sandbox.css	изменить	130 → ~210	Стили .sbx-presets-* на CSS-токенах (обе темы + адаптив 390px)
Anti-Scope (строго НЕ трогать):
server/*, SQLite, package.json — 0 правок.
src/app/components/useSandboxPortfolio.ts, SandboxMacroBar.vue, SandboxSummaryPanel.vue, PortfolioView.vue, src/app/key-rate-forecast-store.ts, src/app/components/useBondCalculator.ts (296/300) — 0 правок.
src/shared/sandbox-sim.ts, sandbox-instrument-flows.ts (286/300), sandbox-macro.ts, sandbox-types.ts — 0 правок.
📋 2. Детальное ТЗ (контракты и алгоритмы псевдокодом)
Этап 1 — Чистое ядро, санитизация и стор (Коммит 1)
2.1. src/shared/sandbox-draft-sanitize.ts (< 160 строк)
Перенести из src/app/sandbox-store.ts (с сохранением идентичной семантики!):
Константы: MAX_SANDBOX_ROWS = 25, MIN_HORIZON_YEARS = 1, MAX_HORIZON_YEARS = 15, MIN_IIS_OPEN_YEAR = 2024, MAX_IIS_OPEN_YEAR = 2035, MIN_CUSTOM_KEY_RATE = 0, MAX_CUSTOM_KEY_RATE = 50, MIN_MACRO_CAGR = -20, MAX_MACRO_CAGR = 40.
Типы: SandboxDraftState, SandboxDraftParams = Omit<SandboxDraftState, "rows">.
PLAN_V24_SANDBOX_ROWS, defaultSandboxParams(), defaultSandboxState().
Text
function sanitizeSandboxRows(raw: unknown): SandboxDraftRow[]:
  если !Array.isArray(raw) → вернуть []
  seen = new Set<string>()
  out = []
  для каждого item из raw:
    если out.length >= MAX_SANDBOX_ROWS → break
    если !isPlainObject(item) || typeof item.secid !== "string" → continue
    secid = item.secid.trim().toUpperCase()
    если !secid || seen.has(secid) → continue
    seen.add(secid)
    w = typeof item.weightPercent === "number" && Number.isFinite(item.weightPercent)
      ? clamp(Math.round(item.weightPercent * 2) / 2, 0, 100)
      : 0
    account = item.account === "bs" ? "bs" : "iis3"
    out.push({ secid, weightPercent: w, account })
  вернуть out

function sanitizeSandboxParams(raw: unknown, fallback = defaultSandboxParams()): SandboxDraftParams:
  // Точно повторяет и усиливает логику loadDraft из sandbox-store.ts:140-168:
  // - проверка isPlainObject(raw) (защита от null/массивов)
  // - legacy customKeyRatePercent -> [12,24,36] + preset="custom" если нет валидных customKeyRatePoints
  // - allowlist для keyRatePreset, reinvestMode, taxScaleMode, macroPreset
  // - Number.isFinite + clamp для capitalRub (>=0), horizonYears (1..15), iisOpenYear (2024..2035),
  //   customFxCagrPercent (-20..40), customXauUsdCagrPercent (-20..40)
  вернуть санитизированный SandboxDraftParams (новый объект с копией customKeyRatePoints)

function sanitizeSandboxDraft(raw: unknown): SandboxDraftState:
  def = defaultSandboxState()
  если !isPlainObject(raw) || !Array.isArray(raw.rows) → вернуть def
  вернуть {
    ...sanitizeSandboxParams(raw, def),
    rows: sanitizeSandboxRows(raw.rows),
  }
2.2. src/shared/sandbox-presets.ts (< 210 строк)
Именованные константы:
SANDBOX_PRESETS_STORAGE_KEY = "invest_sandbox_presets_v1"
SANDBOX_PRESETS_VERSION = 1
MAX_SANDBOX_PRESETS = 30
MAX_PRESET_NAME_LEN = 60
MAX_PRESET_NOTE_LEN = 160
BUILTIN_V24_PRESET_ID = "builtin:v2.4"
BUILTIN_V24_PRESET_NAME = "Эталон v2.4"
Контракты:
Text
type SandboxPresetSource = "builtin" | "user"
type PresetApplyMode = "full" | "basket_only"

interface SandboxPresetSnapshot:
  rows: SandboxDraftRow[]
  params: SandboxDraftParams | null   // null только для builtin:v2.4 («только состав»)

interface SandboxPreset:
  id: string
  name: string
  note: string
  source: SandboxPresetSource
  createdAt: string                   // ISO-8601
  updatedAt: string                   // ISO-8601
  snapshot: SandboxPresetSnapshot

type PresetErrorCode =
  | "empty_name"
  | "name_too_long"
  | "duplicate_name"
  | "empty_basket"
  | "zero_weights"
  | "limit_reached"
  | "not_found"
  | "readonly_preset"
  | "storage_quota"
  | "storage_unavailable"

type PresetOpResult<T> = { ok: true; value: T } | { ok: false; error: PresetErrorCode }
Алгоритмы (все функции чистые, < 50 строк):
Text
BUILTIN_V24_PRESET: SandboxPreset = {
  id: BUILTIN_V24_PRESET_ID,
  name: BUILTIN_V24_PRESET_NAME,
  note: "Встроенный состав Плана v2.4 (6 бумаг, без перезаписи параметров)",
  source: "builtin",
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
  snapshot: { rows: PLAN_V24_SANDBOX_ROWS.map(cloneRow), params: null },
}

normalizePresetName(raw): raw.trim().replace(/\s+/g, " ")
normalizePresetNote(raw): raw.trim().replace(/\s+/g, " ").slice(0, MAX_PRESET_NOTE_LEN)
normalizePresetNameKey(raw): normalizePresetName(raw).toLowerCase()

validatePresetName(rawName, existingUserPresets, ignoreId?):
  name = normalizePresetName(rawName)
  если !name → { ok: false, error: "empty_name" }
  если name.length > MAX_PRESET_NAME_LEN → { ok: false, error: "name_too_long" }
  key = name.toLowerCase()
  если key === normalizePresetNameKey(BUILTIN_V24_PRESET_NAME) → { ok: false, error: "duplicate_name" }
  если existingUserPresets.some(p => p.id !== ignoreId && normalizePresetNameKey(p.name) === key)
    → { ok: false, error: "duplicate_name" }
  вернуть { ok: true, value: name }

validatePresetBasket(rows):
  clean = sanitizeSandboxRows(rows)
  если clean.length === 0 → { ok: false, error: "empty_basket" }
  sum = clean.reduce((s, r) => s + r.weightPercent, 0)
  если sum <= 0 → { ok: false, error: "zero_weights" }
  вернуть { ok: true, value: clean }

snapshotFromDraft(draft):
  rows = sanitizeSandboxRows(draft.rows)
  params = sanitizeSandboxParams(draft)
  вернуть { rows, params }

addSandboxPreset(presets, input: { name, note, draft, nowIso, id }):
  если presets.length >= MAX_SANDBOX_PRESETS → { ok: false, error: "limit_reached" }
  nameRes = validatePresetName(input.name, presets) (если !ok → вернуть)
  basketRes = validatePresetBasket(input.draft.rows) (если !ok → вернуть)
  record = {
    id: input.id, name: nameRes.value, note: normalizePresetNote(input.note ?? ""),
    source: "user", createdAt: input.nowIso, updatedAt: input.nowIso,
    snapshot: { rows: basketRes.value, params: sanitizeSandboxParams(input.draft) },
  }
  вернуть { ok: true, value: { preset: record, presets: [record, ...presets] } }

overwriteSandboxPreset(presets, input: { id, note?, draft, nowIso }):
  если input.id === BUILTIN_V24_PRESET_ID → { ok: false, error: "readonly_preset" }
  target = presets.find(p => p.id === input.id)
  если !target → { ok: false, error: "not_found" }
  если target.source !== "user" → { ok: false, error: "readonly_preset" }
  basketRes = validatePresetBasket(input.draft.rows) (если !ok → вернуть)
  updated = {
    ...target,
    note: input.note !== undefined ? normalizePresetNote(input.note) : target.note,
    updatedAt: input.nowIso,
    snapshot: { rows: basketRes.value, params: sanitizeSandboxParams(input.draft) },
  }
  вернуть { ok: true, value: { preset: updated, presets: sortByUpdatedDesc(replace(presets, updated)) } }

renameSandboxPreset(presets, input: { id, name, note?, nowIso }):
  // Проверка readonly_preset / not_found / validatePresetName(..., input.id)
  // Обновляет name, note (если передана), updatedAt; snapshot не трогает.

removeSandboxPreset(presets, id):
  // Запрет удаления builtin:v2.4 ("readonly_preset"); если не найден — "not_found"; иначе фильтр.

parseSandboxPresetsStorage(rawJson: string | null): SandboxPreset[]:
  // Безопасный JSON.parse в try/catch; поддержка { version: 1, presets: [...] }.
  // Строгий allowlist: игнорировать __proto__/constructor/prototype, отсеивать source !== "user",
  // пустые/невалидные id, дубликаты id и nameKey (первый побеждает), пустые или нулевые корзины,
  // обрезать до MAX_SANDBOX_PRESETS, отсортировать по updatedAt DESC.
  // Никогда не бросает исключений.

isDraftMatchingPreset(draft, preset, applyMode):
  // Сравнивает draft.rows с preset.snapshot.rows по точному порядку/составу (secid, weightPercent, account).
  // Если applyMode === "full" И preset.snapshot.params !== null:
  //   дополнительно сравнивает все поля SandboxDraftParams (включая 3 точки customKeyRatePoints).
2.3. src/app/sandbox-store.ts (287 → ~195 строк)
Импортировать и реэкспортировать SandboxDraftState, SandboxDraftParams, PLAN_V24_SANDBOX_ROWS, MAX_SANDBOX_ROWS, defaultSandboxState из @shared/sandbox-draft-sanitize.
Упростить loadDraft():
Text
function loadDraft(): SandboxDraftState:
  try:
    if typeof localStorage === "undefined" → return defaultSandboxState()
    raw = localStorage.getItem(SANDBOX_STORAGE_KEY)
    if !raw → return defaultSandboxState()
    return sanitizeSandboxDraft(JSON.parse(raw))
  catch:
    return defaultSandboxState()
Добавить applyDraftSnapshot(rows: SandboxDraftRow[], params?: SandboxDraftParams | null): void:
Text
function applyDraftSnapshot(rows, params = null):
  nextRows = rows.map(r => ({ ...r }))
  if params:
    draft.value = {
      ...draft.value,
      ...params,
      customKeyRatePoints: params.customKeyRatePoints.map(p => ({ ...p })),
      rows: nextRows,
    }
  else:
    draft.value = { ...draft.value, rows: nextRows }
  saveDraft()
  if params && !syncingForecastFromShared:
    setKeyRateForecast({
      preset: draft.value.keyRatePreset,
      points: draft.value.customKeyRatePoints,
    })
Вернуть applyDraftSnapshot из useSandboxStore(). Сохранить applyPresetV24() без изменения сигнатуры (теперь вызывает applyDraftSnapshot(PLAN_V24_SANDBOX_ROWS, null) или напрямую обновляет rows).
2.4. src/app/sandbox-presets-store.ts (< 160 строк)
Singleton-состояние:
userPresets = ref<SandboxPreset[]>(readPresetsFromStorage())
activePresetId = ref<string>(BUILTIN_V24_PRESET_ID) (или "", если черновик не совпадает с v2.4 при старте — см. isDraftMatchingPreset)
applyParamsOnLoad = ref<boolean>(true)
undoDraftSnapshot = ref<SandboxDraftState | null>(null)
persistPresets(next: SandboxPreset[]): PresetOpResult<void>:
Проверяет typeof localStorage === "undefined" → { ok: false, error: "storage_unavailable" }.
В try вызывает localStorage.setItem(SANDBOX_PRESETS_STORAGE_KEY, serializeSandboxPresetsStorage(next)) → { ok: true, value: undefined }.
В catch (err): логирует короткий контекст console.warn("[sandbox-presets] persist failed", err) (без пользовательских данных!), возвращает { ok: false, error: "storage_quota" }.
При ошибке записи userPresets.value не меняется (атомарный откат!).
Межвкладочная синхронизация: один раз на модуль (при typeof window !== "undefined") вешать window.addEventListener("storage", (e) => { if (e.key === SANDBOX_PRESETS_STORAGE_KEY) reloadFromStorage(); }).
Операции:
allPresets (computed: [BUILTIN_V24_PRESET, ...userPresets.value]).
saveNewPreset(name, note, draft) → addSandboxPreset → persistPresets → при успехе обновляет userPresets, выставляет activePresetId = res.value.preset.id, очищает undoDraftSnapshot.
overwritePreset(id, note, draft) → overwriteSandboxPreset → persistPresets → при успехе обновляет userPresets, activePresetId = id, очищает undoDraftSnapshot.
renamePreset(id, name, note) → renameSandboxPreset → persistPresets.
deletePreset(id) → removeSandboxPreset → persistPresets → если activePresetId === id, сбросить activePresetId = "" (не трогая текущий черновик!).
loadPreset(id, currentDraft, applyDraftFn, mode?):
Найти preset в allPresets.value; если нет → { ok: false, error: "not_found" }.
Сохранить глубокую копию currentDraft в undoDraftSnapshot.value.
Вычислить effectiveMode = preset.snapshot.params === null ? "basket_only" : (mode ?? (applyParamsOnLoad.value ? "full" : "basket_only")).
Вызвать applyDraftFn(preset.snapshot.rows, effectiveMode === "full" ? preset.snapshot.params : null).
Установить activePresetId.value = preset.id.
undoLastLoad(applyDraftFn):
Если undoDraftSnapshot.value === null → return false.
Извлечь prev = undoDraftSnapshot.value, очистить undoDraftSnapshot.value = null, вызвать applyDraftFn(prev.rows, prev) и пересчитать/сбросить activePresetId.
Экспортировать PRESET_ERROR_MESSAGES_RU: Record<PresetErrorCode, string> (AGENTS.md §6.6) — единый словарь понятных inline-ошибок для UI.
Этап 2 — UI и стили (Коммит 2)
2.5. src/app/components/SandboxPresetsBar.vue (< 180 строк)
Пропсы (0 onXxx-пропов!):
presets: readonly SandboxPreset[]
selectedId: string
activePresetId: string
isModified: boolean
applyParams: boolean
canSave: boolean
canUndo: boolean
События (defineEmits):
update:selectedId: [id: string]
update:applyParams: [value: boolean]
load: [id: string]
openSave: []
openRename: [id: string]
openDelete: [id: string]
undoLoad: []
Разметка:
Карточка-полоса <section class="sbx-presets-bar" aria-label="Эталоны конструктора">:
Основная строка .sbx-presets-row (flex-wrap: wrap):
Подпись <label for="sbx-preset-select" class="sbx-presets-label">Эталон:</label>
<select id="sbx-preset-select" class="form-control form-select sbx-preset-select">:
<optgroup label="Встроенные">: Эталон v2.4 (состав · 6 бум.)
<optgroup v-if="userPresets.length > 0" :label="\Сохранённые (${userPresets.length})`">: {{ p.name }} ({{ p.snapshot.rows.length }} бум.)`
Кнопка Загрузить (btn btn-secondary btn-sm, :disabled="!selectedPreset").
Чекбокс <label class="sbx-presets-check" :title="isSelectedBuiltin ? 'Встроенный эталон содержит только состав корзины' : 'При загрузке заменить также капитал, горизонт, прогноз КС и макро'"> с <input type="checkbox" :checked="!isSelectedBuiltin && applyParams" :disabled="isSelectedBuiltin"> + текст С параметрами.
Кнопка Сохранить… (btn btn-primary btn-sm, :disabled="!canSave", :title="!canSave ? 'Добавьте бумаги с положительной долей в корзину' : 'Сохранить текущую конфигурацию как эталон'").
Для пользовательского выбранного эталона (selectedPreset?.source === "user"): кнопки Переименовать и Удалить (btn btn-secondary btn-sm).
При canUndo: кнопка Отменить загрузку (btn btn-secondary btn-sm).
Компактная вторая строка .sbx-presets-meta (если есть что показать):
Для встроенного: Встроенный эталон · 6 бумаг · обновляет только состав корзины.
Для пользовательского: Обновлён {{ fmtDateRu(selectedPreset.updatedAt) }} · {{ selectedPreset.snapshot.rows.length }} бум. · капитал {{ fmtCapitalShort(selectedPreset.snapshot.params?.capitalRub) }} · {{ selectedPreset.snapshot.params?.horizonYears }} л. + · {{ selectedPreset.note }} (если note непустая).
Если activePresetId && isModified: спокойная пометка <span class="sbx-preset-dirty">· черновик изменён</span>.
2.6. src/app/components/SandboxPresetModal.vue (< 210 строк)
Обёртка над ./ui/AppModal.vue.
Пропсы: mode: "save" | "rename" | "delete" | null, userPresets: readonly SandboxPreset[], targetPreset: SandboxPreset | null, draft: SandboxDraftState, totalWeightPercent: number, missingSecids: readonly string[], errorText: string, atLimit: boolean.
События: close: [], submitCreate: [payload: { name: string; note: string }], submitOverwrite: [payload: { id: string; note: string }], submitRename: [payload: { id: string; name: string; note: string }], submitDelete: [id: string].
В режиме "save":
Если userPresets.length > 0, показать 2-кнопочный переключатель .sbx-mode-switch: Новый эталон / Перезаписать существующий (при atLimit автоматически подсказывать/предлагать Перезаписать).
Поле Название эталона (maxlength="60", required, без alert()), поле Заметка (необязательно) (maxlength="160").
Сводка сохраняемого снимка (.sbx-preset-preview): {{ draft.rows.length }} бум. · сумма долей {{ totalWeightPercent.toFixed(1) }} % · капитал {{ formatNumber(draft.capitalRub) }} ₽ · горизонт {{ draft.horizonYears }} л..
Предупреждение (.sbx-preset-warn, role="note"), если Math.abs(totalWeightPercent - 100) >= 0.05 или missingSecids.length > 0.
Inline-ошибка <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>.
В режиме "rename": предзаполненные name и note из targetPreset.
В режиме "delete": подтверждение удаления с текстом «Текущая корзина и параметры конструктора останутся без изменений».
Важно (TS 7 слепое пятно .vue): 0 позиционных кортежей, все тексты в const UI_TEXT = { ... }, никакого v-html / innerHTML.
2.7. src/app/components/SandboxBasketTable.vue (287 → ~281 строк)
Удалить presetV24: [] из defineEmits (строка 29) и кнопку Эталон v2.4 (строка 181).
Обновить текст пустого состояния (строка 216): Корзина пуста — добавьте бумаги через поиск, выберите эталон выше или добавьте из вкладки «Рейтинг».
2.8. src/app/components/PortfolioSandboxView.vue (144 → ~215 строк)
Деструктурировать applyDraftSnapshot из useSandboxPortfolio() (удалить неиспользуемый applyPresetV24 из шаблона/деструктуризации).
Подключить useSandboxPresetsStore(), завести selectedPresetId (синхронизируется при загрузке/сохранении/удалении), modalMode, modalError.
Смонтировать <SandboxPresetsBar> сразу после ошибок errorText/transferError и над <SandboxMacroBar>.
Смонтировать <SandboxPresetModal> внизу шаблона.
Выводить тосты через существующий showToast(...) при успехе (Эталон «…» загружен, Эталон «…» сохранён, Эталон «…» обновлён, Эталон «…» переименован, Эталон «…» удалён, Предыдущий черновик восстановлен); ошибки валидации/квоты показывать inline внутри модалки (не закрывая её).
2.9. src/styles/sandbox.css (130 → ~210 строк)
Добавить стили .sbx-presets-bar, .sbx-presets-row, .sbx-presets-label, .sbx-preset-select (min-width: 210px; max-width: 340px; flex: 1 1 220px), .sbx-presets-check, .sbx-presets-meta, .sbx-preset-dirty, .sbx-preset-preview, .sbx-preset-warn.
Строго на CSS-токенах tokens.css (никакого хардкода hex-цветов вне fallback-переменных, полная контрастность в dark и light).
Проверить адаптив на 390px: flex-wrap: wrap, min-width: 0 у контейнеров, 0 горизонтального скролла.
🛡 3. Граничные случаи и защита архитектуры
Кейс	Ожидаемое поведение
Битый JSON / неверная version / __proto__ в invest_sandbox_presets_v1	parseSandboxPresetsStorage возвращает чистый массив (или []), Object.prototype не загрязняется, UI не падает
Загрузка пользовательского эталона с другими тикерами (нет в specs)	applyDraftSnapshot обновляет draft.rows → существующий watch в useSandboxPortfolio.ts:147 автоматически догружает недостающие тикеры с /api/sandbox/resolve
Загрузка эталона с кастомной кривой КС в режиме full vs basket_only	В full: обновляются keyRatePreset/customKeyRatePoints + вызывается setKeyRateForecast(...) без цикла watch. В basket_only и для builtin:v2.4: прогноз КС и вкладка «Облигации» не затрагиваются
Старый эталон без новых полей параметров (будущие расширения схемы)	sanitizeSandboxParams дозаполняет отсутствующие поля из defaultSandboxParams(), не ломая загрузку
QuotaExceededError при сохранении эталона	persistPresets возвращает { ok: false, error: "storage_quota" }, in-memory список откатывается, модалка остаётся открытой с inline .form-error
Попытка перезаписать / переименовать / удалить builtin:v2.4 (в т.ч. программно)	Ядро возвращает { ok: false, error: "readonly_preset" }; в UI действия скрыты
Имя " эталон v2.4 " или дубль по регистру ("Мой Портфель" vs "мой портфель")	normalizePresetNameKey отклоняет как duplicate_name
Пустая корзина / все веса 0 %	validatePresetBasket возвращает empty_basket / zero_weights, сохранение запрещено
Корзина с суммой 85 % или 110 %	Сохранение разрешено с мягким предупреждением в модалке
Достигнут лимит 30 эталонов	«Сохранить как новый» → limit_reached; «Перезаписать существующий» и «Переименовать»/«Удалить» продолжают работать
Удаление активного пользовательского эталона	Текущая корзина и параметры конструктора сохраняются без изменений; activePresetId сбрасывается
Открыты 2 вкладки браузера	Событие storage на invest_sandbox_presets_v1 обновляет список пользовательских эталонов во второй вкладке
🧪 4. Проверочные тест-кейсы
Автотесты Vitest (Этап 1 — TDD)
src/shared/__tests__/sandbox-presets.test.ts:
Обратная совместимость черновика (sanitizeSandboxDraft): валидный черновик v2 + legacy customKeyRatePercent: 16 без customKeyRatePoints → корректно восстанавливает [12,24,36] и preset = "custom"; битый JSON / нечисловые веса / дубликаты secid → очистка, обрезка до 25 строк, кламп [0, 100].
Round-trip сериализации: parseSandboxPresetsStorage(serializeSandboxPresetsStorage(list)) даёт глубокое равенство со всеми параметрами (капитал, горизонт, ИИС-3, реинвест, шкала НДФЛ, пресет и 3 точки КС, макро-пресет, CAGRs USD/золота, строки, заметка, даты).
Валидация имени: пустое / пробелы → empty_name; 61 символ → name_too_long; схлопывание пробелов " ОФЗ база " → "ОФЗ база"; дубль без учёта регистра → duplicate_name; совпадение с "эталон v2.4" → duplicate_name.
Валидация корзины: пустой массив → empty_basket; [{ secid: "LQDT", weightPercent: 0, account: "iis3" }] → zero_weights; сумма 85 % → ok: true (сохраняется как есть).
CRUD + защита встроенного: создание → перезапись (сохраняет createdAt, обновляет updatedAt и snapshot) → переименование (разрешает смену регистра своего имени, запрещает конфликт с чужим) → удаление; любая мутация builtin:v2.4 → readonly_preset.
Лимит MAX_SANDBOX_PRESETS = 30: 31-й новый эталон → limit_reached, при этом перезапись существующего при length === 30 → ok: true.
Битое хранилище и безопасность: null, "", "{bad", { version: 99 }, payload с "__proto__": { "polluted": true }, запись с source: "builtin" в JSON → тихая очистка без исключений и без загрязнения Object.prototype.
isDraftMatchingPreset: точное совпадение true; изменение веса 1 бумаги → false; изменение horizonYears → false в full и true в basket_only; builtin:v2.4 игнорирует params.
src/app/__tests__/sandbox-presets-store.test.ts:
9. Загрузка в full и basket_only: в full меняются и rows, и capitalRub/horizonYears/keyRatePreset/customKeyRatePoints + синхронизируется useKeyRateForecastStore(); в basket_only и для builtin:v2.4 параметры и useKeyRateForecastStore() не меняются.
10. undoLastLoad: после загрузки эталона undoLastLoad возвращает исходные rows и params.
11. QuotaExceededError: мок localStorage.setItem, бросающий DOMException("QuotaExceededError") → saveNewPreset возвращает { ok: false, error: "storage_quota" }, userPresets не меняется.
12. Кросс-вкладочный storage-синк: диспатч StorageEvent по ключу invest_sandbox_presets_v1 подтягивает новый список.
Ручной UI-смок (Этап 2 — обе темы dark и light + 390px)
Открыть Портфель → Модельный конструктор: видна полоса «Эталон» над SandboxMacroBar, в селекторе — «Встроенные → Эталон v2.4 (состав · 6 бум.)», в SandboxBasketTable старой одиночной кнопки «Эталон v2.4» нет.
Изменить капитал (напр. 15 000 000), горизонт (7 лет), прогноз КС («Жёсткая»), добавить бумагу (напр. SU26243RMFS4) → нажать «Сохранить…» → сохранить как «ИИС-3 длинные ОФЗ» с заметкой → появляется тост и новая группа «Сохранённые (1)».
Очистить корзину → убедиться, что «Сохранить…» заблокирована; выбрать Эталон v2.4 → «Загрузить» → состав v2.4 восстановился, а капитал 15 000 000 и горизонт 7 лет сохранились.
Выбрать «ИИС-3 длинные ОФЗ» → «Загрузить» (☑ С параметрами) → восстановились и состав, и все параметры, подгрузились котировки; проверить «Отменить загрузку» → вернулся предыдущий черновик.
Снять чекбокс С параметрами, поменять горизонт на 5, загрузить сохранённый эталон → обновилась только корзина, горизонт остался 5.
Проверить «Перезаписать существующий», «Переименовать» (и попытку задать имя-дубль → inline-ошибка), «Удалить» (текущая корзина осталась на экране), перезагрузку F5 (эталоны сохранились).
Проверить обе темы (dark / light) и ширину 390px: 0 ошибок консоли, 0 горизонтального overflow, читаемый контраст предупреждений и ошибок.
✅ 5. Definition of Done (AGENTS.md §9)

Выполнен Шаг 0 (git status, git log -5, wc -l, grep потребителей sandbox-store.ts).

npm run typecheck и npm run typecheck:node — exit 0.

npm test — все существующие 1426 тестов + новые тесты sandbox-presets.test.ts и sandbox-presets-store.test.ts зелёные.

npm run build — dist/ и dist/server/server.js собраны без ошибок (плюс docs:check, если настроен в package.json).

Все новые и изменённые файлы строго < 300 строк, функции < 80 строк; sandbox-store.ts разгружен (< 210 стр.), SandboxBasketTable.vue разгружен (< 285 стр.).

0 новых npm-зависимостей; 0 правок server/*, SQLite, useSandboxPortfolio.ts, useBondCalculator.ts, SandboxMacroBar.vue, SandboxSummaryPanel.vue, PortfolioView.vue.

grep -rn "as any\|@ts-ignore\|v-html\|innerHTML\|alert(\|window\.confirm" src/ → 0 новых попаданий; 0 пропов onXxx и 0 тихих .catch(() => {}) в изменённых/новых файлах.

Пройден браузерный смок в обеих темах (dark / light) и на 390px (0 ошибок консоли, 0 горизонтального скролла).

Диф минимален (ponytail-правило §6.7): санитизация черновика переиспользуется, AppModal и showToast переиспользуются; любые shortcut: (если появятся) оформлены в docs/tech-debt.md (§6.8, следующий свободный ID после TD-67).

2 атомарных коммита строго через поимённый git add (без git add -A / git add .).

Финальный отчёт кодера заканчивается списком пропущенного и оставшихся рисков.
Запись для локального docs/ai/ARCHLEAD-MEMORY.md (синхронизирована в копии контейнера)
Markdown
- **2026-12-20 — Выпущены роадмап и ТЗ `docs/ai/spec-sandbox-presets.md` (база `8feb335`, 2 коммита): сохранённые эталоны в «Модельном конструкторе».**
  Аудит проведён напрямую по актуальным файлам `8feb335` в GitHub (`sandbox-store.ts` 287, `SandboxBasketTable.vue` 287, `PortfolioSandboxView.vue` 144, `useSandboxPortfolio.ts` 157, `key-rate-forecast-store.ts` 78, `sandbox.css` 130). Решения по 5 вопросам: (1) хранить полный снимок (`rows` + `SandboxDraftParams` без живых `specs`); при загрузке пользовательского эталона — дефолт `full` (с синхронизацией `setKeyRateForecast`) + опция «Только корзину» (чекбокс «С параметрами») + in-memory `undoLastLoad`; (2) отдельный ключ `localStorage["invest_sandbox_presets_v1"]` без миграции `invest_sandbox_draft_v2` и без серверных/SQLite правок, лимит `30` эталонов, `storage`-синк между вкладками, явный откат при `QuotaExceededError`; экспорт/импорт JSON вынесен в опциональный Этап 3; (3) выделенная полоса `SandboxPresetsBar.vue` над `SandboxMacroBar` (визуальный охват = параметры + корзина) + `SandboxPresetModal.vue` на базе `AppModal.vue` (создать/перезаписать/переименовать/удалить, без `alert`/`confirm`); запрет сохранения пустой/нулевой корзины, мягкое предупреждение при `sum ≠ 100%`; (4) встроенный `builtin:v2.4` остаётся неизменяемым в общем селекторе (`<optgroup label="Встроенные">`), политикам Портфеля (SQLite `policy_versions`) и переносу лотов не дублируется; (5) вынос `src/shared/sandbox-draft-sanitize.ts` + `src/shared/sandbox-presets.ts` разгружает watch-list (`sandbox-store.ts` `287 → ~195`, `SandboxBasketTable.vue` `287 → ~281`), `useSandboxPortfolio.ts` и `useBondCalculator.ts` не затрагиваются.