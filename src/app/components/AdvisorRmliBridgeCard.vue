<script setup lang="ts">
/**
 * Справочная карточка «макро-сдвиг RMLI (Black–Litterman)» в «Советнике» (R4B):
 * ленивая загрузка GET /api/rmli/forecast только при первом раскрытии <details>,
 * витрина μ_BL — 0 изменения долей и гейтов. Нейтральный тон (RM-T7/T30).
 */
import { computed, ref } from "vue";
import { apiFetchRaw } from "../api-client";
import type { RmliForecastPayload } from "../../shared/rmli-model-types";
import { RMLI_STATUS_LABELS, RMLI_UI_TEXT } from "../../shared/rmli-view-model";
import {
  computeRmliBlBridge,
  RMLI_BL_TEXT,
  type BlBridgeRow,
} from "../../shared/rmli-bl-bridge";
import type { AssetClassId } from "../../shared/advisor-types";
import type { MuByClass } from "../../shared/portfolio-mu";

const props = defineProps<{ mu: MuByClass }>();

const FETCH_TIMEOUT_MS = 45_000;
const CLASS_LABELS_RU: Readonly<Record<AssetClassId, string>> = {
  index_equities: "Акции (индекс)",
  ofz_pd_ladder: "ОФЗ (лестница)",
  corporate_bonds: "Корпоративные облигации",
  replacement_bonds: "Замещающие облигации",
  gold: "Золото",
  money_market: "Денежный рынок (ФДМ)",
  bank_deposits: "Банковские вклады",
};

const loaded = ref(false);
const loading = ref(false);
const errorText = ref<string | null>(null);
const data = ref<RmliForecastPayload | null>(null);

const ROW_ORDER: readonly AssetClassId[] = [
  "index_equities", "ofz_pd_ladder", "corporate_bonds", "replacement_bonds", "gold",
  "money_market", "bank_deposits",
];

const bridge = computed(() => (data.value === null ? null : computeRmliBlBridge(props.mu, data.value)));

const rows = computed<BlBridgeRow[]>(() =>
  bridge.value === null ? [] : ROW_ORDER.map((id) => bridge.value!.rows[id]),
);

const fmtMu = (v: number): string => `${(v * 100).toFixed(2)}%`;
const fmtShift = (v: number): string => {
  const pp = v * 100;
  if (Math.abs(pp) < 0.005) return "0";
  return `${pp > 0 ? "+" : "−"}${Math.abs(pp).toFixed(2)}`;
};

/** Ленивая загрузка: только при фактическом раскрытии <details> (state читаем из event). */
async function onToggle(event: Event): Promise<void> {
  const el = event.currentTarget as HTMLDetailsElement | null;
  if (!el?.open || loaded.value || loading.value) return;
  loading.value = true;
  errorText.value = null;
  try {
    const { ok, body, networkError } = await apiFetchRaw<RmliForecastPayload>("/api/rmli/forecast", {
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (ok && body) {
      data.value = body;
      loaded.value = true;
    } else {
      errorText.value = networkError ?? RMLI_BL_TEXT.loadError;
    }
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <details class="adv-rmli-bl" @toggle="onToggle">
    <summary class="adv-rmli-bl-summary">{{ RMLI_BL_TEXT.detailsTitle }}</summary>
    <p v-if="loading" class="adv-rmli-bl-note" role="status">{{ RMLI_BL_TEXT.loading }}</p>
    <p v-else-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
    <template v-else-if="bridge && data">
      <p class="adv-rmli-bl-note">
        {{ RMLI_UI_TEXT.asOfLabel }}: {{ data.asOf }} · RMLI_t = {{ data.macroState.rmliScore ?? "—" }}
        · {{ data.macroState.regimeLabelRu }}
      </p>
      <p v-if="!data.datasetSummary.vintageSeeded" class="adv-rmli-bl-note">{{ RMLI_BL_TEXT.vintageNote }}</p>
      <div class="adv-rmli-bl-scroll">
        <table class="adv-rmli-bl-table">
          <thead>
            <tr>
              <th scope="col">{{ RMLI_BL_TEXT.colClass }}</th>
              <th scope="col">{{ RMLI_BL_TEXT.colBaseMu }}</th>
              <th scope="col">{{ RMLI_BL_TEXT.colShift }}</th>
              <th scope="col">{{ RMLI_BL_TEXT.colAdjustedMu }}</th>
              <th scope="col">{{ RMLI_BL_TEXT.colStatus }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.assetClassId">
              <th scope="row">{{ CLASS_LABELS_RU[row.assetClassId] }}</th>
              <td class="adv-rmli-bl-num">{{ fmtMu(row.muGross) }}</td>
              <td class="adv-rmli-bl-num">{{ fmtShift(row.deltaMuAnnual) }}</td>
              <td class="adv-rmli-bl-num">{{ fmtMu(row.muAdjustedGross) }}</td>
              <td>{{ row.market === null ? "—" : RMLI_STATUS_LABELS[row.status ?? "abstain"] }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="adv-rmli-bl-footnote">{{ RMLI_BL_TEXT.footnote }}</p>
    </template>
  </details>
</template>
