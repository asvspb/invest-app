<script setup lang="ts">
import { computed, ref } from "vue";
import {
  CREDIT_STRESS_DISCLAIMER_RU, RECOVERY_PRESETS, RECOVERY_MIN_RATE, RECOVERY_MAX_RATE,
  impliedAnnualPdFromSpread, impliedCumulativePd, type BondCreditStress,
} from "@shared/credit-stress";

const props = defineProps<{ stress: BondCreditStress }>();
const DEFAULT_RECOVERY = RECOVERY_PRESETS[1] ?? 0.4;
const recoveryRate = ref(DEFAULT_RECOVERY);

const UI_TEXT = {
  TITLE: "Кредитный спред и риск-нейтральная PD",
  GSPREAD: "G-спред",
  PD_1Y: "PD 1 год",
  PD_CUM: "PD за срок",
  RECOVERY: "Уровень восстановления (R)",
  FLAG_LABEL: "Флаги стресса",
  NOT_APPLICABLE: "Оценка неприменима",
} as const;

const SEVERITY_LABEL: Record<BondCreditStress["severity"], string> = {
  calm: "Спокойно", elevated: "Повышенный", high: "Высокий", na: "—",
};

/** Клиентский пересчёт PD под выбранный R — 0 запросов. */
const pd1y = computed(() => impliedAnnualPdFromSpread(
  props.stress.gSpreadBps === null ? null : props.stress.gSpreadBps / 100, recoveryRate.value));
const pdCum = computed(() => impliedCumulativePd(pd1y.value, props.stress.horizonYears));
const horizonLabel = computed(() =>
  props.stress.horizonYears === null ? "—" : `${props.stress.horizonYears.toFixed(2)} г.`);
const zcycLabel = computed(() =>
  props.stress.zcycYtmPercent === null
    ? "—"
    : `${props.stress.zcycYtmPercent.toFixed(2)} %${props.stress.zcycClamped ? " (край кривой)" : ""}`);
const setRecovery = (value: number): void => { recoveryRate.value = value; };
</script>

<template>
  <section v-if="!props.stress.applicable" class="credit-stress" title="Рублёвая КБД к этой бумаге неприменима">
    <h4>{{ UI_TEXT.TITLE }}</h4>
    <p class="credit-stress-na">{{ UI_TEXT.NOT_APPLICABLE }}: {{ props.stress.notApplicableReasonRu ?? "—" }}</p>
  </section>
  <section v-else class="credit-stress">
    <h4>{{ UI_TEXT.TITLE }} · <span :class="`credit-stress-sev-${props.stress.severity}`">{{ SEVERITY_LABEL[props.stress.severity] }}</span></h4>
    <dl class="credit-stress-kv">
      <div>
        <dt>{{ UI_TEXT.GSPREAD }}</dt>
        <dd class="tabular-nums">
          {{ props.stress.gSpreadBps !== null ? `${props.stress.gSpreadBps} б.п.` : "—" }}
          <span class="credit-stress-muted">ZCYC(D) {{ zcycLabel }}</span>
        </dd>
      </div>
      <div><dt>{{ UI_TEXT.PD_1Y }}</dt><dd class="tabular-nums">{{ pd1y !== null ? (pd1y * 100).toFixed(2) + " %" : "—" }}</dd></div>
      <div>
        <dt>{{ UI_TEXT.PD_CUM }} ({{ horizonLabel }})</dt>
        <dd class="tabular-nums">{{ pdCum !== null ? (pdCum * 100).toFixed(2) + " %" : "—" }}</dd>
      </div>
    </dl>
    <div class="credit-stress-recovery">
      <span class="credit-stress-muted">{{ UI_TEXT.RECOVERY }}:</span>
      <button v-for="preset in RECOVERY_PRESETS" :key="preset" type="button"
        class="credit-stress-r-btn" :class="{ 'credit-stress-r-btn-active': recoveryRate === preset }"
        :title="`Пересчитать PD при R = ${(preset * 100).toFixed(0)} %`"
        @click="setRecovery(preset)">{{ (preset * 100).toFixed(0) }}%</button>
    </div>
    <div v-if="props.stress.flags.length > 0" class="credit-stress-flags">
      <span v-for="flag in props.stress.flags" :key="flag.id"
        class="credit-stress-flag" :class="`credit-stress-flag-${flag.severity}`" :title="flag.labelRu">{{ flag.labelRu }}</span>
    </div>
    <p class="credit-stress-disclaimer">{{ CREDIT_STRESS_DISCLAIMER_RU }} Клампы R ∈ [{{ RECOVERY_MIN_RATE }}; {{ RECOVERY_MAX_RATE }}].</p>
  </section>
</template>
