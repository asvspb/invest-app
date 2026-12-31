<script setup lang="ts">
import { computed } from "vue";
import {
  formatExcessPct, formatPctValue, formatProbPct,
} from "../../shared/gli-view-model";
import type { GliHorizonForecast } from "../../shared/gli-model-types";
import type { GliBookAuditPayload } from "../../shared/gli-view-model";

const props = defineProps<{ horizon: GliHorizonForecast; bookAudit: GliBookAuditPayload | null }>();

const REASON_LIMIT = 3;
const rangeBar = computed(() => {
  const { p10Log, pointLog, p90Log } = props.horizon;
  if (p10Log === null || pointLog === null || p90Log === null) return null;
  // Лог-единицы → проценты (exp), шкала симметричная в процентах.
  const pct = (log: number): number => (Math.exp(log) - 1) * 100;
  const p10p = pct(p10Log);
  const pointp = pct(pointLog);
  const p90p = pct(p90Log);
  const bound = Math.max(1, Math.ceil(Math.max(Math.abs(p10p), Math.abs(pointp), Math.abs(p90p))));
  const toPos = (v: number): number => ((v + bound) * 50) / bound;
  return { leftPct: toPos(p10p), widthPct: toPos(p90p) - toPos(p10p), pointPct: toPos(pointp) };
});const statusRu = computed(() => props.horizon.abstainReasons.length > 0
  ? props.horizon.abstainReasons.slice(0, REASON_LIMIT).join(", ")
  : props.horizon.status === "above_baseline" ? "Выше базы" : "Ниже базы");
const vol = computed(() => props.horizon.volatility);
const volLabel = computed(() => vol.value.modelUsed === "har_rv_x" ? "HAR-RV-X" : "HAR-RV");
const volRegimeRu = computed(() => vol.value.regime === "compression"
  ? "Сжатие" : vol.value.regime === "expansion" ? "Расширение" : "Нормальный");
const channels = computed(() => Object.entries(props.horizon.channelCovers)
  .map(([id, covers]) => ({ id, covers })));
const channelTitle = (id: string): string => ({ exchange: "Биржа 0.1%", fund: "БПИФ 1.0%", oms: "ОМС 1.5%", bars: "Слитки 6.0%" })[id] ?? id;
const drivers = computed(() => props.horizon.topDrivers);
const oos = computed(() => props.horizon.oosPost2022);
const auditSummary = computed(() => props.bookAudit?.summaries ?? []);
const auditOpen = computed(() => props.bookAudit?.polymarketGold ?? []);
const fmtSigned = (v: number | null): string => v === null ? "—" : formatExcessPct(v);
</script>

<template>
  <section class="gli-card gli-horizon">
    <h4 class="gli-card-title">Горизонт {{ horizon.horizonDays }} дн. · {{ statusRu }}</h4>
    <div class="gli-point-row">
      <span class="gli-point-value">{{ fmtSigned(horizon.pointLog) }}</span>
      <span class="gli-prob">P(>0): {{ formatProbPct(horizon.probUp) }}</span>
    </div>
    <div v-if="rangeBar" class="gli-range-bar">
      <div class="gli-range-fill" :style="{ left: rangeBar.leftPct + '%', width: rangeBar.widthPct + '%' }" />
      <div class="gli-range-zero" />
      <div class="gli-range-point" :style="{ left: rangeBar.pointPct + '%' }" />
    </div>
    <div class="gli-range-labels">[{{ fmtSigned(horizon.p10Log) }} … {{ fmtSigned(horizon.p90Log) }}] · p50 {{ fmtSigned(horizon.p50Log) }}</div>
    <div class="gli-vol-block">
      <span class="gli-vol-title">{{ volLabel }}: {{ formatPctValue(vol.annualVolForecast) }} годовых · {{ volRegimeRu }}</span>
      <span class="gli-vol-extra">P(|Δ| > 1.5·ATR20): {{ formatProbPct(vol.bigMoveProb) }}</span>
    </div>
    <div class="gli-channel-row">
      <span v-for="c in channels" :key="c.id" class="gli-channel-chip" :class="{ 'gli-channel-covers': c.covers }">
        {{ channelTitle(c.id) }}: {{ c.covers ? "покрывает" : "нет" }}
      </span>
    </div>
    <div class="gli-drivers">
      <span v-for="d in drivers" :key="d.factorId" class="gli-driver-chip">
        {{ d.factorId }}: {{ d.shapleyLog >= 0 ? "+" : "" }}{{ d.shapleyLog.toFixed(4) }}
      </span>
      <span v-if="drivers.length === 0" class="gli-driver-chip">Драйверы недоступны</span>
    </div>
    <div class="gli-invalidation">{{ horizon.invalidationRu }}</div>
    <div class="gli-oos-row">
      OOS post-2022: DM t {{ oos.dmTStatVsAr.toFixed(2) }} · RMSE-доля {{ oos.oosRmseRatio.toFixed(3) }} ·
      BSS {{ formatPctValue(oos.brierSkillScore) }} · Net Ann {{ formatPctValue(oos.netReturnAnn) }} ·
      Покрытие 80% {{ formatProbPct(oos.conformalCoverage80) }}
    </div>
    <div class="gli-audit">
      <span class="gli-audit-title">Аудит в Книге прогнозов</span>
      <div v-for="s in auditSummary" :key="s.source" class="gli-audit-row">
        {{ s.source }}: всего {{ s.totalCount }} · оценено {{ s.evaluatedCount }} ·
        MAE {{ s.mae === null ? "—" : s.mae.toFixed(2) }} · Brier {{ s.avgBrier === null ? "—" : s.avgBrier.toFixed(3) }}
      </div>
      <div v-for="p in auditOpen" :key="p.author + p.targetDate" class="gli-audit-row">
        {{ p.author }} → {{ p.targetDate }} · P {{ formatProbPct(p.probability) }}
      </div>
      <div v-if="auditSummary.length === 0 && auditOpen.length === 0" class="gli-audit-row">Записей о золоте в Книге пока нет</div>
    </div>
  </section>
</template>
