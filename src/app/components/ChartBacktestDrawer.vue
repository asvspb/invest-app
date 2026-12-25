<script setup lang="ts">
import { computed, ref } from "vue";
import { formatDecimal } from "@shared/format";
import { SURVIVORSHIP_BIAS_NOTE } from "@shared/macro-regime-series";
import type { BacktestResult, BacktestTrade, EntrySystem, ExitSystem } from "@shared/chart-backtest-types";
import type { BacktestConfig } from "./useChartBacktest";
import ChartBacktestEquitySvg from "./ChartBacktestEquitySvg.vue";

const props = defineProps<{
  result: BacktestResult | null;
  config: BacktestConfig;
  ticker: string;
  tf: string;
  showMarkers: boolean;
}>();
const emit = defineEmits<{
  close: [];
  patch: [patch: Partial<BacktestConfig>];
  reset: [];
  "update:showMarkers": [value: boolean];
  focusDate: [date: string];
}>();

type Tab = "summary" | "settings" | "trades";
const tab = ref<Tab>("summary");
const TAB_LABELS: Array<[Tab, string]> = [["summary", "Сводка"], ["settings", "Настройки"], ["trades", "Сделки"]];

const ENTRY_LABELS: Record<EntrySystem, string> = { combined: "Combined", breakout: "Breakout", pullback: "Pullback" };
const EXIT_LABELS: Record<ExitSystem, string> = { supertrend: "Pro Supertrend", donchian20: "Donchian 20", both: "Оба" };

const tradesNewestFirst = computed(() => (props.result ? [...props.result.trades].reverse() : []));

const FILTERS: Array<[keyof BacktestConfig, string]> = [
  ["useSma200Filter", "SMA 200"],
  ["useObvFilter", "Clean OBV: без оттока"],
  ["useRvolFilter", "RVOL ≥ 1.25×"],
  ["useAntiChase", "Анти-перегрев"],
  ["useFlatFilter", "Анти-боковик"],
  ["useRsFilter", "Mansfield RS > 0"],
  ["useMacroRegimeFilter", "Макро-фильтр (острый стресс)"],
];

const CASH_PRESETS: Array<[number, string]> = [[0, "0%"], [8, "8%"], [14, "14%"]];
const DIV_TAX_PRESETS: Array<[number, string]> = [[0, "0% (Gross)"], [13, "13%"], [15, "15%"]];
const isTqbr = computed(() => /\.TQBR$/.test(props.ticker));
/** Рублёвые инструменты (MOEX-индексы/акции/ОФЗ/валюты) — для подсказки про RUONIA. */
const isRubTicker = computed(() => /^[A-Z0-9.]+$/.test(props.ticker));
const trMeta = computed(() => props.result?.totalReturnMeta ?? null);

function fmtPct(value: number | null): string {
  return value === null ? "—" : `${value >= 0 ? "+" : "−"}${formatDecimal(Math.abs(value))} %`;
}
function patchCashYield(value: number): void {
  emit("patch", { cashYieldPct: Math.min(30, Math.max(0, value)), cashYieldMode: "fixed" });
}
function toggleRuonia(): void {
  emit("patch", { cashYieldMode: props.config.cashYieldMode === "ruonia" ? "fixed" : "ruonia" });
}
function pnlText(trade: BacktestTrade): string {
  return `${trade.pnlPct >= 0 ? "+" : "−"}${formatDecimal(Math.abs(trade.pnlPct))} %`;
}
function emitFilter(key: keyof BacktestConfig, event: Event): void {
  emit("patch", { [key]: (event.target as HTMLInputElement).checked } as Partial<BacktestConfig>);
}
</script>

