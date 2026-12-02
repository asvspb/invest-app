import re
import math
import xml.etree.ElementTree as ET
from datetime import datetime
from typing import Dict, List, Tuple, Optional

import numpy as np
import pandas as pd
import requests

# =============================================================================
# 0. КОНФИГУРАЦИЯ И КОНСТАНТЫ СПЕЦИФИКАЦИИ
# =============================================================================
INITIAL_CAPITAL = 500_000.0
FX_COUPON_ANNUAL = 0.05
MM_SPREAD_PP = 0.4
DRIFT_THRESHOLD = 0.05
STOP_DD_THRESHOLD = -0.125
TAX_RATE = 0.13

TARGET_WEIGHTS = {
    "mm": 0.06,
    "ofz": 0.40,
    "corp": 0.15,
    "fx": 0.15,
    "gold": 0.09,
    "eq": 0.15,
}
CLASSES = list(TARGET_WEIGHTS.keys())

WINDOWS = [
    ("2006–2025", "2006-01", "2025-12"),
    ("2011–2025", "2011-01", "2025-12"),
    ("2016–2025", "2016-01", "2025-12"),
    ("2021–2025", "2021-01", "2025-12"),
]

# Приложение 3: ИПЦ (декабрь к декабрю, %).
# 2006-2020 из спецификации; 2021-2025 — официальные данные Росстата (при необходимости скорректируйте 2025).
CPI_ANNUAL = {
    2006: 9.0,  2007: 11.9, 2008: 13.3, 2009: 8.8,  2010: 8.8,
    2011: 6.1,  2012: 6.6,  2013: 6.5,  2014: 11.4, 2015: 12.9,
    2016: 5.4,  2017: 2.5,  2018: 4.3,  2019: 3.0,  2020: 4.9,
    2021: 8.39, 2022: 11.94, 2023: 7.42, 2024: 9.52, 2025: 5.59,
}

# Приложение 2: Ставка Банка России на последний календарный день месяца (% годовых)
CBR_RATE_MONTHLY_RAW = {
    2005: [12.0],  # декабрь 2005
    2006: [12, 12, 12, 12, 12, 11.5, 11.5, 11.5, 11.5, 11, 11, 11],
    2007: [10.5, 10.5, 10.5, 10.5, 10.5, 10, 10, 10, 10, 10, 10, 10],
    2008: [10, 10.25, 10.25, 10.5, 10.5, 10.75, 11, 11, 11, 11, 13, 13],
    2009: [13, 13, 13, 12.5, 12, 11.5, 11, 10.75, 10, 9.5, 9, 8.75],
    2010: [8.75, 8.5, 8.25, 8, 8, 7.75, 7.75, 7.75, 7.75, 7.75, 7.75, 7.75],
    2011: [7.75, 8, 8, 8, 8.25, 8.25, 8.25, 8.25, 8.25, 8.25, 8.25, 8],
    2012: [8, 8, 8, 8, 8, 8, 8, 8, 8.25, 8.25, 8.25, 8.25],
    2013: [8.25, 8.25, 8.25, 8.25, 8.25, 8.25, 8.25, 8.25, 5.5, 5.5, 5.5, 5.5],
    2014: [5.5, 7, 7, 7.5, 7.5, 7.5, 8, 8, 8, 8, 9.5, 17],
    2015: [17, 15, 14, 14, 12.5, 11.5, 11.5, 11, 11, 11, 11, 11],
    2016: [11, 11, 11, 11, 11, 10.5, 10.5, 10.5, 10, 10, 10, 10],
    2017: [10, 10, 9.75, 9.75, 9.25, 9, 9, 9, 8.5, 8.25, 8.25, 7.75],
    2018: [7.75, 7.5, 7.25, 7.25, 7.25, 7.25, 7.25, 7.25, 7.5, 7.5, 7.5, 7.75],
    2019: [7.75, 7.75, 7.75, 7.75, 7.75, 7.5, 7.25, 7.25, 7, 6.5, 6.5, 6.25],
    2020: [6.25, 6, 6, 5.5, 5.5, 4.5, 4.25, 4.25, 4.25, 4.25, 4.25, 4.25],
    2021: [4.25, 4.25, 4.5, 5, 5, 5.5, 6.5, 6.5, 6.75, 7.5, 7.5, 8.5],
    2022: [8.5, 20, 20, 17, 11, 9.5, 8, 8, 7.5, 7.5, 7.5, 7.5],
    2023: [7.5, 7.5, 7.5, 7.5, 7.5, 7.5, 8.5, 12, 13, 15, 15, 16],
    2024: [16, 16, 16, 16, 16, 16, 18, 18, 19, 21, 21, 21],
    2025: [21, 21, 21, 21, 21, 20, 18, 18, 17, 16.5, 16.5, 16],
}

