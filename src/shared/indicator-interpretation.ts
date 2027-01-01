/**
 * @fileoverview Справочные таблицы интерпретации значений индикаторов «Графика»:
 * RSI 14 (режимные зоны асимметричны — рост 40–80, падение 20–60) и Mansfield RS (%).
 * Чистые данные + lookup-функции, без DOM. Тексты — описание методики, без торговых
 * рекомендаций (regex-замок в тестах).
 */

import { formatKsCycleAnchor, ksCycleDivergenceNote, ksCycleWatchNext, KS_CYCLE_UI_TEXT } from "./ks-cycle-text";
import { KS_CYCLE_STAGE_SPECS, type KsCyclePoint, type KsCycleStageState } from "./ks-cycle-types";

export interface ValueInterpretation {
  /** Границы диапазона: min включительно, max исключительно. */
  min: number;
  max: number;
  /** Подпись диапазона, например «60–80». */
  rangeLabel: string;
  /** Как читать значение, когда активен восходящий режим (для RSI). */
  readingUptrend: string;
  /** Как читать значение в нисходящем режиме. */
  readingDowntrend: string;
}

/** Таблица RSI 14: режимные зоны совпадают с отрисовкой сигналов (рост 40–80, падение 20–60). */
export const RSI_INTERPRETATION: ValueInterpretation[] = [
  {
    min: 80, max: 101, rangeLabel: "80–100",
    readingUptrend: "перегрев: импульс силён, но растяжка от средней велика — откат вероятнее продолжения",
    readingDowntrend: "редкий медвежий ралли: краткий сильный отскок внутри падения",
  },
  {
    min: 60, max: 80, rangeLabel: "60–80",
    readingUptrend: "зона силы восходящего тренда: импульс здоровый, откатами считаются 40–55",
    readingDowntrend: "значения выше 60 в падении — признак смены режима на восходящий",
  },
  {
    min: 40, max: 60, rangeLabel: "40–60",
    readingUptrend: "нейтраль растущего режима: здоровые откаты держатся 40–55",
    readingDowntrend: "нейтраль падающего режима: отскоки обычно гаснут у 55–60",
  },
  {
    min: 20, max: 40, rangeLabel: "20–40",
    readingUptrend: "зона здорового отката в росте (глубже 40 — уже предупреждение)",
    readingDowntrend: "зона слабости нисходящего тренда: продавцы контролируют импульс",
  },
  {
    min: -1, max: 20, rangeLabel: "0–20",
    readingUptrend: "глубокая перепроданность в росте — проверять нарушение SMA 200 и уровня стопа",
    readingDowntrend: "перепроданность с ускорением вниз: отскоки слабые и короткие",
  },
];

/** Таблица Mansfield RS (%): центрирован вокруг 0, режим-независим. */
export const MANSFIELD_INTERPRETATION: ValueInterpretation[] = [
  {
    min: 5, max: 1001, rangeLabel: "> +5",
    readingUptrend: "сильное устойчивое опережение рынка: бумага — лидер фазы",
    readingDowntrend: "бумага тянет рынок вверх: лидер фазы",
  },
  {
    min: 1, max: 5, rangeLabel: "+1…+5",
    readingUptrend: "умеренное опережение рынка",
    readingDowntrend: "слабое опережение рынка на фоне общего спада",
  },
  {
    min: -1, max: 1, rangeLabel: "−1…+1",
    readingUptrend: "движется вровень с рынком: фаза не выражена",
    readingDowntrend: "движется вровень с рынком: фаза не выражена",
  },
  {
    min: -5, max: -1, rangeLabel: "−5…−1",
    readingUptrend: "умеренное отставание от рынка",
    readingDowntrend: "отставание от рынка усиливается",
  },
  {
    min: -1001, max: -5, rangeLabel: "< −5",
    readingUptrend: "глубокое отставание: возможен разворот фазы при пересечении нуля вверх",
    readingDowntrend: "сильное отставание от рынка",
  },
];

/**
 * Таблица Volume (RVOL): значение = объём дня / устойчивая база 20 дней (Lag-1,
 * без искажения спайками). Поля reading* используются как единое толкование
 * (режим рынка для объёма не различается).
 */
export const VOLUME_INTERPRETATION: ValueInterpretation[] = [
  {
    min: 1.8, max: 1001, rangeLabel: "RVOL ≥ 1.8×",
    readingUptrend: "импульсный день: яркий бар — движение подтверждено участием; проверять пробой Donchian/уровня",
    readingDowntrend: "импульсный день продажи: яркий бар — распродажа подтверждена объёмом",
  },
  {
    min: 0.6, max: 1.8, rangeLabel: "0.6–1.8×",
    readingUptrend: "нормальное участие: движение в рамках обычной торговли",
    readingDowntrend: "нормальное участие: движение в рамках обычной торговли",
  },
  {
    min: -1, max: 0.6, rangeLabel: "RVOL ≤ 0.6×",
    readingUptrend: "тонкий объём: движению мало участников — пробои на таком объёме считаются ложными",
    readingDowntrend: "тонкий объём: падение без участия — развороты часты, доверия движению нет",
  },
];

