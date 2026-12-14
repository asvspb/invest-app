# Состояние проекта (автогенерируется)

> Сгенерировано `pnpm docs:sync` **2026-12-14**. Не редактировать вручную.
> Источник: код репозитория + `docs/.docs-facts.json`; правила — `AGENTS.md`.

## Объёмы

| Показатель | Значение |
|---|---|
| Вкладки | 13 |
| Корни `*-root` | 14 |
| Модули `src/shared` | 87 |
| Модули `server` | 63 |
| Vue SFC | 68 |
| Композаблы | 30 |
| CSS-файлы | 21 |
| Таблицы SQLite | 13 |
| API-префиксы | 42 |
| Тест-файлы | 85 (shared 55, server 28, app 2) |
| Статические декларации тестов | 863 |
| Тестов в прогоне | 866 (2026-12-14) |

## Вкладки

| # | id | Подпись | Корень |
|---|---|---|---|
| 1 | `portfolio` | Портфель | `#portfolio-root` |
| 2 | `advisor` | Советник | `#advisor-root` |
| 3 | `bonds` | Облигации | `#bonds-root` |
| 4 | `ladder` | Лестница | `#ladder-root` |
| 5 | `market` | Рынок | `#market-root` |
| 6 | `screener` | Рейтинг | `#screener-root` |
| 7 | `chart` | График | `#chart-root` |
| 8 | `book` | Книга прогнозов | `#book-root` |
| 9 | `bank` | Банковский | `#bank-root` |
| 10 | `retail` | Ретейл | `#retail-root` |
| 11 | `currency` | Валюта | `#currency-root` |
| 12 | `metals` | Драгметаллы | `#metals-root` |
| 13 | `realestate` | Недвижимость | `#realestate-root` |

## Таблицы SQLite

- `chart_candles_daily`
- `chart_drawings`
- `chart_feed_meta`
- `forecasts`
- `market_history_daily`
- `observations`
- `policy_versions`
- `portfolio_lots`
- `portfolio_nav`
- `portfolio_transactions`
- `rebalance_confirmations`
- `sector_events`
- `sector_indicators`

## API-префиксы (`server/*.ts`)

- `/api/auth/session`
- `/api/bonds/:secid`
- `/api/bonds/board`
- `/api/bonds/search`
- `/api/cbr-key-rate`
- `/api/cbr-metals`
- `/api/cbr-rates`
- `/api/chart`
- `/api/chart/drawings`
- `/api/chart/drawings/:id`
- `/api/fc`
- `/api/fc/forecasts`
- `/api/fc/forecasts/:id`
- `/api/fc/observations`
- `/api/fc/score`
- `/api/moex-gold`
- `/api/moex-rate`
- `/api/portfolio`
- `/api/portfolio/events`
- `/api/portfolio/history-matrix`
- `/api/portfolio/liquidity`
- `/api/portfolio/lots`
- `/api/portfolio/lots/:id`
- `/api/portfolio/nav`
- `/api/portfolio/nav/recompute`
- `/api/portfolio/policies`
- `/api/portfolio/policies/:id/activate`
- `/api/portfolio/rebalance-plan`
- `/api/portfolio/rebalance/confirm`
- `/api/portfolio/transactions`
- `/api/portfolio/valuation`
- `/api/portfolio/walkforward`
- `/api/profile`
- `/api/quotes`
- `/api/sandbox/resolve`
- `/api/sandbox/search`
- `/api/screener`
- `/api/sector`
- `/api/sector/event`
- `/api/sector/fundamentals`
- `/api/sector/history`
- `/api/sector/traffic-light`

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
