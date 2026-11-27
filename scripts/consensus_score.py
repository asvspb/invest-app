#!/usr/bin/env python3
"""Сверка ударок моделей из `consensus_recalc.py` с фактом 2022 года из `stress_history.py`.

Запуск: python3 -I scripts/consensus_score.py <dir-with-json> <stress_history.py> <consensus_recalc.py>

Окно сценария — как в промпте: «повторение февраля–марта 2022», база 18.02.2022, конец 31.03.2022.
Основная оценка — минимум класса по совокупному доходу внутри этого окна. Минимум за весь 2022 год
печатается справочно: у акций и золота он пришёлся на осень, когда сценарий уже закончился.
Средняя ошибка считается по трём основным классам (ОФЗ, корпораты, акции) и только по тем из них,
что модель оценила; модели с одним-двумя классами отмечены как неполные. Линкеры — справочная
колонка. Корзину «ОФЗ + корпораты одной цифрой» сверяем со средним фактов (звёздочка). По флоатерам
индекса за 2022 год нет — справочно против прокси, одногодичных ОФЗ (кинжал). Золото — по знаку.
"""

import contextlib
import datetime
import importlib.util
import io
import sys

sys.dont_write_bytecode = True


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    with contextlib.redirect_stdout(io.StringIO()):
        spec.loader.exec_module(mod)
    return mod


an = module("an", sys.argv[2])
rc = module("rc", sys.argv[3])
w1 = {n: p for (t, n), p in an.load(sys.argv[1]).items() if t == "w1"}
BASE, MAR_END, D = an.PRE_WAR, datetime.date(2022, 3, 31), datetime.date


def path(*names):
    return an.class_path(w1, names, BASE, an.W1_END)


def low(p, end):
    """(минимальное изменение от первого дня, дата) внутри окна."""
    part = an.window(p, BASE, end)
    day = min(part, key=part.get)
    return (part[day] / p[min(p)] - 1) * 100, day


SERIES = {"ofz_fix": path("RUGBITR3Y", "RUGBITR5Y"), "corp": path("RUCBTRAA3YNS"),
          "eq": path("MCFTR"), "gold": path("CBRGOLD"), "ofz_in": path("RUGBINFTR"), "floaters": path("RUGBITR1Y")}
WIN = {k: low(p, MAR_END) for k, p in SERIES.items()}
YEAR = {k: low(p, an.YE2022) for k, p in SERIES.items()}
GOLD_END = (an.at(SERIES["gold"], MAR_END) / SERIES["gold"][min(SERIES["gold"])] - 1) * 100
MIX_FACT = (WIN["ofz_fix"][0] + WIN["corp"][0]) / 2  # корзина «ОФЗ + корпораты» одной цифрой
SCORED = ("ofz_fix", "corp", "eq")
ORDER = ["Sonnet-5.5", "Qwen", "Gemini-H-3", "Gemini-Neon", "Gemini-A", "ChatGPT", "GLM"]  # Opus и DeepSeek исключены

print("### Сверка сценария «повтор февраля–марта 2022» с фактом (удар модели − факт), п.п.\n")
print(f"Окно промпта 18.02→31.03.2022, совокупный доход, минимум: ОФЗ 3–5 лет {WIN['ofz_fix'][0]:+.1f}% ({WIN['ofz_fix'][1]}) · "
      f"корпораты AAA 1–3 года {WIN['corp'][0]:+.1f}% ({WIN['corp'][1]}) · акции {WIN['eq'][0]:+.1f}% ({WIN['eq'][1]}) · "
      f"ОФЗ-ИН {WIN['ofz_in'][0]:+.1f}% ({WIN['ofz_in'][1]}) · золото ниже базы не опускалось, на 31.03 {GOLD_END:+.1f}%.")
print(f"Минимум за весь год: акции {YEAR['eq'][0]:+.1f}% ({YEAR['eq'][1]}) · золото {YEAR['gold'][0]:+.1f}% ({YEAR['gold'][1]}); "
      f"у ОФЗ, корпоратов и ОФЗ-ИН дно года — внутри окна промпта.\n")
