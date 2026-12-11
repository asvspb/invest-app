<script setup lang="ts">
import type { CandleStyle } from "./chart-theme";

const props = defineProps<{
  modelValue: CandleStyle;
}>();

const emit = defineEmits<{
  "update:modelValue": [value: CandleStyle];
  reset: [];
  close: [];
}>();

function patch(part: Partial<CandleStyle>): void {
  emit("update:modelValue", { ...props.modelValue, ...part });
}
</script>

<template>
  <div class="tv-candle-modal" role="dialog" aria-label="Настройка свечей">
    <div class="tv-candle-head">
      <span>Стиль свечей</span>
      <button type="button" class="tv-candle-close" aria-label="Закрыть" @click="emit('close')">✕</button>
    </div>
    <div class="tv-candle-row">
      <span>Тело</span>
      <div class="tv-candle-colors">
        <input type="color" class="tv-ma-color" :value="modelValue.upColor ?? '#089981'" aria-label="Тело рост"
          @input="patch({ upColor: ($event.target as HTMLInputElement).value })" />
        <input type="color" class="tv-ma-color" :value="modelValue.downColor ?? '#f23645'" aria-label="Тело падение"
          @input="patch({ downColor: ($event.target as HTMLInputElement).value })" />
      </div>
    </div>
    <div class="tv-candle-row">
      <label class="tv-popover-label">
        <input type="checkbox" :checked="modelValue.borderVisible ?? false"
          @change="patch({ borderVisible: ($event.target as HTMLInputElement).checked })" />
        Границы
      </label>
      <div class="tv-candle-colors">
        <input type="color" class="tv-ma-color" :value="modelValue.borderUpColor ?? '#089981'" aria-label="Граница рост"
          @input="patch({ borderUpColor: ($event.target as HTMLInputElement).value })" />
        <input type="color" class="tv-ma-color" :value="modelValue.borderDownColor ?? '#f23645'" aria-label="Граница падение"
          @input="patch({ borderDownColor: ($event.target as HTMLInputElement).value })" />
      </div>
    </div>
    <div class="tv-candle-row">
      <label class="tv-popover-label">
        <input type="checkbox" :checked="modelValue.wickVisible ?? true"
          @change="patch({ wickVisible: ($event.target as HTMLInputElement).checked })" />
        Фитиль
      </label>
      <div class="tv-candle-colors">
        <input type="color" class="tv-ma-color" :value="modelValue.wickUpColor ?? '#089981'" aria-label="Фитиль рост"
          @input="patch({ wickUpColor: ($event.target as HTMLInputElement).value })" />
        <input type="color" class="tv-ma-color" :value="modelValue.wickDownColor ?? '#f23645'" aria-label="Фитиль падение"
          @input="patch({ wickDownColor: ($event.target as HTMLInputElement).value })" />
      </div>
    </div>
    <div class="tv-candle-foot">
      <button type="button" class="btn btn-secondary btn-sm" @click="emit('reset')">Сбросить</button>
    </div>
  </div>
</template>
