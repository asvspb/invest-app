/**
 * @fileoverview Человеческий переводчик точки «Цикла КС (1→2→3)» в 5 блоков простого русского
 * текста (мини-ТЗ): без стрелок, направление называется по ставке ЦБ, физика рядов словами.
 * Словарь и форматтеры — в ks-cycle-human-text.ts (реэкспорт сохраняет внешние имена).
 */

import {
  DIR_WORD,
  KS_CYCLE_HUMAN_TEXT,
  STAGE_HUMAN_UNITS,
  classifyDivergence,
  divergenceParties,
  ensurePeriod,
  fmtPlain,
  fmtSigned,
  type DivergenceKind,
  ZERO_DISPLAY_EPS,
} from "./ks-cycle-human-text";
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

export { KS_CYCLE_HUMAN_TEXT };

const t = KS_CYCLE_HUMAN_TEXT;

function buildVerdict(point: KsCyclePoint, kind: DivergenceKind): string {
  const dir = DIR_WORD[point.direction === "tightening" ? "tightening" : "easing"];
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
      if (kind === "D3") {
        const parties = divergenceParties(point);
        return t.verdictD3(parties.easing, parties.tightening);
      }
      return t.verdictD4;
    case "neutral":
      return point.availableStages === 2 ? t.verdictNeutralPartial : t.verdictNeutral;
    default:
      return t.verdictNoData;
  }
}

function anchorZone(spread: number): string {
  const z = t.anchorZones;
  if (spread < -1.0) return z.deepEasing;
  if (spread < -0.25) return z.mildEasing;
  if (spread <= 0.25) return z.pause;
  if (spread <= 1.0) return z.mildTightening;
  return z.deepTightening;
}

function buildAnchorReading(point: KsCyclePoint): string {
  const ru01y = point.stages.ksExpect.rawValue;
  const spread = point.ksSpreadPp ?? null;
  if (ru01y === null || spread === null) return t.anchorNoData;
  return t.anchor(fmtPlain(ru01y, "%"), fmtPlain(ru01y - spread, "%"), fmtSigned(spread, "п.п."), anchorZone(spread));
}

function movementSentence(key: KsCycleStageKey, rawDelta: number): string {
  const m = t.movement;
  const d = fmtSigned(rawDelta, STAGE_HUMAN_UNITS[key].delta);
  if (key === "zcyc") return rawDelta > 0 ? m.zcycUp(d) : rawDelta < 0 ? m.zcycDown(d) : `спред 10Y−2Y ${m.flat}`;
  if (key === "ksExpect") return rawDelta > 0 ? m.ksUp(d) : rawDelta < 0 ? m.ksDown(d) : `доходность 1Y ОФЗ ${m.flat}`;
  return rawDelta > 0 ? m.rgbiUp(d) : rawDelta < 0 ? m.rgbiDown(d) : `цены длинных ОФЗ ${m.flat}`;
}

function stageSpecials(stage: KsCycleStageState): string[] {
  const specials: string[] = [];
  const slope = stage.slope20;
  const hysteresis = stage.confirmedDir !== 0 && slope !== null && slope * stage.confirmedDir <= 0;
  if (hysteresis) specials.push(slope * stage.confirmedDir < 0 ? t.special.hysteresisReversed : t.special.hysteresisFlat);
  if (stage.phase === "holding") specials.push(t.special.holding);
  if (stage.isEarlyBeforeMa200) specials.push(t.special.earlyTurn);
  if (stage.decelerating) specials.push(t.special.decel);
  return specials;
}

function buildStageLine(stage: KsCycleStageState): KsCycleHumanStageLine {
  const key = stage.key;
  const title = t.stageTitles[key](stage.rawValue === null ? "—" : fmtPlain(stage.rawValue, STAGE_HUMAN_UNITS[key].value));
  if (stage.phase === "stale" || stage.phase === "warmup") {
    const reason = stage.phase === "stale" ? t.special.stale(stage.lagDays ?? 0) : t.special.warmup;
    return { key, title, stance: t.stance.nodata, tone: "neutral", detail: ensurePeriod(reason) };
  }
  const rawDelta = stage.slope20 === null ? null : ksCycleStageSpec(key).easingSign * stage.slope20;
  const parts: string[] = [];
  if (rawDelta !== null) parts.push(movementSentence(key, rawDelta));
  if (stage.levelDev === null) parts.push(t.ma.warmup);
  else if (Math.abs(stage.levelDev) < ZERO_DISPLAY_EPS) parts.push(t.ma.near);
  else parts.push(stage.levelDev > 0 ? t.ma.above(fmtSigned(stage.levelDev, STAGE_HUMAN_UNITS[key].delta)) : t.ma.below(fmtSigned(stage.levelDev, STAGE_HUMAN_UNITS[key].delta)));
  const detail = [...parts, ...stageSpecials(stage)].map(ensurePeriod).join(" ");
  const tone: KsCycleHumanTone = stage.vote === 1 ? "easing" : stage.vote === -1 ? "tightening" : "neutral";
  const stance = stage.vote === 1 ? t.stance.easing : stage.vote === -1 ? t.stance.tightening : t.stance.neutral;
  return { key, title, stance, tone, detail };
}

function missingStageNames(point: KsCyclePoint): string {
  const names = t.stageNames;
  const unavailable = (stage: KsCycleStageState) => stage.phase === "stale" || stage.phase === "warmup";
  const named = (stage: KsCycleStageState, name: string) => unavailable(stage) ? `${name}${t.staleNameSuffix}` : name;
  const parts: string[] = [];
  if (unavailable(point.stages.zcyc)) parts.push(named(point.stages.zcyc, names.zcyc));
  if (point.stages.ksExpect.vote === 0) parts.push(named(point.stages.ksExpect, names.ksExpect));
  if (point.stages.rgbi.vote === 0) parts.push(named(point.stages.rgbi, names.rgbi));
  return parts.join(", ");
}

function divergenceTrigger(point: KsCyclePoint, kind: DivergenceKind): string {
  if (kind === "D1") {
    const spread = point.ksSpreadPp ?? 0;
    return spread < 0 ? t.triggerD1Neg(fmtSigned(spread, "п.п.")) : t.triggerD1Pos(fmtSigned(spread, "п.п."));
  }
  if (kind === "D2") return t.triggerD2;
  if (kind === "D4") return t.triggerD4;
  return ksCycleWatchNext("divergence");
}

function buildNextTrigger(point: KsCyclePoint, kind: DivergenceKind): string {
  const p = point.phase;
  if (p === "easing_working" || p === "tightening_working") return t.triggerWorking(missingStageNames(point));
  if (p === "divergence") return divergenceTrigger(point, kind);
  if (p === "easing_confirmed" || p === "tightening_confirmed") return ksCycleWatchNext("easing_confirmed");
  if (p === "easing_early" || p === "tightening_early") return ksCycleWatchNext("easing_early");
  if (p === "neutral") return ksCycleWatchNext("neutral");
  return ksCycleWatchNext("insufficient_data");
}

function buildCaveat(point: KsCyclePoint): string | null {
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
    title: t.popoverTitle(point.date),
    verdict: buildVerdict(point, kind),
    anchorReading: buildAnchorReading(point),
    stages: [buildStageLine(point.stages.zcyc), buildStageLine(point.stages.ksExpect), buildStageLine(point.stages.rgbi)],
    caveat: buildCaveat(point),
    nextTrigger: buildNextTrigger(point, kind),
  };
}
