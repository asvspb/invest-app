<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import {
  CHART_TICKER_GROUPS,
  CHART_TIMEFRAME_OPTIONS,
  normalizeCustomTicker,
} from "./chart-tickers";
import { liveQuoteSource } from "./chart-live-source";

export type MaKey = "showEma20" | "showSma50" | "showSma200";
export interface MaStyle {
  color: string;
  lineWidth: 1 | 2 | 3 | 4;
}

const props = defineProps<{
  ticker: string;
  tf: ChartTimeframe;
  showSma50: boolean;
  showSma200: boolean;
  showEma20: boolean;
  showObv: boolean;
  showObvICalc: boolean;
  /** Инверсия сигналов OBV-iCalc: Bear-дивергенции выдаются как Bull и наоборот. */
  obvICalcInvert: boolean;
  showRs: boolean;
  seriesKind: "ohlc" | "line";
  maStyles: Record<MaKey, MaStyle>;
  loading: boolean;
  provider: string;
  source: string;
  cached: boolean;
  stale: boolean;
  /** Unix-мс следующего планового опроса живых котировок (0 — не запланирован). */
  nextPollAt: number;
  /** Полоса тикера («fast»/«slow») и момент реального обновления бара сервером. */
  quoteLane: string;
  barUpdatedAt: number;
    lagDays: number, lastTradeDate: string,
  /** Format error of the custom ticker input; rendered in the toast layer of the view. */
  customError: string;
}>();

const emit = defineEmits<{
  "update:ticker": [value: string];
  "update:tf": [value: ChartTimeframe];
  "update:provider": [value: string];
  "update:showSma50": [value: boolean];
  "update:showSma200": [value: boolean];
  "update:showEma20": [value: boolean];
  "update:showObv": [value: boolean];
  "update:showObvICalc": [value: boolean];
  "update:obvICalcInvert": [value: boolean];
  "update:showRs": [value: boolean];
  "update:customError": [value: string];
  "update:seriesKind": [value: "ohlc" | "line"];
  "update:maStyle": [key: MaKey, patch: Partial<MaStyle>];
  refresh: [];
}>();

const CUSTOM_ERROR_TEXT = "формат: SECID.TQBR, например SBER.TQBR";
const SOURCE_LABELS: Record<string, string> = {
  stooq: "Stooq", yahoo: "Yahoo Finance", moex_iss: "MOEX ISS", moex_forts: "MOEX FORTS",
  moex_forts_br: "MOEX FORTS (BR-фьючерс)", binance_paxg: "Binance PAXG (прокси)",
  binance_btc: "Binance BTCUSDT", fmp: "FMP", tiingo: "Tiingo", twelvedata: "Twelve Data",
  fred: "FRED", finnhub: "Finnhub", cbr: "ЦБ РФ", cbr_zcyc: "ЦБ РФ (КБД)",
  sqlite: "SQLite (локальный кеш)",
};

const custom = ref(""), indicatorsOpen = ref(false), providerOpen = ref(false);

const PROVIDERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "auto", label: "Авто" },
  { value: "tv", label: "TradingView" },
  { value: "moex", label: "MOEX ISS" },
  { value: "yahoo", label: "Yahoo Finance" },
  { value: "fmp", label: "FMP" },
  { value: "twelvedata", label: "Twelve Data" },
  { value: "fred", label: "FRED" },
  { value: "tiingo", label: "Tiingo" },
  { value: "stooq", label: "Stooq" },
];

function selectProvider(val: string): void {
  providerOpen.value = false;
  emit("update:provider", val);
}

type IndicatorKey = "showEma20" | "showSma50" | "showSma200" | "showObv" | "showObvICalc" | "showRs";
/** Popover rows in legend order; colours are the chart tokens of `chart-theme.ts`. */
const INDICATORS: Array<{ key: IndicatorKey; label: string; color: string }> = [
  { key: "showEma20", label: "EMA 20", color: "var(--color-primary)" },
  { key: "showSma50", label: "SMA 50", color: "var(--color-fetch)" },
  { key: "showSma200", label: "SMA 200", color: "var(--color-warning)" },
  { key: "showObv", label: "OBV", color: "var(--color-secondary)" },
  { key: "showObvICalc", label: "OBV-iCalc", color: "var(--color-warning)" },
  { key: "showRs", label: "IMOEX RS", color: "var(--color-fetch)" },
];

/** Пояснение в тултипе: последняя попытка и причина отставания. */
const sourceTitle = computed((): string =>
  [`Последний бар: ${props.lastTradeDate || "нет данных"}`]
    .concat(props.lagDays >= 2 ? ["данные отстают: провайдер отвечает с задержкой или недоступен"] : [])
    .join(" · "));

const enabledCount = computed((): number => INDICATORS.filter((item) => props[item.key]).length);

