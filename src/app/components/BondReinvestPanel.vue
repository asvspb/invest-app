<script setup lang="ts">
import type { ReinvestFormMode } from "./useBondReinvestForm";

defineProps<{
  variant: "bond" | "ladder";
  mode: ReinvestFormMode;
  ratePercent: string;
  yieldShiftPp: string;
  noTax: boolean;
}>();

const emit = defineEmits<{
  "update:mode": [value: ReinvestFormMode];
  "update:ratePercent": [value: string];
  "update:yieldShiftPp": [value: string];
  "preset-shift": [value: number];
}>();

const PRESETS = [
  { value: -2, label: "−2 п.п." },
  { value: 0, label: "0 п.п." },
  { value: 2, label: "+2 п.п." },
  { value: 4, label: "+4 п.п." },
] as const;

const VALID_MODES: ReinvestFormMode[] = ["none", "buffer", "same_bond", "nearest_rung"];

function onModeChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  const match = VALID_MODES.find((mode) => mode === value);
  if (match !== undefined) emit("update:mode", match);
}

function onRateInput(event: Event): void {
  emit("update:ratePercent", (event.target as HTMLInputElement).value);
}

function onShiftInput(event: Event): void {
  emit("update:yieldShiftPp", (event.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="reinvest-panel">
    <div class="form-group">
      <label for="bond-reinvest-mode">Реинвестирование купонов</label>
      <select id="bond-reinvest-mode" class="form-control" :value="mode" @change="onModeChange">
        <option value="none">Без реинвестирования</option>
        <option value="buffer">В денежный буфер (ФДМ / короткие ОФЗ)</option>
        <option v-if="variant === 'bond'" value="same_bond">
          Докупка этой же ОФЗ (по справедливой цене)
        </option>
        <option v-else value="nearest_rung">В ближайшую открытую ступень лестницы</option>
      </select>
    </div>

    <template v-if="mode === 'buffer'">
      <div class="form-group">
        <label for="bond-buffer-rate">Ставка буфера, % годовых</label>
        <div class="input-unit" data-unit="%">
          <input id="bond-buffer-rate" type="text" class="form-control" inputmode="decimal"
            :value="ratePercent" @input="onRateInput">
        </div>
      </div>
      <p class="field-hint">
        Купоны уходят в короткий контур, дюрация длинной ОФЗ не растёт.
      </p>
    </template>

    <template v-else-if="mode === 'same_bond' || mode === 'nearest_rung'">
      <div class="form-group">
        <label for="bond-yield-shift">Сдвиг рыночной доходности, п.п.</label>
        <div class="input-unit" data-unit="п.п.">
          <input id="bond-yield-shift" type="text" class="form-control" inputmode="decimal"
            :value="yieldShiftPp" @input="onShiftInput">
        </div>
      </div>
      <div class="preset-row">
        <button v-for="preset in PRESETS" :key="preset.value" type="button"
          class="btn btn-secondary btn-sm" @click="emit('preset-shift', preset.value)">
          {{ preset.label }}
        </button>
      </div>
      <p class="field-hint">
        Положительный сдвиг — рост ставок и просадка цены. До погашения это помогает
        докупке, при досрочной продаже — убыток по телу.
      </p>
    </template>

    <p v-if="mode !== 'none'" class="field-hint">
      {{ noTax
        ? "ИИС-3: реинвестируется 100% купона."
        : "Брокерский счёт: в реинвест идёт купон за вычетом НДФЛ." }}
    </p>
  </div>
</template>

<style scoped>
.reinvest-panel { margin: 0.75rem 0; }
.preset-row { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.5rem; }
</style>
