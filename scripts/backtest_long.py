#!/usr/bin/env python3
"""Движок исторического расчёта стратегии плана v2 с 2006 года по месячным закрытиям.

Вход — каталог с «сырыми» страницами, скачанный scripts/backtest_fetch.sh; читает тем же загрузчиком,
что stress_history.py. Скрипт только читает и считает; отчёт, CSV и самопроверка — scripts/backtest_report.py.

Месячная точка — последний торговый день МОЕХ месяца; ряд берётся на этот день или последний предыдущий.
Прокси классов (доходность месяца = уровень конца месяца / уровень конца прошлого месяца − 1):
  денежный рынок      ставка Банка России на последний календарный день месяца минус 0,4 п.п., / 12
                      (до 12.09.2013 — рефинансирования, далее — ключевая);
  ОФЗ-ПД лестница     до 12.2010 RGBITR; с 01.2011 поровну RUGBITR3Y и RUGBITR5Y;
  корпораты до 3 лет  до 05.2023 RUCBTR3Y (ряд начинается 10.01.2006); с 06.2023 RUCBTRAA3YNS;
  замещающие (USD)    официальный курс доллара Банка России × (1 + 5% / 12) — купон задан константой;
  золото — учётная цена Банка России;  акции — MCFTR.
"""

import bisect
import contextlib
import datetime
import html
import importlib.util
import io
import math
import os
import re
import sys
from statistics import median, stdev  # noqa: F401 — stdev/median нужны отчёту

sys.dont_write_bytecode = True  # не оставлять scripts/__pycache__ при загрузке движка
spec = importlib.util.spec_from_file_location("an", sys.argv[2]); an = importlib.util.module_from_spec(spec)
with contextlib.redirect_stdout(io.StringIO()):
    spec.loader.exec_module(an)
SERIES = {name: path for (_, name), path in an.load(sys.argv[1]).items()}


def load_cbr_usd(path):
    """Официальный курс доллара США Банка России из HTML «Динамика курса»: {дата: руб.}."""
    text = open(path, encoding="utf-8", errors="ignore").read()
    rows = re.findall(r"<td>(\d{2}\.\d{2}\.\d{4})</td>\s*<td>\d+</td>\s*<td>([\d,]+)</td>", text)
    return {datetime.datetime.strptime(d, "%d.%m.%Y").date(): float(v.replace(",", ".")) for d, v in rows}


SERIES["CBRUSD"] = load_cbr_usd(os.path.join(sys.argv[1], "cbr_usd.html"))

TARGET = {"mm": 0.06, "ofz": 0.40, "corp": 0.15, "fx": 0.15, "gold": 0.09, "eq": 0.15}
MM_FEE_PP, USD_YIELD, TAX_RATE = 0.4, 0.05, 0.13
STOP_LEVEL, STOP_MONTHS, DRIFT = -0.125, 12, 0.05
WINDOWS = [(2006, 2025), (2011, 2025), (2016, 2025), (2021, 2025)]
KEY_SINCE = datetime.date(2013, 9, 13)
LAST_MONTH = (2026, 10)  # последний полный месяц в данных
LAST_DAILY = datetime.date(2025, 12, 31)  # дневной расчёт ведётся до конца 20-летнего окна
RAW_NAMES = ["RGBI", "RGBITR", "RUGBITR1Y", "RUGBITR3Y", "RUGBITR5Y", "RUGBITR10Y", "RUCBITR", "RUCBTR3Y",
             "RUCBTRAA3YNS", "RUSFARIND", "MCFTR", "IMOEX", "CBRUSD", "USD000UTSTOM", "CBRGOLD"]
