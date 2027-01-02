/**
 * @fileoverview Словарь текстов человеческого переводчика «Цикла КС» + форматтеры чисел
 * и классификация расхождений D1–D4. Вынесен из ks-cycle-human.ts (бюджет строк, ревью P1/P2).
 */

import type { KsCyclePoint, KsCycleStageKey } from "./ks-cycle-types";

/** Диагноз расхождения: D1 вето якоря, D2 вето RGBI, D3 раскол, D4 вне очереди. */
export type DivergenceKind = "D1" | "D2" | "D3" | "D4";
/** Слово направления по ставке ЦБ (без стрелок). */
export type DirWord = "снижению" | "повышению";

export const STAGE_HUMAN_UNITS: Record<KsCycleStageKey, { value: string; delta: string }> = {
  zcyc: { value: "п.п.", delta: "п.п." },
  ksExpect: { value: "%", delta: "п.п." },
  rgbi: { value: "п.", delta: "%" },
};

/** Защита от «−0.00»: |v| < 0.005 печатается как 0. */
export const ZERO_DISPLAY_EPS = 0.005;

/** Типографский минус (U+2212) — единообразно с ks-cycle-text.ts. */
const MINUS = "−";

export const DIR_WORD: Record<"easing" | "tightening", DirWord> = { easing: "снижению", tightening: "повышению" };

/** Формат «+X.XX ед.» с защитой от −0.00. */
export function fmtSigned(value: number, unit: string): string {
  const safe = Math.abs(value) < ZERO_DISPLAY_EPS ? 0 : value;
  const sign = safe > 0 ? "+" : safe < 0 ? MINUS : "";
  return `${sign}${Math.abs(safe).toFixed(2)} ${unit}`;
}

/** Формат «X.XX ед.» со знаком только у отрицательных. */
export function fmtPlain(value: number, unit: string): string {
  const safe = Math.abs(value) < ZERO_DISPLAY_EPS ? 0 : value;
  return `${safe < 0 ? MINUS : ""}${Math.abs(safe).toFixed(2)} ${unit}`;
}

/** Точка в конце предложения: не дублируется, если строка уже кончается на «.» (ревью P1-1). */
export function ensurePeriod(text: string): string {
  return text.endsWith(".") ? text : `${text}.`;
}

/** Классификация фазы divergence по фактическим голосам стадий (приоритет D1 → D2 → D3 → D4). */
export function classifyDivergence(point: KsCyclePoint): DivergenceKind {
  const v1 = point.stages.zcyc.vote;
  const v2 = point.stages.ksExpect.vote;
  const v3 = point.stages.rgbi.vote;
  if (point.anchorVeto === true) return "D1";
  if (v1 !== 0 && v1 === v2 && v3 === -v1) return "D2";
  if (point.divergences.includes("stage_conflict")) return "D3";
  return v1 === 0 ? "D4" : "D3";
}

