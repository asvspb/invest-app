<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatNumber } from "@shared/format";
import type { SandboxDraftState } from "@shared/sandbox-draft-sanitize";
import {
  MAX_PRESET_NAME_LEN, MAX_PRESET_NOTE_LEN, MAX_SANDBOX_PRESETS, type SandboxPreset,
} from "@shared/sandbox-presets";
import AppModal from "./ui/AppModal.vue";

type ModalMode = "save" | "rename" | "delete" | null;
type SaveMode = "new" | "overwrite";

const props = defineProps<{
  mode: ModalMode;
  userPresets: readonly SandboxPreset[];
  targetPreset: SandboxPreset | null;
  draft: SandboxDraftState;
  totalWeightPercent: number;
  missingSecids: readonly string[];
  errorText: string;
  atLimit: boolean;
}>();

const emit = defineEmits<{
  close: [];
  submitCreate: [payload: { name: string; note: string }];
  submitOverwrite: [payload: { id: string; note: string }];
  submitRename: [payload: { id: string; name: string; note: string }];
  submitDelete: [id: string];
}>();

const UI_TEXT = {
  titles: { saveNew: "Сохранить эталон", saveOverwrite: "Перезаписать эталон", rename: "Переименовать эталон", delete: "Удалить эталон" },
  modeNew: "Новый эталон",
  modeOverwrite: "Перезаписать существующий",
  nameLabel: "Название эталона",
  namePlaceholder: "Например: ИИС-3 длинные ОФЗ",
  noteLabel: "Заметка (необязательно)",
  notePlaceholder: "Короткое описание эталона",
  overwriteLabel: "Какой эталон перезаписать",
  limitHint: `Достигнут лимит ${MAX_SANDBOX_PRESETS} эталонов — перезапишите существующий`,
  preview: (rows: number, weight: string, capital: string, years: number) =>
    `${rows} бум. · сумма долей ${weight} % · капитал ${capital} ₽ · горизонт ${years} л.`,
  sumWarning: (weight: string) => `Сумма долей ${weight} % отличается от 100 % — эталон сохранится как есть`,
  missingWarning: (secids: string) => `Не найдены котировки: ${secids} — эталон сохранится как есть`,
  renameText: (name: string) => `Эталон: «${name}»`,
  deleteQuestion: (name: string) => `Удалить эталон «${name}»?`,
  deleteNote: "Текущая корзина и параметры конструктора останутся без изменений",
  cancel: "Отмена",
  submitCreate: "Сохранить эталон",
  submitOverwrite: "Перезаписать",
  submitRename: "Переименовать",
  submitDelete: "Удалить эталон",
} as const;

const name = ref("");
const note = ref("");
const saveMode = ref<SaveMode>("new");
const overwriteTargetId = ref("");

const overwriteTarget = computed<SandboxPreset | null>(() =>
  props.userPresets.find((p) => p.id === overwriteTargetId.value) ?? null);

watch(
  () => props.mode,
  (mode) => {
    if (!mode) return;
    if (mode === "save") {
      const preferOverwrite = props.atLimit && props.userPresets.length > 0;
      saveMode.value = preferOverwrite ? "overwrite" : "new";
      const first = props.userPresets[0] ?? null;
      overwriteTargetId.value = first?.id ?? "";
      name.value = "";
      note.value = preferOverwrite && first ? first.note : "";
      return;
    }
    if (mode === "rename") {
      name.value = props.targetPreset?.name ?? "";
      note.value = props.targetPreset?.note ?? "";
      return;
    }
    name.value = "";
    note.value = "";
  },
  { immediate: true },
);

const title = computed(() => {
  if (props.mode === "rename") return UI_TEXT.titles.rename;
  if (props.mode === "delete") return UI_TEXT.titles.delete;
  if (props.mode === "save") return saveMode.value === "overwrite" ? UI_TEXT.titles.saveOverwrite : UI_TEXT.titles.saveNew;
  return "";
});

const weightRu = computed(() => props.totalWeightPercent.toFixed(1).replace(".", ","));
const previewText = computed(() =>
  UI_TEXT.preview(props.draft.rows.length, weightRu.value, formatNumber(props.draft.capitalRub), props.draft.horizonYears));
const showSumWarning = computed(() => Math.abs(props.totalWeightPercent - 100) >= 0.05);
const sumWarningText = computed(() => UI_TEXT.sumWarning(weightRu.value));
const missingWarningText = computed(() => UI_TEXT.missingWarning(props.missingSecids.join(", ")));

