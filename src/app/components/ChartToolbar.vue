<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { getSyntheticSpec, isSyntheticTicker } from "@shared/synthetic-series";
import { CHART_TIMEFRAME_OPTIONS, normalizeCustomTicker } from "./chart-tickers";
import { liveQuoteSource } from "./chart-live-source";
import ChartIndicatorsPopover from "./ChartIndicatorsPopover.vue";
import ChartTickerSelect from "./ChartTickerSelect.vue";
import type { SignalVerdict } from "./useChartIndicators";
import type { ChartIndicatorFlags } from "./useChartIndicators";

// MaKey/MaStyle — SSOT в chart-view-model.ts (TD-78 #3): один источник контракта.
import { type MaKey, type MaStyle } from "./chart-view-model";

const props = defineProps<{
  ticker: string;
  tf: ChartTimeframe;
  /** Все флаги индикаторов (localStorage) — из useChartIndicators. */
  flags: ChartIndicatorFlags;
  /** Сводный вердикт «Сигналов»; null = фоновый дорасчёт после смены тикера. */
  verdict: SignalVerdict | null;
  /** Открыта ли панель «Разбор сигналов». */
  signalsOpen: boolean;
  /** Открыта ли шторка «Тестер стратегий». */
  backtestOpen: boolean;
  /** Маркеры сделок включены (индикаторная точка на кнопке). */
  showTradeMarkers: boolean;
  seriesKind: "ohlc" | "line";
  maStyles: Record<MaKey, MaStyle>;
  loading: boolean;
  provider: string;
  source: string;
  cached: boolean;
  stale: boolean;
  /** Фоновое обновление провайдером идёт — иконка «Обновить» мягко вращается. */
  revalidating: boolean;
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
  patch: [patch: Partial<ChartIndicatorFlags>];
  "update:signalsOpen": [value: boolean];
  "update:backtestOpen": [value: boolean];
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
  cbr_keyrate: "ЦБ РФ (ключевая ставка)",
  synthetic: "Синтетика",
  sqlite: "SQLite (локальный кеш)",
};

const isSynthetic = computed((): boolean => isSyntheticTicker(props.ticker));
const syntheticSpec = computed(() => getSyntheticSpec(props.ticker));

const custom = ref(props.ticker), indicatorsOpen = ref(false), providerOpen = ref(false);
// Единый источник поля ручного ввода: при смене тикера (селект/переход) поле показывает актуальный тикер.
watch(() => props.ticker, (value) => { custom.value = value; });

const PROVIDERS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "auto", label: "Авто" }, { value: "tv", label: "TradingView" }, { value: "moex", label: "MOEX ISS" },
  { value: "yahoo", label: "Yahoo Finance" }, { value: "fmp", label: "FMP" }, { value: "twelvedata", label: "Twelve Data" },
  { value: "fred", label: "FRED" }, { value: "tiingo", label: "Tiingo" }, { value: "stooq", label: "Stooq" },
];

function selectProvider(val: string): void { providerOpen.value = false; emit("update:provider", val); }

/** Пояснение в тултипе: последняя попытка и причина отставания. */
const sourceTitle = computed((): string => {
  if (syntheticSpec.value) {
    return `${syntheticSpec.value.formulaText} (${syntheticSpec.value.legs.join(", ")}) · последний бар: ${props.lastTradeDate || "нет данных"}`;
  }
  return [`Последний бар: ${props.lastTradeDate || "нет данных"}`, ...(props.lagDays >= 2 ? ["данные отстают: провайдер отвечает с задержкой или недоступен"] : [])].join(" · ");
});

const enabledCount = computed((): number =>
  Number(props.flags.ema20) + Number(props.flags.sma50) + Number(props.flags.sma200)
  + Number(props.flags.volume) + Number(props.flags.obv) + Number(props.flags.rsi) + Number(props.flags.atr) + Number(props.flags.rs));

function sourceText(source: string): string { return SOURCE_LABELS[source] ?? source; }
const liveSourceText = computed((): string => (liveQuoteSource.value ? sourceText(liveQuoteSource.value) : ""));

/** «по 10.12» — честнее, чем служебное слово «кеш». */
function lastBarText(date: string): string { const parts = date.split("-"); return parts[1] && parts[2] ? `по ${parts[2]}.${parts[1]}` : ""; }