# Приложение 1: Контрольные значения
CONTROL_VALUES = {
    "2005-12": {"RGBITR": 158.13, "RUGBITR3Y": 257.78, "RUGBITR5Y": 257.78, "RUCBTR3Y": 134.42, "RUCBTRAA3YNS": 100.0,  "MCFTR": 1020.91, "CBRUSD": 28.79,   "CBRGOLD": 472.35},
    "2006-12": {"RGBITR": 169.1,  "RUGBITR3Y": 257.78, "RUGBITR5Y": 257.78, "RUCBTR3Y": 145.33, "RUCBTRAA3YNS": 100.0,  "MCFTR": 1733.52, "CBRUSD": 26.3789, "CBRGOLD": 535.47},
    "2008-12": {"RGBITR": 171.42, "RUGBITR3Y": 257.78, "RUGBITR5Y": 257.78, "RUCBTR3Y": 143.4,  "RUCBTRAA3YNS": 100.0,  "MCFTR": 652.08,  "CBRUSD": 29.3804, "CBRGOLD": 821.8},
    "2010-12": {"RGBITR": 257.84, "RUGBITR3Y": 257.78, "RUGBITR5Y": 257.78, "RUCBTR3Y": 192.67, "RUCBTRAA3YNS": 100.0,  "MCFTR": 1847.21, "CBRUSD": 30.3592, "CBRGOLD": 1369.91},
    "2014-12": {"RGBITR": 278.02, "RUGBITR3Y": 303.66, "RUGBITR5Y": 279.23, "RUCBTR3Y": 240.85, "RUCBTRAA3YNS": 100.0,  "MCFTR": 1793.6,  "CBRUSD": 56.6801, "CBRGOLD": 2175.83},
    "2018-12": {"RGBITR": 476.39, "RUGBITR3Y": 450.07, "RUGBITR5Y": 442.84, "RUCBTR3Y": 364.44, "RUCBTRAA3YNS": 100.0,  "MCFTR": 3744.45, "CBRUSD": 69.5218, "CBRGOLD": 2854.88},
    "2020-12": {"RGBITR": 620.45, "RUGBITR3Y": 542.05, "RUGBITR5Y": 562.11, "RUCBTR3Y": 438.95, "RUCBTRAA3YNS": 121.3,  "MCFTR": 5952.77, "CBRUSD": 73.6567, "CBRGOLD": 4437.61},
    "2021-12": {"RGBITR": 589.78, "RUGBITR3Y": 528.73, "RUGBITR5Y": 527.76, "RUCBTR3Y": 444.28, "RUCBTRAA3YNS": 123.18, "MCFTR": 7250.04, "CBRUSD": 73.6514, "CBRGOLD": 4253.66},
    "2022-02": {"RGBITR": 479.03, "RUGBITR3Y": 489.07, "RUGBITR5Y": 449.27, "RUCBTR3Y": 412.77, "RUCBTRAA3YNS": 113.7,  "MCFTR": 4754.32, "CBRUSD": 86.9288, "CBRGOLD": 5501.19},
    "2022-06": {"RGBITR": 607.78, "RUGBITR3Y": 550.6,  "RUGBITR5Y": 549.55, "RUCBTR3Y": 455.22, "RUCBTRAA3YNS": 127.64, "MCFTR": 4256.3,  "CBRUSD": 51.158,  "CBRGOLD": 2991.91},
    "2022-12": {"RGBITR": 611.72, "RUGBITR3Y": 578.58, "RUGBITR5Y": 566.84, "RUCBTR3Y": 483.09, "RUCBTRAA3YNS": 135.03, "MCFTR": 4548.82, "CBRUSD": 71.9778, "CBRGOLD": 4173.2},
    "2024-12": {"RGBITR": 603.39, "RUGBITR3Y": 628.34, "RUGBITR5Y": 563.65, "RUCBTR3Y": 499.69, "RUCBTRAA3YNS": 144.64, "MCFTR": 7112.22, "CBRUSD": 101.68,  "CBRGOLD": 8551.74},
    "2025-12": {"RGBITR": 742.7,  "RUGBITR3Y": 772.31, "RUGBITR5Y": 697.03, "RUCBTR3Y": 499.69, "RUCBTRAA3YNS": 188.17, "MCFTR": 7321.15, "CBRUSD": 77.4466, "CBRGOLD": 11157.0},
}

# =============================================================================
# 1. ЗАГРУЗКА ДАННЫХ (РЕЖИМ B)
# =============================================================================
SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "Mozilla/5.0 (QuantBacktest/1.0)"})


