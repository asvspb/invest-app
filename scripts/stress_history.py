#!/usr/bin/env python3
"""Исторический замер по дневным данным МОЕХ (ISS): «повтор 2022» и 2026 год.

Вход — каталог с «сырыми» страницами ISS, скачанный scripts/stress_history_fetch.sh
(файлы <kind>_<SERIES>_<w1|w2>__p<N>.json и cbr_gold_<w1|w2>.xml). Скрипт только читает
и считает. Запуск: python3 -I scripts/stress_history.py <dir-with-json>
Произвольные веса: scripts/stress_history_variants.py <dir-with-json> scripts/stress_history.py

Прокси для классов плана v2.1:
  ОФЗ-ПД лестница (дюрация ≈3,1)  → RUGBITR3Y + RUGBITR5Y (50/50), совокупный доход;
  корпораты AAA 1–3 года          → RUCBTRAA3YNS, совокупный доход;
  замещающие (USD)                → прокси за 2022 год нет: считается валютная составляющая USD/RUB
                                    с постоянным шоком цены в долларах X;
  золото → учётная цена ЦБ в 2022 (биржевой контракт тогда не ликвиден), GLDRUB_TOM в 2026;
  акции → MCFTR;  денежный рынок → RUSFARIND.
"""

import datetime
import glob
import json
import os
import re
import sys
from statistics import pstdev

PRE_WAR = datetime.date(2022, 2, 18)
YE2022 = datetime.date(2022, 12, 31)
W1_END = datetime.date(2023, 12, 29)
PLAN_BASE = datetime.date(2026, 10, 13)
YTD_BASE = datetime.date(2026, 1, 1)
TRADING_DAYS = 252

PLAN_WEIGHTS = {"ofz": 0.40, "corp": 0.15, "fx": 0.15, "gold": 0.09, "eq": 0.15, "mm": 0.06}
PLAN_PROXIES = {
    "ofz": ("RUGBITR3Y", "RUGBITR5Y"), "corp": ("RUCBTRAA3YNS",), "eq": ("MCFTR",), "mm": ("RUSFARIND",),
}
GOLD_PROXY = {"w1": ("CBRGOLD",), "w2": ("GLDRUB_TOM",)}  # биржевой золото-контракт в 2022 не ликвиден
PROMPT_END = datetime.date(2022, 3, 31)  # окно сценария «повтор февраля–марта 2022» из промпта
# Медианные ударки панели 26.11.2026 в «повторе 2022» (цена): медиана, минимум, максимум.
# Сверка по каждой модели — scripts/consensus_score.py.
PANEL_2022 = {"ofz": (-18.0, -20.0, -12.0), "corp": (-18.5, -25.0, -8.0), "gold": (15.0, -10.0, 25.0), "eq": (-45.0, -45.0, -40.0)}
SHOW_W1 = ("RGBI", "RGBITR", "RUGBITR1Y", "RUGBITR3Y", "RUGBITR5Y", "RUGBITR10Y", "RUGBINFTR", "RUCBITR",
           "RUCBTR3Y", "RUCBITRBBB3Y", "RUCBTRAA3YNS", "USD000UTSTOM", "GLDRUB_TOM", "MCFTR", "IMOEX",
           "RUSFARIND", "RUABITR")
SHOW_W2 = SHOW_W1 + ("SU26242RMFS6", "SU26239RMFS2", "ZO28D", "ZO28E", "GOLD01", "RUFLBITR", "RUFLGBITR",
                     "RURPLTR", "RURPLRUBTR")


def load(directory):
    """(окно, имя серии) → {дата: закрытие}; страницы одной серии склеиваются, даты не дублируются.
    Имя файла: <kind>_<SERIES>_<w1|w2>__p<N>.json."""
    raw = {}
    for path in sorted(glob.glob(os.path.join(directory, "*__p*.json"))):
        stem = os.path.basename(path).split("__p")[0].split("_")
        if len(stem) < 3:
            continue
        kind, tag = stem[0], stem[-1]
        name = "_".join(stem[1:-1])  # тикер может содержать подчёркивание: GLDRUB_TOM, USD000UTSTOM
        try:
            block = json.load(open(path, encoding="utf-8-sig")).get("history", {})
        except (OSError, ValueError):
            continue
        cols = block.get("columns", [])
        if "TRADEDATE" not in cols or "CLOSE" not in cols:
            continue
        i_date, i_close = cols.index("TRADEDATE"), cols.index("CLOSE")
        for row in block.get("data", []):
            if row[i_close] is not None and float(row[i_close]) > 0:  # нулевые закрытия = торгов не было
                raw.setdefault((tag, name), {})[datetime.date.fromisoformat(row[i_date])] = float(row[i_close])
    # Учётная цена золота ЦБ (XML) — замена биржевому GLDRUB_TOM там, где тот не ликвиден (2022 год).
    for path in glob.glob(os.path.join(directory, "cbr_gold_*.xml")):
        tag = os.path.basename(path).rsplit("_", 1)[1][:-4]
        text = open(path, "rb").read().decode("cp1251", "replace")
        for day, value in re.findall(r'<Record Date="(\d{2}\.\d{2}\.\d{4})" Code="1"><Buy>([\d,]+)</Buy>', text):
            day = datetime.datetime.strptime(day, "%d.%m.%Y").date()
            raw.setdefault((tag, "CBRGOLD"), {})[day] = float(value.replace(",", "."))
    return {k: dict(sorted(v.items())) for k, v in raw.items()}


