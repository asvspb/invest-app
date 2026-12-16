# ТЗ: «Центр настроек графика» (единый store + дефолты рисунков + миграции)

> Артефакт архлидера (AI Studio, Gemini) от 16.12.2026, закоммичен как есть.
> База архлидера b6a5226; фактический HEAD реализации — 731d5e5 (TD-60 P1 уже закрыт,
> упоминание «открытого P1-хвоста TD-60» в рисках — устарело).
> Полный текст ТЗ получен в чате архлидера; ниже — сжатый контракт для кодера,
> детальные решения В1–В6 и таблица бюджетов preserved.

## Решения (В1–В6, приняты без изменений)
- **В1 Storage:** один ключ `localStorage["invest.chart.settings.v1"]` =
  `{ version: 1, candles, ma, indicators, drawings, signals, backtest }`; ленивая
  неразрушающая миграция старых ключей (`chart-candle-style`, `chart-ma-styles`,
  `invest.chart.indicators.v1`, `invest.chart.backtest.v1`) — старые ключи НЕ удаляются,
  в них больше не пишем; deep-merge секций с `DEFAULT_CHART_SETTINGS`; дебаунс записи
  150 мс + sync по `storage`-event.
- **В2 Дефолты рисунков:** `settings.drawings` (trend/channel/fib); при POST рисунков
  в `style_json` — строго серверный whitelist (`validateDrawingStyleJson`);
  `lineWidth` — локально на рендере каскадом `per-drawing style_json → settings.drawings[tool] → chart-theme`;
  channel `color: null` = «Авто (тренд)».
- **В3 Пороги:** 5-axis (веса 40/20/15/15/10, зоны, confluence, DSR/WFO) — READ-ONLY;
  OBV-iCalc (TD-51) — `settings.signals.obv` через опциональный `opts` в `obv-icalc.ts`
  (дефолты = старые; бейдж отличия + сброс в шапке сигналов).
- **В4 Экспорт/импорт:** `invest-chart-settings-v1.json` = `{ schema: "invest.chart.settings",
  version: 1, exportedAt, settings }`; лимит 64 КБ; allowlist 6 секций; защита от
  `__proto__`/`constructor`/`prototype`; hex-валидация + clamp; частичный импорт; inline-статус.
- **В5 Палитра:** `src/ui/theme.ts` не трогается; `resolveChartTheme(domTheme, settings)`
  каскад `userOverride ?? preset[domTheme] ?? themeToken[domTheme]`; пресеты
  auto/classic/colorblind (Okabe-Ito)/monochrome × light/dark.
- **В6 Старые UI:** `ChartCandleStyleModal.vue` удаляется (даблклик по свечам →
  `openSettings("candles")`); IndicatorsPopover и BacktestDrawer — быстрые пульты поверх
  единого `useChartSettings`; `ChartDrawingStyleBar` — per-drawing цвет.

## Этап 1 (коммит 1): файлы и бюджеты
`chart-settings-types.ts` (нов, <160): типы 6 секций, CHART_PALETTE_PRESETS,
DEFAULT_CHART_SETTINGS, CHART_SETTINGS_UI_TEXT · `chart-settings-migrate.ts` (нов, <230):
санитайзеры, loadOrMigrateChartSettings, parseChartSettingsImport,
serializeChartSettingsExport, buildDrawingCreateStyleJson · `useChartSettings.ts`
(нов, <160): реактивный синглтон (updateSection/resetSection/resetAll/importJson/
exportJson, debounce 150ms, storage-sync) · `chart-theme.ts` (<165): resolveChartTheme ·
`obv-icalc.ts` (<220): opts?: Partial<ObvIcalcParams> (TD-51) · `useChartIndicators.ts`
(<220) и `useChartBacktest.ts` (<215): перевод на store · `useChartDrawings.ts` (<250),
`chart-drawing-render.ts` (<230): buildDrawingCreateStyleJson + lineWidth fallback ·
тесты `chart-settings.test.ts` (нов, <250): 6 групп кейсов (миграция 4 ключей
идемпотентно; битый JSON/NaN/hex; resolveChartTheme dark↔light сохраняет кастомы;
buildDrawingCreateStyleJson null→«Авто»; экспорт/импорт round-trip + 64КБ + __proto__;
OBV opts битовая идентичность).

## Этап 2 (коммит 2): UI
`ChartSettingsModal.vue` (нов, <210, role=dialog aria-modal, 6 секций, футер:
Сбросить секцию / Сбросить всё / Экспорт / Импорт + inline-статус) ·
`ChartSettingsAppearance.vue` (нов, <180) · `ChartSettingsDrawings.vue` (нов, <165) ·
`ChartSettingsAnalysis.vue` (нов, <185) · `ChartToolbar.vue` (<250): кнопка ⚙ ·
`ChartIndicatorsPopover.vue` (<210): «Все настройки…» · `ChartView.vue` (<280):
модалка + даблклик свечей + Escape-приоритет · **ChartCandleStyleModal.vue УДАЛИТЬ** ·
`chart-settings.css` (нов, <160, импорт в main.ts; chart-workspace.css НЕ трогать).

## Запрещено: server/*, SQLite, src/ui/theme.ts, chart-signal-axes, chart-confluence,
sector-signals, quote-* (TD-49/50), TD-57.

## DoD (§9): гейты exit 0 · файлы <300 · ChartCandleStyleModal удалён · 0 deps ·
смок обеих тем: миграция ключей, новые рисунки с дефолтным стилем (старые не перекрашены),
dark↔light×3 без стирания кастомов и без скачка масштаба, даблклик → Центр,
синхронность пультов, Экспорт→Сброс→Импорт, выключенные тумблеры (6ca5688), 390px ·
TD-51 в реестре обновлён · 2 поимённых коммита · отчёт с рисками.