def fetch_moex_index(secid: str, date_from: str = "2005-11-01", date_till: str = "2025-12-31") -> pd.Series:
    rows = []
    start = 0
    while True:
        url = (
            f"http://iss.moex.com/iss/history/engines/stock/markets/index/securities/{secid}.json"
            f"?from={date_from}&till={date_till}&iss.meta=off&history.columns=SECID,TRADEDATE,CLOSE&start={start}"
        )
        r = SESSION.get(url, timeout=30)
        r.raise_for_status()
        payload = r.json()["history"]
        cols = payload["columns"]
        data = payload["data"]
        if not data:
            break
        idx_date = cols.index("TRADEDATE")
        idx_close = cols.index("CLOSE")
        for row in data:
            if row[idx_close] is not None:
                rows.append((pd.Timestamp(row[idx_date]), float(row[idx_close])))
        if len(data) < 100:
            break
        start += 100
    s = pd.Series(dict(rows), name=secid).sort_index()
    return s


def fetch_cbr_usd(date_from: str = "01.11.2005", date_till: str = "29.11.2026") -> pd.Series:
    url = (
        "https://www.cbr.ru/currency_base/dynamics/"
        f"?UniDbQuery.Posted=True&UniDbQuery.so=1&UniDbQuery.mode=1"
        f"&UniDbQuery.VAL_NM_RQ=R01235&UniDbQuery.From={date_from}&UniDbQuery.To={date_till}"
    )
    r = SESSION.get(url, timeout=30)
    r.raise_for_status()
    html = r.text
    if "Доллар США" not in html:
        raise ValueError("ЦБ РФ вернул не Доллар США — проверьте VAL_NM_RQ=R01235")
    pattern = re.compile(r"<td>(\d{2}\.\d{2}\.\d{4})</td>\s*<td>\d+</td>\s*<td>([\d,]+)</td>")
    rows = []
    for dt_str, val_str in pattern.findall(html):
        rows.append((pd.to_datetime(dt_str, format="%d.%m.%Y"), float(val_str.replace(",", "."))))
    return pd.Series(dict(rows), name="CBRUSD").sort_index()


def fetch_cbr_gold(date_from: str = "01.12.2005", date_till: str = "29.11.2026") -> pd.Series:
    url = f"https://www.cbr.ru/scripts/XML_metall.asp?date_req1={date_from}&date_req2={date_till}"
    r = SESSION.get(url, timeout=30)
    r.raise_for_status()
    root = ET.fromstring(r.content)
    rows = []
    for rec in root.findall("Record"):
        if rec.attrib.get("Code") == "1":
            dt = pd.to_datetime(rec.attrib["Date"], format="%d.%m.%Y")
            buy_el = rec.find("Buy")
            if buy_el is not None and buy_el.text:
                rows.append((dt, float(buy_el.text.replace(",", "."))))
    return pd.Series(dict(rows), name="CBRGOLD").sort_index()


def fetch_cbr_key_rate_daily(date_from: str = "17.09.2013", date_till: str = "29.11.2026") -> pd.Series:
    url = (
        "https://www.cbr.ru/hd_base/KeyRate/"
        f"?UniDbQuery.Posted=True&UniDbQuery.From={date_from}&UniDbQuery.To={date_till}"
    )
    r = SESSION.get(url, timeout=30)
    r.raise_for_status()
    pattern = re.compile(r"<td>(\d{2}\.\d{2}\.\d{4})</td>\s*<td>([\d,]+)</td>")
    rows = [(pd.Timestamp("2013-09-13"), 5.5)]
    for dt_str, val_str in pattern.findall(r.text):
        rows.append((pd.to_datetime(dt_str, format="%d.%m.%Y"), float(val_str.replace(",", "."))))
    return pd.Series(dict(rows), name="KEYRATE").sort_index()


def build_monthly_cbr_rate() -> pd.Series:
    data = {}
    for year, vals in CBR_RATE_MONTHLY_RAW.items():
        if year == 2005:
            data["2005-12"] = vals[0]
        else:
            for m_idx, v in enumerate(vals, start=1):
                data[f"{year}-{m_idx:02d}"] = float(v)
    return pd.Series(data, name="CBR_RATE")


# =============================================================================
# 2. СИНХРОНИЗАЦИЯ И МЕСЯЧНЫЕ ДОХОДНОСТИ
# =============================================================================
def align_to_dates(series: pd.Series, target_dates: pd.DatetimeIndex) -> pd.Series:
    """Значение на дату или последнее предыдущее; до начала ряда — первое значение."""
    combined = series.reindex(series.index.union(target_dates)).sort_index().ffill().bfill()
    return combined.reindex(target_dates)