def at(series, day):
    dates = [d for d in series if d <= day]
    return series[dates[-1]] if dates else None


def window(series, start, end):
    return {d: v for d, v in series.items() if start <= d <= end}


def max_drawdown(path):
    """(просадка, дата пика, дата дна) от бегущего максимума по закрытиям."""
    peak_v = peak_d = None
    worst = (0.0, None, None)
    for day, value in path.items():
        if peak_v is None or value > peak_v:
            peak_v, peak_d = value, day
        if value / peak_v - 1 < worst[0]:
            worst = (value / peak_v - 1, peak_d, day)
    return worst


def class_path(series, names, start, end):
    """Среднее нормированных путей прокси класса на общих датах; первый день = 1,0."""
    parts = [window(series[n], start, end) for n in names if n in series]
    if not parts:
        return {}
    days = sorted(set.intersection(*(set(p) for p in parts)))
    return {d: sum(p[d] / p[days[0]] for p in parts) / len(parts) for d in days} if days else {}


def portfolio(class_paths, rebalance):
    """Путь портфеля с весами PLAN_WEIGHTS; классы без прокси считаются неизменными.
    Даты — объединение по классам; класс без котировки в дату несётся по последнему значению.
    Пересечение дат пропускало 24.02.2022 — день дна ОФЗ и акций, когда у золота не было учётной цены."""
    days = [d for d in sorted(set().union(*(set(p) for p in class_paths.values())))
            if all(min(p) <= d for p in class_paths.values())]
    flat = sum(w for c, w in PLAN_WEIGHTS.items() if c not in class_paths)
    start = days[0]
    path, level = {start: 1.0}, 1.0
    for prev, day in zip(days, days[1:]):
        if rebalance:
            level *= 1 + sum(PLAN_WEIGHTS[c] * (at(p, day) / at(p, prev) - 1) for c, p in class_paths.items())
            path[day] = level
        else:
            path[day] = flat + sum(PLAN_WEIGHTS[c] * at(p, day) / at(p, start) for c, p in class_paths.items())
    return path


def vol_annual(path):
    values = list(path.values())
    return pstdev([b / a - 1 for a, b in zip(values, values[1:])]) * TRADING_DAYS ** 0.5


def describe(path, end):
    """Путь от первого дня: дно внутри окна, максимальная просадка, худший день, возвращение к базе."""
    base_day = min(path)
    base = path[base_day]
    part = window(path, base_day, end)
    trough_day = min(part, key=part.get)
    recovered = next((d for d, v in path.items() if d > trough_day and v >= base), None)
    days = sorted(path)
    worst = min(((path[b] / path[a] - 1, b) for a, b in zip(days, days[1:])), default=(0.0, None))
    return dict(base_day=base_day, dd=part[trough_day] / base - 1, trough_day=trough_day,
                mdd=max_drawdown(part), final=part[max(part)] / base - 1, recovered=recovered,
                worst_day=worst)


def section_w1(series):
    print("## 2022 год: закрытие 18.02.2022 → дно\n")
    print("| Серия | Закрытие 18.02.2022 | Дно (дата) | От 18.02 до дна | Макс. просадка 2022 (пик → дно) | Конец 2022 к 18.02 | Вернулась к уровню |")
    print("|---|---|---|---|---|---|---|")
    for name in SHOW_W1:
        s = series.get(name, {})
        if not at(s, PRE_WAR):
            continue
        d = describe(window(s, PRE_WAR, W1_END), YE2022)
        print(f"| {name} | {s[d['base_day']]:.2f} | {s[d['base_day']] * (1 + d['dd']):.2f} ({d['trough_day']}) | {d['dd']*100:+.1f}% | "
              f"{d['mdd'][0]*100:+.1f}% ({d['mdd'][1]} → {d['mdd'][2]}) | {d['final']*100:+.1f}% | {d['recovered'] or 'нет'} |")


