/**
 * @fileoverview Declarative SSOT specs for synthetic macro ratios & spreads
 * (docs/plan-synthetic-ratios.md §1A.2). Kept separate from math so both
 * modules stay well under the 300-line limit.
 */

import type { ChartUnit } from "./candles-aggregate";

export type SyntheticOp = "ratio" | "product" | "spread" | "imoex_gold_g" | "basket_ratio";

/** Экономическая зона уровня спреда (п.п.); без lt/lte — завершающая зона («всё выше»). */
export interface SyntheticLevelZone {
  lt?: number;
  lte?: number;
  label: string;
}

export interface SyntheticSpec {
  ticker: string;
  label: string;
  shortLabel: string;
  formulaText: string;
  legs: readonly string[];
  /** Ноги с as-of join по календарю ЦБ РФ (курс на следующий будний день). Остальные — строгий exact join. */
  asOfLegs?: readonly string[];
  op: SyntheticOp;
  /** Множитель результата (только op "ratio"); по умолчанию 1. SYN:CU_XAU = 1000. */
  scale?: number;
  /** Число ног числителя (только op "basket_ratio"); остальные ноги — знаменатель. */
  numeratorCount?: number;
  unit: ChartUnit;
  unitHint: string;
  precision: 2 | 3;
  allowsNegative: boolean;
  description: string;
  regimeNotes: { low: string; normal: string; high: string };
  /** Декларативные пороги уровня в п.п.; для 4 базовых тикеров не задаётся (levelLabel остаётся undefined). */
  levelZones?: readonly SyntheticLevelZone[];
}

// Пороги levelZones SYN:KS_EXPECT_1Y (п.п.): < −0.5 — ожидание снижения КС, ≤ +0.8 — пауза.
export const KS_EXPECT_CUT_LT = -0.5;
export const KS_EXPECT_PAUSE_LTE = 0.8;
// Пороги levelZones SYN:LIQ_SPREAD (п.п.): < −0.10 — профицит ликвидности, ≤ +0.15 — баланс.
export const LIQ_SURPLUS_LT = -0.1;
export const LIQ_NEUTRAL_LTE = 0.15;