def build_monthly_levels(raw: Dict[str, pd.Series]) -> Tuple[pd.DataFrame, pd.Series]:
    mcftr_dates = raw["MCFTR"].loc["2005-12-01":"2025-12-31"].index
    month_end_dates = mcftr_dates.to_series().groupby(mcftr_dates.to_period("M")).max()
    month_end_dates.index = month_end_dates.index.astype(str)

    df = pd.DataFrame(index=month_end_dates.index)
    for name, s in raw.items():
        aligned = align_to_dates(s, pd.DatetimeIndex(month_end_dates.values))
        df[name] = aligned.values
    return df, month_end_dates


def build_monthly_returns(levels: pd.DataFrame, cbr_rate_m: pd.Series) -> pd.DataFrame:
    months = levels.index[1:]  # 2006-01 .. 2025-12 (240 месяцев)
    rets = pd.DataFrame(index=months, columns=CLASSES, dtype=float)

    r_rgbitr = levels["RGBITR"].pct_change()
    r_3y = levels["RUGBITR3Y"].pct_change()
    r_5y = levels["RUGBITR5Y"].pct_change()
    r_corp3 = levels["RUCBTR3Y"].pct_change()
    r_corpaaa = levels["RUCBTRAA3YNS"].pct_change()
    r_gold = levels["CBRGOLD"].pct_change()
    r_eq = levels["MCFTR"].pct_change()
    u_ratio = levels["CBRUSD"] / levels["CBRUSD"].shift(1)

    for m in months:
        # OFZ
        if m <= "2010-12":
            rets.loc[m, "ofz"] = r_rgbitr.loc[m]
        else:
            rets.loc[m, "ofz"] = 0.5 * r_3y.loc[m] + 0.5 * r_5y.loc[m]
        # CORP
        if m <= "2023-05":
            rets.loc[m, "corp"] = r_corp3.loc[m]
        else:
            rets.loc[m, "corp"] = r_corpaaa.loc[m]
        # GOLD, EQ, FX, MM
        rets.loc[m, "gold"] = r_gold.loc[m]
        rets.loc[m, "eq"] = r_eq.loc[m]
        rets.loc[m, "fx"] = (1.0 + FX_COUPON_ANNUAL / 12.0) * u_ratio.loc[m] - 1.0
        rets.loc[m, "mm"] = (cbr_rate_m.loc[m] - MM_SPREAD_PP) / 1200.0

    return rets


# =============================================================================
# 3. МЕТРИКИ И СИМУЛЯЦИЯ ПОРТФЕЛЯ
# =============================================================================
def calc_metrics(
    nav: pd.Series,
    start_label: str,
    periods_per_year: int = 12,
    cpi_years: Optional[List[int]] = None,
) -> Dict:
    """nav: серия стоимости с начальной точкой (V0=1.0) и всеми шагами окна."""
    rets = nav.pct_change().dropna()
    n = len(rets)
    mult = float(nav.iloc[-1] / nav.iloc[0])
    cagr = mult ** (periods_per_year / n) - 1.0
    vol = float(rets.std(ddof=1) * math.sqrt(periods_per_year))

    # Max drawdown
    peaks = nav.cummax()
    dd = nav / peaks - 1.0
    trough_idx = dd.idxmin()
    max_dd = float(dd.loc[trough_idx])
    peak_val = float(peaks.loc[trough_idx])
    peak_idx = nav.loc[:trough_idx][nav.loc[:trough_idx] == peak_val].index[0]

    after_trough = nav.loc[trough_idx:].iloc[1:]
    rec = after_trough[after_trough >= peak_val]
    recovery_idx = rec.index[0] if len(rec) > 0 else "не восстановился"

    real_cagr = None
    if cpi_years:
        cum_cpi = 1.0
        for y in cpi_years:
            cum_cpi *= 1.0 + CPI_ANNUAL[y] / 100.0
        real_cagr = (mult / cum_cpi) ** (periods_per_year / n) - 1.0

    # Календарные годы (только для месячных данных)
    best_y, worst_y, pos_years = None, None, None
    if periods_per_year == 12:
        dec_points = nav[[i for i in nav.index if i.endswith("-12")]]
        y_rets = dec_points.pct_change().dropna()
        if len(y_rets) > 0:
            best_idx = y_rets.idxmax()
            worst_idx = y_rets.idxmin()
            best_y = (best_idx[:4], float(y_rets.loc[best_idx]))
            worst_y = (worst_idx[:4], float(y_rets.loc[worst_idx]))
            pos_years = int((y_rets > 0).sum())

    return {
        "mult": mult,
        "final_rub": mult * INITIAL_CAPITAL,
        "cagr": cagr,
        "vol": vol,
        "max_dd": max_dd,
        "peak": peak_idx,
        "trough": trough_idx,
        "recovery": recovery_idx,
        "real_cagr": real_cagr,
        "best_year": best_y,
        "worst_year": worst_y,
        "pos_years": pos_years,
    }


