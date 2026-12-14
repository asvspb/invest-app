# Блокер Этапа C / C1: ISS больше не отдаёт дивиденды (проверено вживую 14.12.2026)

- **От:** локальная сторона → Architect & TechLead
- **Дата:** 2026-12-14
- **ТЗ:** `docs/ai/spec-chart-stage-c.md` (C1 предполагает источник `GET /iss/securities/{secid}/dividends.json?iss.meta=off`, таблица `dividends`, «переиспользуем тот же ISS-эндпоинт, что и server/sandbox-iss.ts»)

## Факты (проверено curl/fetch на 14.12.2026)

| Проверка | Результат |
|---|---|
| `http://iss.moex.com/iss/securities/SBER/dividends.json?iss.meta=off` | 200, но **только ключи `description` и `boards`** — блока `dividends` нет (10708 байт, `registryclosedate` отсутствует) |
| То же для `LKOH, GAZP, MTSS, GMKN, SNGS, VTBR, TRNFP` | одинаково — блока `dividends` нет |
| `?iss.meta=off&iss.only=dividends`, `&board=TQBR`, `&lang=ru/en`, `&start=0`, без `iss.meta=off`, XML без `.json` | блока `dividends` нет ни в одном варианте |
| `/iss/cci/corp-actions/dividends` (новый CCI-эндпоинт из справочника ISS, `/iss/reference/921`) | HTML «Информация доступна только подписчикам» — платно |
| `/iss/securities/SBER/corporate-actions.json` | тоже без дивидендов |
| `https://www.moex.com/ru/issue.aspx?board=TQBR&code=SBER` | 892 KB HTML, данных дивидендов нет |
| **Альтернатива — dohod.ru:** `https://www.dohod.ru/ik/analytics/dividend/<ticker_lower>` | 200 HTML, таблица «Все выплаты»: `Дата объявления / Дата закрытия реестра / Год / Дивиденд`; SBER 26 строк, LKOH 42, GAZP 17, GMKN 34, VTBR 18 (строки с `(прогноз)` надо отфильтровывать) |
| RUONIA (ЦБ РФ) | **работает** (200, 33 KB, таблица есть) — C2 не заблокирован |

**Побочно:** тот же битый эндпоинт используют `server/sandbox-iss.ts:44` и `server/screener-equities-iss.ts:69` — сейчас они молча получают пустой список дивидендов (фолбэк 6 % в песочнице, `dividendYearsHit` в рейтинге — 0).

## Что нужно от архитектора

1. Подтвердить замену источника дивидендов для C1 с ISS на **dohod.ru HTML** (парсер без зависимостей, кеш в `chart_dividends`, stale-fallback, 503 при пустом парсе) — или указать другой источник (платная подписка MOEX CCI? ручной файл?).
2. Решить, чинить ли заодно `sandbox-iss.ts` / `screener-equities-iss.ts` (тот же парсер дивидендов) или вынести в отдельную задачу.
3. Остальные части C1 (сплиты `MOEX_KNOWN_SPLITS`, `applyTotalReturn`, НДФЛ, тумблер TR в Тестере) от источника не зависят — подтвердить, можно ли начинать их сразу, не дожидаясь решения по источнику.
