# ТЗ: Приватный профиль владельца — `env` вместо git

> **Статус:** ТЗ готово к реализации. Дата: 2026-12-07.
> **Роль автора:** Architect & TechLead (`docs/ai/architect.md`, `AGENTS.md`).
> **База сверки архитектора:** `origin/master` @ `9501120` (копия AI Studio); локальный `master` содержит более свежий коммит **`bffaf8d`** (`docs/investment-plan-v2.md` и смежные документы — обязательный Шаг 0 кодера).
> **Приоритет:** **P0 (приватность публичного репозитория)**.
> **Жёсткие ограничения:** `src/shared/*` — **0 правок**; тесты (`*.test.ts`) — **0 правок** (все 388/388 остаются зелёными); новых npm-пакетов — **0** (`package.json` не трогать); переписывание git-истории — **non-goal** (открытое решение за владельцем).

---

## Шаг 0 (ОБЯЗАТЕЛЬНЫЙ для кодера до любых правок). Локальный `grep`-аудит

Поскольку в локальном `master` поверх `9501120` уже есть коммит `bffaf8d` (обновлённый `docs/investment-plan-v2.md` и возможные правки в `docs/prompts/app-consultant-v1.md`), **до начала редактирования** кодер обязан прогнать аудит на актуальном `HEAD`:

