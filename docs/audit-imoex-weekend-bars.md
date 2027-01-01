# Аудит: 62 weekend-бара IMOEX в `chart_candles_daily`

- **Дата:** 01.01.2027
- **База:** `origin/master 6a6322c` (контур GLI закрыт); живая `data/invest.db`
- **Вопрос (бэклог M5):** «аудит 62 weekend-баров IMOEX в `chart_candles_daily`» — артефакт источника или торговая реальность; нужна ли чистка.

## Итог

**Чистка не требуется — 62 бара не являются артефактом.** Это два разных класса реальных дней:

| Класс | Кол-во | Источник | Диапазон | Что это |
|---|---:|---|---|---|
| Рабочие субботы/воскресенья (переносы выходных) | 40 | `moex_iss` | 1999-01-10 … 2025-11-01 | Реальные торговые дни MOEX: на тех же датах есть бары у `MCFTR`/`RTSI` (`moex_iss`) и у акций (`SBER.TQBR`/`GAZP.TQBR`, источник `tradingview`) |
| Weekend-сессии 2026 | 22 | `tradingview` | 2026-09-26 … 2026-12-20 | Weekend-торги MOEX (с 2025-03-01 у акций TQBR); 22/22 дат совпадают с weekend-барами `SBER.TQBR`/`GAZP.TQBR`/`LKOH.TQBR`/`MOEX.TQBR` |

Итог `SELECT`: 62 = 40 (`moex_iss`) + 22 (`tradingview`); все — полные OHLC (не плоские), кроме 10 ранних баров 1999–2002 (`moex_iss`: `O=H=L=C`, `volume NULL` — ранняя история индекса, безвредна).

## Проверка

1. **Разрез по источнику и годам:**
   `moex_iss` — 40 шт., 1999–2025 (по 1–5 в год, кроме 2013–2015/2017/2019–2020/2022–2023);
   `tradingview` — 22 шт., только 2026 (Sep–Dec weekends).
2. **Сверка с торгами (реальность дня):** на всех 40 датах `moex_iss` присутствуют `MCFTR` и/или `RTSI` (индексное семейство, `moex_iss`); у 14 из них (с 2007 г., когда начинается история акций) есть и бары `SBER.TQBR`/`GAZP.TQBR`/`LKOH.TQBR`/`MOEX.TQBR` (источник акций — `tradingview`; сверка только по `moex_iss`-акциям давала 0 из-за источника). Примеры: `2024-04-27` (рабочая суббота, перенос выходных), `2024-11-02`, `2024-12-28`, `2025-11-01`, `2018-04-28`, `2012-05-05` — на каждой дате присутствуют `IMOEX`, `MCFTR`, `RTSI` (и акции для дат ≥ 2007).
3. **Сверка 22 `tradingview`-дат:** 22/22 совпадают с weekend-барами четырёх ликвидных акций TQBR; первые weekend-бары акций — `2025-03-01` (старт weekend-торгов MOEX), IMOEX от TradingView появился с `2026-09-26`.
4. **Влияние на расчёты не отрицательное:** макро-логика M5 уже учитывает weekend-бары — `WEEKLY_LOOKUP_LOOKAHEAD_DAYS = 4` (пятница вместо воскресенья; см. `ARCHLEAD-MEMORY.md`, запись Этапа M1). Дневные ряды «Графика» показывают бары как есть (торговые дни).

## Воспроизведение (readonly)

```sql
-- разрез 62 баров
SELECT source, substr(trade_date,1,4) y, COUNT(*) c,
       SUM(CASE WHEN open=high AND high=low AND low=close THEN 1 ELSE 0 END) flat
FROM chart_candles_daily
WHERE ticker='IMOEX' AND strftime('%w', trade_date) IN ('0','6')
GROUP BY source, y ORDER BY source, y;

-- пример сверки торгового дня
SELECT ticker, source, close FROM chart_candles_daily
WHERE trade_date='2024-04-27' AND ticker IN ('IMOEX','MCFTR','RTSI','SBER.TQBR','GAZP.TQBR');
```

## Решение

- Данные оставить без изменений (удаление/фильтр weekend-баров исказили бы реальные торговые дни: рабочие субботы и weekend-сессии).
- Исключение weekend-баров из недельной логики уже сделано `WEEKLY_LOOKUP_LOOKAHEAD_DAYS = 4` для IMOEX-семейства в macro-расчётах; прочих правок не требуется.