export const KS_CYCLE_HUMAN_TEXT = {
  popoverTitle: (date: string) => `Расшифровка «Цикла КС» на ${date}`,
  verdictConfirmed: (dir: DirWord, strength: number) =>
    `Подтверждённый сигнал к ${dir} ключевой ставки ЦБ на горизонте 1–3 мес.: согласованы все 3 рыночных контура. Выраженность ${strength} из 100 отражает силу согласия трендов, а не вероятность шага на ближайшем заседании.`,
  verdictWorking: (dir: DirWord, strength: number) =>
    `Рабочий сигнал (2 из 3 контуров) к ${dir} ключевой ставки ЦБ на горизонте 1–3 мес. без встречных голосов (выраженность ${strength} из 100 — сила трендов, не вероятность).`,
  verdictEarly: (dir: DirWord, strength: number) =>
    `Ранний предварительный сигнал (1 из 3) к будущему ${dir} ключевой ставки ЦБ: развернулся только старший фильтр кривой ОФЗ (выраженность ${strength} из 100).`,
  verdictD1: (blockedDir: DirWord, regime: "мягкого" | "жёсткого") =>
    `Сигнал к ${blockedDir} ключевой ставки ЦБ заблокирован якорем уровня: на рынке идёт коррекция ожиданий внутри ${regime} режима, а не разворот курса ЦБ.`,
  verdictD2: (dir: DirWord) =>
    `Рабочего сигнала по ставке ЦБ нет (вето длинных ОФЗ): кривая и годовые ожидания указывают к ${dir} ставки, но реальные деньги в индексе RGBI активно движутся против.`,
  verdictD3: (easingParties: string, tighteningParties: string) =>
    `Рабочего сигнала по ставке ЦБ нет: контуры долгового рынка расколоты — за снижение КС — ${easingParties}; за повышение КС — ${tighteningParties}.`,
  verdictD4: "Подтверждённого сигнала по ставке ЦБ нет: локальное движение в годовых или длинных ОФЗ идёт без разворота старшего фильтра кривой 10Y−2Y.",
  verdictNeutral: "Направленного сигнала по ставке ЦБ нет: все три контура долгового рынка находятся в боковике.",
  verdictNeutralPartial:
    "Направленного сигнала по ставке ЦБ нет: доступные контуры долгового рынка находятся в боковике.",
  verdictNoData: "Оценка цикла невозможна: на эту дату доступно меньше двух рыночных рядов из трёх.",
  noVotes: "нет голосов",
  anchor: (ru01y: string, keyRate: string, spread: string, zone: string) =>
    `Годовые ОФЗ торгуются под ${ru01y} при ключевой ставке ЦБ ${keyRate} (разница ${spread}) — ${zone}`,
  anchorNoData: "Свежие данные для сравнения доходности ОФЗ 1Y с ключевой ставкой ЦБ на эту дату отсутствуют.",
  anchorZones: {
    deepEasing: "рынок уверенно закладывает цикл снижения ставки (глубже порога вето −1.00 п.п.).",
    mildEasing: "в котировки умеренно заложено будущее снижение ставки.",
    pause: "рынок закладывает паузу (сохранение текущей ставки ЦБ).",
    mildTightening: "рынок закладывает повышенный риск роста ставки.",
    deepTightening: "рынок уверенно закладывает цикл повышения ставки (выше порога вето +1.00 п.п.).",
  },
  stance: { easing: "за снижение КС", tightening: "за повышение КС", neutral: "нейтрально", nodata: "нет свежих данных" },
  stageTitles: {
    zcyc: (value: string) => `1. Форма кривой ОФЗ (10Y − 2Y = ${value})`,
    ksExpect: (value: string) => `2. Доходность ОФЗ 1Y (RU01Y = ${value})`,
    rgbi: (value: string) => `3. Цены длинных ОФЗ (RGBI = ${value})`,
  },
  movement: {
    zcycUp: (d: string) => `спред 10Y−2Y вырос на ${d} за 20 дн. (кривая укручается)`,
    zcycDown: (d: string) => `спред 10Y−2Y сжался на ${d} за 20 дн. (кривая уплощается или в инверсии)`,
    ksDown: (d: string) => `доходность 1Y ОФЗ снизилась на ${d} за 20 дн.`,
    ksUp: (d: string) => `доходность 1Y ОФЗ выросла на ${d} за 20 дн.`,
    rgbiUp: (d: string) => `цены длинных ОФЗ выросли на ${d} за 20 дн. (идёт спрос)`,
    rgbiDown: (d: string) => `цены длинных ОФЗ снизились на ${d} за 20 дн. (идёт отток денег)`,
    flat: "за 20 дн. без изменений",
  },
  ma: {
    above: (d: string) => `выше годовой средней на ${d}`,
    below: (d: string) => `ниже годовой средней на ${d}`,
    near: "около годовой средней",
    warmup: "годовая средняя MA200 на прогреве",
  },
  special: {
    hysteresisReversed:
      "прежний тренд ещё удерживается фильтром, хотя за 20 дн. ряд уже двигается в обратную сторону — для смены голоса нужно подтверждение 3 торговых дня подряд",
    hysteresisFlat:
      "прежний тренд ещё удерживается фильтром, хотя за 20 дн. движение остановилось — для смены голоса нужно подтверждение 3 торговых дня подряд",
    holding: "20-дневный разгон завершился, но ряд удерживает завоёванную сторону за MA200 (фаза плато)",
    earlyTurn: "ранний перелом: ряд ещё по старую сторону MA200, но 20-дневный тренд уже развернулся",
    decel: "скорость движения за последние 10 дн. заметно снижается (импульс затухает)",
    stale: (lag: number) => `наблюдение ряда отстаёт от даты на ${lag} дн. — свежих данных нет (порог 14 кал. дн.)`,
    warmup: "ряд накопил меньше 25 баров — наклон считается на прогреве",
  },
  triggerWorking: (names: string) => `Фаза станет подтверждённой, если присоединится: ${names}.`,
  triggerD1Neg: (cur: string) => `Блокировка снимется, если спред RU01Y − КС сожмётся к −1.00 п.п. и внутрь диапазона (сейчас ${cur}).`,
  triggerD1Pos: (cur: string) => `Блокировка снимется, если спред RU01Y − КС опустится ниже +1.00 п.п. и внутрь диапазона (сейчас ${cur}).`,
  triggerD2: "Фаза изменится, если цены RGBI прекратят противодвижение и присоединятся к каскаду.",
  triggerD4: "Фаза изменится, если наклон кривой 10Y−2Y развернётся и возглавит каскад в ту же сторону.",
  caveatFading: "импульс ведущей стадии затухает — сигнал ослабевает.",
  caveatWarmup: "у части контуров ещё нет годовой средней MA200 — оценка идёт на прогреве.",
  caveatLive: "Расчёт учитывает текущую дневную котировку RGBI внутри торговой сессии; голоса стадий зафиксированы по последнему закрытому дню.",
  stageNames: { zcyc: "1. Кривая КБД", ksExpect: "2. ОФЗ 1Y", rgbi: "3. RGBI" },
  staleNameSuffix: " (нет свежих данных)",
  blockLabels: {
    verdict: "Главный вывод",
    anchor: "Якорь уровня",
    stages: "Физика контуров 1→2→3",
    caveat: "Почему сигнал неполный",
    trigger: "Что изменит фазу",
  },
} as const;

/** Стороны раскола D3 по фактическому голосу каждой доступной стадии (нейтральные не перечисляются). */
export function divergenceParties(point: KsCyclePoint): { easing: string; tightening: string } {
  const names = KS_CYCLE_HUMAN_TEXT.stageNames;
  const party = (vote: 1 | -1): string[] => {
    const out: string[] = [];
    if (point.stages.zcyc.vote === vote) out.push(names.zcyc);
    if (point.stages.ksExpect.vote === vote) out.push(names.ksExpect);
    if (point.stages.rgbi.vote === vote) out.push(names.rgbi);
    return out;
  };
  return {
    easing: party(1).join(", ") || KS_CYCLE_HUMAN_TEXT.noVotes,
    tightening: party(-1).join(", ") || KS_CYCLE_HUMAN_TEXT.noVotes,
  };
}