def run_portfolio_monthly(
    rets: pd.DataFrame,
    start_m: str,
    end_m: str,
    mode: str = "R2",
    use_stop: bool = False,
    use_tax: bool = False,
) -> Dict:
    sub = rets.loc[start_m:end_m]
    prev_year = int(start_m[:4]) - 1
    start_label = f"{prev_year}-12"

    v = 1.0
    w = TARGET_WEIGHTS.copy()
    nav = {start_label: v}
    weights_hist = []
    rebal_months = []

    peak = v
    prev_dd = 0.0
    stop_remaining = 0
    stop_triggers = []
    dd_le_125 = 0
    dd_le_105 = 0

    tax_base = 1.0
    total_tax = 0.0

    for m, row in sub.iterrows():
        if use_stop and stop_remaining > 0:
            r_port = float(row["mm"])
            v = v * (1.0 + r_port)
            stop_remaining -= 1
            weights_hist.append({c: (1.0 if c == "mm" else 0.0) for c in CLASSES})
            if stop_remaining == 0:
                w = TARGET_WEIGHTS.copy()
                peak = v
                prev_dd = 0.0
            nav[m] = v
            continue

        gross = {c: w[c] * (1.0 + float(row[c])) for c in CLASSES}
        port_gross = sum(gross.values())
        v = v * port_gross
        w = {c: gross[c] / port_gross for c in CLASSES}
        weights_hist.append(w.copy())

        # Стоп-логика
        if v > peak:
            peak = v
        dd = v / peak - 1.0
        if dd <= -0.125:
            dd_le_125 += 1
        if dd <= -0.105:
            dd_le_105 += 1

        if use_stop and dd <= STOP_DD_THRESHOLD and prev_dd <= STOP_DD_THRESHOLD:
            stop_triggers.append(m)
            stop_remaining = 12
            prev_dd = dd
            nav[m] = v
            continue
        prev_dd = dd

        # Ребалансировка
        do_rebal = False
        if mode == "R1" and m.endswith("-12"):
            do_rebal = True
        elif mode == "R2":
            max_drift = max(abs(w[c] - TARGET_WEIGHTS[c]) for c in CLASSES)
            if max_drift > DRIFT_THRESHOLD:
                do_rebal = True

        if do_rebal:
            w = TARGET_WEIGHTS.copy()
            rebal_months.append(m)

        # Налог в конце декабря
        if use_tax and m.endswith("-12"):
            tax = TAX_RATE * max(0.0, v - tax_base)
            total_tax += tax
            v -= tax
            tax_base = v

        nav[m] = v

    nav_s = pd.Series(nav)
    years = list(range(int(start_m[:4]), int(end_m[:4]) + 1))
    metrics = calc_metrics(nav_s, start_label, periods_per_year=12, cpi_years=years)

    return {
        "nav": nav_s,
        "metrics": metrics,
        "rebal_months": rebal_months,
        "avg_weights": pd.DataFrame(weights_hist).mean().to_dict(),
        "stop_triggers": stop_triggers,
        "dd_le_125": dd_le_125,
        "dd_le_105": dd_le_105,
        "total_tax": total_tax,
    }


