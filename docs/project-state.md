# Состояние проекта (автогенерируется)

> Сгенерировано `pnpm docs:sync` (scripts/docs-sync.ts). Не редактировать вручную.
> Источник: код репозитория; правила — `AGENTS.md`.

## Объёмы

| Показатель | Значение |
|---|---|
| Вкладки | 12 |
| Корни `*-root` | 13 |
| Модули `src/shared` | 215 |
| Модули `server` | 112 |
| Vue SFC | 122 |
| Композаблы | 52 |
| CSS-файлы | 35 |
| Таблицы SQLite | 23 |
| API-маршруты | 86 |
| Тест-файлы | 227 (shared 138, server 69, app 19, other 1) |

## Вкладки

| # | id | Подпись | Корень |
|---|---|---|---|
| 1 | `chart` | График | `#chart-root` |
| 2 | `market` | Рынок | `#market-root` |
| 3 | `screener` | Рейтинг | `#screener-root` |
| 4 | `book` | Книга прогнозов | `#book-root` |
| 5 | `portfolio` | Портфель | `#portfolio-root` |
| 6 | `advisor` | Советник | `#advisor-root` |
| 7 | `bank` | Банковский | `#bank-root` |
| 8 | `retail` | Ретейл | `#retail-root` |
| 9 | `currency` | Валюта | `#currency-root` |
| 10 | `metals` | Драгметаллы | `#metals-root` |
| 11 | `realestate` | Недвижимость | `#realestate-root` |
| 12 | `bonds` | Облигации | `#bonds-root` |

## Таблицы SQLite

- `bond_history_daily`
- `calendar_manual_events`
- `calendar_sync_cache`
- `cbr_fx_history_daily`
- `chart_candles_daily`
- `chart_dividends`
- `chart_drawings`
- `chart_feed_meta`
- `forecasts`
- `legislative_stage_history`
- `legislative_watch`
- `macro_vintage_obs`
- `market_history_daily`
- `observations`
- `policy_versions`
- `portfolio_lots`
- `portfolio_nav`
- `portfolio_transactions`
- `rebalance_confirmations`
- `rmli_iss_daily`
- `ruonia_daily`
- `sector_events`
- `sector_indicators`

## API-маршруты (`server/*.ts`)

- `DELETE /api/auth/session`
- `DELETE /api/calendar/events/:id`
- `DELETE /api/chart/drawings/:id`
- `DELETE /api/fc/forecasts/:id`
- `DELETE /api/legislation/:id`
- `DELETE /api/portfolio/lots/:id`
- `DELETE /api/sector/event`
- `GET /api/auth/session`
- `GET /api/bonds/:secid`
- `GET /api/bonds/:secid/history`
- `GET /api/bonds/board`
- `GET /api/bonds/search`
- `GET /api/calendar/events`
- `GET /api/calendar/ticker/:ticker`
- `GET /api/cbr-key-rate`
- `GET /api/cbr-metals`
- `GET /api/cbr-rates`
- `GET /api/chart`
- `GET /api/chart/dividends`
- `GET /api/chart/drawings`
- `GET /api/chart/probe`
- `GET /api/fc/forecasts`
- `GET /api/fc/observations`
- `GET /api/fc/score`
- `GET /api/fc/score/by-source`
- `GET /api/gli/book-audit`
- `GET /api/gli/dataset-status`
- `GET /api/gli/forecast`
- `GET /api/gli/rub-bridge`
- `GET /api/legislation`
- `GET /api/legislation/:id`
- `GET /api/market/breadth`
- `GET /api/market/macro-regime-series`
- `GET /api/market/ratios`
- `GET /api/market/stress`
- `GET /api/market/valuation`
- `GET /api/moex-gold`
- `GET /api/moex-rate`
- `GET /api/money-market/implied`
- `GET /api/portfolio/events`
- `GET /api/portfolio/history-matrix`
- `GET /api/portfolio/liquidity`
- `GET /api/portfolio/lots`
- `GET /api/portfolio/nav`
- `GET /api/portfolio/policies`
- `GET /api/portfolio/rebalance-plan`
- `GET /api/portfolio/transactions`
- `GET /api/portfolio/valuation`
- `GET /api/portfolio/walkforward`
- `GET /api/profile`
- `GET /api/quotes`
- `GET /api/rmli/dataset-status`
- `GET /api/rmli/forecast`
- `GET /api/ruonia`
- `GET /api/sandbox/resolve`
- `GET /api/sandbox/search`
- `GET /api/screener`
- `GET /api/screener/bpif-history`
- `GET /api/sector/history`
- `GET /api/sector/traffic-light`
- `PATCH /api/calendar/events/:id`
- `PATCH /api/chart/drawings/:id`
- `PATCH /api/portfolio/lots/:id`
- `PATCH /api/portfolio/policies/:id/activate`
- `POST /api/auth/session`
- `POST /api/calendar/events`
- `POST /api/calendar/sync`
- `POST /api/chart/drawings`
- `POST /api/fc/forecasts`
- `POST /api/fc/market-implied/snapshot`
- `POST /api/fc/observations`
- `POST /api/gli/resolve-events`
- `POST /api/gli/snapshot`
- `POST /api/gli/sync-vintages`
- `POST /api/legislation`
- `POST /api/legislation/:id/stage`
- `POST /api/portfolio/lots`
- `POST /api/portfolio/nav/recompute`
- `POST /api/portfolio/policies`
- `POST /api/portfolio/rebalance/confirm`
- `POST /api/portfolio/transactions`
- `POST /api/rmli/snapshot`
- `POST /api/rmli/sync-iss`
- `POST /api/rmli/vintage`
- `POST /api/sector/event`
- `POST /api/sector/fundamentals`

## Зависимости

- runtime: `better-sqlite3`, `express`, `lightweight-charts`, `vue`
- dev: `@types/better-sqlite3`, `@types/express`, `@types/node`, `@vitejs/plugin-vue`, `concurrently`, `nodemon`, `tsx`, `typescript`, `vite`, `vitest`

## Скрипты

- `build`
- `db:backup`
- `dev`
- `dev:client`
- `dev:server`
- `docs:check`
- `docs:sync`
- `start`
- `test`
- `test:watch`
- `typecheck`
- `typecheck:node`
