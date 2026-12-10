<script setup lang="ts">
import { ref } from "vue";
import { showToast } from "../../ui/toast";
import { postLot } from "./portfolio-handoff";
import SandboxBasketTable from "./SandboxBasketTable.vue";
import SandboxMacroBar from "./SandboxMacroBar.vue";
import SandboxSummaryPanel from "./SandboxSummaryPanel.vue";
import { useSandboxPortfolio } from "./useSandboxPortfolio";

const emit = defineEmits<{
  transferred: [];
}>();

const {
  draft,
  specs,
  asOfDate,
  spotUsdRub,
  spotGoldRubPerGram,
  spotKeyRatePercent,
  effectiveKeyRate,
  missingSecids,
  stale,
  loading,
  errorText,
  searchResults,
  searching,
  simResult,
  updateParams,
  addTicker,
  removeTicker,
  setRowWeight,
  setRowAccount,
  applyPresetV24,
  normalizeWeights,
  clearRows,
  resolveAll,
  searchTickers,
} = useSandboxPortfolio();

const transferBusy = ref(false);
const transferError = ref("");

function onAddTicker(secid: string): void {
  const status = addTicker(secid);
  if (status === "limit") {
    showToast("Достигнут лимит корзины (максимум 25 бумаг)", "error");
    return;
  }
  showToast(
    status === "added" ? `${secid} добавлен в конструктор` : `${secid} уже есть в конструкторе`,
    status === "added" ? "success" : "info",
  );
}

async function onTransferConfirm(): Promise<void> {
  transferBusy.value = true;
  transferError.value = "";
  let created = 0;
  for (const row of simResult.value.rows) {
    if (row.lots <= 0) continue;
    const spec = specs.value[row.secid];
    if (!spec) continue;
    const res = await postLot({
      accountType: row.account === "iis3" ? "IIS3" : "BROKER",
      assetClass: spec.assetClass,
      secid: row.secid,
      title: spec.shortName,
      quantity: row.quantity,
      avgBuyPrice: Number(spec.cleanPriceRub.toFixed(6)),
      faceValue: spec.faceValueNative > 0 ? spec.faceValueNative : null,
      buyDate: asOfDate.value,
      maturityDate: spec.matDate,
      offerDate: spec.offerDate,
    });
    if (!res.ok) {
      transferError.value = `Ошибка при добавлении ${row.secid}: ${res.error ?? "неизвестная ошибка"}`;
      transferBusy.value = false;
      return;
    }
    created += 1;
  }
  transferBusy.value = false;
  if (created > 0) {
    showToast(`Добавлено позиций в боевой портфель: ${created}`, "success");
    emit("transferred");
  }
}
</script>

<template>
  <div class="sbx-workspace">
    <div class="sbx-top-meta">
      <span>
        Срез MOEX ISS и ЦБ РФ на {{ asOfDate }}
        <span v-if="stale" class="scr-stale-tag">кеш</span>
        <span v-if="missingSecids.length > 0" class="sbx-missing-tag">
          не найдены: {{ missingSecids.join(", ") }}
        </span>
      </span>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="loading" @click="resolveAll(true)">
        {{ loading ? "Загрузка котировок…" : "Обновить котировки" }}
      </button>
    </div>

    <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
    <p v-if="transferError" class="form-error" role="alert">{{ transferError }}</p>

    <SandboxMacroBar
      :draft="draft"
      :macro-summary="simResult.macroSummary"
      :spot-usd-rub="spotUsdRub"
      :spot-gold-rub-per-gram="spotGoldRubPerGram"
      :spot-key-rate-percent="spotKeyRatePercent"
      :effective-key-rate="effectiveKeyRate"
      @patch="updateParams"
    />

    <SandboxBasketTable
      :draft-rows="draft.rows"
      :sim-rows="simResult.rows"
      :specs="specs"
      :total-weight-percent="simResult.totalWeightPercent"
      :search-results="searchResults"
      :searching="searching"
      @search="searchTickers"
      @add="onAddTicker"
      @remove="removeTicker"
      @weight="setRowWeight"
      @account="setRowAccount"
      @preset-v24="applyPresetV24"
      @normalize="normalizeWeights"
      @clear="clearRows"
    />

    <SandboxSummaryPanel
      :sim="simResult"
      :specs="specs"
      :inflation-percent="4.4"
      :transfer-busy="transferBusy"
      @transfer-confirm="onTransferConfirm"
    />
  </div>
</template>
