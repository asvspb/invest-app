/** Общий словарь подписей Книги прогнозов (Этап 4B). */

export const FORECAST_LABELS: Record<string, string> = {
  key_rate: "Ключевая ставка, %",
  dep_top_1y: "Топ-вклады, %",
  usd_rub: "USD/RUB (ЦБ), ₽",
  eur_rub: "EUR/RUB (ЦБ), ₽",
  usd_moex: "USD/RUB биржа, ₽",
  gold: "Золото ЦБ, ₽/г",
  gold_rub: "Золото биржа, ₽/г",
  imoex: "IMOEX, п.",
  rtsi: "РТС, п.",
  rgbi: "RGBI, п.",
  mcftr: "MCFTR, п.",
  rgbitr_1y: "ОФЗ 1 год, п.",
  rgbitr_3y: "ОФЗ 3 года, п.",
  rgbitr_5y: "ОФЗ 5 лет, п.",
  rgbitr_5p: "ОФЗ 5+ лет, п.",
  rgbitr_10y: "ОФЗ 10 лет, п.",
  usd_share_reserves: "Доля USD в резервах, %",
  us_debt: "Госдолг США, $ млрд",
  event: "Событие, вероятность",
  rmli_imoex_tr: "RMLI: Акции (MCFTR / ФДМ)",
  rmli_ofz_tr: "RMLI: Гособлигации (RGBITR / ФДМ)",
  rmli_cny_rub: "RMLI: Юань (CNY/RUB / ФДМ)",
  rmli_xau_rub: "RMLI: Золото (XAU/RUB / ФДМ)",
  rmli_corp_credit: "RMLI: Корпоративный долг к ОФЗ",
  rmli_export_domestic: "RMLI: Экспортёры vs Внутренний спрос",
  xauusd: "Золото XAU/USD, $",
};

export const FORECAST_GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: "Ставки и вклады", ids: ["key_rate", "dep_top_1y"] },
  { title: "Курсы и металлы", ids: ["usd_rub", "eur_rub", "usd_moex", "gold", "gold_rub"] },
  {
    title: "Индексы и ОФЗ",
    ids: ["imoex", "rtsi", "rgbi", "mcftr", "rgbitr_1y", "rgbitr_3y", "rgbitr_5y", "rgbitr_5p", "rgbitr_10y"],
  },
  { title: "Внешнее", ids: ["usd_share_reserves", "us_debt"] },
  { title: "События", ids: ["event"] },
  {
    title: "RMLI (избыточная доходность)",
    ids: ["rmli_imoex_tr", "rmli_ofz_tr", "rmli_cny_rub", "rmli_xau_rub", "rmli_corp_credit", "rmli_export_domestic"],
  },
];

export const DIRECTION_LABELS: Record<string, string> = {
  up: "рост",
  down: "падение",
  flat: "без изменений",
};

export function forecastLabel(metric: string): string {
  return FORECAST_LABELS[metric] ?? metric;
}

/** Этап M5.2: человекочитаемые подписи источников прогнозов. */
export const SOURCE_LABELS: Record<string, string> = {
  market_implied: "Рынок ОФЗ (implied)",
  gli_v1: "GLI v1 (ансамбль золота)",
  wgc: "World Gold Council",
  rmli_v1: "RMLI v1 (макро-модель)",
  cbr_survey: "Опрос ЦБ",
  polymarket: "Polymarket",
  metaculus: "Metaculus",
  manual: "Ручной",
};

export function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}