# Ставка рефинансирования, % годовых, с даты (cbr.ru, «Ставка рефинансирования»; действует до 12.09.2013).
REF_RATE = [
            ("2005-12-26", 12.0), ("2006-06-26", 11.5), ("2006-10-23", 11.0), ("2007-01-29", 10.5),
            ("2007-06-19", 10.0), ("2008-02-04", 10.25), ("2008-04-29", 10.5), ("2008-06-10", 10.75),
            ("2008-07-14", 11.0), ("2008-11-12", 12.0), ("2008-12-01", 13.0), ("2009-04-24", 12.5),
            ("2009-05-14", 12.0), ("2009-06-05", 11.5), ("2009-07-13", 11.0), ("2009-08-10", 10.75),
            ("2009-09-15", 10.5), ("2009-09-30", 10.0), ("2009-10-30", 9.5), ("2009-11-25", 9.0),
            ("2009-12-28", 8.75), ("2010-02-24", 8.5), ("2010-03-29", 8.25), ("2010-04-30", 8.0),
            ("2010-06-01", 7.75), ("2011-02-28", 8.0), ("2011-05-03", 8.25), ("2011-12-26", 8.0),
            ("2012-09-14", 8.25),]
REF_RATE = [(datetime.date.fromisoformat(d), v) for d, v in REF_RATE]
# ИПЦ, декабрь к декабрю предыдущего года, % (Росстат).
CPI_DEC = {2006: 9.0, 2007: 11.9, 2008: 13.3, 2009: 8.8, 2010: 8.8, 2011: 6.1, 2012: 6.6, 2013: 6.5, 2014: 11.4,
           2015: 12.9, 2016: 5.4, 2017: 2.5, 2018: 4.3, 2019: 3.0, 2020: 4.9, 2021: 8.4, 2022: 11.94, 2023: 7.42,
           2024: 9.52, 2025: 5.59}


