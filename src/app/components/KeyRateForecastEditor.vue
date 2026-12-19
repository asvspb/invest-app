<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { addMonthsIso, parseIsoDate } from "@shared/bond-dates";
import {
  buildKeyRateSummary, formatKeyRatePercentRu, KEY_RATE_PRESETS, KEY_RATE_UI_TEXT,
  normalizeKeyRatePoints, validateKeyRateForecast,
  type KeyRateCurve, type KeyRateForecastPoint, type KeyRatePresetId,
} from "@shared/key-rate-curve";

const props = defineProps<{
  spotPercent: number;
  preset: KeyRatePresetId;
  points: readonly KeyRateForecastPoint[];
  horizonYears: number;
  baseDateIso?: string;
  allowSpotEdit?: boolean;
}>();

const emit = defineEmits<{
  "update:preset": [value: KeyRatePresetId];
  "update:points": [value: KeyRateForecastPoint[]];
  "update:spotPercent": [value: number];
}>();

const PRESET_OPTIONS: Array<{ id: KeyRatePresetId; label: string }> = [
  { id: "base", label: KEY_RATE_PRESETS.base.labelRu },
  { id: "flat", label: KEY_RATE_PRESETS.flat.labelRu },
  { id: "tight", label: KEY_RATE_PRESETS.tight.labelRu },
  { id: "fast_cut", label: KEY_RATE_PRESETS.fast_cut.labelRu },
  { id: "custom", label: KEY_RATE_UI_TEXT.presets.custom },
];
const MONTH_SHORT = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const VIEW_W = 240;
const VIEW_H = 64;
const PAD_X = 8;
const PAD_Y = 8;

function threePoints(points: readonly KeyRateForecastPoint[], spot: number): KeyRateForecastPoint[] {
  return Array.from({ length: 3 }, (_, i) => {
    const p = points[i];
    return p ? { months: p.months, ratePercent: p.ratePercent } : { months: (i + 1) * 12, ratePercent: spot };
  });
}

const localPoints = ref<KeyRateForecastPoint[]>(threePoints(props.points, props.spotPercent));
const errors = ref<string[]>([]);
const spotError = ref("");

watch(
  () => JSON.stringify([props.preset, props.points, props.spotPercent]),
  () => {
    localPoints.value = threePoints(props.points, props.spotPercent);
    errors.value = [];
    spotError.value = "";
  },
);

const curve = computed<KeyRateCurve>(() => ({
  kind: "points", spotPercent: props.spotPercent, points: props.points,
}));
const summary = computed(() => buildKeyRateSummary(curve.value, props.horizonYears));
const terminalNote = computed(() => `Далее фиксируется на ${formatKeyRatePercentRu(summary.value.terminalPercent)}`);
const sparkAria = computed(() => `Траектория КС: ${formatKeyRatePercentRu(props.spotPercent)} → `
  + `${formatKeyRatePercentRu(summary.value.terminalPercent)}, средняя ${formatKeyRatePercentRu(summary.value.averagePercent)}`);

const spark = computed(() => {
  const h = Math.max(0, Number.isFinite(props.horizonYears) ? props.horizonYears : 0);
  const normalized = normalizeKeyRatePoints(props.points);
  const knots = [{ t: 0, r: props.spotPercent }, ...normalized.map((p) => ({
    t: p.months / 12, r: p.ratePercent,
  }))];
  const last = knots[knots.length - 1] ?? { t: 0, r: props.spotPercent };
  const avg = summary.value.averagePercent;
  const xMax = Math.max(h, last.t, 1);
  const rates = [...knots.map((k) => k.r), avg];
  const yMin = Math.min(...rates) - 1;
  const yMax = Math.max(...rates) + 1;
  const xOf = (t: number): number => PAD_X + (t / xMax) * (VIEW_W - 2 * PAD_X);
  const yOf = (r: number): number => PAD_Y + ((yMax - r) / (yMax - yMin)) * (VIEW_H - 2 * PAD_Y);
  const coords = knots.map((k) => ({ x: xOf(k.t), y: yOf(k.r) }));
  return {
    solidPoints: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" "),
    knots: coords,
    flatLine: h > last.t ? { x1: xOf(last.t), y1: yOf(last.r), x2: xOf(h), y2: yOf(last.r) } : null,
    avgLine: { x1: PAD_X, y1: yOf(avg), x2: VIEW_W - PAD_X, y2: yOf(avg) },
  };
});

function monthHint(months: number): string {
  if (!Number.isFinite(months) || months <= 0) return "";
  const baseIso = props.baseDateIso ?? new Date().toISOString().slice(0, 10);
  if (parseIsoDate(baseIso) === null) return "";
  const targetIso = addMonthsIso(baseIso, Math.round(months));
  const targetMonth = Number(targetIso.slice(5, 7)) - 1;
  const targetYear = targetIso.slice(0, 4);
  const years = months / 12;
  const yearsLabel = Number.isInteger(years) ? `${years} г` : `${years.toFixed(1).replace(".", ",")} г`;
  return `${yearsLabel} · ≈ ${MONTH_SHORT[targetMonth]} ${targetYear}`;
}

