#!/usr/bin/env bash
# Загрузка дневной истории МОЕХ (ISS), учётной цены золота и ставок Банка России
# для scripts/backtest_long.py (расчёт стратегии плана с 2006 года).
# Скрипт только скачивает «сырые» страницы в отдельный каталог; ничего не исполняет.
#
# МОЕХ ISS из этой сети отвечает по HTTP (HTTPS проверяйте отдельно).
# ВНИМАНИЕ: в zsh цикл «for T in $LIST» не разбивает переменную на слова — запускать через bash.
# У валюты фильтр дат не действует: качаются все страницы с начала истории.
#
# Запуск: bash scripts/backtest_fetch.sh <пустой-каталог-для-данных>
set -u

OUT="${1:?укажите пустой каталог для данных}"
mkdir -p "$OUT"
UA="Mozilla/5.0"
TODAY="$(date +%d.%m.%Y)"
W="from=2005-11-01&till=${TODAY:6:4}-${TODAY:3:2}-${TODAY:0:2}"
IDX_COLS="history-columns=SECID,TRADEDATE,CLOSE"
CUR_COLS="history-columns=SECID,TRADEDATE,CLOSE"
PAGE_ROWS='import json,sys
try:
    print(len(json.load(open(sys.argv[1], encoding="utf-8-sig")).get("history", {}).get("data", [])))
except (OSError, ValueError):
    print(0)'
MAX_PAGES=70

page() {  # page <имя-файла-без-номера> <url-без-start> — страницы по 100 строк до последней
  local name="$1" url="$2" n=0
  while [ "$n" -lt "$MAX_PAGES" ]; do
    curl -s -m 40 -A "$UA" -o "$OUT/${name}__p${n}.json" "${url}&start=$((n * 100))" || break
    [ "$(python3 -I -c "$PAGE_ROWS" "$OUT/${name}__p${n}.json")" -lt 100 ] && break
    n=$((n + 1))
  done
}

IDX="http://iss.moex.com/iss/history/engines/stock/markets/index/securities"
# облигации: RGBI / RGBITR — весь рынок ОФЗ (с 30.12.2002), RUGBITR* — ОФЗ по срокам (с 30.12.2010),
#            RUCBITR — весь корпоративный рынок, RUCBTR3Y — корпоративные 1–3 года (с 10.01.2006),
#            RUCBTRAA3YNS — корпоративные AAA 1–3 года (с 29.12.2018), RUSFARIND — денежный рынок (с 2018)
for T in RGBI RGBITR RUGBITR1Y RUGBITR3Y RUGBITR5Y RUGBITR10Y RUCBITR RUCBTR3Y RUCBTRAA3YNS RUSFARIND; do
  page "idx_${T}_all" "$IDX/$T.json?$W&iss.meta=off&$IDX_COLS"
done
# акции: MCFTR — совокупный доход «брутто», IMOEX — ценовой (нужен для выделения дивидендов)
for T in MCFTR IMOEX; do
  page "idx_${T}_all" "$IDX/$T.json?$W&iss.meta=off&$IDX_COLS"
done

CUR="http://iss.moex.com/iss/history/engines/currency/markets/selt/boards"
page "cux_USD000UTSTOM_all" "$CUR/CETS/securities/USD000UTSTOM.json?iss.meta=off&$CUR_COLS"
page "cux_GLDRUB_TOM_all" "$CUR/CETS/securities/GLDRUB_TOM.json?iss.meta=off&$CUR_COLS"

# Учётная цена золота Банка России, руб./грамм (код 1), ежедневно с 01.12.2005.
curl -s -m 90 -A "$UA" -o "$OUT/cbr_gold_all.xml" \
  "https://www.cbr.ru/scripts/XML_metall.asp?date_req1=01.12.2005&date_req2=${TODAY}"

# Ключевая ставка — по дням с 17.09.2013 (введена 13.09.2013). Ранее действует ставка рефинансирования;
# её изменения до 2016 года вшиты в скрипт расчёта по таблице cbr.ru (refinancing_rates1).
curl -s -m 60 -A "$UA" -o "$OUT/cbr_keyrate.html" \
  "https://www.cbr.ru/hd_base/KeyRate/?UniDbQuery.Posted=True&UniDbQuery.From=13.09.2013&UniDbQuery.To=${TODAY}"

# Официальный курс доллара США по дням. Биржевой USD000UTSTOM не годится: в нем есть месяцы без торгов
# (июль 2024). В этой форме код валюты — R01235 (R01239 здесь — евро).
curl -s -m 90 -A "$UA" -o "$OUT/cbr_usd.html" \
  "https://www.cbr.ru/currency_base/dynamics/?UniDbQuery.Posted=True&UniDbQuery.so=1&UniDbQuery.mode=1&UniDbQuery.VAL_NM_RQ=R01235&UniDbQuery.From=01.11.2005&UniDbQuery.To=${TODAY}"

echo "файлов: $(ls "$OUT" | wc -l), размер: $(du -sh "$OUT" | cut -f1)"
