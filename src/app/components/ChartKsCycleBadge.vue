<script setup lang="ts">
import { computed } from "vue";
import { interpretKsCycle } from "@shared/indicator-interpretation";
import { formatKsCycleAnchor, formatKsCycleStageHint, ksCycleDivergenceNote, KS_CYCLE_UI_TEXT } from "@shared/ks-cycle-text";
import { KS_CYCLE_STAGE_SPECS, type KsCyclePoint, type KsCycleStageKey, type KsCycleStageState } from "@shared/ks-cycle-types";

const props = defineProps<{ point: KsCyclePoint; helpOpen?: boolean }>();
const emit = defineEmits<{ toggleHelp: [] }>();
const t = KS_CYCLE_UI_TEXT;

const interpretation = computed(() => interpretKsCycle(props.point));
const anchorText = computed(() => `${t.anchorLabel}: ${formatKsCycleAnchor(props.point.ksSpreadPp ?? null)}`);
const badgeTitle = computed(() =>
  [t.badgeTitle, anchorText.value, interpretation.value.headline, interpretation.value.watchNext].join("\n"));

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

/** Тултип мини-стадии: точные единицы (п.п./%) и фактический знак Δ20д (TD-78 #7). */
function stageTitle(key: KsCycleStageKey): string {
  const stage = props.point.stages[key];
  const obs = stage.obsDate ?? "—";
  return `${t.stageTitles[key]}\n${formatKsCycleStageHint(key, stage)}\n${t.stageHintParts.obs} ${obs}`;
}

const divergenceTitle = computed(() => [
  anchorText.value,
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
    <span class="tv-ksc-stage" :title="anchorText">{{ anchorText }}</span>
    <span v-for="spec in KS_CYCLE_STAGE_SPECS" :key="spec.key" class="tv-ksc-stage"
      :class="{ 'tv-ksc-stage-on': point.stages[spec.key].vote !== 0 }" :title="stageTitle(spec.key)">
      {{ t.stageShorts[spec.key] }} {{ voteMark(point.stages[spec.key]) }}<template
        v-if="stateMark(point.stages[spec.key])"> · {{ stateMark(point.stages[spec.key]) }}</template>
    </span>
    <span v-if="point.anchorVeto" class="tv-ksc-mark">{{ t.anchorChip }}</span>
    <span v-if="point.divergences.length > 0" class="tv-ksc-div" :title="divergenceTitle">!</span>
    <button type="button" class="tv-legend-info tv-ksc-help" :aria-expanded="Boolean(helpOpen)"
      aria-label="Пояснить сигнал Цикла КС простыми словами" title="Пояснить сигнал простыми словами"
      @click="emit('toggleHelp')">?</button>
  </span>
</template>
