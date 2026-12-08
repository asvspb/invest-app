<script setup lang="ts">
import { computed, ref } from "vue";
import AppModal from "./ui/AppModal.vue";
import {
  computePolicyDiff,
  formatCompactWeights,
  parseGateStatus,
  usePolicyHistory,
} from "./usePolicyHistory";

interface PolicyRow {
  id: number;
  version_label: string;
  approved_at: string;
  as_of_date: string;
  is_active: number;
  weights_json: string;
  gates_json: string;
  d_stop: number;
  d_buffer: number;
  anchor_key_rate?: number;
}

const props = defineProps<{
  policies: PolicyRow[];
  activePolicy: PolicyRow | null;
  onActivated: () => Promise<void>;
}>();

const emit = defineEmits<{
  close: [];
  activated: [payload: { versionLabel: string; changed: boolean }];
}>();

const { activatingId, policyError, clearError, activatePolicy } = usePolicyHistory(
  async () => {
    await props.onActivated();
  },
);

const pendingPolicy = ref<PolicyRow | null>(null);

const dateOnly = (iso: string): string => iso.slice(0, 10);
const stopPct = (row: PolicyRow): string => (row.d_stop * 100).toFixed(0);
const gateBadge = (row: PolicyRow): { text: string; cls: string } | null => {
  const status = parseGateStatus(row.gates_json);
  if (status === "—") return null;
  const cls = status === "PASS" ? "pf-gate-pass" : status === "FAIL" ? "pf-gate-fail" : "pf-gate-warn";
  return { text: status, cls };
};

const pendingDiff = computed(() =>
  pendingPolicy.value === null ? null : computePolicyDiff(props.activePolicy, pendingPolicy.value),
);

function requestActivate(policy: PolicyRow): void {
  pendingPolicy.value = policy;
  clearError();
}

async function confirmActivate(): Promise<void> {
  const target = pendingPolicy.value;
  if (target === null) return;
  const { ok, changed } = await activatePolicy(target);
  if (!ok) return;
  pendingPolicy.value = null;
  emit("activated", { versionLabel: target.version_label, changed });
}
</script>

<template>
  <section class="pf-policy-history" aria-label="История политик">
    <div class="pf-policy-head">
      <h3>История политик ({{ props.policies.length }})</h3>
      <button type="button" class="btn btn-secondary btn-sm" @click="emit('close')">Свернуть</button>
    </div>
    <p v-if="props.policies.length === 0" class="empty-state">
      Сохранённых политик пока нет. Утвердите первую политику на вкладке
      «Советник → Гейты G1–G8».
    </p>
    <ul v-else class="pf-policy-list">
      <li v-for="policy in props.policies" :key="policy.id" class="pf-policy-row"
        :class="{ 'pf-policy-active': policy.is_active === 1 }">
        <div class="pf-policy-main">
          <span class="pf-policy-label">{{ policy.version_label }}</span>
          <span v-if="policy.is_active === 1" class="pf-badge-active">Активна</span>
          <span v-if="gateBadge(policy)" class="pf-gate-badge" :class="gateBadge(policy)!.cls">
            {{ gateBadge(policy)!.text }}
          </span>
          <span class="pf-policy-meta">
            утверждена {{ dateOnly(policy.approved_at) }} · срез {{ dateOnly(policy.as_of_date) }} ·
            стоп {{ stopPct(policy) }}%
            <template v-if="policy.anchor_key_rate !== undefined"> · КС {{ policy.anchor_key_rate }}%</template>
          </span>
          <span class="pf-policy-weights tabular-nums">{{ formatCompactWeights(policy.weights_json) }}</span>
        </div>
        <div class="pf-policy-action">
          <span v-if="policy.is_active === 1" class="pf-policy-current">Текущая активная</span>
          <button v-else type="button" class="btn btn-secondary btn-sm"
            :disabled="activatingId !== null" @click="requestActivate(policy)">Сделать активной</button>
        </div>
      </li>
    </ul>

    <AppModal :open="pendingPolicy !== null" :title="`Активировать политику ${pendingPolicy?.version_label ?? ''}`"
      @close="pendingPolicy = null; clearError()">
      <div v-if="pendingPolicy !== null && pendingDiff !== null">
        <div v-if="pendingDiff.isOlderThanActive || pendingDiff.isStale" class="pf-policy-warn" role="note">
          Доли и якорная ключевая ставка рассчитаны на старом срезе рынка и могут быть
          устаревшими; при необходимости утвердите свежую политику в Советнике.
        </div>
        <p class="pf-diff-title">
          {{ props.activePolicy?.version_label ?? "нет активной" }} → {{ pendingPolicy.version_label }}
        </p>
        <ul class="pf-diff-list">
          <li v-for="w in pendingDiff.weightChanges" :key="w.id" class="tabular-nums">
            {{ w.label }}: {{ w.fromPct }} % → {{ w.toPct }} %
            ({{ w.deltaPct > 0 ? "+" : "" }}{{ w.deltaPct }} п.п.)
          </li>
          <li v-if="pendingDiff.weightChanges.length === 0">Целевые доли не меняются</li>
        </ul>
        <ul class="pf-diff-list">
          <li v-if="pendingDiff.stopChanged" class="tabular-nums">
            Стоп: {{ pendingDiff.fromStopPct }} % → {{ pendingDiff.toStopPct }} %
          </li>
          <li v-if="pendingDiff.bufferChanged" class="tabular-nums">
            Буфер стопа: {{ pendingDiff.fromBufferPct }} % → {{ pendingDiff.toBufferPct }} %
          </li>
          <li v-if="pendingDiff.keyRateChanged" class="tabular-nums">
            Якорная КС: {{ pendingDiff.fromKeyRate ?? "—" }} % → {{ pendingDiff.toKeyRate ?? "—" }} %
          </li>
        </ul>
        <p class="pf-policy-note">
          После переключения пересчитаются «Факт vs Политика», план ребалансировки, события
          и пороги стопа NAV. Исторический HWM и журнал операций сохранятся.
        </p>
        <p v-if="policyError" class="form-error" role="alert">{{ policyError }}</p>
        <div class="pf-modal-actions">
          <button type="button" class="btn btn-secondary" :disabled="activatingId !== null"
            @click="pendingPolicy = null; clearError()">Отмена</button>
          <button type="button" class="btn btn-primary" :disabled="activatingId !== null"
            @click="confirmActivate()">
            {{ activatingId !== null ? "Переключение…" : "Сделать активной" }}
          </button>
        </div>
      </div>
    </AppModal>
  </section>
</template>