/** Таблица «Ожидание КС (к MA200)»: SYN:KS_EXPECT_1Y − SMA 200, п.п. вокруг нуля; без рекомендаций. */
export const KS_EXPECT_INTERPRETATION: ValueInterpretation[] = [
  {
    min: 1, max: 1001, rangeLabel: "> +1,0",
    readingUptrend: "заметно жёстче 200-дневного тренда — рынок закладывает усиление жёсткости ДКП",
    readingDowntrend: "заметно жёстче 200-дневного тренда — рынок закладывает усиление жёсткости ДКП",
  },
  {
    min: 0.25, max: 1, rangeLabel: "+0,25…+1,0",
    readingUptrend: "умеренно выше MA200 — ожидания по ставке сдвигаются вверх",
    readingDowntrend: "умеренно выше MA200 — ожидания по ставке сдвигаются вверх",
  },
  {
    min: -0.25, max: 0.25, rangeLabel: "−0,25…+0,25",
    readingUptrend: "вблизи 200-дневной средней — устойчивая фаза без явного сдвига ожиданий",
    readingDowntrend: "вблизи 200-дневной средней — устойчивая фаза без явного сдвига ожиданий",
  },
  {
    min: -1, max: -0.25, rangeLabel: "−1,0…−0,25",
    readingUptrend: "умеренно ниже MA200 — ожидания по ставке смягчаются относительно тренда",
    readingDowntrend: "умеренно ниже MA200 — ожидания по ставке смягчаются относительно тренда",
  },
  {
    min: -1001, max: -1, rangeLabel: "< −1,0",
    readingUptrend: "заметно мягче 200-дневного тренда — рынок активно закладывает цикл снижения КС",
    readingDowntrend: "заметно мягче 200-дневного тренда — рынок активно закладывает цикл снижения КС",
  },
];

export function ksExpectInterpretation(value: number): ValueInterpretation | null {
  return pick(KS_EXPECT_INTERPRETATION, value);
}

/** Таблица «Ключевая ставка ЦБ (к MA200)»: KEYRATE − SMA 200, п.п.; строго описательно. */
export const KEY_RATE_INTERPRETATION: ValueInterpretation[] = [
  {
    min: 2, max: 1001, rangeLabel: "> +2,0",
    readingUptrend: "выраженно выше 200-дневной средней: фаза жёсткого повышения ключевой ставки ЦБ",
    readingDowntrend: "выраженно выше 200-дневной средней: фаза жёсткого повышения ключевой ставки ЦБ",
  },
  {
    min: 0.5, max: 2, rangeLabel: "+0,5…+2,0",
    readingUptrend: "умеренно выше MA200: ключевая ставка удерживается выше среднего уровня последних ~10 мес.",
    readingDowntrend: "умеренно выше MA200: ключевая ставка удерживается выше среднего уровня последних ~10 мес.",
  },
  {
    min: -0.5, max: 0.5, rangeLabel: "−0,5…+0,5",
    readingUptrend: "вблизи 200-дневной средней: фаза плато ключевой ставки",
    readingDowntrend: "вблизи 200-дневной средней: фаза плато ключевой ставки",
  },
  {
    min: -2, max: -0.5, rangeLabel: "−2,0…−0,5",
    readingUptrend: "умеренно ниже MA200: ставка опускается ниже среднего уровня цикла",
    readingDowntrend: "умеренно ниже MA200: ставка опускается ниже среднего уровня цикла",
  },
  {
    min: -1001, max: -2, rangeLabel: "< −2,0",
    readingUptrend: "выраженно ниже 200-дневной средней: активная фаза цикла снижения ключевой ставки ЦБ",
    readingDowntrend: "выраженно ниже 200-дневной средней: активная фаза цикла снижения ключевой ставки ЦБ",
  },
];

/** Таблица «Наклон КБД 10Y−2Y (к MA200)»: (RU10Y − RU02Y) − SMA 200, п.п.; строго описательно. */
export const ZCYC_SLOPE_INTERPRETATION: ValueInterpretation[] = [
  {
    min: 1, max: 1001, rangeLabel: "> +1,0",
    readingUptrend: "заметно круче 200-дневного тренда: выраженное укручение кривой ОФЗ (steepening)",
    readingDowntrend: "заметно круче 200-дневного тренда: выраженное укручение кривой ОФЗ (steepening)",
  },
  {
    min: 0.25, max: 1, rangeLabel: "+0,25…+1,0",
    readingUptrend: "умеренно выше MA200: наклон кривой ОФЗ растёт относительно тренда",
    readingDowntrend: "умеренно выше MA200: наклон кривой ОФЗ растёт относительно тренда",
  },
  {
    min: -0.25, max: 0.25, rangeLabel: "−0,25…+0,25",
    readingUptrend: "вблизи 200-дневной средней: устойчивый наклон кривой без явного сдвига",
    readingDowntrend: "вблизи 200-дневной средней: устойчивый наклон кривой без явного сдвига",
  },
  {
    min: -1, max: -0.25, rangeLabel: "−1,0…−0,25",
    readingUptrend: "умеренно ниже MA200: кривая ОФЗ уплощается относительно тренда",
    readingDowntrend: "умеренно ниже MA200: кривая ОФЗ уплощается относительно тренда",
  },
  {
    min: -1001, max: -1, rangeLabel: "< −1,0",
    readingUptrend: "заметно площе или глубже в инверсии относительно тренда: выраженное уплощение (flattening)",
    readingDowntrend: "заметно площе или глубже в инверсии относительно тренда: выраженное уплощение (flattening)",
  },
];

