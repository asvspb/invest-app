#!/usr/bin/env python3
"""Прогон исторического повтора 2022 и 2026 года на произвольных весах (тот же движок, что stress_history.py).
Запуск: python3 -I scripts/stress_history_variants.py <dir-with-json> scripts/stress_history.py"""
import importlib.util, io, contextlib, datetime, sys

sys.dont_write_bytecode = True  # не оставлять scripts/__pycache__ при загрузке движка
spec = importlib.util.spec_from_file_location("an", sys.argv[2]); an = importlib.util.module_from_spec(spec)
with contextlib.redirect_stdout(io.StringIO()):
    spec.loader.exec_module(an)
loaded = an.load(sys.argv[1])
w1 = {n: p for (t, n), p in loaded.items() if t == "w1"}
w2 = {n: p for (t, n), p in loaded.items() if t == "w2"}
for name in ("GLDRUB_TOM", "USD000UTSTOM"):  # ISS отдаёт историю валютных инструментов без фильтра дат
    w2[name] = {d: v for d, v in w1.get(name, {}).items() if d >= datetime.date(2025, 12, 20)}
END26 = datetime.date(2026, 12, 31)


def run(label, weights, proxies):
    assert abs(sum(weights.values()) - 1) < 1e-9, sum(weights.values())
    print(f"\n=== {label} ===")
    for tag, series, start in (("2022", w1, an.PRE_WAR), ("2026 с даты плана", w2, an.PLAN_BASE), ("2026 с 16.02", w2, an.YTD_BASE)):
        end = an.W1_END if tag == "2022" else END26
        paths = {}
        for cls, names in proxies.items():
            if weights.get(cls, 0) == 0:
                continue
            names = ("CBRGOLD",) if cls == "gold" and tag == "2022" else names
            p = an.class_path(series, names, start, end)
            if len(p) >= 3:
                paths[cls] = p
        usd = an.class_path(series, ("USD000UTSTOM",), start, end)
        for shock in ((0.0, -0.20, -0.35) if tag == "2022" else (0.0,)):
            pp = dict(paths)
            if usd and weights.get("fx"):
                pp["fx"] = {d: (1 + shock) * v for d, v in usd.items()}
                pp["fx"][min(pp["fx"])] = 1.0
            for reb, how in ((True, "ребал."), (False, "держи")):
                an.PLAN_WEIGHTS.clear()
                an.PLAN_WEIGHTS.update(weights)
                path = an.portfolio(pp, reb)
                d = an.describe(path, an.YE2022 if tag == "2022" else END26)
                mdd = an.max_drawdown(path)
                print(f"   {tag:20s} X={shock:+.2f} {how}: от базы до дна {d['dd']*100:+6.2f}% ({d['trough_day']}) | "
                      f"макс. просадка {mdd[0]*100:+6.2f}% ({mdd[1]}→{mdd[2]}) | к концу окна {path[max(path)]*100-100:+6.2f}% | "
                      f"возврат {d['recovered']} | вол. {an.vol_annual(path)*100:.1f}%")


base = {"ofz": ("RUGBITR3Y", "RUGBITR5Y"), "corp": ("RUCBTRAA3YNS",), "eq": ("MCFTR",), "mm": ("RUSFARIND",), "gold": ("GLDRUB_TOM",)}
full = dict(base, floaters=("RUGBITR1Y",), linkers=("RUGBINFTR",))
run("План v2.1 (сверка)", {"ofz": .40, "corp": .15, "fx": .15, "gold": .09, "eq": .15, "mm": .06}, base)
run("Моя прежняя (26.11): ОФЗ 33, линкеры 7, корп 12, вал 8, золото 10, акции 15, ФДМ 5, вклады 10",
    {"ofz": .33, "linkers": .07, "corp": .12, "fx": .08, "gold": .10, "eq": .15, "mm": .05, "dep": .10}, full)
run("Обновлённая: ОФЗ 30, флоатеры 15, линкеры 5, корп 10, вал 5, золото 5, акции 10, ФДМ 5, вклады 15",
    {"ofz": .30, "floaters": .15, "linkers": .05, "corp": .10, "fx": .05, "gold": .05, "eq": .10, "mm": .05, "dep": .15}, full)
run("Вариант: акции 15, флоатеры 10 (остальное как в обновлённой)",
    {"ofz": .30, "floaters": .10, "linkers": .05, "corp": .10, "fx": .05, "gold": .05, "eq": .15, "mm": .05, "dep": .15}, full)
run("Вариант: без акций, флоатеры 25 (остальное как в обновлённой)",
    {"ofz": .30, "floaters": .25, "linkers": .05, "corp": .10, "fx": .05, "gold": .05, "eq": 0.0, "mm": .05, "dep": .15}, full)
run("Консенсус B, медиана четырёх моделей (без флоатеров)",
    {"ofz": .39, "corp": .135, "fx": .075, "gold": .075, "eq": .09, "mm": .09, "dep": .145}, base)
run("Консенсус B, вариант Neon (флоатеры 18)",
    {"ofz": .32, "floaters": .18, "corp": .12, "fx": .08, "gold": .05, "eq": .07, "mm": .08, "dep": .10}, full)