function setSaveMode(next: SaveMode): void {
  if (next === "new" && props.atLimit) return;
  saveMode.value = next;
  if (next === "overwrite") {
    if (!overwriteTargetId.value) overwriteTargetId.value = props.userPresets[0]?.id ?? "";
    note.value = props.userPresets.find((p) => p.id === overwriteTargetId.value)?.note ?? "";
    return;
  }
  name.value = "";
  note.value = "";
}
function onOverwriteTargetChange(event: Event): void {
  overwriteTargetId.value = (event.target as HTMLSelectElement).value;
  note.value = props.userPresets.find((p) => p.id === overwriteTargetId.value)?.note ?? "";
}
function onSubmit(): void {
  if (props.mode === "save") {
    if (saveMode.value === "overwrite") {
      if (overwriteTarget.value) emit("submitOverwrite", { id: overwriteTarget.value.id, note: note.value.trim() });
      return;
    }
    emit("submitCreate", { name: name.value.trim(), note: note.value.trim() });
    return;
  }
  if (props.mode === "rename" && props.targetPreset) {
    emit("submitRename", { id: props.targetPreset.id, name: name.value.trim(), note: note.value.trim() });
    return;
  }
  if (props.mode === "delete" && props.targetPreset) emit("submitDelete", props.targetPreset.id);
}
</script>

<template>
  <AppModal :open="props.mode !== null" :title="title" @close="emit('close')">
    <form class="sbx-preset-form" novalidate @submit.prevent="onSubmit">
      <template v-if="props.mode === 'save'">
        <div v-if="props.userPresets.length > 0" class="sbx-mode-switch" role="group" aria-label="Режим сохранения">
          <button type="button" class="sbx-mode-btn" :class="{ active: saveMode === 'new' }"
            :disabled="props.atLimit" @click="setSaveMode('new')">{{ UI_TEXT.modeNew }}</button>
          <button type="button" class="sbx-mode-btn" :class="{ active: saveMode === 'overwrite' }"
            @click="setSaveMode('overwrite')">{{ UI_TEXT.modeOverwrite }}</button>
        </div>
        <p v-if="props.atLimit" class="sbx-preset-warn" role="note">{{ UI_TEXT.limitHint }}</p>
        <template v-if="saveMode === 'new'">
          <label class="sbx-preset-field">
            <span>{{ UI_TEXT.nameLabel }}</span>
            <input v-model="name" type="text" class="form-control" required
              :maxlength="MAX_PRESET_NAME_LEN" :placeholder="UI_TEXT.namePlaceholder">
          </label>
        </template>
        <template v-else>
          <label class="sbx-preset-field">
            <span>{{ UI_TEXT.overwriteLabel }}</span>
            <select class="form-control form-select" :value="overwriteTargetId" @change="onOverwriteTargetChange">
              <option v-for="p in props.userPresets" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </label>
        </template>
        <label class="sbx-preset-field">
          <span>{{ UI_TEXT.noteLabel }}</span>
          <input v-model="note" type="text" class="form-control"
            :maxlength="MAX_PRESET_NOTE_LEN" :placeholder="UI_TEXT.notePlaceholder">
        </label>
        <p class="sbx-preset-preview">{{ previewText }}</p>
        <p v-if="showSumWarning" class="sbx-preset-warn" role="note">{{ sumWarningText }}</p>
        <p v-if="props.missingSecids.length > 0" class="sbx-preset-warn" role="note">{{ missingWarningText }}</p>
      </template>
      <template v-else-if="props.mode === 'rename' && props.targetPreset">
        <p class="sbx-preset-hint">{{ UI_TEXT.renameText(props.targetPreset.name) }}</p>
        <label class="sbx-preset-field">
          <span>{{ UI_TEXT.nameLabel }}</span>
          <input v-model="name" type="text" class="form-control" required
            :maxlength="MAX_PRESET_NAME_LEN" :placeholder="UI_TEXT.namePlaceholder">
        </label>
        <label class="sbx-preset-field">
          <span>{{ UI_TEXT.noteLabel }}</span>
          <input v-model="note" type="text" class="form-control"
            :maxlength="MAX_PRESET_NOTE_LEN" :placeholder="UI_TEXT.notePlaceholder">
        </label>
      </template>
      <template v-else-if="props.mode === 'delete' && props.targetPreset">
        <p class="sbx-preset-delete-text">{{ UI_TEXT.deleteQuestion(props.targetPreset.name) }}</p>
        <p class="sbx-preset-hint">{{ UI_TEXT.deleteNote }}</p>
      </template>
      <p v-if="props.errorText" class="form-error" role="alert">{{ props.errorText }}</p>
      <div class="sbx-preset-actions">
        <button type="button" class="btn btn-secondary" @click="emit('close')">{{ UI_TEXT.cancel }}</button>
        <button type="submit" class="btn" :class="props.mode === 'delete' ? 'btn-secondary sbx-preset-danger' : 'btn-primary'">
          <template v-if="props.mode === 'delete'">{{ UI_TEXT.submitDelete }}</template>
          <template v-else-if="props.mode === 'rename'">{{ UI_TEXT.submitRename }}</template>
          <template v-else-if="saveMode === 'overwrite'">{{ UI_TEXT.submitOverwrite }}</template>
          <template v-else>{{ UI_TEXT.submitCreate }}</template>
        </button>
      </div>
    </form>
  </AppModal>
</template>
