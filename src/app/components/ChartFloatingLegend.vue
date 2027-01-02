<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { formatDecimal } from "@shared/format";
import type { ChartSeriesKind, ChartUnit } from "@shared/candles-aggregate";
import { formatChartUnitValue, getSyntheticSpec, type SyntheticStatsPayload } from "@shared/synthetic-series";
import { getSyntheticGuide } from "@shared/synthetic-guide";
import { instrumentInfo } from "./chart-instrument-info";
import SyntheticGuideBody from "./SyntheticGuideBody.vue";
import ChartSyntheticBadge from "./ChartSyntheticBadge.vue";
import ChartKsCycleBadge from "./ChartKsCycleBadge.vue";
import KsCycleHumanBody from "./KsCycleHumanBody.vue";
import type { KsCyclePoint } from "@shared/ks-cycle-types";
import { splitBadgeText, splitBadgeTooltip, type SplitAdjustEvent } from "@shared/chart-split-adjust";

interface LegendCandle {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** undefined = the instrument has no volume data (indices). */
  volume?: number;
  /** Change to the previous bar, %; null for the first bar. */
  chgPct: number | null;
  /** Change to the previous bar in absolute units (п.п. для процентов). */
  chgAbs: number | null;
}

export interface LegendIndicator {
  label: string;
  /** null = no value on this bar (indicator warm-up). */
  value: number | null;
  color: string;
  /** Интерпретация значения для тултипа (справка RSI/Mansfield), null = нет. */
  hint: string | null;
  /** Знаков после запятой (ценовые оверлеи — 2|3), по умолчанию 2. */
  precision?: 2 | 3;
  /** Единица значения (например «п.п.» у КС−MA200); пустая — безразмерное. */
  unit?: ChartUnit;
}

const props = defineProps<{
  ticker: string;
  loading: boolean;
  candle: LegendCandle | null;
  indicators: LegendIndicator[];
  seriesKind: ChartSeriesKind;
  unit: ChartUnit;
  /** Показан кеш из БД (провайдер не ответил); подсказка — дата последнего бара. */
  stale?: boolean;
  revalidating?: boolean;
  lastTradeDate?: string;
  /** Корректировки истории на сплиты (TD-61) — бейдж «⇒ /k» рядом с тикером. */
  splitAdjustments?: SplitAdjustEvent[];
  /** Статистика 5Y для синтетических макро-рацио (SYN:*). */
  synthetic?: SyntheticStatsPayload | null;
  /** Строка Volume Profile (POC/VA) или «нет данных об объёме»; пусто — выключен. */
  vpNote?: string;
  /** Точка «Цикла КС (1→2→3)» под кроссхейром; null = панель выключена/нет данных. */
  ksCyclePoint?: KsCyclePoint | null;
}>();

/** OHLC in display order; a label and its value never split across lines. */
const OHLC_KEYS = ["open", "high", "low", "close"] as const;
const OHLC_LABELS: Record<(typeof OHLC_KEYS)[number], string> = { open: "O", high: "H", low: "L", close: "C" };

const isLine = computed((): boolean => props.seriesKind === "line");

const usesAbsSign = computed((): boolean => props.unit === "%" || props.unit === "п.п.");

function signClass(candle: LegendCandle | null): string {
  if (!candle) return "num-pos";
  const delta = usesAbsSign.value ? candle.chgAbs : candle.chgPct;
  return delta !== null && delta < 0 ? "num-neg" : "num-pos";
}

const closeClass = computed((): string => signClass(props.candle));

const COMPACT_STEPS = [
  { limit: 1e9, suffix: "B" },
  { limit: 1e6, suffix: "M" },
  { limit: 1e3, suffix: "K" },
];

/** Volume in K/M/B units; an empty string when there is nothing to show. */
function formatVolume(volume: number | undefined): string {
  if (volume === undefined || volume <= 0) return "";
  const step = COMPACT_STEPS.find((item) => volume >= item.limit);
  return step ? `${formatDecimal(volume / step.limit)}${step.suffix}` : String(volume);
}

// The sign is ours and the number is absolute — otherwise «−-14.58 %» (double minus).
function signedPct(value: number): string {
  return (value > 0 ? "+" : value < 0 ? "−" : "") + formatDecimal(Math.abs(value)) + " %";
}

/** Для процентов и пунктов изменение — в п.п., иначе — в % от предыдущего бара. */
const changeText = computed((): string => {
  const candle = props.candle;
  if (!candle) return "";
  if (usesAbsSign.value && candle.chgAbs !== null) {
    const sign = candle.chgAbs > 0 ? "+" : candle.chgAbs < 0 ? "−" : "";
    return `${sign}${formatDecimal(Math.abs(candle.chgAbs))} п.п.`;
  }
  return candle.chgPct !== null ? signedPct(candle.chgPct) : "";
});

const changeClass = computed((): string => signClass(props.candle));

const lineCloseText = computed((): string => {
  if (!props.candle) return "";
  return formatChartUnitValue(props.candle.close, props.unit, props.synthetic?.precision ?? (props.unit === "г" ? 3 : 2));
});

const emit = defineEmits<{ openSettings: [] }>();
const infoOpen = ref(false);
/** Карточка расшифровки «Цикла КС» (?); взаимно исключает поповер «i». */
const ksHelpOpen = ref(false);
const info = computed(() => instrumentInfo(props.ticker));
const syntheticGuide = computed(() => getSyntheticGuide(props.ticker));
const syntheticSpec = computed(() => getSyntheticSpec(props.ticker));
watch(() => props.ticker, () => { infoOpen.value = false; });