# =============================================================================
# 4. ДНЕВНОЙ БЛОК (РЕЖИМ B)
# =============================================================================
def run_daily_block(raw: Dict[str, pd.Series], key_rate_daily: pd.Series, cbr_rate_m: pd.Series) -> Dict:
    # Торговые дни MCFTR: последняя дата 2005 + все торговые дни 2006-2025
    mcftr_all = raw["MCFTR"]
    last_2005 = mcftr_all.loc[:"2005-12-31"].index[-1]
    trading_days = mcftr_all.loc[last_2005:"2025-12-31"].index

    aligned = {k: align_to_dates(v, trading_days) for k, v in raw.items()}

    # Дневная ставка ЦБ: до 12.09.2013 из месячной таблицы, далее из KeyRate
    def get_rate(dt: pd.Timestamp) -> float:
        if dt >= pd.Timestamp("2013-09-13"):
            idx = key_rate_daily.index.searchsorted(dt, side="right") - 1
            return float(key_rate_daily.iloc[max(0, idx)])
        ym = f"{dt.year}-{dt.month:02d}"
        return float(cbr_rate_m.get(ym, 12.0))

    def sim_daily(use_stop: bool) -> Dict:
        v = 1.0
        w = TARGET_WEIGHTS.copy()
        nav = {trading_days[0]: v}
        peak = v
        prev_dd = 0.0
        stop_rem = 0
        triggers = []
        dd_days = []

        for i in range(1, len(trading_days)):
            d0, d1 = trading_days[i - 1], trading_days[i]
            dt_days = (d1 - d0).days
            s_day = get_rate(d1)
            r_mm = (s_day - MM_SPREAD_PP) / 100.0 * (dt_days / 365.0)

            if use_stop and stop_rem > 0:
                v *= (1.0 + r_mm)
                stop_rem -= 1
                if stop_rem == 0:
                    w = TARGET_WEIGHTS.copy()
                    peak = v
                    prev_dd = 0.0
                nav[d1] = v
                continue

            # Доходности классов за день
            if d1 <= pd.Timestamp("2010-12-31"):
                r_ofz = aligned["RGBITR"].iloc[i] / aligned["RGBITR"].iloc[i - 1] - 1.0
            else:
                r3 = aligned["RUGBITR3Y"].iloc[i] / aligned["RUGBITR3Y"].iloc[i - 1] - 1.0
                r5 = aligned["RUGBITR5Y"].iloc[i] / aligned["RUGBITR5Y"].iloc[i - 1] - 1.0
                r_ofz = 0.5 * r3 + 0.5 * r5

            if d1 <= pd.Timestamp("2023-05-31"):
                r_corp = aligned["RUCBTR3Y"].iloc[i] / aligned["RUCBTR3Y"].iloc[i - 1] - 1.0
            else:
                r_corp = aligned["RUCBTRAA3YNS"].iloc[i] / aligned["RUCBTRAA3YNS"].iloc[i - 1] - 1.0

            r_gold = aligned["CBRGOLD"].iloc[i] / aligned["CBRGOLD"].iloc[i - 1] - 1.0
            r_eq = aligned["MCFTR"].iloc[i] / aligned["MCFTR"].iloc[i - 1] - 1.0
            r_fx = (1.0 + FX_COUPON_ANNUAL * (dt_days / 365.0)) * (
                aligned["CBRUSD"].iloc[i] / aligned["CBRUSD"].iloc[i - 1]
            ) - 1.0

            day_r = {"mm": r_mm, "ofz": r_ofz, "corp": r_corp, "fx": r_fx, "gold": r_gold, "eq": r_eq}
            gross = {c: w[c] * (1.0 + day_r[c]) for c in CLASSES}
            pg = sum(gross.values())
            v *= pg
            w = {c: gross[c] / pg for c in CLASSES}

            if v > peak:
                peak = v
            dd = v / peak - 1.0
            if dd <= STOP_DD_THRESHOLD:
                dd_days.append(d1.strftime("%Y-%m-%d"))

            if use_stop and dd <= STOP_DD_THRESHOLD and prev_dd <= STOP_DD_THRESHOLD:
                triggers.append(d1.strftime("%Y-%m-%d"))
                stop_rem = 252
                prev_dd = dd
                nav[d1] = v
                continue
            prev_dd = dd

            if max(abs(w[c] - TARGET_WEIGHTS[c]) for c in CLASSES) > DRIFT_THRESHOLD:
                w = TARGET_WEIGHTS.copy()

            nav[d1] = v

        nav_s = pd.Series(nav)
        m = calc_metrics(nav_s, str(trading_days[0].date()), periods_per_year=252)
        return {"metrics": m, "triggers": triggers, "dd_days": dd_days}

    return {"no_stop": sim_daily(False), "with_stop": sim_daily(True)}


# =============================================================================
# 5. ВЫВОД ОТЧЁТА (БЛОКИ 1–8)
# =============================================================================
def fmt_pct(x: Optional[float]) -> str:
    return "—" if x is None else f"{x * 100:.2f}%"


def fmt_mult(x: float) -> str:
    return f"{x:.3f}"