function sourceText(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

/** Источник последней живой котировки (может отличаться от источника истории). */
const liveSourceText = computed((): string => {
  const source = liveQuoteSource.value;
  return source ? sourceText(source) : "";
});

/** «по 10.12» — честнее, чем служебное слово «кеш». */
function lastBarText(date: string): string {
  const parts = date.split("-");
  return parts[1] && parts[2] ? `по ${parts[2]}.${parts[1]}` : "";
}

function submitCustom(): void {
  const value = normalizeCustomTicker(custom.value);
  if (!value) {
    emit("update:customError", CUSTOM_ERROR_TEXT);
    return;
  }
  emit("update:customError", "");
  emit("update:ticker", value);
}

const TOGGLE_EVENTS = {
  showEma20: "update:showEma20",
  showSma50: "update:showSma50",
  showSma200: "update:showSma200",
  showObv: "update:showObv",
  showObvICalc: "update:showObvICalc",
  showRs: "update:showRs",
} as const;

function toggle(item: { key: IndicatorKey }): void {
  const next = !props[item.key];
  emit(TOGGLE_EVENTS[item.key], next);
}

function closeOnOutside(event: PointerEvent): void {
  if (!(event.target instanceof Element)) return;
  if (!event.target.closest(".tv-indwrap")) indicatorsOpen.value = false;
  if (!event.target.closest(".tv-provwrap")) providerOpen.value = false;
}

/** While the popover is open, Escape closes only it (the view's handlers stay silent). */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || !indicatorsOpen.value) return;
  event.stopImmediatePropagation();
  indicatorsOpen.value = false;
}

watch([indicatorsOpen, providerOpen], ([ind, prov]) => {
  if (ind || prov) {
    document.addEventListener("pointerdown", closeOnOutside, true);
    window.addEventListener("keydown", onKeydown);
  } else {
    document.removeEventListener("pointerdown", closeOnOutside, true);
    window.removeEventListener("keydown", onKeydown);
  }
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", closeOnOutside, true);
  window.removeEventListener("keydown", onKeydown);
});

/* Отсчёт до планового обновления котировок: тикаем раз в секунду, пока вкладка открыта. */
const nowTick = ref(Date.now());
const tickTimer = setInterval(() => { nowTick.value = Date.now(); }, 1000);
onUnmounted(() => { clearInterval(tickTimer); });
// Циферблат: стрелка — оборот за минуту; кольцо статично у fast (1 мин), у slow (10 мин) тает на 1/10 в минуту.
const TIMER_RING_LEN = 2 * Math.PI * 8;
const FRESH_FLASH_MS = 2_000;
const timerFace = computed((): { offset: number; handX: number; handY: number; fresh: boolean } | null => {
  if (props.provider !== "auto") return null;
  const slow = props.quoteLane === "slow" && props.barUpdatedAt > 0;
  const cycleStart = slow ? props.barUpdatedAt : props.nextPollAt - 60_000;
  if (cycleStart <= 0) return null;
  const cycleS = slow ? 600 : 60;
  const elapsedS = Math.min((nowTick.value - cycleStart) / 1000, cycleS);
  const angle = ((elapsedS % 60) / 60) * 2 * Math.PI - Math.PI / 2;
  return {
    offset: slow ? TIMER_RING_LEN * (elapsedS / cycleS) : 0,
    handX: 10 + 6.5 * Math.cos(angle),
    handY: 10 + 6.5 * Math.sin(angle),
    fresh: nowTick.value - cycleStart < FRESH_FLASH_MS,
  };
});
</script>

