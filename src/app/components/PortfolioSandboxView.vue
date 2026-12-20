<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { showToast } from "../../ui/toast";
import { postLot } from "./portfolio-handoff";
import AppModal from "./ui/AppModal.vue";
import SandboxBasketTable from "./SandboxBasketTable.vue";
import SandboxEntrySchedulePanel from "./SandboxEntrySchedulePanel.vue";
import SandboxMacroBar from "./SandboxMacroBar.vue";
import SandboxPresetsBar from "./SandboxPresetsBar.vue";
import SandboxPresetModal from "./SandboxPresetModal.vue";
import SandboxSummaryPanel from "./SandboxSummaryPanel.vue";
import { useSandboxPortfolio } from "./useSandboxPortfolio";
import { useSandboxPresetsStore } from "../sandbox-presets-store";
import {
  BUILTIN_V24_PRESET_ID, MAX_SANDBOX_PRESETS, PRESET_ERROR_MESSAGES_RU, type SandboxPreset,
} from "@shared/sandbox-presets";
type PresetModalMode = "save" | "rename" | "delete" | null;
const emit = defineEmits<{
  transferred: [];
}>();
const {
  draft, specs, asOfDate, spotUsdRub, spotGoldRubPerGram, spotKeyRatePercent, effectiveKeyRate,
  missingSecids, stale, loading, errorText, searchResults, searching, simInput, simResult, lumpSumCompare,
  updateParams, addTicker, removeTicker, setRowWeight, setRowAccount, applyDraftSnapshot,
  normalizeWeights, clearRows, resolveAll, searchTickers,
} = useSandboxPortfolio();
const {
  userPresets, allPresets, activePresetId, applyParamsOnLoad, undoDraftSnapshot, isActiveModified,
  saveNewPreset, overwritePreset, renamePreset, deletePreset, loadPreset, undoLastLoad,
} = useSandboxPresetsStore();
const selectedPresetId = ref(activePresetId.value || BUILTIN_V24_PRESET_ID);
const modalMode = ref<PresetModalMode>(null);
const modalError = ref("");
const entryPlanOpen = ref(false);
const selectedPreset = computed<SandboxPreset | null>(() =>
  allPresets.value.find((p) => p.id === selectedPresetId.value) ?? null);
const modalTargetPreset = computed<SandboxPreset | null>(() =>
  modalMode.value === "rename" || modalMode.value === "delete" ? selectedPreset.value : null);
const canSavePreset = computed(() =>
  draft.value.rows.length > 0 && simResult.value.totalWeightPercent > 0);
