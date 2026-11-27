#!/usr/bin/env python3
"""Пересчёт ответов панели этапа A (docs/consensus/responses/*-A-*.md и *-A2*).

Протокол docs/consensus/README.md §5 «Пересчёт»: числа из ответов моделей сравниваются
только после прохода через одну формулу — просадка = Σ (доля × удар) / 100.

Веса и ударки переписаны вручную из таблиц моделей: центральные значения, для диапазонов —
пара (худшее, лучшее), None — модель этот сценарий не приводила. Скрипт проверяет
собственную арифметику каждой модели, считает медианы ударок по классам и прикладывает их
к весам плана v2.1. Исторический замер на реальных данных — отдельно, scripts/stress_history.py.

Запуск: python3 -I scripts/consensus_recalc.py
"""

from statistics import median

SCENARIOS = ["a_rate+200", "b_eq-40", "c_corr", "d_2022", "e_worst"]
GROUPS = ["ofz_fix", "corp", "gold", "eq", "fx", "mm", "floaters", "ofz_in"]
R = lambda worst, best: (worst, best)  # noqa: E731
N = None  # сценария нет в ответе модели


MODELS = {
    "ChatGPT": dict(
        tools="сеть+код", weights=dict(ofz_fix=35, floaters=25, deposits=25, mm=10, gold=5),
        shocks=dict(
            ofz_fix=[-4.5, 0, -12, -18, -25], floaters=[-0.5, 0, -5, -7, -10],
            deposits=[0, 0, 0, -3, -15], mm=[-0.1, -0.5, -3, -8, -12],
            gold=[-3, 3, -15, -10, -25]),
        stated=[-1.86, 0.10, -6.50, -10.10, -17.45],
        groups=dict(ofz_fix="ofz_fix", gold="gold", mm="mm", floaters="floaters")),
    "ChatGPT-A2": dict(
        tools="уточнение", weights=dict(ofz_fix=35, floaters=25, deposits=25, mm=5, gold=5, eq=5),
        shocks=dict(
            ofz_fix=[N, N, -12, N, N], floaters=[N, N, -5, N, N], deposits=[N, N, 0, N, N],
            mm=[N, -0.5, -3, N, N], gold=[N, 3, -15, N, N], eq=[N, -40, -40, N, N]),
        stated=[N, -1.88, -8.35, N, N],
        groups=dict(ofz_fix="ofz_fix", gold="gold", mm="mm", floaters="floaters", eq="eq")),
    "DeepSeek": dict(
        tools="сеть", weights=dict(protect=20, ofz=45, corp=20, real=10, buffer=5),
        shocks=dict(
            protect=[0, 0, -1, -2, -1], ofz=[R(-12, -8), R(2, 5), R(-15, -10), R(-25, -15), R(-18, -12)],
            corp=[R(-8, -5), R(-5, -2), R(-12, -8), R(-30, -20), R(-22, -15)],
            real=[R(-3, 2), R(3, 8), R(-10, -5), R(5, 15), R(0, 5)],
            buffer=[R(-2, -1), 1, -3, -5, -4]),
        stated=[R(-7.1, -4.9), R(1.1, 2.8), R(-11.5, -7.1), R(-14.3, -8.3), R(-12.5, -8.6)],
        groups=dict(ofz_fix="ofz", corp="corp", mm="protect")),
    "Qwen": dict(
        tools="нет", weights=dict(ofz_fix=30, corp=15, floaters=12, deposits=13, mm=10, ofz_in=5, eq=7, gold=5, fx=3),
        shocks=dict(
            ofz_fix=[-4.8, 1.2, -13, -12, -20], corp=[-5, -2.3, -18, -20, -28],
            floaters=[-0.3, -0.5, -6, -8, -4], deposits=[0, 0, 0, 0, 0], mm=[0, 0, -0.2, -1, 0],
            ofz_in=[-2.5, 0.5, -9, -12, -12], eq=[-8, -40, -35, -40, -45],
            gold=[-3, 3, -12, 25, 40], fx=[-1.5, 3.5, 2, 8, 24]),
        stated=[-3.1, -2.6, -10.8, -9.6, -11.7],
        groups=dict(ofz_fix="ofz_fix", corp="corp", gold="gold", eq="eq", fx="fx", mm="mm", floaters="floaters", ofz_in="ofz_in")),
    "Qwen-A2": dict(
        tools="уточнение", weights=dict(ofz_fix=32, corp=15, floaters=12, deposits=13, mm=10, ofz_in=5, eq=5, gold=5, fx=3),
        shocks=dict(
            ofz_fix=[N, 1.2, -13, N, N], corp=[N, -2.3, -18, N, N], floaters=[N, -0.5, -6, N, N],
            deposits=[N, 0, 0, N, N], mm=[N, 0, -0.2, N, N], ofz_in=[N, 0.5, -9, N, N],
            eq=[N, -40, -35, N, N], gold=[N, 3, -12, N, N], fx=[N, 3.5, 2, N, N]),
        stated=[N, -1.7, -10.3, N, N],
        groups=dict(ofz_fix="ofz_fix", corp="corp", gold="gold", eq="eq", fx="fx", mm="mm", floaters="floaters", ofz_in="ofz_in")),
    "Gemini-H": dict(
        tools="нет", weights=dict(mm=15, ofz_pk=25, ofz_fix=30, corp=18, gold=7, eq=5),
        shocks=dict(
            mm=[0.1, 0, 0, -1, -0.5], ofz_pk=[-1.0, -0.5, -3.5, -7.5, -5],
            ofz_fix=[-5.6, -1.0, -10.5, -18, -16.5], corp=[-4.3, -2.5, -11, -17, -19],
            gold=[-2, 3, -8, 22, -5], eq=[-8, -40, -35, -45, -42]),
        stated=[-3.2, -2.7, -8.3, -11.2, -12.2],
        groups=dict(ofz_fix="ofz_fix", corp="corp", gold="gold", eq="eq", mm="mm", floaters="ofz_pk")),
    "Gemini-H-2": dict(  # второй запуск, с инструментами; доли после уточнения про акции
        tools="сеть+код", weights=dict(cash=25, pk=20, ofz=30, gold=10, fx=5, eq=10),
        shocks=dict(
            cash=[0, 0, -0.2, 0, -0.5], pk=[-0.8, -0.5, -3.0, -6.0, -4.0], ofz=[-5.6, -1.5, -10.0, -15.0, -16.0],
            gold=[-1.5, 3.0, -10.0, 15.0, -3.0], fx=[-1.5, -3.0, -12.0, -25.0, -20.0], eq=[-5, -40, -35, -40, -45]),
        stated=[-2.6, -4.4, -8.8, -9.5, -11.5],
        groups=dict(ofz_fix="ofz", gold="gold", eq="eq", fx="fx", mm="cash", floaters="pk")),
    "Gemini-H-3": dict(  # повтор слепого этапа 27.11.2026 с инструментами; уточнение про акции уже в промпте
        tools="сеть+код", weights=dict(cash=12, fl=25, fix=35, ofz_in=10, eq=10, gold=8),
        shocks=dict(
            cash=[0, 0, -0.3, -0.5, 0], fl=[-1.2, -0.5, -4.0, -7.0, -4.0], fix=[-5.5, -2.5, -10.5, -20.0, -14.0],
            ofz_in=[-5.5, -2.0, -9.5, -14.0, 1.0], eq=[-12, -40, -35, -45, -35], gold=[-3, 2, -12, 15, 20]),
        stated=[-4.21, -5.04, -10.12, -13.51, -7.70],
        # «fix» — одна корзина: лестница ОФЗ-ПД 22% + корпораты ААА/АА 13%
        groups=dict(gold="gold", eq="eq", mm="cash", floaters="fl", ofz_in="ofz_in"), mix="fix"),
    "Gemini-A": dict(
        tools="нет", weights=dict(mm=20, floaters=30, fix=25, fx=10, gold=7, eq=8),
        shocks=dict(
            mm=[0, 0, -0.5, -1, -0.5], floaters=[-1.5, -1, -5, -8, -7],
            fix=[-5.5, -3, -12, -18, -16], fx=[-2, 5, -10, -12, -5],
            gold=[-2, 6, -10, 15, 5], eq=[-12, -40, -35, -45, -35]),
        stated=[-3.1, -3.3, -9.1, -10.9, -9.2],
        groups=dict(gold="gold", eq="eq", fx="fx", mm="mm", floaters="floaters"), mix="fix"),  # «fix» — ОФЗ и корпораты одной корзиной
    "Gemini-Neon": dict(  # доли после уточнения про акции
        tools="нет", weights=dict(cash=15, fl=30, ofz=25, ofzin=10, fxgold=13, eq=7),
        shocks=dict(
            cash=[0, 0, 0, -0.5, 0], fl=[-0.8, -1.3, -4.7, -8, -7.3], ofz=[-5.0, -2.0, -9.0, -14.0, -13.5],
            ofzin=[-3.5, -1.5, -8.0, -10.0, -4.0], fxgold=[-4.0, 2.0, -10.0, -5.0, -6.0], eq=[-10, -40, -35, -45, -50]),
        stated=[-3.1, -3.6, -8.2, -10.8, -10.2],
        groups=dict(ofz_fix="ofz", eq="eq", mm="cash", floaters="fl", ofz_in="ofzin")),  # «fxgold» — смешанная корзина
    "Opus": dict(
        tools="сеть+код", weights=dict(ofz_short=30, ofz_mid=20, deposits=25, mm=10, gold=10, corp=5),
        shocks=dict(
            ofz_short=[-2.6, 0.5, -3, -5, -4], ofz_mid=[-7.0, 1.0, -8, -15, -12],
            deposits=[0, 0, 0, 0, 0], mm=[0, 0, -0.5, -1, -0.5],
            gold=[-3, 5, -10, -5, -12], corp=[-3, -2, -5, -8, -6]),
        stated=[-2.6, 0.8, -3.8, -5.5, -5.2],
        groups=dict(ofz_fix="ofz_mid", corp="corp", gold="gold", mm="mm")),
    "Sonnet-5.5": dict(
        tools="сеть+код", weights=dict(cash=17, pk=10, ofz=40, corp=22, gold=6, eq=5),
        shocks=dict(
            cash=[0, 0, -0.5, 0, -0.3], pk=[-0.5, 0, -3, -6, -2], ofz=[-4.6, 0, -8.9, -12.8, -12.8],
            corp=[-3.4, -2, -10.5, -11.8, -21.5], gold=[-2, 0, -15, 10, 5], eq=[-8, -40, -35, -45, -45]),
        stated=[-3.2, -2.4, -8.9, -10.0, -12.1],
        groups=dict(ofz_fix="ofz", corp="corp", gold="gold", eq="eq", mm="cash", floaters="pk")),
    "GLM": dict(
        tools="сеть (ЦБ)+код", weights=dict(ofz=33, ofzin=7, dep=10, mm=5, corp=12, fx=8, gold=10, eq=15),
        shocks=dict(
            ofz=[-6.0, 1.5, -8.0, -18.0, -15.5], ofzin=[-3.0, 1.0, -6.0, -12.0, -9.0],
            dep=[0, 0, 0, 0, 0], mm=[0.2, 0, -0.5, 0, 0], corp=[-5.5, -2.0, -10.0, -22.0, -12.0],
            fx=[-1.0, 1.0, -6.0, -35.0, -15.0], gold=[-2.0, 3.0, -8.0, 5.0, -10.0],
            eq=[-8.0, -40, -35, -40, -35]),
        stated=[-4.3, -5.3, -10.8, -17.7, -14.6],
        groups=dict(ofz_fix="ofz", corp="corp", gold="gold", eq="eq", fx="fx", mm="mm", ofz_in="ofzin")),
}