function toggleKsHelp(): void {
  ksHelpOpen.value = !ksHelpOpen.value;
  if (ksHelpOpen.value) infoOpen.value = false;
}

function toggleInfo(): void {
  infoOpen.value = !infoOpen.value;
  if (infoOpen.value) ksHelpOpen.value = false;
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    infoOpen.value = false;
    ksHelpOpen.value = false;
  }
}
// Кроссхейр ушёл с баров «Цикла КС» — карточке не на чем стоять.
watch(() => props.ksCyclePoint, (p) => { if (p === null) ksHelpOpen.value = false; });
onMounted(() => { window.addEventListener("keydown", onKeydown); });
onUnmounted(() => { window.removeEventListener("keydown", onKeydown); });

/** TD-61: бейдж «⇒ /k» и его tooltip — текст из констант модуля chart-split-adjust. */
const splitBadge = computed(() => splitBadgeText(props.splitAdjustments ?? []));
const splitTooltip = computed(() => splitBadgeTooltip(props.splitAdjustments ?? []));
</script>

<template>
  <div class="tv-legend" data-testid="chart-legend">
    <div class="tv-legend-plate">
      <button type="button" class="tv-legend-info tv-legend-gear" aria-label="Настройки графика"
        title="Настройки графика" @click="emit('openSettings')">
        <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor"
          stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
      <button type="button" class="tv-legend-info" aria-label="Описание инструмента"
        :aria-expanded="infoOpen" title="Описание инструмента"
        @click="toggleInfo">i</button>
      <div class="tv-legend-data">
        <span class="tv-legend-ticker">{{ ticker }}</span>
        <span v-if="stale && !revalidating" class="tv-legend-cache"
          :title="`Показан кеш, последний бар ${lastTradeDate || 'нет данных'}; «Обновить» — синхронное обновление`">(кеш)</span>
        <span v-if="splitBadge" class="tv-legend-cache"
          :title="splitTooltip">{{ splitBadge }}</span>
        <ChartSyntheticBadge v-if="synthetic" :stats="synthetic" />
        <template v-if="candle">
          <span>{{ candle.date }}</span>
          <template v-if="isLine">
            <span class="tv-legend-pair">
              <span :class="closeClass">{{ lineCloseText }}</span>
            </span>
          </template>
          <template v-else>
            <span v-for="key in OHLC_KEYS" :key="key" class="tv-legend-pair">
              <span class="tv-muted">{{ OHLC_LABELS[key] }}</span>
              <span :class="key === 'close' ? closeClass : ''">{{ formatDecimal(candle[key]) }}</span>
            </span>
          </template>
          <span v-if="changeText" :class="changeClass">{{ changeText }}</span>
          <span v-if="formatVolume(candle.volume)" class="tv-muted">V {{ formatVolume(candle.volume) }}</span>
        </template>
        <span v-else-if="loading">Загрузка котировок…</span>
        <span v-for="item in indicators" :key="item.label" class="tv-legend-ind"
          :title="item.hint ?? undefined">
          <span :style="{ color: item.color }">{{ item.label }}</span>
          {{ item.value === null ? "—" : formatChartUnitValue(item.value, item.unit ?? "", item.precision ?? 2) }}</span>
        <span v-if="vpNote" class="tv-legend-vp" data-testid="chart-vp-legend">{{ vpNote }}</span>
        <ChartKsCycleBadge v-if="ksCyclePoint" :point="ksCyclePoint" class="tv-ksc-legend-row"
          :help-open="ksHelpOpen" @toggle-help="toggleKsHelp" />
      </div>
    </div>
    <!-- Вне плашек: у плашек backdrop-filter создаёт свой stacking-контекст,
         и поповер изнутри плашки перекрывался следующей плашкой индикаторов. -->
    <div v-if="infoOpen" class="tv-info-popover" :class="{ 'tv-info-popover--wide': Boolean(syntheticGuide) }"
      data-testid="chart-instrument-info" @wheel.stop>
      <div class="tv-info-head">
        <strong>{{ info.title }}</strong>
        <button type="button" class="tv-info-close" aria-label="Закрыть описание"
          @click="infoOpen = false">×</button>
      </div>
      <SyntheticGuideBody v-if="syntheticGuide" :guide="syntheticGuide"
        :formula-text="syntheticSpec?.formulaText" :legs="syntheticSpec?.legs"
        :unit-hint="syntheticSpec?.unitHint" />
      <p v-else>{{ info.description }}</p>
      <p v-if="syntheticGuide" class="syn-guide-foot">Дневные значения вычисляются на лету без записи в историю.</p>
    </div>
    <!-- Расшифровка «Цикла КС» — вне плашки (backdrop-filter создаёт stacking-контекст). -->
    <div v-if="ksHelpOpen && ksCyclePoint" class="tv-info-popover tv-info-popover--wide tv-ksc-popover"
      role="dialog" aria-label="Расшифровка «Цикла КС» простыми словами"
      data-testid="chart-ksc-human-popover" @wheel.stop>
      <KsCycleHumanBody :point="ksCyclePoint" @close="ksHelpOpen = false" />
    </div>
  </div>
</template>