def replay_inputs(series):
    """Пути классов плана для «повтора 2022» и курс USD/RUB — прокси замещающих облигаций."""
    proxies = dict(PLAN_PROXIES, gold=GOLD_PROXY["w1"])
    base = {c: class_path(series, names, PRE_WAR, W1_END) for c, names in proxies.items()}
    return base, class_path(series, ("USD000UTSTOM",), PRE_WAR, W1_END)


def replay_portfolio(base, usd, shock, rebalance):
    """Замещающие = USD/RUB с постоянным шоком цены в долларах X, падающим на первый день после базы."""
    first = min(usd)
    paths = dict(base, fx={d: (1 + shock) * v for d, v in usd.items()})
    paths["fx"][first] = 1.0
    return portfolio(paths, rebalance)


def section_replay(series):
    base, usd = replay_inputs(series)
    raw_usd, raw_gold = series["USD000UTSTOM"], series["CBRGOLD"]
    print(f"\nРубль и золото в 2022: USD/RUB {at(raw_usd, PRE_WAR):.2f} на 18.02 → максимум "
          f"{max(window(raw_usd, PRE_WAR, YE2022).values()):.2f} → {at(raw_usd, YE2022):.2f} на конец года; "
          f"золото (учётная цена ЦБ) {at(raw_gold, PRE_WAR):,.0f} ₽/г → максимум {max(window(raw_gold, PRE_WAR, YE2022).values()):,.0f} → "
          f"минимум {min(window(raw_gold, PRE_WAR, YE2022).values()):,.0f} → {at(raw_gold, YE2022):,.0f} на конец года."
          .replace(",", " "))
    print("\n### Веса плана v2.1 на прокси, 2022 год\n")
    print("ОФЗ — RUGBITR3Y+RUGBITR5Y, корпораты — AAA 1–3 года, золото — учётная цена ЦБ, акции — MCFTR, "
          "денежный рынок — RUSFARIND, всё в совокупном доходе.")
    print("Замещающие облигации смоделированы как курс USD/RUB с постоянным шоком цены в долларах X.")
    print("| Шок X | Способ | Дно (дата) | От 18.02 до дна | Макс. просадка 2022 | Конец 2022 к 18.02 | Вернулась к уровню | Худший день | Волатильность |")
    print("|---|---|---|---|---|---|---|---|---|")
    for shock in (0.0, -0.20, -0.35):
        for rebalance, title in ((True, "ребалансировка"), (False, "купил и держишь")):
            path = replay_portfolio(base, usd, shock, rebalance)
            d = describe(path, YE2022)
            print(f"| {shock*100:+.0f}% | {title} | {d['trough_day']} | {d['dd']*100:+.1f}% | {d['mdd'][0]*100:+.1f}% ({d['mdd'][1]} → {d['mdd'][2]}) | "
                  f"{d['final']*100:+.1f}% | {d['recovered'] or 'нет'} | {d['worst_day'][0]*100:+.1f}% ({d['worst_day'][1]}) | {vol_annual(path)*100:.1f}% |")
    eq = base["eq"]
    days = sorted(eq)
    worst = sorted(((eq[b] / eq[a] - 1, b) for a, b in zip(days, days[1:])))[:4]
    print(f"\nХудшие дни акций MCFTR: " + ", ".join(f"{r*100:+.1f}% ({d})" for r, d in worst) + ".")
    gap = [(a, b) for a, b in zip(days, days[1:]) if (b - a).days > 4]
    print(f"Пропуски в котировках акций: {gap}.")


