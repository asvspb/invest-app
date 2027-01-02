<script setup lang="ts">
import { computed } from "vue";
import { KS_CYCLE_HUMAN_TEXT, translateKsCycleHuman } from "@shared/ks-cycle-human";
import type { KsCyclePoint } from "@shared/ks-cycle-types";

const props = defineProps<{ point: KsCyclePoint }>();
const emit = defineEmits<{ close: [] }>();
const t = KS_CYCLE_HUMAN_TEXT;
const reading = computed(() => translateKsCycleHuman(props.point));
</script>

<template>
  <div class="ksc-human" :data-tone="reading.tone">
    <div class="tv-info-head">
      <strong>{{ reading.title }}</strong>
      <button type="button" class="tv-info-close" aria-label="Закрыть расшифровку" @click="emit('close')">×</button>
    </div>
    <p class="ksc-human-block-label">{{ t.blockLabels.verdict }}</p>
    <p class="ksc-human-verdict" :class="`ksc-human-${reading.tone}`">{{ reading.verdict }}</p>
    <p class="ksc-human-block-label">{{ t.blockLabels.anchor }}</p>
    <p class="ksc-human-anchor">{{ reading.anchorReading }}</p>
    <p class="ksc-human-block-label">{{ t.blockLabels.stages }}</p>
    <ul class="ksc-human-stages">
      <li v-for="line in reading.stages" :key="line.key" class="ksc-human-stage">
        <strong>{{ line.title }}</strong>
        <span class="ksc-human-stance" :class="`ksc-human-${line.tone}`">{{ line.stance }}</span>
        <span class="ksc-human-detail">{{ line.detail }}</span>
      </li>
    </ul>
    <template v-if="reading.caveat">
      <p class="ksc-human-block-label">{{ t.blockLabels.caveat }}</p>
      <p class="ksc-human-caveat">{{ reading.caveat }}</p>
    </template>
    <p class="ksc-human-block-label">{{ t.blockLabels.trigger }}</p>
    <p class="ksc-human-trigger">{{ reading.nextTrigger }}</p>
  </div>
</template>
