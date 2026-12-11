<script setup lang="ts">
import type { RotationSignalsResult, RotationSignalStatus } from "@shared/screener-types";

const props = defineProps<{
  signals: RotationSignalsResult;
}>();

const STATUS_LABEL: Record<RotationSignalStatus, string> = {
  red: "Стоп / Кэш",
  yellow: "Переход",
  green: "Сигнал",
  unknown: "Нет данных",
};
</script>

<template>
  <section class="scr-rot-card" aria-label="Радар перекладки капитала">
    <div class="scr-rot-head">
      <div>
        <div class="scr-rot-title-row">
          <span class="scr-rot-verdict" :class="`scr-rot-${props.signals.verdict.toLowerCase()}`">
            {{ props.signals.verdictLabelRu }}
          </span>
          <span v-if="props.signals.rusfarFallbackUsed" class="scr-stale-tag">
            RUSFAR ≈ КС (фоллбэк)
          </span>
        </div>
        <p class="scr-rot-summary">{{ props.signals.summaryRu }}</p>
        <p v-if="props.signals.dCapReminderRu" class="scr-rot-dcap">{{ props.signals.dCapReminderRu }}</p>
      </div>
      <div class="scr-rot-targets tabular-nums">
        <div>ФДМ: <strong>{{ props.signals.fdmTargetRangeRu }}</strong></div>
        <div>Акции: <strong>{{ props.signals.equityTargetRangeRu }}</strong></div>
        <div v-if="props.signals.ofzSampleCount > 0" class="scr-rot-sample">
          ОФЗ 3–5 л.: {{ props.signals.ofzSampleCount }} вып.
        </div>
      </div>
    </div>

    <div class="scr-rot-grid">
      <div v-for="ind in props.signals.indicators" :key="ind.id" class="scr-rot-item">
        <div class="scr-rot-item-head">
          <span class="scr-rot-label">{{ ind.labelRu }}</span>
          <span class="scr-rot-badge" :class="`scr-rot-st-${ind.status}`">
            {{ STATUS_LABEL[ind.status] }}
          </span>
        </div>
        <div class="scr-rot-actual tabular-nums">{{ ind.actualRu }}</div>
        <div class="scr-rot-rule">{{ ind.ruleRu }}</div>
      </div>
    </div>
  </section>
</template>
