#!/usr/bin/env python3
"""Отчёт и CSV по историческому расчёту стратегии плана v2 с 2006 года (движок — scripts/backtest_long.py).
Запуск: python3 -I scripts/backtest_report.py <dir-with-json> scripts/stress_history.py scripts/backtest_long.py
        [--csv <каталог>]
"""
import csv
import datetime
import importlib.util
import math
import os
import re
import sys
from statistics import median, stdev

sys.dont_write_bytecode = True  # не оставлять scripts/__pycache__ при загрузке движка
spec = importlib.util.spec_from_file_location("an", sys.argv[3]); an = importlib.util.module_from_spec(spec)
spec.loader.exec_module(an)

CLASSES = [("mm", "денежный рынок"), ("ofz", "ОФЗ лестница"), ("corp", "корпораты ≤3 лет"),
           ("fx", "замещающие USD"), ("gold", "золото"), ("eq", "акции")]
MODES = [("none", "без ребалансировки"), ("yearly", "ежегодная"), ("drift", "по дрейфу ±5 п.п. (правило плана)")]


def drawdown_text(a):
    return "без просадок" if a["dd"] == 0 else f"{an.pct(a['dd'])} ({an.ym(a['peak'])} → {an.ym(a['trough'])}, возврат {an.ym(a['rec'])})"


def print_classes(idx):
    print("\nА. Классы, 2006–2025: CAGR | вол. | макс. просадка | реальный CAGR")
    for c, name in CLASSES:
        a = an.metrics(idx[c], 2006, 2025)
        print(f"   {name:18s} {an.pct(a['cagr'])} | {100 * a['vol']:.1f}% | {drawdown_text(a)} | {an.pct(a['real'])}")
    infl = math.prod(1 + an.CPI_DEC[y] / 100 for y in range(2006, 2026))
    print(f"   {'ИПЦ':18s} {an.pct(infl ** 0.05 - 1)} | — | — | 0 | накопленно ×{infl:.3f}")


def print_portfolio(R):
    print("\nБ. Портфель по окнам: CAGR | вол. | макс. просадка | реальный CAGR | ребалансировок | множитель")
    paths = {}
    for rebal, label in MODES:
        for y0, y1 in an.WINDOWS:
            paths[(rebal, y0)] = an.simulate(R, an.months_of(y0, y1), rebal)
            a = an.metrics(paths[(rebal, y0)][0], y0, y1)
            print(f"   {label:34s} {y0}–{y1}: {an.pct(a['cagr'])} | {100 * a['vol']:.1f}% | {an.pct(a['dd'])} | "
                  f"{an.pct(a['real'])} | {len(paths[(rebal, y0)][1])} | ×{a['mult']:.3f}")
    a = an.metrics(paths[("drift", 2006)][0], 2006, 2025)
    print(f"   Правило плана, 2006–2025: {drawdown_text(a)}; Calmar {a['calmar']:.2f}; 60-мес. CAGR мин / медиана / макс "
          f"{an.pct(a['roll60'][0])} / {an.pct(a['roll60'][1])} / {an.pct(a['roll60'][2])}")
    for key in (("none", 2006), ("drift", 2006)):
        avg, reb = paths[key][3], paths[key][1]
        print(f"   Средние доли, {dict(MODES)[key[0]]:17s}: " + " · ".join(f"{c} {100 * avg[c]:.1f}%" for c, _ in CLASSES))
        if reb:
            print("   Ребалансировки, правило плана: " + ", ".join(an.ym(m) for m in reb))
    return paths


def print_years(paths, idx):
    print("\nВ. По годам, правило плана: портфель | ОФЗ | корп. | замещ. | золото | акции | ден. рынок | ИПЦ")
    port = an.year_returns(paths[("drift", 2006)][0], 2006, 2025)
    order = CLASSES[1:] + CLASSES[:1]  # ОФЗ, корпораты, замещающие, золото, акции, денежный рынок
    by_class = {c: an.year_returns(idx[c], 2006, 2025) for c, _ in order}
    for y in port:
        print(f"   {y}: {an.pct(port[y])} | " + " | ".join(an.pct(by_class[c][y]) for c, _ in order) + f" | {an.CPI_DEC[y]:.2f}%")
    worst, best = min(port, key=port.get), max(port, key=port.get)
    print(f"   худший год {worst}: {an.pct(port[worst])}; лучший {best}: {an.pct(port[best])}; положительных лет "
          f"{sum(v > 0 for v in port.values())} из {len(port)}")