```bash
# 1. Все правки коммита bffaf8d и последующих:
git show bffaf8d --stat
git log --oneline 9501120..HEAD

# 2. Широкий поиск всех рублёвых/личных сумм по docs/, фронту, серверу и шаблонам:
grep -rnE '[0-9]{1,3}([ _][0-9]{3}){2}|[0-9]+([.,][0-9]+)?\s*(млн|тыс)|участ|подушк|резерв|ИИС-3|лестница вкладов|официальный доход|доход из капитала' \
  docs/ src/app/ server/ README.md .env.example index.html --exclude-dir=__tests__
Сверить полный вывод с инвентарём Части 4 и включить в санитизацию все личные цифры, найденные на локальном HEAD (включая добавленные в bffaf8d и новее), отделив их от публичных норм НК РФ, АСВ и рыночных фильтров MOEX.
🏗 Архитектурный разбор & Blast Radius
Проблема (факты, подтверждённые чтением исходников и grep)
Репозиторий публичный, но точные личные финансовые цифры владельца сейчас зашиты в трёх слоях:
Фронтенд (попадает в публичный git и в клиентский бандл dist/):
src/app/components/useAdvisor.ts:28–40 (DEFAULTS): захардкожены личные суммы капитала, целевой суммы, внешнего резерва и ИИС-3.
src/app/components/AdvisorSummary.vue:38–41 (критическая находка аудита): прямо в шаблоне захардкожена фактическая рублёвая расшифровка состава внешнего резерва ([факт]). Даже после выноса DEFAULTS в env эта строка продолжила бы утекать в git и dist/.
Документация (docs/):
docs/investment-plan-v2.md (§1 профиль, §2 таблица с колонкой ≈ ₽ и строка ФДМ, §3.1 колонка ≈ ₽, §7 личная база дохода/НДФЛ, §11 абсолютный пример по ОФЗ 26242, весь Changelog включая запись bffaf8d);
docs/prompts/: app-consultant-v1.md (сверить на bffaf8d), portfolio-advisor-v1.md, wealth-advisor-v4.md, portfolio-advisor-upgrade-v1.md;
docs/consensus/: промпты 01..05, README.md, сводные отчёты consensus-report-A*.md, consensus-report-B.md, plan-round2.md, а также архив ответов docs/consensus/responses/*.md (~34 файла с личными вводными и производными рублёвыми суммами);
прочие: docs/portfolio-construction-methodology.md (строки 132, 134, 140, 164), docs/analysis-60-40-vs-canonical.md (строка 90), docs/ai/spec-td30-asset-location.md, docs/ai/spec-vue-advisor.md, docs/ai/spec-td28-mu-vitrina.md.
Правила и шаблон окружения:
AGENTS.md §7 (и §4/§9) до сих пор формулирует приватность как «единственный секрет METACULUS_TOKEN» — не закрепляет запрет на коммит личного профиля и правило хранения PROFILE_* только в env.
.env.example не содержит имён переменных PROFILE_*.
Архитектурные решения
Единый серверный модуль server/profile-routes.ts (GET /api/profile):
Читает process.env.PROFILE_* (только на сервере, без VITE_-префикса), валидирует диапазоны, подставляет нейтральные публичные фолбэки для незаданных или невалидных полей.
Граница доступа (defense-in-depth):
если на сервере задан DATA_TOKEN (как в AI Studio), реальные значения PROFILE_* отдаются только при валидной HttpOnly-сессии invest_wsid или валидном Authorization: Bearer <DATA_TOKEN>; неавторизованному запросу отдаётся HTTP 200 с нейтральными публичными фолбэками и флагом locked: true (не 401, чтобы вкладка «Советник» открывалась чисто без навязчивой модалки входа);
если DATA_TOKEN не задан (локальный dev), PROFILE_* отдаются только с loopback (127.0.0.1 / ::1), с внешнего адреса — только фолбэки (locked: true).
Ответ всегда помечается Cache-Control: no-store.
Значения PROFILE_* никогда не логируются.
Ограничение длины useAdvisor.ts (AGENTS.md §6.1 — < 300 строк):
Сейчас src/app/components/useAdvisor.ts занимает 287 строк (запас всего 13 строк).
Выносим FALLBACK_DEFAULTS, клиентские типы ответа /api/profile (т.к. src/shared/* не трогаем) и загрузку/подписку на смену сессии в отдельный компактный композабл src/app/components/useAdvisorProfile.ts (< 120 строк).
В результате useAdvisor.ts уменьшается до < 280 строк.
Синхронизация с входом/выходом (auth:changed):
useSessionAuth.ts при успешном login() и logout() диспатчит CustomEvent("auth:changed", { detail: { authenticated } }).
useAdvisorProfile.ts подписывается на auth:changed (со снятием в onUnmounted): после входа подтягивает реальный PROFILE_* в нетронутые поля; после выхода сбрасывает нетронутые поля и cushionNote обратно на нейтральные фолбэки.
Почему НЕ все личные факты идут в PROFILE_* (§6.7 ponytail-правило):
Внепортфельные неликвидные активы (земля/недвижимость) и официальная зарплата не участвуют ни в одном расчёте приложения (src/shared/* — 0 правок). Добавлять неиспользуемые env-переменные без потребителя — мёртвый код (§6.7). В docs/ они просто обезличиваются до ролей/диапазонов.
keyRate и maxKeyRate — публичные рыночные параметры ЦБ РФ (не личные данные; keyRate обновляется из /api/cbr-key-rate).
Blast Radius
Файл	Действие	Лимит строк	Назначение
server/profile-routes.ts	Новый	< 150	Парсинг и валидация PROFILE_*, проверка доступа (DATA_TOKEN/сессия/loopback), registerProfileRoutes(app) (GET /api/profile)
server/server.ts	Изм.	< 240	Регистрация registerProfileRoutes(app) до JSON-404 /api
src/app/api-client.ts	Изм.	< 90	Экспорт константы AUTH_CHANGED_EVENT = "auth:changed"
src/app/components/useSessionAuth.ts	Изм.	< 105	Диспатч AUTH_CHANGED_EVENT в login() и logout()
src/app/components/useAdvisorProfile.ts	Новый	< 120	FALLBACK_DEFAULTS, типы ответа /api/profile, GET /api/profile через apiFetchRaw, защита ручного ввода (dirty), реакция на auth:changed
src/app/components/useAdvisor.ts	Изм.	< 280	Удалить захардкоженные личные цифры DEFAULTS, перейти на FALLBACK_DEFAULTS + useAdvisorProfile(...), пробросить cushionNote
src/app/components/AdvisorCalculator.vue	Изм.	< 210	Передать :external-cushion-note="cushionNote" в AdvisorSummary
src/app/components/AdvisorSummary.vue	Изм.	< 50	Удалить захардкоженную расшифровку состава резерва (строки 39–40), выводить externalCushionNote опционально, скрывать строку при <= 0 и пустой заметке
.env.example	Изм.	< 55	Добавить секцию PROFILE_* с пустыми значениями и комментариями (0 личных чисел)
AGENTS.md	Изм.	< 230	Расширить §7 (и синхронизировать §4/§9): приватный профиль только env/сервер, .env.example без значений
docs/investment-plan-v2.md	Изм.	—	Санитизация §1, §2 (вкл. ФДМ и удаление колонки ≈ ₽), §3.1, §7, §11, Changelog (вкл. bffaf8d)
docs/prompts/*.md	Изм.	—	Санитизация app-consultant-v1.md, portfolio-advisor-v1.md, wealth-advisor-v4.md, portfolio-advisor-upgrade-v1.md
docs/consensus/*	Изм.	—	Санитизация docs/consensus/*.md и docs/consensus/responses/*.md (удаление личных сумм, сохранение норм НК РФ и %)
Прочие docs/*.md	Изм.	—	docs/portfolio-construction-methodology.md, docs/analysis-60-40-vs-canonical.md, docs/ai/spec-td30-asset-location.md, docs/ai/spec-vue-advisor.md, docs/ai/spec-td28-mu-vitrina.md + всё найденное в Шаге 0
Anti-Scope (строго НЕ трогать)
src/shared/* — 0 правок (включая src/shared/types.ts, src/shared/advisor-*.ts, src/shared/portfolio-*.ts).
Все тестовые файлы (src/shared/__tests__/*, server/__tests__/*) — 0 правок; все 388/388 тестов должны остаться зелёными без изменения фикстур.
package.json / lockfile — 0 правок, 0 новых npm-зависимостей.
Git-история — никакого filter-repo, rebase, BFG или force-push (см. Non-goals).
📋 Детальное ТЗ
Часть 1. Набор env-переменных и .env.example
Полный состав переменных PROFILE_* (только на сервере, без VITE_)
Переменная	Поле API	Тип / диапазон	Публичный фолбэк	Назначение
PROFILE_CAPITAL_RUB	capitalRub	число, > 0, <= 1e12	1_000_000	Рабочий капитал портфеля (₽)
PROFILE_CUSHION_RUB	externalCushionRub	число, >= 0, <= 1e12	0	Внешний резерв / подушка вне портфеля (₽)
PROFILE_IIS_RUB	iisRub	число, >= 0, <= 1e12	0	Сумма на ИИС-3 (₽)
PROFILE_HORIZON_YEARS	horizonYears	целое, 1..20	4	Горизонт инвестирования (лет)
PROFILE_STOP_PERCENT	stopPercent	число, > 0, <= 100	15	Стоп-триггер, модуль просадки (%)
PROFILE_WITHDRAWAL_RUB	annualNetWithdrawalRub	число, >= 0, <= 1e12	0	Годовое нетто-изъятие (₽/год)
PROFILE_TARGET_CAPITAL_RUB	targetCapitalRub	число, > 0, <= 1e12	2_000_000	Целевая терминальная сумма (₽; убирает хардкод из useAdvisor.ts)
PROFILE_PRESERVE_MODE	preserveMode	"real" | "nominal" | "target"	"real"	Режим сохранения капитала
PROFILE_CUSHION_NOTE	externalCushionNote	строка, <= 160 симв. (plain text)	""	Опциональная подпись состава резерва в AdvisorSummary.vue
Правка .env.example
Добавить в конец .env.example блок с пустыми значениями (0 личных чисел даже в комментариях):
Dotenv
# Private owner profile defaults for Advisor (GET /api/profile).
# Server-only: never prefix with VITE_, never commit real values, never log values.
# When empty or unset, the UI falls back to neutral public defaults.
PROFILE_CAPITAL_RUB=
PROFILE_CUSHION_RUB=
PROFILE_IIS_RUB=
PROFILE_HORIZON_YEARS=
PROFILE_STOP_PERCENT=
PROFILE_WITHDRAWAL_RUB=
PROFILE_TARGET_CAPITAL_RUB=
PROFILE_PRESERVE_MODE=
PROFILE_CUSHION_NOTE=
Часть 2. Сервер: server/profile-routes.ts и server/server.ts
Константы вверху server/profile-routes.ts (AGENTS.md §6.4):
MAX_RUB_AMOUNT = 1_000_000_000_000 (1e12)
MIN_HORIZON_YEARS = 1, MAX_HORIZON_YEARS = 20
MAX_STOP_PERCENT = 100
MAX_NOTE_LENGTH = 160
ALLOWED_PRESERVE_MODES = new Set(["real", "nominal", "target"])
FALLBACK_PROFILE: объект со значениями из таблицы Части 1.
LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1"]), BEARER_PATTERN = /^Bearer\s+(.+)$/i (допускается переиспользовать общий хелпер из server/write-access.ts без изменения его публичных сигнатур и поведения тестов).
Типы контракта (внутри server/profile-routes.ts, т.к. src/shared/* не трогаем):
ProfileValues: все 9 полей из таблицы Части 1.
ProfileSource = "env" | "partial" | "fallback".
ProfileResponse = { source: ProfileSource; locked: boolean; profile: ProfileValues }.
Чистый парсер parseProfileEnv(env: NodeJS.ProcessEnv): { source: ProfileSource; profile: ProfileValues }:
Для числовых env:
если значение undefined или trim() === "" → поле не задано (фолбэк, configuredCount не увеличивать);
иначе очистить пробелы и _ (raw.replace(/[\s_]+/g, "").replace(",", ".")), привести Number(...), проверить Number.isFinite(n) и границы (min/max, для horizonYears — Number.isInteger(n)):
валидно → взять значение, configuredCount += 1;
невалидно → оставить фолбэк, вывести console.warn("[profile] invalid env " + key + ", using fallback") — СТРОГО только имя переменной, НИКОГДА её значение!
Для PROFILE_PRESERVE_MODE:
если пусто → фолбэк;
если trim().toLowerCase() входит в ALLOWED_PRESERVE_MODES → взять, configuredCount += 1;
иначе → console.warn только с именем ключа, оставить "real".
Для PROFILE_CUSHION_NOTE:
удалить управляющие символы ([\u0000-\u001F\u007F]), trim(), обрезать до MAX_NOTE_LENGTH;
если непустая строка → взять, configuredCount += 1.
Определение source:
configuredCount === 0 → "fallback";
все 4 ключевые переменные (CAPITAL, CUSHION, IIS, HORIZON) валидно заданы → "env";
иначе (configuredCount > 0) → "partial".
Проверка доступа canReadPrivateProfile(req: Request): boolean:
Прочитать expectedToken = process.env.DATA_TOKEN?.trim().
Ветка A (expectedToken задан):
Проверить Authorization: Bearer ... через crypto.timingSafeEqual (с предварительной проверкой длины буферов) → если совпал, вернуть true.
Проверить cookie invest_wsid (parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME) → sessionStore.verify(sid) из server/write-session.ts) → если true, вернуть true.
Иначе → вернуть false.
Ветка B (expectedToken НЕ задан — локальный dev):
Проверить remoteAddress (нормализовав ::ffff:): если loopback (127.0.0.1 / ::1) → вернуть true; иначе → false.
Роут registerProfileRoutes(app: Express):
GET /api/profile:
Установить res.setHeader("Cache-Control", "no-store").
Если !canReadPrivateProfile(req):
вернуть 200 с { source: "fallback", locked: true, profile: { ...FALLBACK_PROFILE } }.
Иначе:
вызвать parseProfileEnv(process.env) (динамически из process.env, без кеша-мутаций);
вернуть 200 с { source, locked: false, profile }.
Ошибки обрабатывать в try/catch: при исключении вернуть 200 с FALLBACK_PROFILE и console.error("[profile] failed to resolve profile") (без дампа process.env и req.headers!).
Подключение в server/server.ts:
Импортировать registerProfileRoutes из ./profile-routes.
Вызвать registerProfileRoutes(app) рядом с registerWriteSessionRoutes(app) — до app.use("/api", 404) и вне requireWriteAccess.
Часть 3. Фронт: useAdvisorProfile.ts, useAdvisor.ts, AdvisorSummary.vue, AdvisorCalculator.vue, useSessionAuth.ts
src/app/api-client.ts:
Добавить рядом с AUTH_REQUIRED_EVENT:
export const AUTH_CHANGED_EVENT = "auth:changed";
src/app/components/useSessionAuth.ts:
Импортировать AUTH_CHANGED_EVENT из ../api-client.
В login() сразу после authenticated.value = true диспатчить:
document.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT, { detail: { authenticated: true } }));
В logout() сразу после authenticated.value = false диспатчить:
document.dispatchEvent(new CustomEvent(AUTH_CHANGED_EVENT, { detail: { authenticated: false } }));
Новый модуль src/app/components/useAdvisorProfile.ts (< 120 строк):
Экспортировать FALLBACK_DEFAULTS:
Ts
export const FALLBACK_DEFAULTS = {
  capital: 1_000_000,
  horizon: 4,
  stop: 15,
  keyRate: 14,
  maxKeyRate: 16,
  targetYield: 20,
  targetCapital: 2_000_000,
  withdrawal: 0,
  cushion: 0,
  iis: 0,
  preserveMode: "real" as const,
  cushionNote: "",
};
Описать локальные интерфейсы ProfileValues и ProfileApiResponse (зеркало ответа GET /api/profile, без правок src/shared/*).
Defensive-парсинг ответа на клиенте: проверять, что body?.profile — объект, каждое число конечно и в диапазоне, preserveMode входит в "real" | "nominal" | "target"; если сервер недоступен, вернул не-200, таймаут или битый JSON — остаться на FALLBACK_DEFAULTS без исключения и без alert().
Защита пользовательского ввода (dirty-tracking без гонок):
Хранить снимок последнего программно применённого значения каждого поля (lastApplied, инициализируется из FALLBACK_DEFAULTS).
При применении ответа /api/profile обновлять ref поля только если ref.value === lastApplied[field] (пользователь это поле ещё не правил вручную). После обновления записать новое значение в lastApplied[field].
При auth:changed с detail.authenticated === false (выход из сессии): сбросить нетронутые поля и cushionNote обратно на FALLBACK_DEFAULTS (чтобы приватные цифры немедленно исчезли с экрана).
При auth:changed с detail.authenticated === true (вход): повторно вызвать loadProfile().
Запрос выполнять через apiFetchRaw<ProfileApiResponse>("/api/profile", { timeoutMs: 5_000 }) (credentials: "include" + AbortController).
Подписка на AUTH_CHANGED_EVENT в onMounted, обязательное снятие в onUnmounted.
Запрещено сохранять ответ /api/profile в localStorage / sessionStorage или выводить значения в console.log.
src/app/components/useAdvisor.ts (< 280 строк):
Удалить объект DEFAULTS с захардкоженными личными числами.
Импортировать FALLBACK_DEFAULTS и useAdvisorProfile из ./useAdvisorProfile.
Оставить совместимый экспорт export const DEFAULTS = FALLBACK_DEFAULTS; (все значения нейтральные).
Создать cushionNote = ref(FALLBACK_DEFAULTS.cushionNote).
Вызвать useAdvisorProfile({ capitalRaw, horizonRaw, stopRaw, targetCapitalRaw, withdrawalRaw, cushionRaw, iisRaw, preserveMode, cushionNote }).
Вернуть cushionNote из useAdvisor().
src/app/components/AdvisorCalculator.vue и src/app/components/AdvisorSummary.vue:
В AdvisorCalculator.vue: забрать cushionNote из useAdvisor() и передать в <AdvisorSummary ... :external-cushion-note="cushionNote" />.
В AdvisorSummary.vue:
добавить опциональный проп externalCushionNote?: string;
удалить захардкоженную расшифровку состава внешнего резерва (строки 39–40);
рендерить <p v-if="(props.externalCushionRub ?? 0) > 0 || props.externalCushionNote" class="adv-note-row">:
Внешний резерв (вне советника): {{ rub(props.externalCushionRub ?? 0) }} + <template v-if="props.externalCushionNote"> — {{ props.externalCushionNote }}</template> (строго текстовая интерполяция Vue, без v-html).
Часть 4. Санитизация документов docs/
Единое правило замены
Удалить / заменить все точные личные финансовые суммы владельца во всех документах docs/:
капитал портфеля и сумма на ИИС-3 → «капитал порядка десятков млн ₽ (конфигурация владельца — серверные env PROFILE_*)» или доли %;
внешний резерв / подушка и её фактическая разбивка по ФДМ/вкладам → «внешний резерв вне портфеля (~20–30% ликвидных активов; конфигурация владельца — env PROFILE_CUSHION_RUB)»;
внепортфельный неликвидный актив (участок из bffaf8d) → «внепортфельный неликвидный актив (недвижимость/земля; в расчётный портфель не входит, оценка вне git)»;
личные доходы (доход из капитала / официальный доход / уплаченный НДФЛ) → «целевые изъятия (env PROFILE_WITHDRAWAL_RUB)» и «официальный доход владельца (вне git; задаёт потолок вычета ИИС-3)»;
целевая сумма владельца → «целевая сумма (env PROFILE_TARGET_CAPITAL_RUB)»;
все производные рублёвые суммы портфеля (колонки ≈ ₽ по классам, лимит концентрации в рублях на эмитента, рублёвые просадки в стресс-таблицах и цене стопа, прогноз конечного капитала и денежного потока в рублях) → перевести в % от портфеля/рукава (напр. ≤ 25% рукава на эмитента, CAGR ≈13,76%, просадки в %), колонки ≈ ₽ удалить.
НЕ удалять (обязательно сохранить точность):
доли плана (6/40/30/15/9/0), проценты стрессов (−5,82%, −8,9%, −13,0%, −15,0%, MDD_hist 13,67%), доходности в % (13,43%, 11,69%, YTM, КС 14,00%), дюрации (3,10), котировки/индексы (USDRUB, GLDRUB_TOM, IMOEX, RGBI);
законодательные пороги РФ: НДФЛ (2,4 / 5 / 20 / 50 млн ₽), УСН НДС (20 / 15 / 10 млн ₽), ЛДВ (3 млн ₽ × Кцб), ИИС-3 (30 млн ₽, база вычета 400 тыс. ₽, возврат до 52 тыс. ₽ по норме), иное имущество (250 тыс. ₽), необлагаемый лимит вкладов (1 млн ₽ × max КС, ≈160 000 ₽), АСВ (1,4 млн ₽ / 2,8 млн ₽);
рыночные фильтры MOEX (оборот ≥ 5 млн ₽);
src/shared/* и *.test.ts.
Обязательный список файлов для ревизии (дополняется результатами Шага 0)
docs/investment-plan-v2.md (SSOT):
§1 Профиль клиента: заменить точные суммы капитала, ИИС-3, внешнего резерва (в т.ч. из bffaf8d), участка (из bffaf8d), подушки, доходов и рублёвой цены стопа на диапазоны/доли + ссылку конфигурация владельца — серверные env (PROFILE_*).
§2 Канонические доли: удалить колонку ≈ ₽; в вводном абзаце, строке Фонды денежного рынка, строке Корпораты (концентрация в % рукава вместо рублей) и строке Вклады (количество банков для лимита АСВ — в качественной форме «>10 банков при капитале порядка десятков млн ₽») убрать личные суммы.
§3.1 Синтетические сценарии: удалить колонку ≈ ₽, оставить % и качественную пометку для −300 б.п..
§7 Налоговый блок: убрать расчёт по личной зарплате владельца (оставить норму 400 тыс. / до 52 тыс., но не выше уплаченного НДФЛ).
§11 (ОФЗ 26242): заменить абсолютную оценку налога с дисконта на относительную (≈1,9–2,1% от вложения).
Changelog (все записи, включая bffaf8d, v2.3, Пересмотр стоп-триггера, Сверка v2.2): убрать все личные абсолютные суммы, оставив %, доли, гейты и даты решений.
docs/prompts/:
docs/prompts/app-consultant-v1.md: санитизировать все личные суммы (сверить bffaf8d в Шаге 0); в §3 добавить GET /api/profile как источник текущего профиля владельца (env), в §6 явно закрепить запрет записи личных сумм в git-документы.
docs/prompts/portfolio-advisor-v1.md: §1 (удалить сумму капитала и колонку ≈ ₽), §2 (удалить суммы доходов и подушки), §5 (удалить сумму капитала и колонку ≈ ₽).
docs/prompts/wealth-advisor-v4.md: §4 (обезличить таблицу профиля → ссылка на env), §6 п.4 (заменить личную целевую сумму на абстрактный пример).
docs/prompts/portfolio-advisor-upgrade-v1.md: обезличить упоминания капитала и суммы заморозки ИИС-3 (строки 82, 166, 491, 607).
docs/consensus/*:
Верхний уровень (README.md, 01-prompt-A-blind.md, 02-prompt-B-review.md, 03-prompt-B2-suspicions.md, 04-prompt-D-blind-r2.md, 05-prompt-E-errors-only.md, consensus-report-A.md, consensus-report-A-26.11.2026.md, consensus-report-B.md, plan-round2.md): заменить точные суммы профиля владельца на диапазоны («капитал порядка десятков млн ₽; конфигурация владельца — env») и %-доли; в README.md §4 обновить заметку о приватности.
docs/consensus/responses/*.md (~34 файла): удалить личные суммы профиля (капитал, ИИС, зарплата, изъятие, подушка и производные суммы по классам в рублях), сохранив проценты, удары, выводы и законодательные пороги НК РФ.
Прочие документы в docs/:
docs/portfolio-construction-methodology.md (строки 132, 134, 140, 164): заменить личные цифры владельца на нейтральные [условный пример] / ссылку на env.
docs/analysis-60-40-vs-canonical.md (строка 90): обезличить упоминание ежемесячного изъятия.
docs/ai/spec-td30-asset-location.md, docs/ai/spec-vue-advisor.md, docs/ai/spec-td28-mu-vitrina.md: обезличить упоминания дефолтов владельца → ссылка на /api/profile (env) / [условный тест-кейс].
Часть 5. Обновление AGENTS.md
§7 «Запреты (редижект на ревью)»: расширить пункт о секретах и env:
Секреты (DATA_TOKEN, METACULUS_TOKEN) и приватные данные профиля владельца (PROFILE_*: точные суммы капитала, резерва, ИИС-3, изъятий, целевой суммы, внепортфельных активов и доходов) живут только в серверных env / .env, вне git, public/ и клиентского бандла.
.env.example содержит только имена переменных (DATA_TOKEN=, METACULUS_TOKEN=, PROFILE_*=) с пустыми значениями.
Значения секретов и PROFILE_* запрещено логировать (console.*) и сохранять в localStorage/sessionStorage; GET /api/profile отдаёт значения из env только при валидной сессии/Bearer (если задан DATA_TOKEN) или с loopback (если DATA_TOKEN не задан) с Cache-Control: no-store.
В публичных документах (docs/) для профиля владельца допустимы только диапазоны и доли (%) со ссылкой на env.
§4 и §9 (синхронизация, без противоречий внутри файла):
В §4 обновить строку про «единственное исключение METACULUS_TOKEN» → перечислить DATA_TOKEN, METACULUS_TOKEN, PROFILE_* (только серверный .env, вне git/public/).
В §9 обновить чек-пункт про секреты → PORT, DATA_DIR, DATA_TOKEN, METACULUS_TOKEN, PROFILE_* (секреты не отдаются в /api, PROFILE_* отдаются только через GET /api/profile по границе доступа, значений нет в git, public/ и логах).
🛡 Граничные случаи & Защита архитектуры
Защита от утечки PROFILE_* на публичном инстансе:
При заданном DATA_TOKEN анонимный GET /api/profile возвращает 200 с FALLBACK_PROFILE и locked: true — никогда не раскрывает реальные PROFILE_* и никогда не возвращает 401 (чтобы не провоцировать ложное всплытие формы входа при простом просмотре «Советника»).
После входа через «🔒 Войти для записи» (POST /api/auth/session) фронт ловит auth:changed и подтягивает реальный PROFILE_* через cookie invest_wsid; после выхода (DELETE /api/auth/session) — откатывает нетронутые поля и cushionNote на FALLBACK_DEFAULTS.
Невалидные / частичные / пустые PROFILE_*:
Пустая строка PROFILE_CAPITAL_RUB= → фолбэк 1_000_000 (без warning).
Мусор PROFILE_CAPITAL_RUB=abc, 0, -100, Infinity, NaN, PROFILE_HORIZON_YEARS=0 или 25, PROFILE_PRESERVE_MODE=unknown → фолбэк на нейтральное значение + console.warn только с именем переменной (без самого значения).
PROFILE_IIS_RUB > PROFILE_CAPITAL_RUB → не роняет ни сервер, ни фронт (calcAdvisorTax в src/shared/advisor-tax.ts уже клампит iisRub к capitalRub).
PROFILE_CUSHION_NOTE со спецсимволами (<script>alert(1)</script>) → рендерится в AdvisorSummary.vue строго через {{ props.externalCushionNote }} (текстовый узел Vue, XSS невозможен); длина режется сервером до 160 символов.
Недоступность /api/profile / таймаут:
apiFetchRaw с timeoutMs: 5_000 (AbortController с clearTimeout в finally).
При сетевом сбое / 500 / таймауте вкладка «Советник» работает штатно на FALLBACK_DEFAULTS, без падения и без alert().
Гонка ручного ввода с загрузкой /api/profile:
Если пользователь успел изменить поле до ответа /api/profile, проверка ref.value === lastApplied[field] защищает ручной ввод от затирания.
Кеширование и хранение на клиенте:
Сервер ставит Cache-Control: no-store на GET /api/profile.
Клиент не пишет профиль в localStorage / sessionStorage.
Отсутствие утечек в логах:
Запрещено передавать process.env, значения PROFILE_*, тело ответа /api/profile, req.headers.cookie, req.headers.authorization в любые console.*.
Лимит строк файлов (AGENTS.md §6.1):
useAdvisor.ts < 280 строк (было 287 — сокращается за счёт выноса в useAdvisorProfile.ts).
Все новые и изменённые .ts/.vue файлы строго < 300 строк, каждая функция < 80 строк.
🧪 Проверочные кейсы (ручной smoke + curl + grep)
Напоминание: тесты *.test.ts не редактируются (388/388 без изменений); серверный /api/profile и UI проверяются кейсами ниже (AGENTS.md §5). В примерах ниже использованы синтетические тестовые числа.
1. Серверные кейсы (curl)
#	Условия запуска сервера	Запрос	Ожидаемый ответ
1	DATA_TOKEN="", PROFILE_* не заданы	curl -i localhost:<port>/api/profile	200, Cache-Control: no-store, source: "fallback", locked: false, capitalRub: 1000000, externalCushionRub: 0, iisRub: 0, horizonYears: 4, externalCushionNote: ""
2	DATA_TOKEN="", синтетические PROFILE_CAPITAL_RUB=12000000, PROFILE_CUSHION_RUB=3000000, PROFILE_IIS_RUB=9000000, PROFILE_HORIZON_YEARS=5, PROFILE_CUSHION_NOTE="Тест резерв"	curl -s localhost:<port>/api/profile	200, source: "env", locked: false, все 5 полей из env, остальные из фолбэка
3	DATA_TOKEN="", задан только PROFILE_CAPITAL_RUB=5000000	curl -s localhost:<port>/api/profile	200, source: "partial", capitalRub: 5000000, остальные — фолбэк
4	DATA_TOKEN="", невалидные PROFILE_CAPITAL_RUB=-5, PROFILE_HORIZON_YEARS=99, PROFILE_PRESERVE_MODE=evil	curl -s localhost:<port>/api/profile	200, source: "fallback", нейтральные фолбэки; в логах сервера есть имена ключей, но нет значений -5, 99, evil
5	DATA_TOKEN=testsecret, задан PROFILE_CAPITAL_RUB=12000000, запрос без токена и cookie	curl -s localhost:<port>/api/profile	200 (НЕ 401!), source: "fallback", locked: true, capitalRub: 1000000 (приватное число НЕ раскрыто)
6	DATA_TOKEN=testsecret, запрос с -H "Authorization: Bearer testsecret"	curl -s -H "Authorization: Bearer testsecret" localhost:<port>/api/profile	200, source: "env"/"partial", locked: false, capitalRub: 12000000
7	DATA_TOKEN=testsecret, после POST /api/auth/session с cookie invest_wsid	curl -s -b cookies.txt localhost:<port>/api/profile	200, locked: false, capitalRub: 12000000
2. Браузерный smoke (вкладка «Советник»)
Без PROFILE_*: открыть «Советник» → Капитал 1 000 000, Горизонт 4, Стоп 15, ИИС 0, Внешняя подушка 0, строки фактической расшифровки резерва в DOM нет. Все 4 подвкладки (Обзор, Гейты G1–G8, Стресс и потолок, Налоги) считают без ошибок.
С PROFILE_* и DATA_TOKEN:
До входа → нейтральные фолбэки (1 000 000), модалка входа сама не всплывает.
Войти через «🔒 Войти для записи» → поля «Советника» автоматически подтягивают значения из PROFILE_*, в AdvisorSummary отображается внешний резерв (и PROFILE_CUSHION_NOTE, если задан).
Вручную поменять «Капитал» до фонового обновления → ручное значение не затирается.
Нажать «Выйти» → нетронутые поля и заметка резерва откатываются на нейтральные фолбэки.
Недоступный /api/profile (остановить бэк или заблокировать URL в DevTools): вкладка «Советник» открывается и пересчитывает на FALLBACK_DEFAULTS без ошибок UI.
3. Пост-аудит grep (обязательный гейт чистоты)
Bash
# 1. В src/app/ и server/ (вне __tests__) нет личных дефолтов и захардкоженной раскладки резерва:
grep -rnE '[0-9]{2}_000_000|лестница вкладов|ФДМ [0-9]' src/app/ server/ --exclude-dir=__tests__
# Ожидание: 0 совпадений!

# 2. В docs/ ручная сверка всех оставшихся сумм — должны остаться ТОЛЬКО нормы НК РФ, АСВ, фильтры MOEX и нейтральные учебные примеры:
grep -rnE '[0-9]{1,3}([ _][0-9]{3}){2}|[0-9]+([.,][0-9]+)?\s*(млн|тыс)' docs/
# Ожидание: 0 личных цифр владельца!

# 3. В собранном клиентском бандле dist/ нет имён PROFILE_* и захардкоженной раскладки:
grep -rnE 'лестница вкладов|PROFILE_CAPITAL_RUB|PROFILE_CUSHION_RUB|PROFILE_IIS_RUB' dist/ --exclude-dir=server
# Ожидание: 0 совпадений!

# 4. В .env.example все PROFILE_* пустые:
grep -n '^PROFILE_' .env.example
# Ожидание: каждая строка строго вида PROFILE_<NAME>= без значения.

# 5. Заглушек типов нет:
grep -rn "as any\|@ts-ignore" src/ server/
# Ожидание: 0 совпадений.

# 6. src/shared/*, тесты и package.json не тронуты:
git diff --stat -- src/shared/ 'server/__tests__/' 'src/shared/__tests__/' package.json
# Ожидание: пусто!
DoD (из AGENTS.md §9 — чек-лист целиком)

npm run typecheck и npm run typecheck:node — exit 0 (главный статический шлюз)

npm test — все 388/388 тестов зелёные, 0 правок в src/shared/* и *.test.ts

npm run build succeeds → dist/ (фронт) + dist/server/server.js созданы; в клиентском бандле dist/ нет личных сумм и имён PROFILE_*

dev-smoke: pnpm dev поднимает :5173 и :7777; GET / = 200, /api/profile и остальные /api/* отвечают по всем 7 curl-кейсам

docker build . — не требуется (dev-only)

все калькуляторы и «Советник» пересчитывают; модалка «Показать вычисление» открывается; при недоступном /api/profile «Советник» работает на нейтральных фолбэках

в index.html нет новых id; компоненты проверены ручными кейсами выше

grep -rn "as any\|@ts-ignore" src/ server/ → 0

секреты и приватный профиль только из .env и только на сервере (PORT, DATA_DIR, DATA_TOKEN, METACULUS_TOKEN, PROFILE_*); .env.example содержит только имена без значений; в git, public/ и логах значений нет; GET /api/profile соблюдает границу доступа (DATA_TOKEN/сессия или loopback) и Cache-Control: no-store

санитизация docs/ (включая docs/investment-plan-v2.md с учётом bffaf8d, docs/consensus/*, docs/prompts/app-consultant-v1.md и остальные файлы Шага 0) прошла пост-аудит grep → 0 личных абсолютных сумм при сохранении норм НК РФ, АСВ и %

AGENTS.md §7 (и §4/§9) обновлён

диф минимален: переиспользованы api-client.ts, sessionStore, parseCookieHeader; каждый изменённый/новый .ts/.vue файл < 300 строк, функции < 80 строк (§6.1, §6.7)

все shortcut:-маркеры из диффа (если появятся) имеют записи в docs/tech-debt.md (§6.8)

реплика исполнителя заканчивается списком пропущенного и оставшихся рисков (что не сделано, что не проверено, где может сломаться)
Не входит (Non-goals)
Переписывание git-истории (git filter-repo / BFG / git push --force) для удаления уже запушенных личных цифр из прошлых коммитов (в т.ч. коммитов 07–08.12 / bffaf8d и раннего плана v2) — осознанно НЕ выполняется в рамках данного ТЗ. Вопрос остаётся открытым за владельцем (отдельная операция history-rewrite + пересоздание клонов/зеркал либо принятие прошлых коммитов как раскрытых и очистка только будущего).
Любые правки в src/shared/* и существующих тестах *.test.ts.
Добавление новых npm-пакетов.
Редактирование PROFILE_* из браузера с записью обратно в .env.
Ограничение чтения (GET) на /api/portfolio/* или шифрование SQLite data/invest.db (отдельная задача, если потребуется).
Ловушки
Скрытая утечка в AdvisorSummary.vue:39–40: помимо DEFAULTS в useAdvisor.ts, в AdvisorSummary.vue захардкожена фактическая расшифровка состава внешнего резерва — обязательно удалить и заменить на опциональный externalCushionNote.
Лимит строк useAdvisor.ts (287 / 300): не дописывать fetch и dirty-логику внутрь useAdvisor.ts — строго вынести в useAdvisorProfile.ts.
Ложные срабатывания при санитизации docs/: пороги НК РФ (2,4 / 5 / 20 / 50 млн ₽ НДФЛ, 20 / 15 / 10 млн ₽ НДС УСН, 30 млн ₽ и 400 тыс. ₽ ИИС-3, 3 млн ₽ × Кцб ЛДВ, 250 тыс. ₽ иное имущество, 160 тыс. ₽ льгота вкладов), лимиты АСВ (1,4 / 2,8 млн ₽) и фильтр оборота MOEX (≥ 5 млн ₽) — это публичные нормы/фильтры, их удалять нельзя.
Не ломать 401-поток: GET /api/profile при отсутствии сессии и заданном DATA_TOKEN должен возвращать 200 + locked: true + FALLBACK_PROFILE, а не 401, иначе при каждом открытии «Советника» будет всплывать форма входа или появляться ошибки в консоли.
Самопроверка ТЗ и коммита: не цитировать реальные личные суммы в сообщениях коммитов, новых ТЗ и логах отчёта кодера.
Коммит bffaf8d на локальном master: сверка в Шаге 0 обязательна — не ограничиваться только строками из среза 9501120.
Code