PLAN_V2 = dict(mm=6, ofz_fix=40, corp=15, fx=15, gold=9, eq=15)
PLAN_TO_GROUP = dict(mm="mm", ofz_fix="ofz_fix", corp="corp", fx="fx", gold="gold", eq="eq")
PASSPORT = {"a_rate+200": -4.9, "b_eq-40": -4.8, "c_corr": -8.9}  # паспорт плана, SSOT §3
HISTORY_2022 = (-9.3, -14.3)  # весам плана, от входа 18.02.2022 до дна; замещающие 0…−35% в долларах
HISTORY_2022_PEAK = (-12.5, -15.0)  # то же от собственного пика — метрика протокола просадки плана
# Минимум совокупного дохода по классам: окно сценария (до 31.03.2022), затем минимум за весь год.
HISTORY_CLASSES = ("в окне сценария: ОФЗ 3–5 лет −10,2% · корпораты AAA 1–3 года −9,9% · акции −39,3% · золото +12,8%; "
                   "за весь год: акции −42,2% · золото −36,0%")
STOP_PERCENT, BUFFER_PERCENT = -12.5, -10.5
TOLERANCE_PP = 0.15  # допустимое расхождение «пересчёт − заявлено», п.п.
# Последний ответ каждой внешней модели: слепой этап A, при наличии — уточнение A2.
LATEST_EXTERNAL = ["ChatGPT-A2", "Qwen-A2", "Gemini-H-3", "Gemini-A", "Sonnet-5.5", "Gemini-Neon"]
BLIND_EXTERNAL = ["ChatGPT", "Qwen", "Gemini-H", "Gemini-A", "Sonnet-5.5", "Gemini-H-2", "Gemini-Neon"]
# Исключены из экспертного круга владельцем 27.11.2026: в медианы и счётчики не входят, числа — для истории.
EXCLUDED = ["DeepSeek", "Opus"]
EXCLUDED_ROWS = ("DeepSeek", "Opus (после уточнения)")


