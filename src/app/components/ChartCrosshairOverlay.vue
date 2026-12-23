<script setup lang="ts">
import { computed } from "vue";
import { formatChartUnitValue } from "@shared/synthetic-series";
import type { ChartUnit } from "@shared/candles-aggregate";
import type { CrosshairState } from "./useChartRender";

const props = defineProps<{
  crosshair: CrosshairState | null;
  unit: ChartUnit;
}>();

const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"] as const;
const MONTHS = ["Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек"] as const;

function formatTvDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const wd = WEEKDAYS[d.getUTCDay()] ?? "";
  const day = String(d.getUTCDate()).padStart(2, "0");
  const mon = MONTHS[d.getUTCMonth()] ?? "";
  const yr = String(d.getUTCFullYear()).slice(-2);
  return `${wd} ${day} ${mon} '${yr}`;
}

const formattedDate = computed((): string =>
  props.crosshair?.date ? formatTvDate(props.crosshair.date) : "");

const formattedPrice = computed((): string =>
  props.crosshair && props.crosshair.price !== null && props.crosshair.y !== null
    ? formatChartUnitValue(props.crosshair.price, props.unit, props.unit === "г" ? 3 : 2)
    : "");
</script>

<template>
  <template v-if="crosshair">
    <div v-if="crosshair.showHorzLine && crosshair.y !== null" class="tv-xhair-hline"
      :style="{ top: `${crosshair.y}px`, right: `${crosshair.priceScaleWidth}px` }" aria-hidden="true"></div>
    <div v-if="formattedPrice && crosshair.y !== null && crosshair.priceScaleWidth > 0" class="tv-xhair-price"
      :style="{ top: `${crosshair.y}px`, minWidth: `${crosshair.priceScaleWidth}px` }" aria-hidden="true">
      <span class="tv-xhair-val">{{ formattedPrice }}</span>
    </div>
    <div v-if="formattedDate" class="tv-xhair-date"
      :style="{ left: `${crosshair.x}px`, height: `${Math.max(20, crosshair.timeScaleHeight)}px` }"
      aria-hidden="true">
      {{ formattedDate }}
    </div>
  </template>
</template>
