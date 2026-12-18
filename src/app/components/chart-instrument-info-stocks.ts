/**
 * @fileoverview Descriptions for the MOEX equities in the «График» dropdown
 * (monitoring watchlist + liquid heavyweights; see docs/monitoring-watchlist.md).
 * Merged into INSTRUMENT_INFO in `chart-instrument-info.ts`. Pure data — no DOM.
 */

import type { InstrumentInfo } from "./chart-instrument-info";

export const EQUITY_INSTRUMENT_INFO: Record<string, InstrumentInfo> = {
  "SBER.TQBR": {
    title: "Сбербанк (SBER)",
    description:
      "Акции ПАО Сбербанк на основном борде акций MOEX (T+). Источник — MOEX ISS: дневные свечи + живой бар (fast-контур 1 мин). Цена — рубли за акцию.",
  },
  "VTBR.TQBR": {
    title: "ВТБ (VTBR)",
    description:
      "Акции ПАО «ВТБ» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар (1 мин). Крупный госбанк с широкой free-float базой; в индексе МосБиржи вес ограничен числом акций в свободном обращении.",
  },
  "T.TQBR": {
    title: "Т-Технологии (T)",
    description:
      "Акции «Т-Технологии» (Т-Банк, бывший ТКС Холдинг) после re-IPO 2025 (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Лидер по весу в отраслевом индексе MOEXFN.",
  },
  "MOEX.TQBR": {
    title: "МосБиржа (MOEX)",
    description:
      "Акции ПАО «Московская Биржа» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Доходность привязана к оборотам рынка и ставке ЦБ (проценты на гарантийные деньги).",
  },
  "LKOH.TQBR": {
    title: "Лукойл (LKOH)",
    description:
      "Акции ПАО «Лукойл» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Дивидендный heavyweight индекса МосБиржи; по весу — первая бумага сектора MOEXOG.",
  },
  "GAZP.TQBR": {
    title: "Газпром (GAZP)",
    description:
      "Акции ПАО «Газпром» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Цена — рубли за акцию.",
  },
  "TATN.TQBR": {
    title: "Татнефть (TATN)",
    description:
      "Акции ПАО «Татнефть» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Нефтедобыча и переработка в Татарстане; стабильные дивиденды.",
  },
  "ROSN.TQBR": {
    title: "Роснефть (ROSN)",
    description:
      "Акции ПАО «НК Роснефть» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Крупнейшая нефтекомпания РФ; вес в индексе ограничен low free-float.",
  },
  "NVTK.TQBR": {
    title: "Новатэк (NVTK)",
    description:
      "Акции ПАО «НОВАТЭК» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Цена — рубли за акцию.",
  },
  "PLZL.TQBR": {
    title: "Полюс (PLZL)",
    description:
      "Акции ПАО «Полюс» — крупнейший золотодобытчик РФ (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Своеобразный «прокси золота» внутри российского рынка акций.",
  },
  "GMKN.TQBR": {
    title: "Норникель (GMKN)",
    description:
      "Акции ПАО «ГМК Норильский никель» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Мировой №1 по никелю и палладию.",
  },
  "CHMF.TQBR": {
    title: "Северсталь (CHMF)",
    description:
      "Акции ПАО «Северсталь» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Сталелитейный heavyweight с дивидендной историей.",
  },
  "OZON.TQBR": {
    title: "Озон (OZON)",
    description:
      "Акции Ozon (e-commerce, re-IPO 2023; борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Лидер по весу в отраслевом индексе MOEXIT.",
  },
  "YDEX.TQBR": {
    title: "Яндекс (YDEX)",
    description:
      "Акции «Яндекс» после реструктуризации и re-IPO 2024 (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар.",
  },
  "MTSS.TQBR": {
    title: "МТС (MTSS)",
    description:
      "Акции ПАО «МТС» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Телеком; в отраслевой классификации индексов MOEX отнесён к ИТ-сегменту (MOEXIT).",
  },
  "POSI.TQBR": {
    title: "Positive Technologies (POSI)",
    description:
      "Акции «Positive Technologies» — кибербезопасность (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Высокие мультипликаторы роста, дивидендов нет.",
  },
  "LSNGP.TQBR": {
    title: "Ленэнерго-п (LSNGP)",
    description:
      "Привилегированные акции ПАО «Ленэнерго» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. По весу — первая бумага отраслевого индекса MOEXEU.",
  },
  "IRAO.TQBR": {
    title: "Интер РАО (IRAO)",
    description:
      "Акции ПАО «Интер РАО» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Электрогенерация и трейдинг; крупный процент «денежной подушки» на балансе.",
  },
  "HYDR.TQBR": {
    title: "РусГидро (HYDR)",
    description:
      "Акции ПАО «РусГидро» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Гидрогенерация и РСС (Мосэнергосбыт).",
  },
  "FEES.TQBR": {
    title: "Россети (FEES)",
    description:
      "Привилегированные акции ПАО «Россети» (ФСК, Единая национальная электрическая сеть; борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар.",
  },
  "X5.TQBR": {
    title: "ИКС 5 (X5)",
    description:
      "Акции X5 Group (продуктовый ритейл «Пятёрочка»/«Перекрёсток», re-IPO 2025; борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Лидер по весу в MOEXCN.",
  },
  "MDMG.TQBR": {
    title: "МД Медикал Груп (MDMG)",
    description:
      "Акции МКПАО «МД Медикал Груп» — сеть клиник «Мать и дитя» (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Входит в топ-3 потребительского индекса MOEXCN.",
  },
  "LENT.TQBR": {
    title: "Лента (LENT)",
    description:
      "Акции «Лента» — гипермаркеты/супермаркеты (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар.",
  },
  "MGNT.TQBR": {
    title: "Магнит (MGNT)",
    description:
      "Акции ПАО «Магнит» — продуктовый ритейл (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Эмитент корпоративных облигаций; вес в MOEXCN ниже топ-3.",
  },
  "PHOR.TQBR": {
    title: "ФосАгро (PHOR)",
    description:
      "Акции ПАО «ФосАгро» — фосфорные удобрения (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар. Крупнейший вес в отраслевом индексе MOEXCH.",
  },
  "AKRN.TQBR": {
    title: "Акрон (AKRN)",
    description:
      "Акции ПАО «Акрон» — азотные удобрения (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар.",
  },
  "NKNCP.TQBR": {
    title: "НКНХ ап (NKNCP)",
    description:
      "Привилегированные акции ПАО «Нижнекамскнефтехим» — нефтехимия (борд T+ MOEX). Источник — MOEX ISS: дневные свечи + живой бар.",
  },
};