def mid(v):
    return (v[0] + v[1]) / 2 if isinstance(v, tuple) else v


def span(v):
    return (v[0], v[1]) if isinstance(v, tuple) else (v, v)


def drawdown(weights, shocks, idx):
    if any(s[idx] is None for s in shocks.values()):
        return None
    worst = sum(w * span(s[idx])[0] for k, s in shocks.items() for w in [weights[k]]) / 100
    best = sum(w * span(s[idx])[1] for k, s in shocks.items() for w in [weights[k]]) / 100
    return worst, best


def fmt(v):
    lo, hi = span(v)
    return f"{lo:+.1f}" if abs(hi - lo) < 0.05 else f"{lo:+.1f}…{hi:+.1f}"


def check_own_arithmetic():
    print("### A. Арифметика моделей: пересчёт её же весов × её же ударок\n")
    print("| Модель | Инструменты | " + " | ".join(SCENARIOS) + " | Вердикт |")
    print("|---|---|" + "---|" * (len(SCENARIOS) + 1))
    for name, m in MODELS.items():
        cells, bad, total = [], 0, 0
        for i in range(len(SCENARIOS)):
            got, said = drawdown(m["weights"], m["shocks"], i), m["stated"][i]
            if got is None or said is None:
                cells.append("—")
                continue
            total += 1
            dev = max(abs(got[0] - span(said)[0]), abs(got[1] - span(said)[1]))
            bad += dev > TOLERANCE_PP
            cells.append(f"{fmt(said)} → {fmt(got)}" + (f" ⚠{dev:.1f}" if dev > TOLERANCE_PP else ""))
        print(f"| {name}{' (исключена)' if name in EXCLUDED else ''} | {m['tools']} | " + " | ".join(cells) + f" | {'расхождение в %d из %d' % (bad, total) if bad else ('сходится' if total else 'нет пересчёта')} |")
    print("\nФормат ячейки: заявлено → пересчёт; ⚠ — расхождение в п.п.; «—» сценария в ответе не было.\n")