def main():
    print("Загрузка данных (Режим B)...")
    raw = {
        "RGBITR": fetch_moex_index("RGBITR"),
        "RUGBITR3Y": fetch_moex_index("RUGBITR3Y"),
        "RUGBITR5Y": fetch_moex_index("RUGBITR5Y"),
        "RUCBTR3Y": fetch_moex_index("RUCBTR3Y"),
        "RUCBTRAA3YNS": fetch_moex_index("RUCBTRAA3YNS"),
        "MCFTR": fetch_moex_index("MCFTR"),
        "CBRUSD": fetch_cbr_usd(),
        "CBRGOLD": fetch_cbr_gold(),
    }
    cbr_rate_m = build_monthly_cbr_rate()
    key_rate_daily = fetch_cbr_key_rate_daily()

    levels, month_end_dates = build_monthly_levels(raw)
    rets = build_monthly_returns(levels, cbr_rate_m)

    # --- БЛОК 1 ---
    print("\n## Блок 1. Карточка данных (Режим B)")
    print("| Ряд | Первая дата | Последняя дата | Наблюдений |")
    print("|---|---|---|---|")
    for k, s in raw.items():
        print(f"| {k} | {s.index.min().date()} | {s.index.max().date()} | {len(s)} |")

    print("\n### Сверка с Приложением 1 (макс. расхождение по датам)")
    for ym, expected in CONTROL_VALUES.items():
        diffs = []
        for col, exp_val in expected.items():
            got = float(levels.loc[ym, col])
            if abs(got - exp_val) > 0.05:
                diffs.append(f"{col}: {got:.4f} vs {exp_val}")
        status = "OK" if not diffs else "; ".join(diffs)
        print(f"- {ym}: {status}")

    # --- БЛОК 2 ---
    print("\n## Блок 2. Классы, 2006–2025")
    years_20 = list(range(2006, 2026))
    cum_cpi_20 = math.prod(1.0 + CPI_ANNUAL[y] / 100.0 for y in years_20)
    print(f"Накопленный ИПЦ 2006–2025: **{fmt_mult(cum_cpi_20)}** ({(cum_cpi_20 - 1) * 100:.2f}%)\n")

    print("| Класс | Множитель | Итог (₽) | CAGR | Волат. | Макс. просадка (пик→дно, возврат) | Реал. CAGR |")
    print("|---|---|---|---|---|---|---|")
    class_navs = {}
    for c in CLASSES:
        nav_c = pd.Series({"2005-12": 1.0})
        nav_c = pd.concat([nav_c, (1.0 + rets[c]).cumprod()])
        class_navs[c] = nav_c
        m = calc_metrics(nav_c, "2005-12", 12, years_20)
        dd_str = f"{fmt_pct(m['max_dd'])} ({m['peak']}→{m['trough']}, {m['recovery']})"
        print(f"| {c} | {fmt_mult(m['mult'])} | {m['final_rub']:,.0f} | {fmt_pct(m['cagr'])} | {fmt_pct(m['vol'])} | {dd_str} | {fmt_pct(m['real_cagr'])} |")

    check_dates = ["2006-12", "2008-12", "2010-12", "2014-12", "2022-12", "2025-12"]
    print("\n### Цепные индексы классов (2005-12 = 1.000)")
    print("| Дата | " + " | ".join(CLASSES) + " |")
    print("|---|" + "---|" * len(CLASSES))
    for d in check_dates:
        vals = " | ".join(fmt_mult(class_navs[c].loc[d]) for c in CLASSES)
        print(f"| {d} | {vals} |")

    # --- БЛОК 3 ---
    print("\n## Блок 3. Портфель (3 режима × 4 окна)")
    print("| Режим | Окно | Множитель | Итог (₽) | CAGR | Волат. | Макс. просадка | Реал. CAGR | Ребал. |")
    print("|---|---|---|---|---|---|---|---|---|")
    r2_20 = None
    for mode in ["R0", "R1", "R2"]:
        for w_name, s_m, e_m in WINDOWS:
            res = run_portfolio_monthly(rets, s_m, e_m, mode=mode)
            if mode == "R2" and w_name == "2006–2025":
                r2_20 = res
            m = res["metrics"]
            print(
                f"| {mode} | {w_name} | {fmt_mult(m['mult'])} | {m['final_rub']:,.0f} | "
                f"{fmt_pct(m['cagr'])} | {fmt_pct(m['vol'])} | {fmt_pct(m['max_dd'])} | "
                f"{fmt_pct(m['real_cagr'])} | {len(res['rebal_months'])} |"
            )

    # Доп. метрики для R2 2006-2025
    m20 = r2_20["metrics"]
    calmar = m20["cagr"] / abs(m20["max_dd"])
    nav20 = r2_20["nav"]
    roll60 = (nav20 / nav20.shift(60)).dropna() ** (12 / 60) - 1.0
    print(f"\n**R2 2006–2025:** Calmar = **{calmar:.3f}**; 60-мес. CAGR: min={fmt_pct(roll60.min())}, med={fmt_pct(roll60.median())}, max={fmt_pct(roll60.max())}")
    print(f"Месяцы ребалансировок ({len(r2_20['rebal_months'])}): {', '.join(r2_20['rebal_months'])}")
    print("Средние доли классов: " + ", ".join(f"{c}: {v*100:.2f}%" for c, v in r2_20["avg_weights"].items()))

    # --- БЛОК 4 ---
    print("\n## Блок 4. По годам, R2 2006–2025")
    print("| Год | Портфель R2 | " + " | ".join(CLASSES) + " | ИПЦ |")
    print("|---|---|" + "---|" * len(CLASSES) + "---|")
    for y in years_20:
        d0, d1 = f"{y-1}-12", f"{y}-12"
        p_y = nav20.loc[d1] / nav20.loc[d0] - 1.0
        c_ys = " | ".join(fmt_pct(class_navs[c].loc[d1] / class_navs[c].loc[d0] - 1.0) for c in CLASSES)
        print(f"| {y} | {fmt_pct(p_y)} | {c_ys} | {CPI_ANNUAL[y]:.2f}% |")

    # --- БЛОК 5 ---
    print("\n## Блок 5. Стоп-тест (S), R2 2006–2025")
    res_stop = run_portfolio_monthly(rets, "2006-01", "2025-12", mode="R2", use_stop=True)
    ms = res_stop["metrics"]
    diff_pp = (ms["cagr"] - m20["cagr"]) * 100
    print(f"- Срабатывания стопа: {res_stop['stop_triggers'] or 'нет'}")
    print(f"- Без стопа: множитель {fmt_mult(m20['mult'])} ({m20['final_rub']:,.0f} ₽), CAGR {fmt_pct(m20['cagr'])}")
    print(f"- Со стопом: множитель {fmt_mult(ms['mult'])} ({ms['final_rub']:,.0f} ₽), CAGR {fmt_pct(ms['cagr'])} (разница: {diff_pp:+.2f} п.п. годовых)")
    print(f"- Месячных закрытий без стопа: dd <= -12.5%: {r2_20['dd_le_125']}; dd <= -10.5%: {r2_20['dd_le_105']}")

    # --- БЛОК 6 ---
    print("\n## Блок 6. Налог-тест (N), R2 2006–2025")
    res_tax = run_portfolio_monthly(rets, "2006-01", "2025-12", mode="R2", use_tax=True)
    mt = res_tax["metrics"]
    print(f"- Без налога: множитель {fmt_mult(m20['mult'])} ({m20['final_rub']:,.0f} ₽), CAGR {fmt_pct(m20['cagr'])}")
    print(f"- С налогом:  множитель {fmt_mult(mt['mult'])} ({mt['final_rub']:,.0f} ₽), CAGR {fmt_pct(mt['cagr'])} (разница: {(mt['cagr'] - m20['cagr'])*100:+.2f} п.п.)")
    print(f"- Сумма налога на 1 вложенный: {fmt_mult(res_tax['total_tax'])} ({res_tax['total_tax'] * INITIAL_CAPITAL:,.0f} ₽)")

    # --- БЛОК 7 ---
    print("\n## Блок 7. Сравнение 100% в класс vs Портфель R2 (2006–2025)")
    print("| Активы | CAGR | Волатильность | Макс. просадка |")
    print("|---|---|---|---|")
    print(f"| **Портфель R2** | **{fmt_pct(m20['cagr'])}** | **{fmt_pct(m20['vol'])}** | **{fmt_pct(m20['max_dd'])}** |")
    for c in CLASSES:
        mc = calc_metrics(class_navs[c], "2005-12", 12, years_20)
        print(f"| 100% {c} | {fmt_pct(mc['cagr'])} | {fmt_pct(mc['vol'])} | {fmt_pct(mc['max_dd'])} |")

    # --- БЛОК 8 ---
    print("\n## Блок 8. Дневной блок (R2, 2006–2025)")
    daily = run_daily_block(raw, key_rate_daily, cbr_rate_m)
    dn = daily["no_stop"]["metrics"]
    ds = daily["with_stop"]["metrics"]
    dd_days = daily["no_stop"]["dd_days"]
    print(f"- Без стопа: множитель {fmt_mult(dn['mult'])} ({dn['final_rub']:,.0f} ₽), CAGR {fmt_pct(dn['cagr'])}, волат. {fmt_pct(dn['vol'])}, макс. просадка {fmt_pct(dn['max_dd'])} ({dn['peak'].date()}→{dn['trough'].date()}, возврат {dn['recovery']})")
    print(f"- Торговых дней с dd <= -12.5%: {len(dd_days)}" + (f" (первый: {dd_days[0]}, последний: {dd_days[-1]})" if dd_days else ""))
    print(f"- Срабатывания дневного стопа: {daily['with_stop']['triggers'] or 'нет'}")
    print(f"- Со стопом: множитель {fmt_mult(ds['mult'])} ({ds['final_rub']:,.0f} ₽), CAGR {fmt_pct(ds['cagr'])}, макс. просадка {fmt_pct(ds['max_dd'])}")


if __name__ == "__main__":
    main()