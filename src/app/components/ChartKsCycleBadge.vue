<script setup lang="ts">
import { computed } from "vue";
import { interpretKsCycle } from "@shared/indicator-interpretation";
import { ksCycleDivergenceNote, KS_CYCLE_UI_TEXT } from "@shared/ks-cycle-text";
import { KS_CYCLE_STAGE_SPECS, type KsCyclePoint, type KsCycleStageKey, type KsCycleStageState } from "@shared/ks-cycle-types";

const props = defineProps<{ point: KsCyclePoint }>();
const t = KS_CYCLE_UI_TEXT;

const interpretation = computed(() => interpretKsCycle(props.point));
const badgeTitle = computed(() =>
  `${t.badgeTitle}\n${interpretation.value.headline}\n${interpretation.value.watchNext}`);

const chipClass = computed(() => ({
  "tv-ksc-chip": true,
  "tv-ksc-easing": props.point.score > 0,
  "tv-ksc-tightening": props.point.score < 0,
  "tv-ksc-warn": props.point.phase === "divergence",
}));

function voteMark(stage: KsCycleStageState): string {
  return stage.vote === 1 ? t.voteMarks.easing : stage.vote === -1 ? t.voteMarks.tightening : t.voteMarks.flat;
}

function stateMark(stage: KsCycleStageState): string {
  if (stage.isEarlyBeforeMa200) return t.stateMarks.earlyBeforeMa200;
  if (stage.isTurn) return t.stateMarks.turn;
  if (stage.phase === "holding") return t.stateMarks.holding;
  if (stage.decelerating) return t.stateMarks.decelerating;
  return "";
}

/** Тултип мини-стадии: наклон 20д, отклонение к MA200, дата наблюдения. */
function stageTitle(key: KsCycleStageKey): string {
  const stage = props.point.stages[key];
  const slope = stage.slope20 !== null ? stage.slope20.toFixed(2) : "—";
  const level = stage.levelEasing !== null ? stage.levelEasing.toFixed(2) : "—";
  const obs = stage.obsDate ?? "—";
  return `${t.stageTitles[key]}\n${t.stageHintParts.slope} ${slope} · ${t.stageHintParts.level} ${level} · ${t.stageHintParts.obs} ${obs}`;
}

const divergenceTitle = computed(() => [
  ...props.point.divergences.map((code) => ksCycleDivergenceNote(code)),
  interpretation.value.watchNext,
].join("\n"));
</script>

<template>
  <span class="tv-ksc-badge" :title="badgeTitle">
    <span :class="chipClass">
      {{ t.phaseShort[point.phase] }} · {{ point.confirmCount }}/3 · {{ t.marks.strength }} {{ point.strength }}%
      <span v-if="point.warmupMa200" class="tv-ksc-mark">{{ t.marks.warmupMa200 }}</span>
      <span v-if="point.isLiveBar" class="tv-ksc-mark">{{ t.marks.live }}</span>
    </span>
    <span v-for="spec in KS_CYCLE_STAGE_SPECS" :key="spec.key" class="tv-ksc-stage"
      :class="{ 'tv-ksc-stage-on': point.stages[spec.key].vote !== 0 }" :title="stageTitle(spec.key)">
      {{ t.stageShorts[spec.key] }} {{ voteMark(point.stages[spec.key]) }}<template
        v-if="stateMark(point.stages[spec.key])"> · {{ stateMark(point.stages[spec.key]) }}</template>
    </span>
    <span v-if="point.divergences.length > 0" class="tv-ksc-div" :title="divergenceTitle">!</span>
  </span>
</template>
