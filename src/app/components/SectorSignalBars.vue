<script setup lang="ts">
import { computed } from "vue";
import type { TrafficLight } from "@shared/types";
import { sectorSignalAriaLabel, sectorSignalTitle, signalLevelOf } from "@shared/sector-signal-guide";

const props = withDefaults(
  defineProps<{
    color: TrafficLight;
    provisional?: boolean;
    interactive?: boolean;
    size?: "sm" | "lg";
    sectorName?: string;
  }>(),
  { provisional: false, interactive: false, size: "sm", sectorName: "" },
);

const emit = defineEmits<{ activate: [] }>();

const level = computed(() => signalLevelOf(props.color));
const bars = computed(() => [1, 2, 3].map((n) => n <= level.value));
</script>

<template>
  <button v-if="interactive" type="button" class="sector-signal-btn"
    :class="[{ 'sector-signal-btn--prov': provisional }, `sector-signal-${color}`]"
    :aria-label="sectorSignalAriaLabel(sectorName, color, provisional)"
    :title="sectorSignalTitle(color)"
    @click="emit('activate')">
    <span class="sector-signal-bars" :class="[`sector-signal-${color}`, `sector-signal-bars--${size}`]"
      aria-hidden="true">
      <span v-for="(on, i) in bars" :key="i" class="sector-signal-bar"
        :class="on ? 'sector-signal-bar--on' : 'sector-signal-bar--off'" />
    </span>
    <span v-if="provisional" class="sector-signal-prov">предв.</span>
  </button>
  <span v-else class="sector-signal-bars" :class="[`sector-signal-${color}`, `sector-signal-bars--${size}`]"
    aria-hidden="true">
    <span v-for="(on, i) in bars" :key="i" class="sector-signal-bar"
      :class="on ? 'sector-signal-bar--on' : 'sector-signal-bar--off'" />
  </span>
</template>