def section_w2(series):
    print("\n## 2026 год («с начала года» — от закрытия первого торгового дня 2026)\n")
    print("| Серия | База на 13.10.2026 | Последнее (дата) | С начала года | С даты плана | Макс. просадка с даты плана |")
    print("|---|---|---|---|---|---|")
    for name in SHOW_W2:
        s = series.get(name, {})
        last_day = max(s) if s else None
        ytd, plan = class_path(series, (name,), YTD_BASE, last_day or YTD_BASE), window(s, PLAN_BASE, last_day or PLAN_BASE)
        if not ytd or not plan:
            continue
        mdd = max_drawdown(plan)
        print(f"| {name} | {s[PLAN_BASE] if PLAN_BASE in s else at(s, PLAN_BASE):.2f} | {s[last_day]:.2f} ({last_day}) | "
              f"{list(ytd.values())[-1]*100-100:+.1f}% | {s[last_day] / at(s, PLAN_BASE) * 100 - 100:+.1f}% | {mdd[0]*100:+.1f}% |")
    print("\n### Веса плана v2.1 на прокси, 2026 год\n")
    print("| Окно | Первая дата | Последняя дата | Способ | Результат | Макс. просадка | Волатильность годовая |")
    print("|---|---|---|---|---|---|---|")
    for start, title in ((YTD_BASE, "с начала года"), (PLAN_BASE, "с даты плана")):
        proxies = dict(PLAN_PROXIES, gold=GOLD_PROXY["w2"])
        paths = {c: class_path(series, names, start, datetime.date(2026, 12, 31)) for c, names in proxies.items()}
        usd = class_path(series, ("USD000UTSTOM",), start, datetime.date(2026, 12, 31))
        missing = [c for c, p in paths.items() if len(p) < 3] + ([] if len(usd) >= 3 else ["USD000UTSTOM"])
        if usd:
            paths["fx"] = dict(usd)  # с даты плана курс считается без шока цены в долларах
        if missing:
            print(f"| {title} | — | — | нет данных: {', '.join(missing)} | — | — | — |")
            continue
        for rebalance, how in ((True, "ежедневная ребалансировка"), (False, "купил и держишь")):
            path = portfolio(paths, rebalance)
            if len(path) < 3:
                continue
            values = list(path.values())
            print(f"| {title} | {min(path)} | {max(path)} | {how} | {values[-1]*100-100:+.2f}% | {max_drawdown(path)[0]*100:+.2f}% | {vol_annual(path)*100:.1f}% |")


def section_panel_check(series):
    print("\n## Факт 2022 года против ударок панелей в «повторе февраля–марта 2022»\n")
    print("| Класс | Минимум в окне промпта (до 31.03.2022) | Минимум за весь год | Факт: цена до дна за год | Медиана панели (цена) | Минимум | Максимум |")
    print("|---|---|---|---|---|---|---|")
    price = {"ofz": ("RGBI",), "eq": ("IMOEX",)}
    proxies = dict(PLAN_PROXIES, gold=GOLD_PROXY["w1"])
    for cls, label in (("ofz", "ОФЗ"), ("corp", "Корпораты AAA 1–3 года"), ("gold", "Золото, ₽"), ("eq", "Акции")):
        tr = class_path(series, proxies[cls], PRE_WAR, W1_END)
        pr = class_path(series, price.get(cls, ()), PRE_WAR, W1_END)
        d_win, d_tr = describe(tr, PROMPT_END), describe(tr, YE2022)
        d_pr = describe(pr, YE2022) if pr else None
        med, lo, hi = PANEL_2022[cls]
        price_cell = f"{d_pr['dd']*100:+.1f}%" if d_pr else "—"
        print(f"| {label} | {d_win['dd']*100:+.1f}% ({d_win['trough_day']}) | {d_tr['dd']*100:+.1f}% ({d_tr['trough_day']}) | {price_cell} | {med:+.1f}% | {lo:+.1f}% | {hi:+.1f}% |")
    print("\nОкно сценария в промпте — февраль–март 2022; дно акций и золота за год пришлось на осень.")
    print("Совокупный доход включает купоны и дивиденды; ударки панелей — цена без купонов.")


if __name__ == "__main__":
    loaded = load(sys.argv[1])
    w1 = {name: path for (tag, name), path in loaded.items() if tag == "w1"}
    w2 = {name: path for (tag, name), path in loaded.items() if tag == "w2"}
    # ISS отдаёт историю валютных инструментов целиком, без фильтра по датам:
    # окно 2026 берём из той же выгрузки «w1».
    for name in ("GLDRUB_TOM", "USD000UTSTOM"):
        w2[name] = {d: v for d, v in w1.get(name, {}).items() if d >= datetime.date(2025, 12, 20)}
    first = lambda s: min(s) if s else "—"
    last = lambda s: max(s) if s else "—"
    print(f"серий: окно 2021–2023 — {len(w1)}, окно 2026 — {len(w2)}; "
          f"RUGBITR3Y: {first(w1.get('RUGBITR3Y', {}))}…{last(w1.get('RUGBITR3Y', {}))} и "
          f"{first(w2.get('RUGBITR3Y', {}))}…{last(w2.get('RUGBITR3Y', {}))}\n")
    section_w1(w1)
    section_replay(w1)
    section_w2(w2)
    section_panel_check(w1)