print("| Модель | ОФЗ-ПД | Корпораты | Акции: окно | Акции: год | ОФЗ-ИН | Средняя ошибка | Золото: удар модели | в окне | за год | Флоатеры† |")
print("|---|---|---|---|---|---|---|---|---|---|---|")
rows = {}
for name in ORDER:
    model = rc.MODELS[name]

    def shock(group):
        key = model["groups"].get(group)
        return model["shocks"][key][3] if key else None

    err, cells = {}, []
    for group in SCORED:
        value, fact, mark = shock(group), WIN[group][0], ""
        if group == "ofz_fix" and value is None and model.get("mix"):
            value, fact, mark = model["shocks"][model["mix"]][3], MIX_FACT, "*"
        if value is None:
            cells.append("—")
            continue
        err[group] = rc.mid(value) - fact
        cells.append(f"{err[group]:+.1f}{mark}")
    eq = "eq" in err
    year_cell = f"{rc.mid(shock('eq')) - YEAR['eq'][0]:+.1f}" if eq else "—"
    link = shock("ofz_in")
    link_cell = f"{rc.mid(link) - WIN['ofz_in'][0]:+.1f}" if link is not None else "—"
    avg = sum(abs(x) for x in err.values()) / len(err) if err else None
    gold = shock("gold")
    if gold is None:
        gold_cells = ("—", "—", "—")
    else:
        gold = rc.mid(gold)
        sign = lambda fact: "да" if gold * fact > 0 else "нет"  # noqa: E731
        gold_cells = (f"{gold:+.1f}", sign(GOLD_END), sign(YEAR["gold"][0]))
    flt = shock("floaters")
    flt_cell = f"{rc.mid(flt) - WIN['floaters'][0]:+.1f}" if flt is not None else "—"
    rows[name] = (avg, len(err))
    avg_cell = "—" if avg is None else f"{avg:.1f}" + ("" if len(err) == 3 else f" (неполно: {len(err)})")
    print(f"| {name} | " + cells[0] + " | " + cells[1] + " | " + cells[2] + f" | {year_cell} | {link_cell} | {avg_cell} | "
          + " | ".join(gold_cells) + f" | {flt_cell} |")

full = sorted((n for n, (a, k) in rows.items() if a is not None and k == 3), key=lambda n: rows[n][0])
print("\nРанг по средней ошибке в окне промпта (меньше — лучше), только модели с тремя классами: " + ", ".join(full) + ".")
print(f"* — модель дала одну корзину «ОФЗ + корпораты»; сверена со средним фактов {MIX_FACT:+.1f}%.")
print(f"† — прокси: индекса флоатеров за 2022 год нет (RUFLBITR считается с 30.12.2022), взят индекс одногодичных ОФЗ "
      f"{WIN['floaters'][0]:+.1f}% ({WIN['floaters'][1]}); в среднюю ошибку не входит.")


def section_plan():
    """Замер весов плана v2.1 в том же окне — против плана под медианными ударками панели."""
    base, usd = an.replay_inputs(w1)
    measured = []
    for shock_value in (0.0, -0.35):
        d = an.describe(an.window(an.replay_portfolio(base, usd, shock_value, True), BASE, MAR_END), MAR_END)
        measured.append(f"{d['dd'] * 100:+.1f}% ({d['trough_day']}) при замещающих {shock_value * 100:+.0f}% в долларах")
    p = rc.panel_shocks(rc.LATEST_EXTERNAL)
    med = sum(w * p[rc.PLAN_TO_GROUP[c]][3][0] for c, w in rc.PLAN_V2.items()) / 100
    print("\nВесам плана v2.1 в том же окне — минимум по дневным данным: " + "; ".join(measured)
          + f" — против {med:+.1f}% под медианными ударками последних ответов панели.")


section_plan()