def closings_below(path, level, keys):
    """Ключи из списка, где закрытие не выше уровня от бегущего пика (пик считается с первого ключа)."""
    peak, out = 0.0, []
    for k in keys:
        peak = max(peak, path[k])
        if path[k] / peak - 1 <= level:
            out.append(k)
    return out


def print_daily():
    """Месячный шаг не видит провалов внутри месяца — стоп и просадка считаются по торговым дням."""
    R, days = an.build_daily()
    path = an.simulate(R, days, "drift")[0]
    a = an.metrics_daily(path, days[-1])
    dates = closings_below(path, -0.125, days)
    span = f"{an.ym(dates[0])} … {an.ym(dates[-1])}" if dates else "—"
    print(f"\nЕ. Дневной шаг, правило плана, 2006–2025: CAGR {an.pct(a['cagr'])}, вол. {100 * a['vol']:.1f}%, {drawdown_text(a)}")
    print(f"   торговых дней с закрытием ниже −12,5% от пика: {len(dates)} ({span})")
    path, _, events = an.simulate(R, days, "drift", stop=True, stop_steps=252)[:3]
    for d, dd in events:
        print(f"   срабатывание стопа: {an.ym(d)}, просадка {an.pct(dd)}")
    s = an.metrics_daily(path, days[-1])
    print(f"   со стопом: CAGR {an.pct(s['cagr'])}, {drawdown_text(s)}, ×{s['mult']:.3f} против ×{a['mult']:.3f}; "
          f"разница {100 * (s['cagr'] - a['cagr']):+.2f} п.п. в год")


def print_stops_and_tax(R, paths):
    a = an.metrics(paths[("drift", 2006)][0], 2006, 2025)
    print("\nГ. Стоп −12,5%: два месячных закрытия подряд, выход в денежный рынок на 12 месяцев; 2006–2025")
    path, _, events, _, _ = an.simulate(R, an.months_of(2006, 2025), "drift", stop=True)
    for m, dd in events:
        print(f"   срабатывание: конец {an.ym(m)}, просадка {an.pct(dd)}")
    s = an.metrics(path, 2006, 2025)
    print("   месячных закрытий ниже уровня от пика (без требования двух подряд): "
          + "; ".join(f"{an.pct(lvl)} — {len(closings_below(paths[('drift', 2006)][0], lvl, [(2005, 12)] + an.months_of(2006, 2025)))}"
                      for lvl in (-0.105, -0.125)))
    print(f"   со стопом: {an.pct(s['cagr'])}, {drawdown_text(s)}, реальный {an.pct(s['real'])}, ×{s['mult']:.3f}")
    print(f"   без стопа: {an.pct(a['cagr'])}, {drawdown_text(a)}, реальный {an.pct(a['real'])}, ×{a['mult']:.3f}; "
          f"разница {100 * (s['cagr'] - a['cagr']):+.2f} п.п. в год")
    path, _, _, _, taxes = an.simulate(R, an.months_of(2006, 2025), "drift", tax=True)
    t = an.metrics(path, 2006, 2025)
    print("\nД. Налог 13% с положительного прироста за календарный год (переноса убытков нет); 2006–2025")
    print(f"   CAGR {an.pct(t['cagr'])}, реальный {an.pct(t['real'])}, ×{t['mult']:.3f} против ×{a['mult']:.3f} без налога; "
          f"налог {taxes:.3f} на 1 вложенный")


