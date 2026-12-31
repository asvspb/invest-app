<script setup lang="ts">
import { computed, ref, type AxisState, type InsightKind, type SignalReport } from "vue";
import { AXIS_LABELS, type AxisId } from "@shared/chart-indicator-guide-text";
import { VOLATILITY_REGIME_LABELS } from "@shared/chart-signal-guide";
import { useChartMacroContext } from "./useChartMacroContext";
import { activeChartTicker } from "./chart-initial-ticker";
import ChartGliBadge from "./ChartGliBadge.vue";

const props = defineProps<{ report: SignalReport; flags: Record<string, boolean> }>();
const emit = defineEmits<{ toggle: [toggleId: string]; close: [] }>();

const isXauUsd = computed(() => activeChartTicker.value === "xauusd");

const MACRO_TITLES: Record<string, string> = {
  calm: "Спокойно", elevated: "Повышенное напряжение", stress: "Высокое напряжение", na: "Нет данных",
};
const { context: macro, loading: macroLoading } = useChartMacroContext();
const macroGuideOpen = ref(false);

const stopLevelText = computed((): string => {
  const st = props.report.stopLevel;
  if (!st) return "";
  const pct = `${st.pct > 0 ? "+" : st.pct < 0 ? "−" : ""}${Math.abs(st.pct).toFixed(1)} %`;
  return `${st.price.toFixed(2)} (${pct})`;
});

const KIND_TITLES: Record<InsightKind, string> = {
  confirm: "Подтверждение",
  opportunity: "Возможность",
  warning: "Предостережение",
  conflict: "Конфликт",
};

/** toggleId оси → чекбокс поповера; ATR-ось включит слой ATR (легенда), RSI — панель. */
const SHOW_LABEL: Record<string, string> = {
  sma200: "SMA 200", rsi: "RSI 14", obv: "Clean OBV", atr: "ATR %", rs: "RS к IMOEX",
};

const axes = computed(() => props.report.axes);
function axisLabel(id: AxisId): string { return AXIS_LABELS[id]; }
function showLabel(axis: AxisState): string { return SHOW_LABEL[axis.toggleId] ?? axis.toggleId; }
function axisBadge(axis: AxisState): string {
  if (axis.role === "modifier") return "Режим · риск";
  return axis.role === "filter" ? "Фильтр · 10%" : `${axis.weightPct}%`;
}
</script>

<template>
  <aside class="tv-sig" role="complementary" aria-label="Разбор сигналов">
    <div class="tv-sig-head">
      <span class="tv-sig-dot" :class="report.verdict" aria-hidden="true"></span>
      <span class="tv-sig-verdict">{{ report.verdictText }}</span>
      <button type="button" class="tv-sig-close" aria-label="Закрыть разбор сигналов" @click="emit('close')">✕</button>
    </div>
    <div class="tv-sig-count">Согласованность: {{ report.availableAxes }} из {{ axes.length }} осей · Баланс: {{ report.weightedScorePct > 0 ? "+" : "" }}{{ report.weightedScorePct }} %<template v-if="report.volatilityRegime"> · Режим · риск: {{ VOLATILITY_REGIME_LABELS[report.volatilityRegime] }}</template></div>
    <p class="tv-sig-verdict-note">{{ report.verdictInterpretation }}</p>
    <div v-if="report.stopLevel" class="tv-sig-card tv-sig-kind-warning">
      <div class="tv-sig-card-title">Уровень отмены идеи (Pro Supertrend)</div>
      <p>{{ stopLevelText }}<template v-if="report.donchianPosPct !== null"> · DC {{ Math.round(report.donchianPosPct) }} %</template><template v-if="report.isSqueeze"> · Squeeze</template></p>
      <p class="tv-sig-watch-next">Что смотреть дальше: {{ report.watchNext.verdict }}</p>
    </div>
    <p v-else class="tv-sig-watch-next">Что смотреть дальше: {{ report.watchNext.verdict }}</p>

    <div class="tv-sig-macro" :class="`macro-${macro.tone}`" role="note">
      <div class="tv-sig-macro-head">
        <span class="tv-sig-dot" :class="`tv-sig-macro-dot-${macro.tone}`" aria-hidden="true"></span>
        <strong>Макро-фон (6-я ось, справочно)</strong>
        <button type="button" class="tv-ind-help" aria-label="Как читать макро-фон"
          @click="macroGuideOpen = !macroGuideOpen">?</button>
      </div>
      <div class="tv-sig-macro-line">{{ macroLoading && !macro.available ? "Загрузка…" : macro.headline }}
        <template v-if="macro.available"> · {{ MACRO_TITLES[macro.tone] }}</template></div>
      <div v-if="macro.tags.length > 0" class="tv-sig-macro-tags">
        <span v-for="tag in macro.tags" :key="tag" class="tv-sig-macro-tag">{{ tag }}</span>
      </div>
      <p v-if="macroGuideOpen" class="tv-sig-macro-guide">{{ macro.guideText }}</p>
    </div>

    <ChartGliBadge v-if="isXauUsd" :open="true" />

    <div v-for="insight in report.insights" :key="insight.id" class="tv-sig-card" :class="`tv-sig-kind-${insight.kind}`">
      <div class="tv-sig-card-title">{{ KIND_TITLES[insight.kind] }}: {{ insight.title }}</div>
      <p>{{ insight.detail }}</p>
    </div>
    <p class="tv-sig-watch-next">Что смотреть дальше: {{ report.watchNext.insights }}</p>

    <div v-for="axis in axes" :key="axis.id" class="tv-sig-axis">
      <span class="tv-sig-dot" :class="axis.tone" aria-hidden="true"></span>
      <div class="tv-sig-axis-body">
        <div class="tv-sig-axis-title">
          <strong>{{ axis.title }}</strong>
          <span class="tv-sig-axis-name">{{ axisLabel(axis.id) }} · {{ axisBadge(axis) }}</span>
        </div>
        <div class="tv-sig-axis-detail">{{ axis.detail }}</div>
      </div>
      <button v-if="axis.tone !== 'unavailable'" type="button" class="tv-sig-show"
        :aria-label="`${flags[axis.toggleId] ? 'Скрыть' : 'Показать'} ${showLabel(axis)}`"
        @click="emit('toggle', axis.toggleId)">{{ flags[axis.toggleId] ? 'Скрыть' : 'Показать' }}</button>
    </div>

    <p class="tv-sig-watch-next">Что смотреть дальше: {{ report.watchNext.axes }}</p>
    <div class="tv-sig-disclaimer" role="note">
      Автоматическая оценка по 5 осям — не инвестиционная рекомендация. Проверяйте связки
      на истории в Тестере стратегий и учитывайте горизонт.
    </div>
  </aside>
</template>