function submitCustom(): void {
  const value = normalizeCustomTicker(custom.value);
  if (!value) { emit("update:customError", CUSTOM_ERROR_TEXT); return; }
  emit("update:customError", "");
  emit("update:ticker", value);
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

function syncPopoverListeners(open: boolean): void {
  const toggle = open ? "addEventListener" : "removeEventListener";
  document[toggle]("pointerdown", closeOnOutside, true);
  window[toggle]("keydown", onKeydown);
}

watch([indicatorsOpen, providerOpen], ([ind, prov]) => syncPopoverListeners(ind || prov));
onUnmounted(() => syncPopoverListeners(false));

/* Отсчёт до планового обновления котировок: тикаем раз в секунду, пока вкладка открыта. */
const nowTick = ref(Date.now());; const tickTimer = setInterval(() => { nowTick.value = Date.now(); }, 1000);
onUnmounted(() => { clearInterval(tickTimer); });
// Циферблат: стрелка — оборот за минуту; кольцо статично у fast (1 мин), у slow (10 мин) тает на 1/10 в минуту.
const TIMER_RING_LEN = 2 * Math.PI * 8;
const FRESH_FLASH_MS = 2_000;
const timerFace = computed((): { offset: number; handX: number; handY: number; fresh: boolean } | null => {
  if (props.provider !== "auto" || isSynthetic.value) return null;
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
      <ChartTickerSelect :model-value="ticker" @update:model-value="emit('update:ticker', $event)" />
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
          :disabled="isSynthetic" :title="isSynthetic ? 'Для синтетических рацио доступен только линейный график' : undefined"
          :aria-pressed="seriesKind === 'ohlc'" @click="emit('update:seriesKind', 'ohlc')">Свечи</button>
        <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': seriesKind === 'line' }"
          :aria-pressed="seriesKind === 'line'" @click="emit('update:seriesKind', 'line')">Линия</button>
      </div>
      <span class="tv-sep" aria-hidden="true"></span>
      <div class="tv-indwrap">
        <button type="button" class="btn btn-secondary btn-sm" :aria-expanded="indicatorsOpen"
          aria-haspopup="true" data-testid="chart-indicators-toggle"
          @click="indicatorsOpen = !indicatorsOpen">Индикаторы · {{ enabledCount }} ▾</button>
        <ChartIndicatorsPopover v-if="indicatorsOpen" :flags="flags" :ma-styles="maStyles"
          @patch="emit('patch', $event)" @ma-style="(key, p) => emit('update:maStyle', key, p)" @close="indicatorsOpen = false" />

      </div>
    </div>
    <div class="tv-right">
      <button type="button" class="btn btn-secondary btn-sm" :aria-expanded="signalsOpen" aria-haspopup="true"
        data-testid="chart-signals-toggle" title="Разбор сигналов по 5 осям" @click="emit('update:signalsOpen', !signalsOpen)">
        <span class="tv-sig-dot" :class="verdict ?? ''" aria-hidden="true"></span> Сигналы
      </button>
      <button type="button" class="btn btn-secondary btn-sm" :aria-expanded="backtestOpen" aria-haspopup="true"
        :disabled="isSynthetic"
        data-testid="chart-backtest-toggle"
        :title="isSynthetic ? 'Тестер недоступен для синтетических рацио' : 'Тестер стратегий (бэктест Pro 5-Axis)'"
        @click="!isSynthetic && emit('update:backtestOpen', !backtestOpen)">
        <span v-if="showTradeMarkers" class="tv-sig-dot" style="background: var(--color-primary)" aria-hidden="true"></span> Тестер
      </button>
      <!-- stale — служебный признак в data-атрибуте: в интерфейсе не показываем. -->
      <div v-if="sourceText(source)" class="tv-indwrap tv-provwrap">
        <button type="button" class="tv-source tv-source-btn" data-testid="chart-source"
          :class="{ 'tv-source-late': lagDays >= 2 }" :data-stale="stale ? 'true' : undefined"
          :title="sourceTitle" :aria-expanded="isSynthetic ? undefined : providerOpen"
          :disabled="isSynthetic" @click="!isSynthetic && (providerOpen = !providerOpen)">
          <span class="tv-source-text">{{ sourceText(source) }}</span>
          <span v-if="liveSourceText && liveSourceText !== sourceText(source)"
            class="tv-source-live" title="Источник последней живой котировки">{{ liveSourceText }}</span>
          <span v-if="lastBarText(lastTradeDate)">{{ lastBarText(lastTradeDate) }}</span>
          <span v-if="!isSynthetic" aria-hidden="true">▾</span>
        </button>
        <div v-if="providerOpen && !isSynthetic" class="tv-popover tv-popover-right" role="menu" aria-label="Провайдер котировок">
          <button v-for="p in PROVIDERS" :key="p.value" type="button" class="tv-popover-item tv-prov-item"
            :class="{ 'tv-prov-active': provider === p.value }" role="menuitem"
            @click="selectProvider(p.value)">{{ p.label }}</button>
        </div>
      </div>
      <button type="button" class="tv-rail-btn" :class="{ 'tv-rail-spinning': revalidating }"
        :disabled="loading" :aria-busy="revalidating || undefined"
        :title="revalidating ? 'Обновляется в фоне…' : 'Обновить'" aria-label="Обновить"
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
