/**
 * @fileoverview Человеческий переводчик точки «Цикла КС (1→2→3)» в 5 блоков простого русского
 * текста (мини-ТЗ): без стрелок, направление называется по ставке ЦБ, физика рядов словами.
 */

import { ksCycleStageSpec, type KsCyclePoint, type KsCycleStageKey, type KsCycleStageState } from "./ks-cycle-types";
import { ksCycleWatchNext } from "./ks-cycle-text";

export type KsCycleHumanTone = "easing" | "tightening" | "warning" | "neutral";

export interface KsCycleHumanStageLine {
  key: KsCycleStageKey;
  /** Заголовок со значением ряда: «1. Форма кривой ОФЗ (10Y − 2Y = +2.28 п.п.)». */
  title: string;
  /** «за снижение КС» | «за повышение КС» | «нейтрально» | «нет свежих данных». */
  stance: string;
  tone: KsCycleHumanTone;
  /** Движение за 20 дн. словами + MA200 + спец-состояния (гистерезис/плато/перелом/затухание). */
  detail: string;
}

export interface KsCycleHumanReading {
  date: string;
  tone: KsCycleHumanTone;
  title: string;
  /** Блоки: 1 — главный вывод по ставке ЦБ (шкала силы = согласие трендов, горизонт 1–3 мес.); */
  verdict: string;
  /** 2 — что заложено в ОФЗ 1Y против текущей КС; 3 — физика контуров 1→2→3; */
  anchorReading: string;
  stages: [KsCycleHumanStageLine, KsCycleHumanStageLine, KsCycleHumanStageLine];
  /** 4 — подводный камень (null при чистом сигнале); 5 — условие смены фазы. */
  caveat: string | null;
  nextTrigger: string;
}

/** Диагноз расхождения: D1 вето якоря, D2 вето RGBI, D3 раскол, D4 вне очереди. */
type DivergenceKind = "D1" | "D2" | "D3" | "D4";
/** Слово направления по ставке ЦБ (без стрелок). */
type DirWord = "снижению" | "повышению";

const STAGE_HUMAN_UNITS: Record<KsCycleStageKey, { value: string; delta: string }> = {
  zcyc: { value: "п.п.", delta: "п.п." },
  ksExpect: { value: "%", delta: "п.п." },
  rgbi: { value: "п.", delta: "%" },
};

/** Защита от «−0.00»: |v| < 0.005 печатается как 0. */
const ZERO_DISPLAY_EPS = 0.005;

/** Типографский минус (U+2212) — единообразно с ks-cycle-text.ts. */
const MINUS = "−";

const DIR_WORD: Record<"easing" | "tightening", DirWord> = { easing: "снижению", tightening: "повышению" };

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
  verdictD3: "Рабочего сигнала по ставке ЦБ нет: контуры долгового рынка расколоты и тянут в противоположные стороны.",
  verdictD4: "Подтверждённого сигнала по ставке ЦБ нет: локальное движение в годовых или длинных ОФЗ идёт без разворота старшего фильтра кривой 10Y−2Y.",
  verdictNeutral: "Направленного сигнала по ставке ЦБ нет: все три контура долгового рынка находятся в боковике.",
  verdictNoData: "Оценка цикла невозможна: на эту дату доступно меньше двух рыночных рядов из трёх.",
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
    hysteresis: "прежний тренд ещё удерживается фильтром, хотя за 20 дн. движение остановилось — для смены голоса нужно подтверждение 3 торговых дня подряд",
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

function fmtSigned(value: number, unit: string): string {
  const safe = Math.abs(value) < ZERO_DISPLAY_EPS ? 0 : value;
  const sign = safe > 0 ? "+" : safe < 0 ? MINUS : "";
  return `${sign}${Math.abs(safe).toFixed(2)} ${unit}`;
}

function fmtPlain(value: number, unit: string): string {
  const safe = Math.abs(value) < ZERO_DISPLAY_EPS ? 0 : value;
  return `${safe < 0 ? MINUS : ""}${Math.abs(safe).toFixed(2)} ${unit}`;
}