export const SYNTHETIC_SPECS: readonly SyntheticSpec[] = [
  {
    ticker: "SYN:XAU_BRENT",
    label: "Gold / Oil (XAU / Brent)",
    shortLabel: "XAU / Brent",
    formulaText: "xauusd / cb.f",
    legs: ["xauusd", "cb.f"],
    op: "ratio",
    unit: "",
    unitHint: "барр./унц.",
    precision: 2,
    allowsNegative: false,
    description:
      "Сколько баррелей нефти Brent стоит одна тройская унция золота. Отражает баланс между спросом на защитный актив и сырьевым циклом.",
    regimeNotes: {
      low: "Нефть дорога относительно золота: инфляционный перегрев или энергошок.",
      normal: "Отношение золота к нефти в пределах исторического диапазона.",
      high: "Золото дорого относительно нефти: защитный режим или ожидания замедления спроса.",
    },
  },
  {
    ticker: "SYN:BRENT_RUB",
    label: "Brent в рублях (Brent × USD/RUB ЦБ)",
    shortLabel: "Brent в ₽",
    formulaText: "cb.f × USDRUB.CBR",
    legs: ["cb.f", "USDRUB.CBR"],
    asOfLegs: ["USDRUB.CBR"],
    op: "product",
    unit: "",
    unitHint: "₽/барр.",
    precision: 2,
    allowsNegative: false,
    description:
      "Стоимость барреля Brent в рублях по официальному курсу ЦБ РФ. Базовый ориентир рублёвой выручки нефтегазового сектора и бюджета.",
    regimeNotes: {
      low: "Низкая рублёвая цена нефти: давление на экспортные и бюджетные доходы.",
      normal: "Рублёвая цена барреля в пределах исторического диапазона.",
      high: "Высокая рублёвая цена нефти: повышенный запас прочности экспортного контура.",
    },
  },
  {
    ticker: "SYN:IMOEX_GOLD",
    label: "IMOEX в золоте (г Au)",
    shortLabel: "IMOEX в г Au",
    formulaText: "IMOEX / ((xauusd × USDRUB.CBR) / 31.1035)",
    legs: ["IMOEX", "xauusd", "USDRUB.CBR"],
    asOfLegs: ["USDRUB.CBR"],
    op: "imoex_gold_g",
    unit: "г",
    unitHint: "г Au",
    precision: 3,
    allowsNegative: false,
    description:
      "Индекс МосБиржи, пересчитанный в граммы золота через курс ЦБ РФ. Очищает динамику акций от инфляции и ослабления рубля.",
    regimeNotes: {
      low: "Акции РФ дёшевы в граммах золота относительно 5-летнего диапазона.",
      normal: "Оценка индекса в золоте в пределах исторического диапазона.",
      high: "Акции РФ дороги в граммах золота относительно 5-летнего диапазона.",
    },
  },
  {
    ticker: "SYN:ZCYC_10Y2Y",
    label: "Наклон КБД (10Y − 2Y)",
    shortLabel: "КБД 10Y−2Y",
    formulaText: "RU10Y − RU02Y",
    legs: ["RU10Y", "RU02Y"],
    op: "spread",
    unit: "п.п.",
    unitHint: "п.п.",
    precision: 2,
    allowsNegative: true,
    description:
      "Разница между доходностью 10-летних и 2-летних ОФЗ по кривой бескупонной доходности ЦБ РФ. Показывает жёсткость ДКП.",
    regimeNotes: {
      low: "Глубокая инверсия кривой: жёсткие денежные условия на коротком конце.",
      normal: "Наклон кривой ОФЗ в пределах исторического диапазона.",
      high: "Крутая положительная кривая: премия за длинный срок выше средней.",
    },
  },
  {
    ticker: "SYN:KS_EXPECT_1Y",
    label: "Ожидание рынка по КС (1Y ОФЗ − КС)",
    shortLabel: "Ожидание КС (1Y)",
    formulaText: "RU01Y − KEYRATE",
    legs: ["RU01Y", "KEYRATE"],
    op: "spread",
    unit: "п.п.",
    unitHint: "п.п.",
    precision: 2,
    allowsNegative: true,
    description:
      "Разница между доходностью 1-летних ОФЗ (КБД ЦБ) и ключевой ставкой ЦБ РФ; отражает закладываемую долговым рынком траекторию КС на горизонте 6–12 месяцев с учётом небольшой срочной премии.",
    regimeNotes: {
      low: "1Y ОФЗ заметно ниже КС: рынок закладывает цикл снижения ставки ЦБ.",
      normal: "Спред 1Y ОФЗ к КС в пределах исторического диапазона (режим паузы/плато).",
      high: "1Y ОФЗ существенно выше КС: рынок закладывает риск ужесточения ДКП.",
    },
    levelZones: [
      { lt: KS_EXPECT_CUT_LT, label: "Ожидание снижения КС" },
      { lte: KS_EXPECT_PAUSE_LTE, label: "Ожидание паузы КС" },
      { label: "Риск повышения КС" },
    ],
  },
  {
    ticker: "SYN:LIQ_SPREAD",
    label: "Спред ликвидности (RUSFAR − КС)",
    shortLabel: "Ликвидность (RUSFAR−КС)",
    formulaText: "RUSFAR − KEYRATE",
    legs: ["RUSFAR", "KEYRATE"],
    op: "spread",
    unit: "п.п.",
    unitHint: "п.п.",
    precision: 2,
    allowsNegative: true,
    description:
      "Разница между ставкой обеспеченных overnight-денег на МосБирже (RUSFAR) и ключевой ставкой ЦБ РФ; показывает баланс свободной рублёвой ликвидности в банковской системе и трансмиссию решений ЦБ.",
    regimeNotes: {
      low: "RUSFAR заметно ниже КС: выраженный профицит рублёвой ликвидности на межбанке.",
      normal: "Спред RUSFAR к КС в пределах исторического диапазона.",
      high: "RUSFAR выше КС: сжатие рублёвой ликвидности или ожидание повышения ставки.",
    },
    levelZones: [
      { lt: LIQ_SURPLUS_LT, label: "Профицит ликвидности" },
      { lte: LIQ_NEUTRAL_LTE, label: "Баланс ликвидности" },
      { label: "Дефицит ликвидности" },
    ],
  },
  {
    ticker: "SYN:CU_XAU",
    label: "Медь / Золото (×1000)",
    shortLabel: "Медь / Золото (×1000)",
    formulaText: "hg.f / xauusd × 1000",
    legs: ["hg.f", "xauusd"],
    op: "ratio",
    scale: 1000,
    unit: "",
    unitHint: "×1000 ($/lb / $/oz)",
    precision: 2,
    allowsNegative: false,
    description:
      "Отношение фьючерсной цены меди к цене золота, умноженное на 1000 для читаемой шкалы (~1.0–4.0). Индустриальный спрос против защитного: рост — оживление мировой промышленности, снижение — уход в защитные активы.",
    regimeNotes: {
      low: "Медь дешева относительно золота: риск-офф или ожидания замедления промышленного цикла.",
      normal: "Отношение меди к золоту в пределах исторического диапазона.",
      high: "Медь дорога относительно золота: индустриальный цикл перегрет или дефицит предложения.",
    },
  },
  {
    ticker: "SYN:XAU_XAG",
    label: "Золото / Серебро",
    shortLabel: "Золото / Серебро",
    formulaText: "xauusd / xagusd",
    legs: ["xauusd", "xagusd"],
    op: "ratio",
    unit: "",
    unitHint: "унц. Ag / унц. Au",
    precision: 2,
    allowsNegative: false,
    description:
      "Классическое соотношение золото/серебро: сколько унций серебра стоит одна унция золота. Исторически — 15–50; высокая планка говорит о слабом индустриальном спросе на серебро или сильном защитном спросе на золото.",
    regimeNotes: {
      low: "Серебро дорого относительно золота: индустриальный и монетарный спрос на серебро повышен.",
      normal: "Золото/серебро в пределах исторического диапазона.",
      high: "Серебро дешево относительно золота: выраженный защитный режим или избыток предложения серебра.",
    },
  },
  {
    ticker: "SYN:EQ_BOND_TR",
    label: "Акции TR / ОФЗ TR",
    shortLabel: "Акции TR / ОФЗ TR",
    formulaText: "MCFTR / RUGBITR3Y",
    legs: ["MCFTR", "RUGBITR3Y"],
    op: "ratio",
    unit: "",
    unitHint: "MCFTR / RUGBITR3Y",
    precision: 2,
    allowsNegative: false,
    description:
      "Отношение индекса акций РФ с реинвестом дивидендов (MCFTR) к индексу ОФЗ полной доходности 1–3 года (RUGBITR3Y). Перекос между доходностью рискованных акций и денежно-облигационной альтернативой на рублёвом рынке.",
    regimeNotes: {
      low: "Акции дешевы против коротких ОФЗ: высокая премия за риск или жёсткая ДКП.",
      normal: "Баланс акций и коротких ОФЗ в пределах исторического диапазона.",
      high: "Акции дороги против коротких ОФЗ: сжатая премия за риск рынка акций.",
    },
  },
  {
    ticker: "SYN:EXPORT_DOMESTIC",
    label: "Экспорт / Внутренний контур (геом. ×100)",
    shortLabel: "Экспорт / Внутр.",
    formulaText: "√(MOEXOG·MOEXMM) / ∛(MOEXFN·MOEXEU·MOEXCN) × 100",
    legs: ["MOEXOG", "MOEXMM", "MOEXFN", "MOEXEU", "MOEXCN"],
    op: "basket_ratio",
    numeratorCount: 2,
    scale: 100,
    unit: "",
    unitHint: "индекс (геом. ×100)",
    precision: 2,
    allowsNegative: false,
    description:
      "Отношение геометрических средних секторных индексов экспортёров (нефтегаз, металлы) к внутреннему контуру (финансы, электроэнергетика, потребсектор), ×100. Показывает перекос сырьевого экспорта и внутреннего спроса: геометрическое среднее даёт ногам равный лог-вес и не зависит от даты старта расчёта.",
    regimeNotes: {
      low: "Экспортный контур дешев относительно внутреннего: давление на сырьевую выручку или переоценка внутреннего спроса.",
      normal: "Баланс экспортного и внутреннего контуров в пределах исторического диапазона.",
      high: "Экспортный контур дорог относительно внутреннего: сырьевой цикл доминирует над внутренним спросом.",
    },
  },
];
