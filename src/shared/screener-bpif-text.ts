/**
 * @fileoverview UI copy for BPIF monitoring (single source, AGENTS.md §6.6).
 */

import type { BpifAnomalyKind, BpifBenchmarkId, BpifCategory } from "./screener-bpif-types";

export const BPIF_UI_TEXT = {
  CATEGORY_LABEL: {
    money_market: "ФДМ",
    bonds: "Облигации",
    equities: "Акции",
    gold: "Золото",
    fx: "Валютные",
    mixed: "Прочие",
  } as Record<BpifCategory, string>,
  CATEGORY_ORDER: ["money_market", "bonds", "equities", "gold", "fx", "mixed"] as BpifCategory[],
  BENCHMARK_LABEL: {
    RUSFARIND: "RUSFAR",
    RGBITR: "ОФЗ RGBITR",
    RUCBITR1Y: "Корп. обл. RUCBITR1Y",
    MCFTR: "MCFTR",
    GLDRUB_TOM: "Золото MOEX",
  } as Record<BpifBenchmarkId, string>,
  ANOMALY_LABEL: {
    premium_high: "Премия к iNAV",
    discount_deep: "Дисконт к iNAV",
    spread_wide: "Широкий спред",
    lag_high: "Отставание от бенчмарка",
  } as Record<BpifAnomalyKind, string>,
  ANOMALY_DETAIL: {
    premium: "Цена выше iNAV на",
    discount: "Цена ниже iNAV на",
    spread: "Спред стакана",
    lag: "Отставание от бенчмарка за 1Г:",
  },
  FILTER: {
    ALL: "Все",
    ANOMALIES: "Аномалии",
    BENCHMARK_PREFIX: "Ориентир",
    ON_DATE: "на",
    CATEGORY_ARIA: "Категории фондов",
  },
  TITLE: {
    FX_CONVERTED: "iNAV в валюте фонда, пересчёт по курсу ЦБ",
    VOLUME_MLN: "Оборот, млн ₽",
    CHART: "Открыть на графике",
    GRADE: "Грейд и балл рейтинга (клик — расшифровка)",
    HISTORY: "Показать историю цены и iNAV",
  },
  EMPTY: "Нет фондов в выбранной категории.",
  COLUMN: {
    FUND: "Фонд",
    PRICE: "Цена, ₽",
    INAV: "iNAV, ₽",
    PREMIUM: "Премия",
    SPREAD: "Спред",
    VOLUME: "Оборот",
    M1: "1М",
    M3: "3М",
    Y1: "1Г",
    VS_BENCH: "vs Бенчмарк",
    GRADE: "Грейд",
    CHART: "График",
  },
  KPI: {
    SAMPLE: "БПИФ в выборке",
    WITH_INAV: "с iNAV",
    ANOMALIES: "С аномалиями",
    MEDIAN_PREMIUM: "Медиана премии к iNAV",
    LEADER_1Y: "Лидер 1Г",
    LEADER_SCOPE: "в выбранной категории",
    NO_DATA: "—",
  },
  HINTS: {
    FOOTNOTE:
      "Доходности 1М/3М/1Г — EOD-к-EOD (PREVPRICE к закрытию якорной даты); "
      + "премия/дисконт — живая цена LAST к iNAV MOEX ISS. Для ФДМ в пятницу премия "
      + "+0,10…+0,16 % — нормальный T+1 carry. Источник iNAV: MOEX ISS markets/index.",
  },
  FX_TAG_SUFFIX: "×ЦБ",
  ANNUAL_3M_PREFIX: "~",
  ANNUAL_3M_SUFFIX: " % год.",
  PP: "п.п.",
} as const;