function classifyDivergence(point: KsCyclePoint): DivergenceKind {
  const v1 = point.stages.zcyc.vote;
  const v2 = point.stages.ksExpect.vote;
  const v3 = point.stages.rgbi.vote;
  if (point.anchorVeto === true) return "D1";
  if (v1 !== 0 && v1 === v2 && v3 === -v1) return "D2";
  if (point.divergences.includes("stage_conflict")) return "D3";
  return v1 === 0 ? "D4" : "D3";
}

function buildVerdict(point: KsCyclePoint, kind: DivergenceKind): string {
  const dir = DIR_WORD[point.direction === "tightening" ? "tightening" : "easing"];
  const t = KS_CYCLE_HUMAN_TEXT;
  switch (point.phase) {
    case "easing_confirmed": case "tightening_confirmed":
      return t.verdictConfirmed(dir, point.strength);
    case "easing_working": case "tightening_working":
      return t.verdictWorking(dir, point.strength);
    case "easing_early": case "tightening_early":
      return t.verdictEarly(dir, point.strength);
    case "divergence":
      if (kind === "D1") return point.direction === "tightening" ? t.verdictD1("повышению", "мягкого") : t.verdictD1("снижению", "жёсткого");
      if (kind === "D2") return t.verdictD2(dir);
      if (kind === "D3") return t.verdictD3;
      return t.verdictD4;
    case "neutral":
      return t.verdictNeutral;
    default:
      return t.verdictNoData;
  }
}

function anchorZone(spread: number): string {
  const z = KS_CYCLE_HUMAN_TEXT.anchorZones;
  if (spread < -1.0) return z.deepEasing;
  if (spread < -0.25) return z.mildEasing;
  if (spread <= 0.25) return z.pause;
  if (spread <= 1.0) return z.mildTightening;
  return z.deepTightening;
}

function buildAnchorReading(point: KsCyclePoint): string {
  const ru01y = point.stages.ksExpect.rawValue;
  const spread = point.ksSpreadPp ?? null;
  if (ru01y === null || spread === null) return KS_CYCLE_HUMAN_TEXT.anchorNoData;
  return KS_CYCLE_HUMAN_TEXT.anchor(fmtPlain(ru01y, "%"), fmtPlain(ru01y - spread, "%"), fmtSigned(spread, "п.п."), anchorZone(spread));
}

function buildStageLine(stage: KsCycleStageState): KsCycleHumanStageLine {
  const t = KS_CYCLE_HUMAN_TEXT;
  const key = stage.key;
  const title = t.stageTitles[key](stage.rawValue === null ? "—" : fmtPlain(stage.rawValue, STAGE_HUMAN_UNITS[key].value));
  if (stage.phase === "stale" || stage.phase === "warmup") {
    const reason = stage.phase === "stale" ? t.special.stale(stage.lagDays ?? 0) : t.special.warmup;
    return { key, title, stance: t.stance.nodata, tone: "neutral", detail: reason };
  }
  const rawDelta = stage.slope20 === null ? null : ksCycleStageSpec(key).easingSign * stage.slope20;
  const parts: string[] = [];
  if (rawDelta !== null) {
    const m = t.movement;
    const d = fmtSigned(rawDelta, STAGE_HUMAN_UNITS[key].delta);
    if (key === "zcyc") parts.push(rawDelta > 0 ? m.zcycUp(d) : rawDelta < 0 ? m.zcycDown(d) : `спред 10Y−2Y ${m.flat}`);
    else if (key === "ksExpect") parts.push(rawDelta > 0 ? m.ksUp(d) : rawDelta < 0 ? m.ksDown(d) : `доходность 1Y ОФЗ ${m.flat}`);
    else parts.push(rawDelta > 0 ? m.rgbiUp(d) : rawDelta < 0 ? m.rgbiDown(d) : `цены длинных ОФЗ ${m.flat}`);
  }
  if (stage.levelDev === null) parts.push(t.ma.warmup);
  else if (Math.abs(stage.levelDev) < ZERO_DISPLAY_EPS) parts.push(t.ma.near);
  else parts.push(stage.levelDev > 0 ? t.ma.above(fmtSigned(stage.levelDev, STAGE_HUMAN_UNITS[key].delta)) : t.ma.below(fmtSigned(stage.levelDev, STAGE_HUMAN_UNITS[key].delta)));
  const specials: string[] = [];
  const hysteresis = stage.confirmedDir !== 0 && stage.slope20 !== null && stage.slope20 * stage.confirmedDir <= 0;
  if (hysteresis) specials.push(t.special.hysteresis);
  if (stage.phase === "holding") specials.push(t.special.holding);
  if (stage.isEarlyBeforeMa200) specials.push(t.special.earlyTurn);
  if (stage.decelerating) specials.push(t.special.decel);
  const tone: KsCycleHumanTone = stage.vote === 1 ? "easing" : stage.vote === -1 ? "tightening" : "neutral";
  const stance = stage.vote === 1 ? t.stance.easing : stage.vote === -1 ? t.stance.tightening : t.stance.neutral;
  const detail = parts.join("; ") + (specials.length > 0 ? `. ${specials.join(". ")}.` : ".");
  return { key, title, stance, tone, detail };
}