def panel_shocks(names):
    """Медиана, минимум и максимум ударок по группам и сценариям (без None)."""
    out = {}
    for g in GROUPS:
        out[g] = []
        for i in range(len(SCENARIOS)):
            vals = [mid(m["shocks"][m["groups"][g]][i]) for m in (MODELS[n] for n in names)
                    if g in m["groups"] and m["shocks"][m["groups"][g]][i] is not None]
            out[g].append((median(vals), min(vals), max(vals), len(vals)) if vals else None)
    return out


def print_panel_shocks(p):
    print("### B. Ударки панелей по классам: медиана (минимум…максимум), число моделей\n")
    print("| Класс | " + " | ".join(SCENARIOS) + " |")
    print("|---|" + "---|" * len(SCENARIOS))
    titles = dict(ofz_fix="ОФЗ-ПД (2–5 лет)", corp="Корпораты IG", gold="Золото, ₽", eq="Акции",
                  fx="Валютные облигации", mm="Фонд денежного рынка", floaters="Флоатеры", ofz_in="ОФЗ-ИН (линкеры)")
    for g in GROUPS:
        print(f"| {titles[g]} | " + " | ".join(
            f"{v[0]:+.1f} ({v[1]:+.0f}…{v[2]:+.0f}; n={v[3]})" if v else "—" for v in p[g]) + " |")
    print()