<template>
  <aside class="tv-bt" role="complementary" aria-label="Тестер стратегий">
    <div class="tv-bt-head">
      <strong>Тестер стратегий · {{ ticker }} ({{ tf }})</strong>
      <div class="tv-bt-tabs" role="tablist">
        <button v-for="[id, label] in TAB_LABELS" :key="id" type="button" role="tab"
          :aria-selected="tab === id" class="tv-bt-tab" :class="{ 'tv-bt-tab-active': tab === id }"
          @click="tab = id">{{ label }}</button>
      </div>
      <label class="tv-bt-marker-toggle">
        <input type="checkbox" :checked="showMarkers" @change="emit('update:showMarkers', ($event.target as HTMLInputElement).checked)" />
        Сделки на графике
      </label>
      <button type="button" class="tv-sig-close" aria-label="Закрыть тестер" @click="emit('close')">✕</button>
    </div>

    <div v-if="tab === 'summary' && result" class="tv-bt-body">
      <div class="tv-bt-kpis">
        <div class="tv-bt-kpi"><span>Доходность</span><b :class="result.metrics.alphaPct !== null && result.metrics.alphaPct >= 0 ? 'up' : 'down'">{{ fmtPct(result.metrics.netProfitPct) }}</b><small>vs B&amp;H {{ fmtPct(result.metrics.buyHoldPct) }}</small></div>
        <div class="tv-bt-kpi"><span>Макс. просадка</span><b>{{ fmtPct(result.metrics.maxDrawdownPct) }}</b><small>vs B&amp;H {{ fmtPct(result.metrics.buyHoldMaxDrawdownPct) }}</small></div>
        <div class="tv-bt-kpi"><span>Profit Factor</span><b>{{ result.metrics.profitFactor === null ? "—" : formatDecimal(result.metrics.profitFactor) }}</b><small>{{ result.metrics.totalTrades }} сделок</small></div>
        <div class="tv-bt-kpi"><span>Win Rate / Payoff</span><b>{{ result.metrics.winRatePct === null ? "—" : `${formatDecimal(result.metrics.winRatePct)} %` }}</b><small>{{ result.metrics.payoffRatio === null ? "—" : formatDecimal(result.metrics.payoffRatio) }}</small></div>
        <div class="tv-bt-kpi"><span>Sharpe / Sortino</span><b>{{ result.metrics.sharpe === null ? "—" : formatDecimal(result.metrics.sharpe) }}</b><small>{{ result.metrics.sortino === null ? "—" : formatDecimal(result.metrics.sortino) }}</small></div>
        <div class="tv-bt-kpi"><span>MAR (Calmar)</span><b>{{ result.metrics.calmarRatio === null ? "—" : formatDecimal(result.metrics.calmarRatio) }}</b><small>CAGR / просадка</small></div>
        <div class="tv-bt-kpi"><span>Время в рынке</span><b>{{ result.metrics.exposurePct === null ? "—" : `${formatDecimal(result.metrics.exposurePct)} %` }}</b><small>комиссии {{ formatDecimal(result.metrics.totalFeesRub) }} ₽</small></div>
        <div class="tv-bt-kpi"><span>B&amp;H (по exposure)</span><b>{{ fmtPct(result.metrics.exposureMatchedPct) }}</b><small>пассив с той же долей в рынке</small></div>
      </div>
      <ChartBacktestEquitySvg :curve="result.equityCurve" :split-date="result.splitDate" />
      <table class="tv-bt-split">
        <tr><th>In-Sample (70 %)</th><td>{{ fmtPct(result.inSample.netProfitPct) }}</td><td>DD {{ fmtPct(result.inSample.maxDrawdownPct) }}</td><td>{{ result.inSample.tradesCount }} сделок</td></tr>
        <tr><th>Out-of-Sample (30 %)</th><td>{{ fmtPct(result.outOfSample.netProfitPct) }}</td><td>DD {{ fmtPct(result.outOfSample.maxDrawdownPct) }}</td><td>{{ result.outOfSample.tradesCount }} сделок</td></tr>
      </table>
      <div v-if="result.metrics.skippedByGapCount > 0" class="tv-bt-note">Пропущено входов по гэп-филтру: {{ result.metrics.skippedByGapCount }} (гэп &gt; 1.5×ATR или open за Supertrend-линией).</div>
      <div v-if="config.useMacroRegimeFilter" class="tv-bt-note tv-bt-macro-status">
        Отфильтровано макро-режимом: {{ result.metrics.skippedByMacroCount }} входов · покрытие {{ result.metrics.macroCoveragePct === null ? "—" : `${formatDecimal(result.metrics.macroCoveragePct)} %` }}.
        {{ SURVIVORSHIP_BIAS_NOTE }}
      </div>
      <div v-if="result.metrics.shortHistoryFallback" class="tv-bt-note">Мало истории для SMA 200 — фильтр заменён на EMA 20 &gt; SMA 50, результаты менее надёжны.</div>
      <div v-if="result.metrics.isUnsupportedTf" class="tv-bt-note">ТФ M/Y не поддержан: периоды индикаторов не нормированы по календарю — интерпретируйте метрики с осторожностью.</div>
      <div v-if="result.oosLowSample" class="tv-bt-note">Мало сделок на OOS-участке (&lt; 10) — статистика вне выборки ненадёжна.</div>
      <div v-if="config.cashYieldMode === 'ruonia'" class="tv-bt-note">Кэш: RUONIA (ЦБ){{ result.metrics.ruoniaCoveragePct !== null ? `, покрытие кривой ${formatDecimal(result.metrics.ruoniaCoveragePct)} %` : ", кривая недоступна — 0 %" }}.</div>
      <div v-if="trMeta?.enabled && trMeta.appliedCount > 0" class="tv-bt-note">Total Return: учтено дивидендов — {{ trMeta.appliedCount }} (НДФЛ {{ config.divTaxPct }} %).</div>
      <div v-if="trMeta?.unadjustedSplitWarning" class="tv-bt-note">⚠ Похоже на несклеенный сплит в ряду: {{ trMeta.unadjustedSplitDates.join(", ") }} — метрики могут быть искажены.</div>
      <div v-if="result.openPosition" class="tv-bt-note">
        Открыто: {{ result.openPosition.side === "long" ? "Long" : "Short" }} с {{ result.openPosition.entryDate }}
        · плавающий PnL {{ fmtPct(result.openPosition.unrealizedPct) }}
      </div>
      <div class="tv-bt-note" role="note">
        Историческая симуляция по ценам открытия следующего бара (open+1) с учётом комиссий,
        гэп-филтра входов и доходности кэша на свободный капитал; Straddle-сделки на границе
        IS/OOS не приписаны ни одному участку. Не является гарантией доходности и ИИР.
      </div>
    </div>

    <div v-else-if="tab === 'settings'" class="tv-bt-body">
      <label class="tv-bt-row"><span>Вход</span>
        <select :value="config.entrySystem" @change="emit('patch', { entrySystem: ($event.target as HTMLSelectElement).value as EntrySystem })">
          <option v-for="(label, id) in ENTRY_LABELS" :key="id" :value="id">{{ label }}</option>
        </select></label>
      <label class="tv-bt-row"><span>Выход</span>
        <select :value="config.exitSystem" @change="emit('patch', { exitSystem: ($event.target as HTMLSelectElement).value as ExitSystem })">
          <option v-for="(label, id) in EXIT_LABELS" :key="id" :value="id">{{ label }}</option>
        </select></label>
      <label class="tv-bt-row"><span>Комиссия, %</span>
        <input type="number" step="0.01" :value="config.commissionPct" @change="emit('patch', { commissionPct: Number(($event.target as HTMLInputElement).value) })" /></label>
      <label class="tv-bt-row"><span>Проскальзывание, bps</span>
        <input type="number" step="1" :value="config.slippageBps" @change="emit('patch', { slippageBps: Number(($event.target as HTMLInputElement).value) })" /></label>
      <label class="tv-bt-row"><span>Доходность кэша, %/год</span>
        <input type="number" step="0.5" min="0" max="30" :value="config.cashYieldPct" @change="patchCashYield(Number(($event.target as HTMLInputElement).value))" /></label>
      <div class="tv-bt-row"><span>Пресеты кэша</span>
        <button v-for="[value, label] in CASH_PRESETS" :key="value" type="button" class="btn btn-secondary btn-sm" @click="patchCashYield(value)">{{ label }}</button></div>
      <div class="tv-bt-row"><span>Переменная ставка</span>
        <button type="button" class="btn btn-secondary btn-sm" :aria-pressed="config.cashYieldMode === 'ruonia'" @click="toggleRuonia()">RUONIA (ЦБ)</button></div>
      <div v-if="config.cashYieldMode === 'ruonia' && !isRubTicker" class="tv-bt-note">RUONIA — рублёвая ставка; для не-RUB инструмента это аппроксимация безрисковой ставки.</div>
      <label v-if="isTqbr" class="tv-bt-row"><input type="checkbox" :checked="config.useTotalReturn" @change="emit('patch', { useTotalReturn: ($event.target as HTMLInputElement).checked })" /><span>Total Return (дивиденды в цене)</span></label>
      <div v-if="isTqbr && config.useTotalReturn" class="tv-bt-row"><span>НДФЛ с дивидендов</span>
        <button v-for="[value, label] in DIV_TAX_PRESETS" :key="value" type="button" class="btn btn-secondary btn-sm"
          @click="emit('patch', { divTaxPct: value })">{{ label }}</button></div>
      <label class="tv-bt-row"><input type="checkbox" :checked="config.allowShort" @change="emit('patch', { allowShort: ($event.target as HTMLInputElement).checked })" /><span>Шорты</span></label>
      <label class="tv-bt-row"><input type="checkbox" :checked="config.useVolSizing" @change="emit('patch', { useVolSizing: ($event.target as HTMLInputElement).checked })" /><span>Размер по волатильности ({{ config.riskPct }} % риска)</span></label>
      <div class="tv-bt-filters">
        <label v-for="[key, label] in FILTERS" :key="key" class="tv-bt-row">
          <input type="checkbox" :checked="config[key] as boolean" @change="emitFilter(key, $event)" /><span>{{ label }}</span>
        </label>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" @click="emit('reset')">Сбросить по умолчанию</button>
    </div>

    <div v-else class="tv-bt-body">
      <table class="tv-bt-trades">
        <thead><tr><th>№</th><th>Тип</th><th>Вход</th><th>Выход</th><th>Причина</th><th>PnL %</th><th>Баров</th></tr></thead>
        <tbody>
          <tr v-for="trade in tradesNewestFirst" :key="trade.id" tabindex="0"
            @click="emit('focusDate', trade.entryDate)" @keydown.enter="emit('focusDate', trade.entryDate)">
            <td>{{ trade.id }}</td><td>{{ trade.side === "long" ? "Long" : "Short" }}</td>
            <td>{{ trade.entryDate }}</td><td>{{ trade.exitDate }}</td><td>{{ trade.entryReason }}</td>
            <td :class="trade.pnlPct >= 0 ? 'up' : 'down'">{{ pnlText(trade) }}</td><td>{{ trade.barsHeld }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="tradesNewestFirst.length === 0" class="tv-bt-note">Сделок нет — ослабьте фильтры или смените режим входа.</p>
    </div>
  </aside>
</template>
