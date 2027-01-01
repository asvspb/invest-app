/**
 * @fileoverview Словарь UI-текстов «Цикла КС (1→2→3)» (AGENTS.md §6.6): подписи фаз,
 * стадий, расхождений, заголовки интерпретации и карточка справки «?». Только данные,
 * без логики; тон — строго описательный (regex-замок в тестах).
 */

import type { KsCycleDivergenceCode, KsCyclePhase } from "./ks-cycle-types";

export const KS_CYCLE_UI_TEXT = {
  /** Строка в поповере «Индикаторы» и заголовок нижней панели. */
  popoverLabel: "Цикл КС (1→2→3)",
  /** Подпись бейджа легенды. */
  badgeTitle: "Композитный цикл ДКП: наклон КБД → ожидания ставки → цены ОФЗ",
  /** Тост при отказе ≥ 2 рядов. */
  unavailableText: "Данные «Цикла КС» временно недоступны: нужно минимум 2 из 3 рядов",
  /** Маркеры состояния точки. */
  marks: {
    warmupMa200: "прогрев MA200",
    live: "live",
    strength: "сила",
  },
  /** Мини-стадии бейджа по порядку каскада. */
  stageShorts: { zcyc: "1 КБД", ksExpect: "2 Ожид. 1Y", rgbi: "3 RGBI" },
  stageTitles: {
    zcyc: "Стадия 1 — наклон КБД 10Y−2Y (SYN:ZCYC_10Y2Y)",
    ksExpect: "Стадия 2 — ожидания ставки (SYN:KS_EXPECT_1Y)",
    rgbi: "Стадия 3 — цены длинных ОФЗ (RGBI)",
  },
  /** Знак голоса стадии и короткие маркеры состояния. */
  voteMarks: { easing: "↑", tightening: "↓", flat: "·" },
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
    easing_confirmed: "Каскад 1→2→3 согласован к снижению ключевой ставки: кривая КБД, ожидания рынка и цены ОФЗ движутся в одну сторону.",
    easing_working: "Две стадии каскада указывают на цикл снижения ставки; стадия 3 (RGBI) ещё не подтверждает.",
    easing_early: "Ранний признак смены цикла к снижению ставки: активный разворот наклона КБД при неподтверждённых стадиях 2–3.",
    tightening_confirmed: "Каскад 1→2→3 согласован к повышению ключевой ставки: все три стадии движутся в сторону ужесточения.",
    tightening_working: "Две стадии каскада указывают на цикл повышения ставки; стадия 3 (RGBI) ещё не подтверждает.",
    tightening_early: "Ранний признак смены цикла к повышению ставки: активный разворот наклона КБД при неподтверждённых стадиях 2–3.",
    divergence: "Стадии каскада противоречат друг другу или нарушают порядок 1→2→3 — фаза цикла не определена.",
    neutral: "Стадии каскада во флэте — направленного сдвига цикла ДКП не наблюдается.",
    insufficient_data: "Доступно меньше двух стадий каскада — оценка фазы невозможна.",
  },
  /** «Что смотреть дальше» по фазе (easing/tightening делят текст). */
  watchNext: {
    confirmed: "сдвиг фазы зададут разворот наклона ведущей стадии или переход стадии 3 против каскада",
    working: "переход стадии 3 на сторону каскада переведёт фазу в подтверждённую",
    early: "подтверждением ранней фазы станет разворот стадии 2 (ожидания 1Y) в ту же сторону",
    divergence: "возврат стадий к согласию — совпадение голосов по порядку 1→2→3",
    neutral: "выход наклона любой стадии за порог значимости начнёт новую фазу",
    insufficient: "возврат недостающих дневных рядов возобновит оценку каскада",
  },
  /** Расшифровки кодов расхождений (чип + :title бейджа). */
  divergenceText: {
    ks_without_zcyc: "Стадия 2 двигает сигнал без подтверждения доступной стадии 1 (кривая КБД).",
    ks_without_rgbi: "Стадия 2 двигает сигнал, но стадия 3 (RGBI) ещё не подтверждает.",
    rgbi_without_ks: "Стадия 3 двигает сигнал без стадии 2 (ожидания 1Y).",
    stage_conflict: "Среди доступных стадий есть одновременно голоса к смягчению и к ужесточению.",
    impulse_fading: "Ведущая стадия (1 или 2) замедляется: импульс теряет силу.",
  },
  /** Фрагменты карточки справки «?» (chart-indicator-guide-text). */
  guide: {
    label: "Цикл КС (1→2→3)",
    summary: "Композитный опережающий индикатор цикла ДКП: наклон КБД 10Y−2Y → ожидания ставки (RU01Y − KEYRATE) → цены длинных ОФЗ (RGBI); скор −100..+100 вокруг нуля.",
    howToRead: "Столбцы выше 0 — каскад ведёт к снижению ставки, ниже 0 — к повышению; насыщенность бара растёт со ступенями 1/3 → 2/3 → 3/3, янтарный чип в легенде — расхождение стадий.",
    pairsWith: "Наклон КБД 10Y−2Y, Ожидание КС (к MA200), Ключевая ставка ЦБ, панель RGBI.",
  },
  /** Фрагменты тултипа мини-стадии. */
  stageHintParts: { slope: "наклон 20д:", level: "к MA200:", obs: "набл." },
} as const;

/** Тип словаря (для строгого маппинга фаз/кодов в интерпретации и бейдже). */
export type KsCycleUiText = typeof KS_CYCLE_UI_TEXT;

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