function missingStageNames(point: KsCyclePoint): string {
  const names = KS_CYCLE_HUMAN_TEXT.stageNames;
  const unavailable = (stage: KsCycleStageState) => stage.phase === "stale" || stage.phase === "warmup";
  const named = (stage: KsCycleStageState, name: string) => unavailable(stage) ? `${name}${KS_CYCLE_HUMAN_TEXT.staleNameSuffix}` : name;
  const parts: string[] = [];
  if (unavailable(point.stages.zcyc)) parts.push(named(point.stages.zcyc, names.zcyc));
  if (point.stages.ksExpect.vote === 0) parts.push(named(point.stages.ksExpect, names.ksExpect));
  if (point.stages.rgbi.vote === 0) parts.push(named(point.stages.rgbi, names.rgbi));
  return parts.join(", ");
}

function buildNextTrigger(point: KsCyclePoint, kind: DivergenceKind): string {
  const t = KS_CYCLE_HUMAN_TEXT;
  const p = point.phase;
  if (p === "easing_working" || p === "tightening_working") return t.triggerWorking(missingStageNames(point));
  if (p === "divergence") {
    if (kind === "D1") {
      const spread = point.ksSpreadPp ?? 0;
      return spread < 0 ? t.triggerD1Neg(fmtSigned(spread, "п.п.")) : t.triggerD1Pos(fmtSigned(spread, "п.п."));
    }
    if (kind === "D2") return t.triggerD2;
    if (kind === "D4") return t.triggerD4;
    return ksCycleWatchNext("divergence");
  }
  if (p === "easing_confirmed" || p === "tightening_confirmed") return ksCycleWatchNext("easing_confirmed");
  if (p === "easing_early" || p === "tightening_early") return ksCycleWatchNext("easing_early");
  if (p === "neutral") return ksCycleWatchNext("neutral");
  return ksCycleWatchNext("insufficient_data");
}

function buildCaveat(point: KsCyclePoint): string | null {
  const t = KS_CYCLE_HUMAN_TEXT;
  const parts: string[] = [];
  if (point.divergences.includes("impulse_fading")) parts.push(t.caveatFading);
  if (point.warmupMa200) parts.push(t.caveatWarmup);
  if (point.isLiveBar) parts.push(t.caveatLive);
  return parts.length > 0 ? parts.join(" ") : null;
}

/** Главная функция переводчика: точка каскада → чтение для человека (5 блоков). */
export function translateKsCycleHuman(point: KsCyclePoint): KsCycleHumanReading {
  const kind = classifyDivergence(point);
  const p = point.phase;
  const tone: KsCycleHumanTone = p === "divergence" ? "warning"
    : p.startsWith("easing") ? "easing"
      : p.startsWith("tightening") ? "tightening" : "neutral";
  return {
    date: point.date,
    tone,
    title: KS_CYCLE_HUMAN_TEXT.popoverTitle(point.date),
    verdict: buildVerdict(point, kind),
    anchorReading: buildAnchorReading(point),
    stages: [buildStageLine(point.stages.zcyc), buildStageLine(point.stages.ksExpect), buildStageLine(point.stages.rgbi)],
    caveat: buildCaveat(point),
    nextTrigger: buildNextTrigger(point, kind),
  };
}
