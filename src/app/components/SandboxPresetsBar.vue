<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import { formatRuDate } from "@shared/bond-dates";
import type { SandboxPreset } from "@shared/sandbox-presets";

const props = defineProps<{
  presets: readonly SandboxPreset[];
  selectedId: string;
  activePresetId: string;
  isModified: boolean;
  applyParams: boolean;
  canSave: boolean;
  canUndo: boolean;
}>();

const emit = defineEmits<{
  "update:selectedId": [id: string];
  "update:applyParams": [value: boolean];
  load: [id: string];
  openSave: [];
  openRename: [id: string];
  openDelete: [id: string];
  undoLoad: [];
}>();

const UI_TEXT = {
  label: "Эталон:",
  builtinGroup: "Встроенные",
  userGroup: (n: number) => `Сохранённые (${n})`,
  builtinOption: (name: string, rows: number) => `${name} (состав · ${rows} бум.)`,
  userOption: (name: string, rows: number) => `${name} (${rows} бум.)`,
  load: "Загрузить",
  save: "Сохранить…",
  saveTitle: "Сохранить текущую конфигурацию как эталон",
  saveDisabledTitle: "Добавьте бумаги с положительной долей в корзину",
  rename: "Переименовать",
  remove: "Удалить",
  undo: "Отменить загрузку",
  withParams: "С параметрами",
  withParamsTitle: "При загрузке заменить также капитал, горизонт, прогноз КС и макро",
  builtinParamsTitle: "Встроенный эталон содержит только состав корзины",
  builtinMeta: (rows: number) => `Встроенный эталон · ${rows} бумаг · обновляет только состав корзины`,
  userMeta: (date: string, rows: number, capital: string, years: number | undefined) =>
    `Обновлён ${date} · ${rows} бум. · капитал ${capital} · ${years ?? "—"} л.`,
  dirty: "· черновик изменён",
} as const;

const builtinPresets = computed(() => props.presets.filter((p) => p.source === "builtin"));
const userPresets = computed(() => props.presets.filter((p) => p.source === "user"));
const selectedPreset = computed<SandboxPreset | null>(() =>
  props.presets.find((p) => p.id === props.selectedId) ?? null);
const isSelectedBuiltin = computed(() => selectedPreset.value?.source === "builtin");
const selectedUser = computed<SandboxPreset | null>(() =>
  selectedPreset.value?.source === "user" ? selectedPreset.value : null);

function fmtCapitalShort(value: number | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(".", ",")} млн ₽`;
  return `${formatNumber(value)} ₽`;
}

const metaText = computed(() => {
  const preset = selectedPreset.value;
  if (!preset) return "";
  if (preset.source === "builtin") return UI_TEXT.builtinMeta(preset.snapshot.rows.length);
  const params = preset.snapshot.params;
  return UI_TEXT.userMeta(
    formatRuDate(preset.updatedAt.slice(0, 10)),
    preset.snapshot.rows.length,
    fmtCapitalShort(params?.capitalRub),
    params?.horizonYears,
  );
});

function onSelect(event: Event): void {
  emit("update:selectedId", (event.target as HTMLSelectElement).value);
}
function onToggleParams(event: Event): void {
  emit("update:applyParams", (event.target as HTMLInputElement).checked);
}
function onLoad(): void {
  if (selectedPreset.value) emit("load", selectedPreset.value.id);
}
</script>

<template>
  <section class="sbx-presets-bar" aria-label="Эталоны конструктора">
    <div class="sbx-presets-row">
      <label for="sbx-preset-select" class="sbx-presets-label">{{ UI_TEXT.label }}</label>
      <select id="sbx-preset-select" class="form-control form-select sbx-preset-select"
        :value="props.selectedId" @change="onSelect">
        <optgroup v-if="builtinPresets.length > 0" :label="UI_TEXT.builtinGroup">
          <option v-for="p in builtinPresets" :key="p.id" :value="p.id">
            {{ UI_TEXT.builtinOption(p.name, p.snapshot.rows.length) }}
          </option>
        </optgroup>
        <optgroup v-if="userPresets.length > 0" :label="UI_TEXT.userGroup(userPresets.length)">
          <option v-for="p in userPresets" :key="p.id" :value="p.id">
            {{ UI_TEXT.userOption(p.name, p.snapshot.rows.length) }}
          </option>
        </optgroup>
      </select>
      <button type="button" class="btn btn-secondary btn-sm" :disabled="!selectedPreset" @click="onLoad">
        {{ UI_TEXT.load }}
      </button>
      <label class="sbx-presets-check"
        :title="isSelectedBuiltin ? UI_TEXT.builtinParamsTitle : UI_TEXT.withParamsTitle">
        <input type="checkbox" :checked="!isSelectedBuiltin && props.applyParams"
          :disabled="isSelectedBuiltin" @change="onToggleParams">
        <span>{{ UI_TEXT.withParams }}</span>
      </label>
      <button type="button" class="btn btn-primary btn-sm" :disabled="!props.canSave"
        :title="props.canSave ? UI_TEXT.saveTitle : UI_TEXT.saveDisabledTitle" @click="emit('openSave')">
        {{ UI_TEXT.save }}
      </button>
      <button v-if="selectedUser" type="button" class="btn btn-secondary btn-sm"
        @click="emit('openRename', selectedUser.id)">{{ UI_TEXT.rename }}</button>
      <button v-if="selectedUser" type="button" class="btn btn-secondary btn-sm sbx-preset-danger"
        @click="emit('openDelete', selectedUser.id)">{{ UI_TEXT.remove }}</button>
      <button v-if="props.canUndo" type="button" class="btn btn-secondary btn-sm" @click="emit('undoLoad')">
        {{ UI_TEXT.undo }}
      </button>
    </div>
    <div v-if="selectedPreset || (props.activePresetId && props.isModified)" class="sbx-presets-meta">
      <template v-if="selectedPreset">
        <span>{{ metaText }}</span>
        <span v-if="selectedPreset.note" class="sbx-presets-note">· {{ selectedPreset.note }}</span>
      </template>
      <span v-if="props.activePresetId && props.isModified" class="sbx-preset-dirty">{{ UI_TEXT.dirty }}</span>
    </div>
  </section>
</template>