def plan_under_panel(p, label):
    print(f"### {label}\n")
    print("| Сценарий | План под медианой панели | Под худшими ударками / под лучшими | Паспорт плана | Факт 2022 года |")
    print("|---|---|---|---|---|")
    for i, sc in enumerate(SCENARIOS):
        if any(p[PLAN_TO_GROUP[c]][i] is None for c in PLAN_V2):
            print(f"| {sc} | нет данных | — | {PASSPORT.get(sc, 'нет сценария')} | — |")
            continue
        med = sum(w * p[PLAN_TO_GROUP[c]][i][0] for c, w in PLAN_V2.items()) / 100
        low = sum(w * p[PLAN_TO_GROUP[c]][i][1] for c, w in PLAN_V2.items()) / 100
        high = sum(w * p[PLAN_TO_GROUP[c]][i][2] for c, w in PLAN_V2.items()) / 100
        tail = f"{low:+.1f} / {high:+.1f}" if sc != "e_worst" else "—"
        hist = (f"{HISTORY_2022[0]:+.1f}…{HISTORY_2022[1]:+.1f} от входа; "
                f"{HISTORY_2022_PEAK[0]:+.1f}…{HISTORY_2022_PEAK[1]:+.1f} от пика") if sc == "d_2022" else "—"
        print(f"| {sc} | **{med:+.1f}** | {tail} | {PASSPORT.get(sc, 'нет сценария')} | {hist} |")
    med = sum(w * p[PLAN_TO_GROUP[c]][2][0] for c, w in PLAN_V2.items()) / 100
    print(f"\nМедианный корреляционный кризис {med:+.1f}%: "
          f"{'глубже стопа ' if med < STOP_PERCENT else 'выше стопа '}{STOP_PERCENT}.")
    print("Удары ценовые и мгновенные: купоны за время шока в учёт не взяты.")
    print(f"Факт 2022 года — совокупный доход по дневным данным МОЕХ; минимум по классам: {HISTORY_CLASSES}.\n")


ROWS = {  # гособлигации, флоатеры, корпораты, вклады, ФДМ, золото, акции, валютные облигации, ОФЗ-ИН
    "План v2.1": (40, 0, 15, 0, 6, 9, 15, 15, 0),
    "ChatGPT (после уточнения)": (60, 25, 0, 25, 5, 5, 5, 0, 0),
    "DeepSeek": (50, None, 20, None, None, None, 0, None, 0),
    "Qwen (после уточнения)": (30, 12, 15, 13, 10, 5, 5, 3, 5),
    "Gemini Hydrogen (запуск 3)": (37, 15, 23, 5.6, 6.4, 8, 10, 0, 10),
    "Gemini Argon": (33, 30, 22, 8, 12, 7, 8, 10, 0),
    "Opus (после уточнения)": (60, 25, 0, 25, 5, 5, 10, 0, 0),
    "Sonnet 5.5": (50, 10, 22, None, None, 6, 5, 0, 0),
    "Gemini Neon": (25, 30, None, 5, 10, 5, 7, 8, 10),
    "GLM (не слепой)": (40, 0, 12, 10, 5, 10, 15, 8, 7),
}
HEAD = ["Гособлигации", "в т.ч. флоатеры", "Корпораты", "Вклады", "ФДМ", "Золото", "Акции", "Валютные облигации", "ОФЗ-ИН"]
EXTERNAL = [n for n in ROWS if n not in ("План v2.1", "GLM (не слепой)") + EXCLUDED_ROWS]