const isAtPresetLimit = computed(() => userPresets.value.length >= MAX_SANDBOX_PRESETS);
watch(allPresets, (list) => {
  if (!list.some((p) => p.id === selectedPresetId.value)) selectedPresetId.value = BUILTIN_V24_PRESET_ID;
});
function onLoadPreset(id: string): void {
  const res = loadPreset(id, draft.value, applyDraftSnapshot);
  if (!res.ok) { showToast(PRESET_ERROR_MESSAGES_RU[res.error], "error"); return; }
  selectedPresetId.value = id;
  modalError.value = "";
  showToast(`Эталон «${res.value.name}» загружен`, "success");
}
function onUndoLoad(): void {
  if (!undoLastLoad(applyDraftSnapshot)) return;
  selectedPresetId.value = activePresetId.value || BUILTIN_V24_PRESET_ID;
  showToast("Предыдущий черновик восстановлен", "info");
}
function openPresetModal(mode: Exclude<PresetModalMode, null>): void {
  modalError.value = "";
  modalMode.value = mode;
}
function closePresetModal(): void {
  modalMode.value = null;
  modalError.value = "";
}
function onOpenRename(id: string): void { selectedPresetId.value = id; openPresetModal("rename"); }
function onOpenDelete(id: string): void { selectedPresetId.value = id; openPresetModal("delete"); }
function onPresetSaved(
  res: ReturnType<typeof saveNewPreset>, message: (name: string) => string,
): void {
  if (!res.ok) { modalError.value = PRESET_ERROR_MESSAGES_RU[res.error]; return; }
  selectedPresetId.value = res.value.id;
  closePresetModal();
  showToast(message(res.value.name), "success");
}
function onCreatePreset(payload: { name: string; note: string }): void {
  onPresetSaved(saveNewPreset(payload.name, payload.note, draft.value), (n) => `Эталон «${n}» сохранён`);
}
function onOverwritePreset(payload: { id: string; note: string }): void {
  onPresetSaved(overwritePreset(payload.id, payload.note, draft.value), (n) => `Эталон «${n}» обновлён`);
}
function onRenamePreset(payload: { id: string; name: string; note: string }): void {
  onPresetSaved(renamePreset(payload.id, payload.name, payload.note), (n) => `Эталон «${n}» переименован`);
}
function onDeletePreset(id: string): void {
  const res = deletePreset(id);
  if (!res.ok) { modalError.value = PRESET_ERROR_MESSAGES_RU[res.error]; return; }
  if (selectedPresetId.value === id) selectedPresetId.value = BUILTIN_V24_PRESET_ID;
  closePresetModal();
  showToast(`Эталон «${res.value.name}» удалён`, "success");
}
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
    if ((row.initialLots ?? row.lots) <= 0) continue;
    const spec = specs.value[row.secid];
    if (!spec) continue;
    const res = await postLot({
      accountType: row.account === "iis3" ? "IIS3" : "BROKER",
      assetClass: spec.assetClass,
      secid: row.secid,
      title: spec.shortName,
      quantity: row.initialQuantity ?? row.quantity,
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
    <SandboxPresetsBar
      :presets="allPresets"
      :selected-id="selectedPresetId"
      :active-preset-id="activePresetId"
      :is-modified="isActiveModified"
      :apply-params="applyParamsOnLoad"
      :can-save="canSavePreset"
      :can-undo="undoDraftSnapshot !== null"
      @update:selected-id="selectedPresetId = $event"
      @update:apply-params="applyParamsOnLoad = $event"
      @load="onLoadPreset"
      @open-save="openPresetModal('save')"
      @open-rename="onOpenRename"
      @open-delete="onOpenDelete"
      @undo-load="onUndoLoad"
    />
    <SandboxMacroBar
      :draft="draft"
      :macro-summary="simResult.macroSummary"
      :spot-usd-rub="spotUsdRub"
      :spot-gold-rub-per-gram="spotGoldRubPerGram"
      :spot-key-rate-percent="spotKeyRatePercent"
      :effective-key-rate="effectiveKeyRate"
      @patch="updateParams"
      @open-entry-plan="entryPlanOpen = true"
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
      @normalize="normalizeWeights"
      @clear="clearRows"
    />
    <SandboxSummaryPanel
      :sim="simResult"
      :sim-input="simInput"
      :specs="specs"
      :inflation-percent="4.4"
      :transfer-busy="transferBusy"
      @transfer-confirm="onTransferConfirm"
    />
    <AppModal :open="entryPlanOpen" title="План входа в портфель" @close="entryPlanOpen = false">
      <SandboxEntrySchedulePanel v-if="simResult.entryPlan" :plan="simResult.entryPlan"
        :compare="lumpSumCompare" />
      <p v-else class="pf-section-meta">
        План появится после выбора режима «Вход в портфель», отличного от «Всё сразу», и наличия
        длинных фиксированных облигаций в корзине.
      </p>
      <div class="pf-modal-actions">
        <button type="button" class="btn btn-secondary" @click="entryPlanOpen = false">Закрыть</button>
      </div>
    </AppModal>
    <SandboxPresetModal
      :mode="modalMode"
      :user-presets="userPresets"
      :target-preset="modalTargetPreset"
      :draft="draft"
      :total-weight-percent="simResult.totalWeightPercent"
      :missing-secids="missingSecids"
      :error-text="modalError"
      :at-limit="isAtPresetLimit"
      @close="closePresetModal"
      @submit-create="onCreatePreset"
      @submit-overwrite="onOverwritePreset"
      @submit-rename="onRenamePreset"
      @submit-delete="onDeletePreset"
    />
  </div>
</template>
