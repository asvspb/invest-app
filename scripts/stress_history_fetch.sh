#!/usr/bin/env bash
# Загрузка дневной истории МОЕХ (ISS) и учётной цены золота ЦБ для scripts/stress_history.py.
# Скрипт только скачивает «сырые» страницы в отдельный каталог; ничего не исполняет.
#
# МОЕХ ISS из этой сети отвечает только по HTTP: HTTPS обрывается на TLS (проверено 26–27.11.2026).
# ВНИМАНИЕ: в zsh цикл «for T in $LIST» не разбивает переменную на слова — запускать через bash.
#
# Запуск: bash scripts/stress_history_fetch.sh <пустой-каталог-для-данных>
set -u

OUT="${1:?укажите пустой каталог для данных}"
mkdir -p "$OUT"
UA="Mozilla/5.0"
TODAY="$(date +%F)"
W1="from=2021-10-01&till=2023-03-31"          # эпизод 2022 года
W2="from=2025-12-20&till=${TODAY}"            # текущий год
COLS="history-columns=BOARDID,SECID,TRADEDATE,CLOSE,DURATION,YIELD"
PAGE_ROWS='import json,sys
try:
    print(len(json.load(open(sys.argv[1], encoding="utf-8-sig")).get("history", {}).get("data", [])))
except (OSError, ValueError):
    print(0)'
MAX_PAGES=60

page() {  # page <имя-серии> <url-без-start> — качает страницы по 100 строк до последней
  local name="$1" url="$2" n=0
  while [ "$n" -lt "$MAX_PAGES" ]; do
    curl -s -m 40 -A "$UA" -o "$OUT/${name}__p${n}.json" "${url}&start=$((n * 100))" || break
    [ "$(python3 -I -c "$PAGE_ROWS" "$OUT/${name}__p${n}.json")" -lt 100 ] && break
    n=$((n + 1))
  done
}

IDX="http://iss.moex.com/iss/history/engines/stock/markets/index/securities"
for T in RGBI RGBITR RUGBITR1Y RUGBITR3Y RUGBITR5Y RUGBITR10Y RUGBINFTR RUCBITR RUCBTR3Y RUCBITRBBB3Y \
         RUCBTRAA3YNS RUFLBITR RUFLGBITR RURPLCP RURPLTR RURPLRUBCP RURPLRUBTR RUSFARIND MCFTR RUABITR IMOEX; do
  page "idx_${T}_w1" "$IDX/$T.json?$W1&iss.meta=off&$COLS"
  page "idx_${T}_w2" "$IDX/$T.json?$W2&iss.meta=off&$COLS"
done

CUR="http://iss.moex.com/iss/history/engines/currency/markets/selt/boards"
page "cux_GLDRUB_TOM_w1" "$CUR/CNGD/securities/GLDRUB_TOM.json?$W1&iss.meta=off&history-columns=BOARDID,SECID,TRADEDATE,CLOSE"
page "cux_USD000UTSTOM_w1" "$CUR/CETS/securities/USD000UTSTOM.json?$W1&iss.meta=off&history-columns=BOARDID,SECID,TRADEDATE,CLOSE"

BND="http://iss.moex.com/iss/history/engines/stock/markets/bonds/boards"
for S in SU26242RMFS6 SU26239RMFS2; do
  page "bnd_${S}_w2" "$BND/TQOB/securities/$S.json?$W2&iss.meta=off&$COLS"
done
page "bnd_ZO28D_w2" "$BND/TQCB/securities/RU000A105R62.json?$W2&iss.meta=off&$COLS"
page "bnd_ZO28E_w2" "$BND/TQCB/securities/RU000A105BY1.json?$W2&iss.meta=off&$COLS"
page "bnd_GOLD01_w2" "$BND/TQCB/securities/RU000A1062M5.json?$W2&iss.meta=off&$COLS"

# Учётная цена золота ЦБ: биржевой контракт GLDRUB_TOM в 2022 году не ликвиден.
curl -s -m 40 -A "$UA" -o "$OUT/cbr_gold_w1.xml" \
  "https://www.cbr.ru/scripts/XML_metall.asp?date_req1=01.10.2021&date_req2=31.03.2023"
curl -s -m 40 -A "$UA" -o "$OUT/cbr_gold_w2.xml" \
  "https://www.cbr.ru/scripts/XML_metall.asp?date_req1=20.12.2025&date_req2=$(date +%d.%m.%Y)"

echo "файлов: $(ls "$OUT" | wc -l), размер: $(du -sh "$OUT" | cut -f1)"