<template>
  <div class="tv-topbar">
    <div class="tv-left">
      <select class="form-select tv-ticker" :value="ticker" aria-label="Инструмент"
        @change="emit('update:ticker', ($event.target as HTMLSelectElement).value)">
        <optgroup v-for="group in CHART_TICKER_GROUPS" :key="group.label" :label="group.label">
          <option v-for="item in group.items" :key="item.value" :value="item.value">{{ item.label }}</option>
        </optgroup>
        <option v-if="!CHART_TICKER_GROUPS.some((g) => g.items.some((i) => i.value === ticker))"
          :value="ticker">{{ ticker }}</option>
      </select>
      <form class="tv-custom" @submit.prevent="submitCustom">
        <input class="form-control tv-custom-input" v-model="custom" spellcheck="false" placeholder="SBER.TQBR"
          aria-label="Своя акция MOEX" @input="emit('update:customError', '')" />
        <button type="submit" class="btn btn-secondary btn-sm" aria-label="Открыть свой тикер">→</button>
      </form>
      <span class="tv-sep" aria-hidden="true"></span>
      <div class="data-seg-group" role="group" aria-label="Период свечей">
        <button v-for="option in CHART_TIMEFRAME_OPTIONS" :key="option.value" type="button"
          class="data-seg-btn" :class="{ 'data-seg-active': tf === option.value }"
          :aria-pressed="tf === option.value" @click="emit('update:tf', option.value)">
          {{ option.label }}</button>
      </div>
      <span class="tv-sep" aria-hidden="true"></span>
      <div class="data-seg-group" role="group" aria-label="Тип графика">
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': seriesKind === 'ohlc' }"
          :aria-pressed="seriesKind === 'ohlc'" @click="emit('update:seriesKind', 'ohlc')">Свечи</button>
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': seriesKind === 'line' }"
          :aria-pressed="seriesKind === 'line'" @click="emit('update:seriesKind', 'line')">Линия</button>
      </div>
      <span class="tv-sep" aria-hidden="true"></span>
      <div class="tv-indwrap">
        <button type="button" class="btn btn-secondary btn-sm" :aria-expanded="indicatorsOpen"
          aria-haspopup="true" data-testid="chart-indicators-toggle"
          @click="indicatorsOpen = !indicatorsOpen">Индикаторы · {{ enabledCount }} ▾</button>
        <div v-if="indicatorsOpen" class="tv-popover" role="group" aria-label="Индикаторы">
          <div v-for="item in INDICATORS" :key="item.key" class="tv-popover-item">
            <label class="tv-popover-label">
              <input type="checkbox" :checked="props[item.key]" @change="toggle(item)" />
              <span class="tv-dot" :style="{ background: item.key in props.maStyles ? props.maStyles[item.key].color : item.color }" aria-hidden="true"></span>
              {{ item.label }}
            </label>
            <template v-if="item.key in props.maStyles">
              <input type="color" class="tv-ma-color" :value="props.maStyles[item.key].color"
                :aria-label="`Цвет ${item.label}`"
                @input="emit('update:maStyle', item.key, { color: ($event.target as HTMLInputElement).value })" />
              <select class="tv-ma-width" :value="props.maStyles[item.key].lineWidth"
                :aria-label="`Толщина ${item.label}`"
                @change="emit('update:maStyle', item.key, { lineWidth: Number(($event.target as HTMLSelectElement).value) as 1 | 2 | 3 | 4 })">
                <option v-for="w in [1, 2, 3, 4]" :key="w" :value="w">{{ w }}px</option>
              </select>
            </template>
            <label v-else-if="item.key === 'showObvICalc'" class="tv-popover-label tv-popover-sub">
              <input type="checkbox" :checked="props.obvICalcInvert" aria-label="Инвертировать Bull/Bear"
                @change="emit('update:obvICalcInvert', !props.obvICalcInvert)" />
              Инвертировать Bull/Bear
            </label>
          </div>
        </div>
      </div>
    </div>
    <div class="tv-right">
      <!-- stale — служебный признак в data-атрибуте: в интерфейсе не показываем. -->
      <div v-if="sourceText(source)" class="tv-indwrap tv-provwrap">
        <button type="button" class="tv-source tv-source-btn" data-testid="chart-source"
          :class="{ 'tv-source-late': lagDays >= 2 }" :data-stale="stale ? 'true' : undefined"
          :title="sourceTitle" :aria-expanded="providerOpen" @click="providerOpen = !providerOpen">
          <span class="tv-source-text">{{ sourceText(source) }}</span>
          <span v-if="liveSourceText && liveSourceText !== sourceText(source)"
            class="tv-source-live" title="Источник последней живой котировки">{{ liveSourceText }}</span>
          <span v-if="lastBarText(lastTradeDate)">{{ lastBarText(lastTradeDate) }}</span>
          <span aria-hidden="true">▾</span>
        </button>
        <div v-if="providerOpen" class="tv-popover tv-popover-right" role="menu" aria-label="Провайдер котировок">
          <button v-for="p in PROVIDERS" :key="p.value" type="button" class="tv-popover-item tv-prov-item"
            :class="{ 'tv-prov-active': provider === p.value }" role="menuitem"
            @click="selectProvider(p.value)">{{ p.label }}</button>
        </div>
      </div>
      <button type="button" class="tv-rail-btn" :disabled="loading" aria-label="Обновить" title="Обновить"
        @click="emit('refresh')">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
      </button>
      <svg v-if="timerFace !== null" class="tv-refresh-timer" data-testid="chart-refresh-timer" width="18" height="18"
        viewBox="0 0 20 20" role="img" :aria-label="quoteLane === 'slow' ? 'Цикл обновления котировок — 10 минут' : 'Цикл обновления котировок — 1 минута'">
        <circle class="tv-timer-track" cx="10" cy="10" :r="8" />
        <circle class="tv-timer-ring" :class="{ 'tv-timer-fresh': timerFace.fresh }" cx="10" cy="10" :r="8" :stroke-dasharray="TIMER_RING_LEN.toFixed(2)"
          :stroke-dashoffset="timerFace.offset.toFixed(2)" />
        <line class="tv-timer-hand" x1="10" y1="10" :x2="timerFace.handX.toFixed(2)" :y2="timerFace.handY.toFixed(2)" />
        <circle class="tv-timer-dot" cx="10" cy="10" r="1.2" />
      </svg>
    </div>
  </div>
</template>