function onPresetChange(e: Event): void {
  const value = (e.target as HTMLSelectElement).value as KeyRatePresetId;
  if (value === "custom") {
    const validation = validateKeyRateForecast(props.spotPercent, localPoints.value);
    errors.value = [...validation.errors];
    if (validation.valid) emit("update:points", localPoints.value.map((p) => ({ ...p })));
  }
  emit("update:preset", value);
}

function onFieldChange(idx: number, field: "months" | "ratePercent", e: Event): void {
  const text = (e.target as HTMLInputElement).value.trim();
  const raw = text === "" ? Number.NaN : Number(text);
  const next = localPoints.value.map((p, i) => (i === idx ? { ...p, [field]: raw } : { ...p }));
  localPoints.value = next;
  const validation = validateKeyRateForecast(props.spotPercent, next);
  errors.value = [...validation.errors];
  if (validation.valid) {
    emit("update:points", next.map((p) => ({ months: p.months, ratePercent: p.ratePercent })));
    emit("update:preset", "custom");
  }
}

function onSpotChange(e: Event): void {
  const text = (e.target as HTMLInputElement).value.trim();
  const raw = text === "" ? Number.NaN : Number(text);
  if (!Number.isFinite(raw) || raw < 0 || raw > 50) {
    spotError.value = KEY_RATE_UI_TEXT.errors.spot;
    return;
  }
  spotError.value = "";
  emit("update:spotPercent", raw);
}
</script>

<template>
  <div class="kf-editor">
    <div class="kf-head">
      <label class="kf-preset-field">
        <span>{{ KEY_RATE_UI_TEXT.presetLabel }}</span>
        <select class="form-control form-select" :value="props.preset" @change="onPresetChange">
          <option v-for="opt in PRESET_OPTIONS" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
        </select>
      </label>
      <label class="kf-spot-field">
        <span>{{ KEY_RATE_UI_TEXT.anchorLabel }}</span>
        <input v-if="props.allowSpotEdit !== false" type="number" class="form-control tabular-nums kf-spot-input"
          min="0" max="50" step="0.25" :value="props.spotPercent" @change="onSpotChange">
        <strong v-else class="kf-anchor">{{ formatKeyRatePercentRu(props.spotPercent) }}</strong>
      </label>
    </div>
    <p v-if="spotError" class="kf-error form-error" role="alert">{{ spotError }}</p>

    <div class="kf-points">
      <div v-for="(pt, idx) in localPoints" :key="idx" class="kf-point">
        <span class="kf-point-title">{{ KEY_RATE_UI_TEXT.pointPrefix }} {{ idx + 1 }}</span>
        <label class="kf-field">
          <span>{{ KEY_RATE_UI_TEXT.monthsLabel }}</span>
          <input type="number" class="form-control tabular-nums" min="1" max="360" step="1"
            :value="pt.months" @change="onFieldChange(idx, 'months', $event)">
          <span class="kf-hint">{{ monthHint(pt.months) }}</span>
        </label>
        <label class="kf-field">
          <span>{{ KEY_RATE_UI_TEXT.rateLabel }}</span>
          <input type="number" class="form-control tabular-nums" min="0" max="50" step="0.25"
            :value="pt.ratePercent" @change="onFieldChange(idx, 'ratePercent', $event)">
        </label>
      </div>
    </div>
    <p class="kf-terminal-note">{{ terminalNote }}</p>
    <ul v-if="errors.length > 0" class="kf-errors form-error" role="alert">
      <li v-for="(err, i) in errors" :key="i">{{ err }}</li>
    </ul>

    <div class="kf-summary tabular-nums">
      <span>{{ KEY_RATE_UI_TEXT.averageLabel }}: <strong>{{ formatKeyRatePercentRu(summary.averagePercent) }}</strong></span>
      <span>{{ KEY_RATE_UI_TEXT.endLabel }} ({{ props.horizonYears }} л.): <strong>{{ formatKeyRatePercentRu(summary.endPercent) }}</strong></span>
    </div>

    <svg class="kf-spark" :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`" role="img" :aria-label="sparkAria">
      <polyline class="kf-spark-line" :points="spark.solidPoints" />
      <line v-if="spark.flatLine" class="kf-spark-shelf"
        :x1="spark.flatLine.x1" :y1="spark.flatLine.y1" :x2="spark.flatLine.x2" :y2="spark.flatLine.y2" />
      <line class="kf-spark-avg" :x1="spark.avgLine.x1" :y1="spark.avgLine.y1" :x2="spark.avgLine.x2" :y2="spark.avgLine.y2" />
      <circle v-for="(c, i) in spark.knots" :key="i" class="kf-spark-dot" :cx="c.x" :cy="c.y" r="2.5" />
    </svg>
  </div>
</template>