export function keyRateInterpretation(value: number): ValueInterpretation | null {
  return pick(KEY_RATE_INTERPRETATION, value);
}

/** Строка таблицы «Цикл КС»: обе колонки совпадают — индикатор режим-независим. */
const ksCycleRow = (min: number, max: number, rangeLabel: string, text: string): ValueInterpretation =>
  ({ min, max, rangeLabel, readingUptrend: text, readingDowntrend: text });

/**
 * Таблица «Цикл КС (1→2→3)»: композитный скор −100..+100 (знак = направление цикла ДКП,
 * модуль = зрелость каскада 1/3 → 2/3 → 3/3).
 */
export const KS_CYCLE_INTERPRETATION: ValueInterpretation[] = [
  ksCycleRow(60, 101, "+60…+100", "каскад 3/3 согласован к снижению ключевой ставки — зрелая фаза цикла смягчения"),
  ksCycleRow(20, 60, "+20…+60", "частичный каскад к снижению ставки: зрелость 1–2 ступени; подтверждением служит переход RGBI"),
  ksCycleRow(-20, 20, "−20…+20", "нейтральная полоса: направленного сдвига цикла ДКП не наблюдается"),
  ksCycleRow(-60, -20, "−60…−20", "частичный каскад к повышению ставки: зрелость 1–2 ступени; подтверждением служит переход RGBI"),
  ksCycleRow(-101, -60, "−100…−60", "каскад 3/3 согласован к повышению ключевой ставки — зрелая фаза цикла ужесточения"),
];

export function zcycSlopeInterpretation(value: number): ValueInterpretation | null {
  return pick(ZCYC_SLOPE_INTERPRETATION, value);
}

/** Интерпретация точки «Цикла КС»: заголовок, сводка стадий, расхождения, «что смотреть дальше». */
export interface KsCycleInterpretation {
  headline: string;
  stageSummary: string;
  divergenceNotes: string[];
  watchNext: string;
}

/** Сводка по трём стадиям: короткое имя + знак голоса + маркер состояния. */
export function interpretKsCycle(point: KsCyclePoint): KsCycleInterpretation {
  const t = KS_CYCLE_UI_TEXT;
  const mark = (s: KsCycleStageState): string =>
    s.isEarlyBeforeMa200 ? t.stateMarks.earlyBeforeMa200 : s.isTurn ? t.stateMarks.turn
      : s.phase === "holding" ? t.stateMarks.holding : s.decelerating ? t.stateMarks.decelerating : "";
  const stageSummary = KS_CYCLE_STAGE_SPECS.map((spec) => {
    const s = point.stages[spec.key];
    const vote = s.vote === 1 ? t.voteMarks.easing : s.vote === -1 ? t.voteMarks.tightening : t.voteMarks.flat;
    return [t.stageShorts[spec.key], vote, mark(s)].filter(Boolean).join(" ");
  }).join(" · ");
  const divergenceNotes = point.divergences.map(ksCycleDivergenceNote);
  if (point.anchorVeto === true) divergenceNotes.unshift(`${t.anchorLabel}: ${formatKsCycleAnchor(point.ksSpreadPp ?? null)}`);
  return {
    headline: t.phaseHeadline[point.phase],
    stageSummary: `фаза ${t.phaseShort[point.phase]} · сила ${point.strength}% — ${stageSummary}`,
    divergenceNotes,
    watchNext: ksCycleWatchNext(point.phase),
  };
}

/** Значение → строка таблицы (min включительно, max исключительно). */
function pick(rows: ValueInterpretation[], value: number): ValueInterpretation | null {
  if (!Number.isFinite(value)) return null;
  return rows.find((row) => value >= row.min && value < row.max) ?? null;
}

export function rsiInterpretation(value: number): ValueInterpretation | null {
  return pick(RSI_INTERPRETATION, value);
}

export function mansfieldInterpretation(value: number): ValueInterpretation | null {
  return pick(MANSFIELD_INTERPRETATION, value);
}

/** Одна строка текста для тултипа/панели: «34.6 → 20–40: зона слабости…». */
export function formatInterpretation(
  rows: ValueInterpretation[],
  value: number,
  uptrend: boolean,
): string | null {
  const row = pick(rows, value);
  if (row === null) return null;
  return `${row.rangeLabel}: ${uptrend ? row.readingUptrend : row.readingDowntrend}`;
}
