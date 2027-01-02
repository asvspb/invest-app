/**
 * @fileoverview Словарь UI-текстов «Цикла КС (1→2→3)» (AGENTS.md §6.6): фазы, стадии,
 * расхождения, якорь RU01Y − КС, форматтеры тултипа. Тон — строго описательный.
 */

import { ksCycleStageSpec, type KsCycleDivergenceCode, type KsCyclePhase, type KsCycleStageKey, type KsCycleStageState } from "./ks-cycle-types";

export const KS_CYCLE_UI_TEXT = {
  /** Строка в поповере «Индикаторы» и заголовок нижней панели. */
  popoverLabel: "Цикл КС (1→2→3)",
  /** Подпись бейджа легенды. */
  badgeTitle: "Композитный цикл ДКП: наклон КБД → доходность ОФЗ 1Y → цены ОФЗ",
  /** Тост при отказе ≥ 2 рядов. */
  unavailableText: "Данные «Цикла КС» временно недоступны: нужно минимум 2 из 3 рядов",
  /** Маркеры состояния точки. */
  marks: {
    warmupMa200: "прогрев MA200",
    live: "внутри дня",
    strength: "сила",
  },
  /** Якорь уровня: чип вето и подпись значения спреда. */
  anchorChip: "вето якоря",
  anchorLabel: "Якорь RU01Y − КС",
  /** Мини-стадии бейджа по порядку каскада. */
  stageShorts: { zcyc: "1 КБД", ksExpect: "2 ОФЗ 1Y", rgbi: "3 RGBI" },
  stageTitles: {
    zcyc: "Стадия 1 — наклон КБД 10Y−2Y (SYN:ZCYC_10Y2Y)",
    ksExpect: "Стадия 2 — доходность ОФЗ 1Y (RU01Y)",
    rgbi: "Стадия 3 — цены длинных ОФЗ (RGBI)",
  },
  /** Знак голоса стадии и короткие маркеры состояния. */
  // После инверсии (цвета + вертикаль): смягчение рисуется вниз и красное → ↓, ужесточение вверх и зелёное → ↑.
  voteMarks: { easing: "↓", tightening: "↑", flat: "·" },
  stateMarks: {
    earlyBeforeMa200: "перелом до MA200",
    turn: "перелом",
    holding: "плато",
    decelerating: "затух.",
  },
  /** Короткие метки фаз (чип бейджа). */
  phaseShort: {
    easing_confirmed: "Смягчение 3/3",
    easing_working: "Смягчение 2/3",
    easing_early: "Смягчение 1/3",
    tightening_confirmed: "Ужесточение 3/3",
    tightening_working: "Ужесточение 2/3",
    tightening_early: "Ужесточение 1/3",
    divergence: "Расхождение",
    neutral: "Нейтрально",
    insufficient_data: "Мало данных",
  },
  /** Заголовок интерпретации по фазе. */
  phaseHeadline: {
    easing_confirmed: "Каскад 1→2→3 согласован к снижению ключевой ставки: кривая КБД, доходность ОФЗ 1Y и цены ОФЗ движутся в одну сторону.",
    easing_working: "Две из трёх стадий каскада голосуют к снижению ставки при отсутствии встречных голосов; оставшаяся стадия (2 или 3) пока нейтральна.",
    easing_early: "Ранний признак смены цикла к снижению ставки: активный разворот наклона КБД при неподтверждённых стадиях 2–3.",
    tightening_confirmed: "Каскад 1→2→3 согласован к повышению ключевой ставки: все три стадии движутся в сторону ужесточения.",
    tightening_working: "Две из трёх стадий каскада голосуют к повышению ставки при отсутствии встречных голосов; оставшаяся стадия (2 или 3) пока нейтральна.",
    tightening_early: "Ранний признак смены цикла к повышению ставки: активный разворот наклона КБД при неподтверждённых стадиях 2–3.",
    divergence: "Стадии каскада противоречат друг другу или нарушают порядок 1→2→3 — фаза цикла не определена.",
    neutral: "Стадии каскада во флэте — направленного сдвига цикла ДКП не наблюдается.",
    insufficient_data: "Доступно меньше двух стадий каскада — оценка фазы невозможна.",
  },
  /** «Что смотреть дальше» по фазе (easing/tightening делят текст). */
  watchNext: {
    confirmed: "сдвиг фазы зададут разворот наклона ведущей стадии или переход стадии 3 против каскада",
    working: "переход нейтральной стадии (2 или 3) на сторону каскада переведёт фазу в подтверждённую",
    early: "подтверждением ранней фазы станет переход стадии 2 (доходность ОФЗ 1Y) в ту же сторону",
    divergence: "возврат стадий к согласию — совпадение голосов по порядку 1→2→3",
    neutral: "выход наклона любой стадии за порог значимости начнёт новую фазу",
    insufficient: "возврат недостающих дневных рядов возобновит оценку каскада",
  },
  /** Расшифровки кодов расхождений (чип + :title бейджа). */
  divergenceText: {
    ks_without_zcyc: "Стадия 2 двигает сигнал без подтверждения доступной стадии 1 (кривая КБД).",
    ks_without_rgbi: "Стадия 2 двигает сигнал, но стадия 3 (RGBI) ещё не подтверждает.",
    rgbi_without_ks: "Стадия 3 двигает сигнал без стадии 2 (доходность ОФЗ 1Y).",
    stage_conflict: "Среди доступных стадий есть одновременно голоса к смягчению и к ужесточению.",
    anchor_veto: "Спред RU01Y − КС превышает ±1,0 п.п. — краткосрочный импульс расходится с заложенной рынком траекторией ставки.",
    impulse_fading: "Ведущая стадия (1 или 2) замедляется: импульс теряет силу.",
  },
  /** Фрагменты карточки справки «?» (chart-indicator-guide-text). */
  guide: {
    label: "Цикл КС (1→2→3)",
    summary: "Композитный опережающий индикатор цикла ДКП: наклон КБД 10Y−2Y → доходность ОФЗ 1Y (RU01Y) → цены длинных ОФЗ (RGBI); якорь уровня RU01Y − КС (±1,0 п.п.); скор −100..+100 вокруг нуля.",
    howToRead: "Красные столбцы — каскад ведёт к снижению ключевой ставки (падение), зелёные — к повышению (рост); насыщенность растёт со ступенями 1/3 → 2/3 → 3/3, янтарный — расхождение стадий или вето якоря.",
    pairsWith: "Наклон КБД 10Y−2Y, Ожидание КС (к MA200), Ключевая ставка ЦБ, панель RGBI.",
  },
  /** Фрагменты тултипа мини-стадии. */
  stageHintParts: { slope: "наклон 20д:", level: "к MA200:", obs: "набл." },
} as const;