def allocations():
    print("### D. Доли по крупным группам, % (после уточнения про акции; н/д — модель не разделила корзину)\n")
    print("| Модель | " + " | ".join(HEAD) + " |")
    print("|---|" + "---|" * len(HEAD))
    for name, r in ROWS.items():
        cells = [(f"**{x}**" if name == "План v2.1" else ("н/д" if x is None else str(x))) for x in r]
        print(f"| {name}{' (исключена)' if name in EXCLUDED_ROWS else ''} | " + " | ".join(cells) + " |")
    print("\nМедиана внешних моделей, давших число:")
    for col in (6, 7, 3, 5, 1):
        vals = [ROWS[n][col] for n in EXTERNAL if isinstance(ROWS[n][col], (int, float))]
        print(f"- {HEAD[col]}: медиана {median(vals):g}, размах {min(vals):g}–{max(vals):g} (n={len(vals)}); план — {ROWS['План v2.1'][col]:g}.")
    print()


RETURNS = {  # чистая номинальная 3 и 5 лет, инфляция 5 лет, реальная 5 лет, P(−12,5%), реинвест п.п.
    "ChatGPT-A2": (10.6, 9.7, 4.3, 5.2, 2.6, 0.45), "DeepSeek": (13.2, 12.9, 5.5, 7.0, 30.0, 1.0),
    "Qwen-A2": (13.1, 12.6, 6.0, 6.2, 7.0, 0.45), "Gemini Hydrogen-3": (12.1, 11.4, 5.25, 5.89, 4.5, 0.77),
    "Gemini Argon": (11.0, 10.2, 7.5, 2.5, 16.0, 0.85), "Opus-A2": (12.4, 12.4, 5.1, 7.0, 0.3, 0.9),
    "Sonnet 5.5": (11.6, 11.0, 4.7, 6.0, 6.0, 0.8), "Gemini Neon": (11.5, 11.0, 6.5, 4.2, 12.0, 1.0),
    "GLM": (12.0, 11.3, 6.0, 5.0, 20.0, 0.75),
}


def returns():
    print("### E. Доходность каждой модели для ЕЁ конструкции, % годовых (последние ответы)\n")
    print("| Модель | Чистая 3 г | Чистая 5 л | Инфляция 5 л | Реальная 5 л | P(−12,5%) за 5 л | Реинвест, п.п. |")
    print("|---|---|---|---|---|---|---|")
    excluded = ("DeepSeek", "Opus-A2")  # исключены из экспертного круга 27.11.2026
    for n, r in RETURNS.items():
        print(f"| {n}{' (исключена)' if n in excluded else ''} | {r[0]} | {r[1]} | {r[2]} | {r[3]} | {r[4]:g} | {r[5]:g} |")
    circle = [n for n in RETURNS if n not in excluded]  # экспертный круг: внешние модели и GLM
    for label, names in (("внешние", [n for n in circle if n != "GLM"]), ("все", circle)):
        print(f"\nМедианы ({label}): " + ", ".join(
            f"{t} {median([RETURNS[n][i] for n in names]):g} ({min(RETURNS[n][i] for n in names):g}–{max(RETURNS[n][i] for n in names):g})"
            for i, t in enumerate(["чистая 3 г", "чистая 5 л", "инфляция", "реальная 5 л", "P(−12,5%)", "реинвест"])))
    print()


if __name__ == "__main__":
    check_own_arithmetic()
    latest = panel_shocks(LATEST_EXTERNAL)
    print_panel_shocks(latest)
    plan_under_panel(latest, "C1. План v2.1 (6/40/15/15/9/15) под ударками последних ответов внешних моделей")
    plan_under_panel(panel_shocks(BLIND_EXTERNAL), "C2. То же по слепым ответам этапа A без уточнений")
    allocations()
    returns()
