<script setup lang="ts">
import { computed, type AxisState, type InsightKind, type SignalReport } from "vue";
import { AXIS_LABELS, type AxisId } from "@shared/chart-indicator-guide-text";
import { VOLATILITY_REGIME_LABELS } from "@shared/chart-signal-guide";

const props = defineProps<{ report: SignalReport; flags: Record<string, boolean> }>();
const emit = defineEmits<{ toggle: [toggleId: string]; close: [] }>();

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