/** Тип словаря (для строгого маппинга фаз/кодов в интерпретации и бейдже). */
export type KsCycleUiText = typeof KS_CYCLE_UI_TEXT;

/** Единицы полей тултипа мини-стадии: значение ряда / уровень к MA200 / Δ20д. */
const STAGE_UNITS: Record<KsCycleStageKey, { value: string; level: string; delta: string }> = {
  zcyc: { value: "п.п.", level: "п.п.", delta: "п.п." },
  ksExpect: { value: "%", level: "п.п.", delta: "п.п." },
  rgbi: { value: "п.", level: "%", delta: "%" },
};

/**
 * Тултип мини-стадии с точными единицами и фактическим знаком Δ20д (TD-78 #7):
 * Δ20д = easingSign · slope20 — фактическое изменение ряда за 20 баров.
 */
export function formatKsCycleStageHint(
  key: KsCycleStageKey,
  stage: Pick<KsCycleStageState, "rawValue" | "levelDev" | "slope20">,
): string {
  const units = STAGE_UNITS[key];
  const delta = stage.slope20 === null ? null : ksCycleStageSpec(key).easingSign * stage.slope20;
  const dirMark = stage.slope20 === null || stage.slope20 === 0 ? ""
    : stage.slope20 > 0 ? " (к смягч.)" : " (к ужесточ.)";
  return `значение: ${plainUnit(stage.rawValue, units.value)} · к MA200: ${signedUnit(stage.levelDev, units.level)}`
    + ` · Δ20д: ${signedUnit(delta, units.delta)}${dirMark}`;
}

/** Значения, округляющиеся до «0.00» (|v| < эпсилон двух знаков), печатаются без знака. */
const ZERO_DISPLAY_EPS = 0.005;

/** Знакосогласованное число с единицей: «+1.85 %», «−0.62 п.п.», «—» при null. */
function signedUnit(value: number | null, unit: string): string {
  if (value === null) return "—";
  const v = Math.abs(value) < ZERO_DISPLAY_EPS ? 0 : value;
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toFixed(2)} ${unit}`;
}

/** Число уровня ряда: без «+», с «−» для отрицательных («14.53 %», «—» при null). */
function plainUnit(value: number | null, unit: string): string {
  if (value === null) return "—";
  const v = Math.abs(value) < ZERO_DISPLAY_EPS ? 0 : value;
  return `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)} ${unit}`;
}

/** Значение якоря для бейджа/тултипа: «−1.47 п.п.» или «н/д» (нет fresh KEYRATE/RU01Y). */
export function formatKsCycleAnchor(spreadPp: number | null): string {
  return spreadPp === null ? "н/д" : signedUnit(spreadPp, "п.п.");
}

/** «Что смотреть дальше» по фазе точки. */
export function ksCycleWatchNext(phase: KsCyclePhase): string {
  if (phase === "easing_confirmed" || phase === "tightening_confirmed") return KS_CYCLE_UI_TEXT.watchNext.confirmed;
  if (phase === "easing_working" || phase === "tightening_working") return KS_CYCLE_UI_TEXT.watchNext.working;
  if (phase === "easing_early" || phase === "tightening_early") return KS_CYCLE_UI_TEXT.watchNext.early;
  if (phase === "divergence") return KS_CYCLE_UI_TEXT.watchNext.divergence;
  if (phase === "neutral") return KS_CYCLE_UI_TEXT.watchNext.neutral;
  return KS_CYCLE_UI_TEXT.watchNext.insufficient;
}

/** Расшифровка кода расхождения. */
export function ksCycleDivergenceNote(code: KsCycleDivergenceCode): string {
  return KS_CYCLE_UI_TEXT.divergenceText[code];
}