def load_keyrates(path):
    """Ключевая ставка по дням из HTML cbr.ru: [(дата, %)] по возрастанию."""
    text = open(path, encoding="utf-8", errors="ignore").read()
    table = re.search(r'<table[^>]*class="data"[^>]*>.*?</table>', text, re.S)
    cells = [re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", c))).strip()
             for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", table.group(0), re.S)]
    values = cells[2:]
    out = []
    for day, rate in zip(values[0::2], values[1::2]):
        d, m, y = day.split(".")
        out.append((datetime.date(int(y), int(m), int(d)), float(rate.replace(",", "."))))
    return sorted(out)


_KEY_FIRST = datetime.date(2013, 9, 13)  # ставка введена 13.09.2013, в таблице ЦБ данные с 17.09.2013
KEY_RATES = [(_KEY_FIRST, 5.5)] + [r for r in load_keyrates(os.path.join(sys.argv[1], "cbr_keyrate.html"))
                                   if r[0] > _KEY_FIRST]
DAYS = {n: sorted(s) for n, s in SERIES.items()}


def rate_on_day(day):
    """Ставка Банка России, действующая в дату, %: до 12.09.2013 — рефинансирование, далее — ключевая."""
    rates = REF_RATE if day < KEY_SINCE else KEY_RATES
    return [v for d, v in rates if d <= day][-1]


def at(name, day):
    """Значение ряда на день или последнее предыдущее (до начала ряда — первое значение)."""
    days = DAYS[name]
    return SERIES[name][days[max(bisect.bisect_right(days, day) - 1, 0)]]


def month_last_day(y, m):
    """Последний календарный день месяца."""
    return datetime.date(y + (m == 12), m % 12 + 1, 1) - datetime.timedelta(days=1)


def month_last_days():
    """{(год, месяц): последний торговый день МОЕХ в месяце} — общая датировка месячных точек."""
    return {k: v for k, v in {(d.year, d.month): d for d in DAYS["MCFTR"]}.items()
            if (2005, 12) <= k <= LAST_MONTH}


MONTH_DAYS = month_last_days()


def month_levels(name):
    """{(год, месяц): значение ряда на последний торговый день месяца или последнее предыдущее}"""
    return {k: at(name, day) for k, day in MONTH_DAYS.items()}


def month_returns(level):
    """{(год, месяц): доходность месяца}; первый месяц — относительно первого уровня ряда."""
    keys = sorted(level)
    return {keys[i]: level[keys[i]] / level[keys[i - 1]] - 1 for i in range(1, len(keys))}


def build_classes():
    """{класс: {(год, месяц): цепной индекс}}; декабрь 2005 = 1,0."""
    m3y, m5y = month_levels("RUGBITR3Y"), month_levels("RUGBITR5Y")
    c3y, caa = month_levels("RUCBTR3Y"), month_levels("RUCBTRAA3YNS")  # до начала ряда at() даёт первое значение
    r_rgb, r_3y, r_5y = month_returns(month_levels("RGBITR")), month_returns(m3y), month_returns(m5y)
    r_c3y, r_aa = month_returns(c3y), month_returns(caa)
    usd, gold, eq = month_levels("CBRUSD"), month_levels("CBRGOLD"), month_levels("MCFTR")
    r_usd, r_gold, r_eq = month_returns(usd), month_returns(gold), month_returns(eq)
    switch_ofz, switch_corp = (2011, 1), (2023, 6)
    R, m_prev = {}, (2005, 12)
    for m in sorted(k for k in r_eq if (2006, 1) <= k <= LAST_MONTH):  # ноябрь 2026 неполный
        y, mo = m
        last = month_last_day(y, mo)
        R[m] = {
            "mm": (rate_on_day(last) - MM_FEE_PP) / 1200,  # ставка на последний календарный день месяца
            "ofz": r_rgb[m] if m < switch_ofz else 0.5 * r_3y[m] + 0.5 * r_5y[m],
            "corp": r_c3y[m] if m < switch_corp else r_aa[m],
            "fx": (1 + USD_YIELD / 12) * usd[m] / usd[(y - 1, 12) if mo == 1 else (y, mo - 1)] - 1,
            "gold": r_gold[m], "eq": r_eq[m],
        }
    idx = {c: {(2005, 12): 1.0} for c in TARGET}
    for m in sorted(R):
        for c in idx:
            idx[c][m] = idx[c][m_prev] * (1 + R[m][c])
        m_prev = m
    return idx


def months_of(y0, y1):
    return [(y, m) for y in range(y0, y1 + 1) for m in range(1, 13)]


def build_daily():
    """Доходности дня по классам и торговые дни с 2006 года до LAST_DAILY;
    в рукаве ОФЗ половины приводятся к равным долям каждый день."""
    names = ("RGBITR", "RUGBITR3Y", "RUGBITR5Y", "RUCBTR3Y", "RUCBTRAA3YNS", "CBRUSD", "CBRGOLD", "MCFTR")
    days = [d for d in DAYS["MCFTR"] if d.year >= 2006 and d <= LAST_DAILY]
    prev_day, R = datetime.date(2005, 12, 31), {}
    for day in days:
        cur, prev = {n: at(n, day) for n in names}, {n: at(n, prev_day) for n in names}
        corp = "RUCBTR3Y" if day <= datetime.date(2023, 5, 31) else "RUCBTRAA3YNS"
        span = (day - prev_day).days
        R[day] = {
            "mm": (rate_on_day(day) - MM_FEE_PP) / 100 * span / 365,
            "ofz": cur["RGBITR"] / prev["RGBITR"] - 1 if day < datetime.date(2011, 1, 1) else
                  0.5 * (cur["RUGBITR3Y"] / prev["RUGBITR3Y"] + cur["RUGBITR5Y"] / prev["RUGBITR5Y"]) - 1,
            "corp": cur[corp] / prev[corp] - 1,
            "fx": (1 + USD_YIELD * span / 365) * cur["CBRUSD"] / prev["CBRUSD"] - 1,
            "gold": cur["CBRGOLD"] / prev["CBRGOLD"] - 1, "eq": cur["MCFTR"] / prev["MCFTR"] - 1,
        }
        prev_day = day
    return {c: {day: R[day][c] for day in days} for c in TARGET}, days


def is_december(step):
    return (step[1] if isinstance(step, tuple) else step.month) == 12


def start_key(step):
    """Ключ точки перед первым шагом: декабрь предыдущего года."""
    return (step[0] - 1, 12) if isinstance(step, tuple) else datetime.date(step.year - 1, 12, 31)


def simulate(R, steps, rebal, stop=False, tax=False, stop_steps=STOP_MONTHS):
    """Путь портфеля (точка перед первым шагом = 1,0), шаги ребалансировок, срабатывания стопа,
    средние доли классов и сумма налога. Шаг — месяц (кортеж «год, месяц») или торговый день (date)."""
    V, peak, basis, w, taxes = 1.0, 1.0, 1.0, dict(TARGET), 0.0
    path, reb, events, out_to, prev_below = {start_key(steps[0]): 1.0}, [], [], None, False
    avg = dict.fromkeys(w, 0.0)
    for i, m in enumerate(steps):
        if out_to is not None and m <= out_to:  # стоп активен: всё в денежном рынке
            V *= 1 + R["mm"][m]
            if m == out_to:
                w, peak, prev_below = dict(TARGET), V, False
            path[m] = V
            continue
        grown = {c: w[c] * (1 + R[c][m]) for c in w}
        V *= sum(grown.values())
        w = {c: grown[c] / sum(grown.values()) for c in w}
        for c in w:
            avg[c] += w[c] / len(steps)
        dd = V / peak - 1
        peak = max(peak, V)
        hit = stop and dd <= STOP_LEVEL and prev_below and i + 1 < len(steps)
        if hit:  # выход со следующего шага, возврат через stop_steps шагов (или в конце окна)
            out_to = steps[min(i + stop_steps, len(steps) - 1)]
            events.append((m, dd))
        elif (rebal == "yearly" and is_december(m)) or (
                rebal == "drift" and max(abs(w[c] - TARGET[c]) for c in w) > DRIFT + 1e-12):
            w = dict(TARGET)
            reb.append(m)
        prev_below = dd <= STOP_LEVEL
        if tax and is_december(m):
            paid = TAX_RATE * max(0.0, V - basis)
            taxes, V, basis = taxes + paid, V - paid, V - paid  # база — после налога
        path[m] = V
    return path, reb, events, avg, taxes


def metrics(path, y0, y1):
    """Итог по окну: путь содержит и декабрь года перед окном."""
    keys = [(y, m) for y in range(y0, y1 + 1) for m in range(1, 13)]
    mult = path[keys[-1]] / path[(y0 - 1, 12)]
    n = len(keys)
    mret = [path[keys[i]] / path[keys[i - 1] if i else (y0 - 1, 12)] - 1 for i in range(n)]
    vol = stdev(mret) * math.sqrt(12)
    dd, p_date, t_date = an.max_drawdown({k: path[k] for k in [(y0 - 1, 12)] + keys})
    rec = t_date and next((k for k in keys if k > t_date and path[k] >= path[p_date]), None)  # None = без просадок
    rolling = [(path[keys[i]] / path[keys[i - 60]]) ** 0.2 - 1 for i in range(60, n)]
    cagr = mult ** (12 / n) - 1
    real = (mult / math.prod(1 + CPI_DEC[y] / 100 for y in range(y0, y1 + 1))) ** (12 / n) - 1
    return {"mult": mult, "cagr": cagr, "vol": vol, "dd": dd, "peak": p_date, "trough": t_date, "rec": rec,
            "real": real, "calmar": cagr / abs(dd) if dd else float("nan"),
            "roll60": (min(rolling), median(rolling), max(rolling)) if rolling else None}


def metrics_daily(path, end):
    """Итог дневного пути до даты end включительно."""
    keys = [d for d in sorted(path) if isinstance(d, datetime.date) and d <= end]
    mult = path[keys[-1]]
    dd, p_date, t_date = an.max_drawdown({k: path[k] for k in keys})
    return {"mult": mult, "cagr": mult ** (365.25 / (end - keys[0]).days) - 1, "dd": dd, "peak": p_date,
            "trough": t_date, "rec": t_date and next((k for k in keys if k > t_date and path[k] >= path[p_date]), None),
            "vol": stdev(path[keys[i]] / path[keys[i - 1]] - 1 for i in range(1, len(keys))) * math.sqrt(252)}


def year_returns(path, y0, y1):
    return {y: path[(y, 12)] / path[(y - 1, 12)] - 1 for y in range(y0, y1 + 1)}


def ym(k):
    """Подпись точки: месяц или день; None — «не восстановился»."""
    if k is None:
        return "не восстановился"
    return k.isoformat() if isinstance(k, datetime.date) else f"{k[0]}-{k[1]:02d}"


def pct(x):
    return f"{100 * x:+.2f}%".replace("+0.00%", "0.00%")