def write_csv(out, idx, R):
    levels = {n: an.month_levels(n) for n in an.RAW_NAMES if n in an.SERIES}
    os.makedirs(out, exist_ok=True)
    months = sorted(k for k in levels["MCFTR"] if (2005, 12) <= k <= an.LAST_MONTH)
    with open(os.path.join(out, "backtest-monthly-classes.csv"), "w", newline="", encoding="utf-8") as f:
        wr = csv.writer(f)
        wr.writerow(["month"] + [c for c, _ in CLASSES])
        for m in months:
            wr.writerow([an.ym(m)] + [repr(idx[c][m]) for c, _ in CLASSES])
    with open(os.path.join(out, "backtest-monthly-raw.csv"), "w", newline="", encoding="utf-8") as f:
        wr = csv.writer(f)
        wr.writerow(["month"] + list(levels) + ["RATE_EOM"])
        for m in months:
            eom = an.month_last_day(m[0], m[1])
            wr.writerow([an.ym(m)] + [repr(levels[n][m]) if m in levels[n] else "" for n in levels] + [repr(an.rate_on_day(eom))])
    print(f"\nCSV выгружены: {out}")


def main():
    idx = an.build_classes()
    R = {c: an.month_returns(idx[c]) for c in idx}
    print(f"месяцев: {len(R['eq'])}, с {an.ym(min(R['eq']))} по {an.ym(max(R['eq']))}")
    print_classes(idx)
    paths = print_portfolio(R)
    print_years(paths, idx)
    print_stops_and_tax(R, paths)
    print_daily()
    if "--csv" in sys.argv:
        write_csv(sys.argv[sys.argv.index("--csv") + 1], idx, R)


def selftest():
    """Ручные кейсы на простых числах: рост, налог, стоп, дрейф, метрики."""
    ms = an.months_of(2006, 2007)[:14]
    flat = {c: {m: 0.10 for m in an.months_of(2006, 2007)} for c in an.TARGET}
    path, reb, _ = an.simulate(flat, ms, "drift")[:3]
    assert abs(path[ms[0]] - 1.10) < 1e-12 and abs(path[ms[11]] - 1.10 ** 12) < 1e-9 and not reb, "рост"
    path = an.simulate(flat, ms[11:12], "drift", tax=True)[0]  # налог списывается в декабре
    assert abs(path[ms[11]] - (1.10 - an.TAX_RATE * 0.10)) < 1e-12, "налог"
    dec = an.months_of(2006, 2007)[11:]  # два декабря подряд: база второго года — сумма после налога первого
    v1 = 1.10 - an.TAX_RATE * 0.10
    path = an.simulate(flat, dec, "drift", tax=True)[0]
    grown2 = v1 * 1.10 ** 12  # второй год — 12 месяцев по 10%
    assert abs(path[dec[-1]] - (grown2 - an.TAX_RATE * (grown2 - v1))) < 1e-12, "налог за два года"
    r_mm = an.month_returns(an.build_classes()["mm"])  # ставка на ПОСЛЕДНИЙ день месяца, а не на 1-е следующего
    want = {(2008, 11): 12.0, (2008, 12): 13.0, (2014, 2): 5.5, (2014, 3): 7.0}
    assert all(abs(r_mm[k] - (s - an.MM_FEE_PP) / 1200) < 1e-15 for k, s in want.items()), "денежный рынок: последний день месяца"
    fall = {c: {m: -0.20 for m in ms[:2]} for c in an.TARGET}
    for c in fall:
        fall[c].update({m: 0.0 for m in ms[2:]})
    path, _, events = an.simulate(fall, ms, "drift", stop=True)[:3]
    assert len(events) == 1 and events[0][0] == ms[1], "стоп: одно срабатывание во втором месяце"
    assert abs(path[ms[1]] - 0.64) < 1e-12 and abs(path[ms[-1]] - 0.64) < 1e-12, "стоп: в денежном рынке"
    assert an.simulate({**fall, "eq": {m: 0.50 for m in ms}}, ms, "drift")[1], "дрейф: была ребалансировка"
    step = [1.10 ** (1 / 12)] * 12 + [0.90 ** (1 / 12)] * 12  # год +10%, затем год −10%
    way = [(2005, 12)] + an.months_of(2006, 2007)
    a = an.metrics(dict(zip(way, [1.0] + [math.prod(step[:k]) for k in range(1, 25)])), 2006, 2007)
    assert abs(a["cagr"] - (0.99 ** 0.5 - 1)) < 1e-12 and abs(a["dd"] + 0.10) < 1e-12, "метрики"
    assert a["rec"] is None and abs(a["real"] - (0.99 / (1.09 * 1.119)) ** 0.5 + 1) < 1e-12, "реальная доходность"


selftest()
main()
