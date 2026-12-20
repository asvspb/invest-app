<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import {
  buildPresetKeyRatePoints, formatKeyRatePercentRu, keyRateAveragePercent,
  type KeyRateForecastPoint, type KeyRatePresetId,
} from "@shared/key-rate-curve";
import KeyRateForecastEditor from "./KeyRateForecastEditor.vue";
import type { SandboxDraftState } from "../sandbox-store";
import type {
  MacroPresetId, SandboxEntryMode, SandboxMacroSummary, SandboxReinvestMode, SandboxTaxScaleMode,
} from "@shared/sandbox-types";

const props = defineProps<{
  draft: SandboxDraftState;
  macroSummary: SandboxMacroSummary;
  spotUsdRub: number;
  spotGoldRubPerGram: number;
  spotKeyRatePercent: number;
  effectiveKeyRate: number;
}>();

const emit = defineEmits<{
  patch: [value: Partial<Omit<SandboxDraftState, "rows">>];
  openEntryPlan: [];
}>();

const ENTRY_MODE_OPTIONS: Array<{ id: SandboxEntryMode; label: string }> = [
  { id: "lump_sum", label: "Всё сразу (t = 0)" },
  { id: "auto_adaptive", label: "Авто (адаптивный): оптимум по кривой КС" },
  { id: "auto_balanced", label: "Авто: 3 равных транша по пику КС" },
  { id: "auto_peak", label: "Авто: смещение к пику (25/35/40 %)" },
  { id: "split_50_50", label: "50 % сразу + 50 % на пике КС / 12 мес." },
  { id: "dca_4q", label: "DCA: 4 квартальных транша (0/3/6/9 мес.)" },
];

const MACRO_OPTIONS: Array<{ id: MacroPresetId; label: string }> = [
  { id: "hist_10y", label: "История 10 лет ЦБ (2016–2026): USD +2,52% · Золото ₽ +15,14%" },
  { id: "hist_15y", label: "История 15 лет ЦБ (2011–2026): USD +6,84% · Золото ₽ +13,04%" },
  { id: "hist_20y", label: "История 20 лет ЦБ (2006–2026): USD +5,68% · Золото ₽ +16,27%" },
  { id: "ppp_parity", label: "Макро-паритет инфляций (§6.1): USD +1,85% · Золото ₽ +5,86%" },
  { id: "custom", label: "Свой прогноз (% годовых)" },
];

const numVal = (e: Event, fallback: number): number => {
  const n = Number((e.target as HTMLInputElement).value);
  return Number.isFinite(n) ? n : fallback;
};

const displayPoints = computed<readonly KeyRateForecastPoint[]>(() => {
  if (props.draft.keyRatePreset === "custom") return props.draft.customKeyRatePoints;
  return buildPresetKeyRatePoints(props.draft.keyRatePreset, props.effectiveKeyRate);
});
const avgKeyRateRu = computed(() => formatKeyRatePercentRu(keyRateAveragePercent(
  { kind: "points", spotPercent: props.effectiveKeyRate, points: displayPoints.value },
  0, props.draft.horizonYears,
)).replace(" %", "%"));

function onMacroPresetChange(e: Event): void {
  const macroPreset = (e.target as HTMLSelectElement).value as MacroPresetId;
  emit("patch", { macroPreset });
}

function onRatePreset(preset: KeyRatePresetId): void {
  emit("patch", { keyRatePreset: preset });
}

function onRatePoints(points: KeyRateForecastPoint[]): void {
  emit("patch", { keyRatePreset: "custom", customKeyRatePoints: points });
}

function onRateSpot(percent: number): void {
  emit("patch", { customKeyRatePercent: percent });
}
</script>

<template>
  <section class="sbx-macro-card">
    <div class="sbx-param-grid">
      <label class="sbx-field">
        <span>Капитал портфеля, ₽</span>
        <input type="number" class="form-control tabular-nums" min="1000" step="10000"
          :value="props.draft.capitalRub"
          @change="emit('patch', { capitalRub: Math.max(0, numVal($event, 1000000)) })">
      </label>

      <label class="sbx-field">
        <span>Горизонт H (лет)</span>
        <input type="number" class="form-control tabular-nums" min="1" max="15" step="1"
          :value="props.draft.horizonYears"
          @change="emit('patch', { horizonYears: Math.min(15, Math.max(1, Math.round(numVal($event, 4)))) })">
      </label>

      <label class="sbx-field">
        <span>Год открытия ИИС-3</span>
        <input type="number" class="form-control tabular-nums" min="2024" max="2035" step="1"
          :value="props.draft.iisOpenYear"
          @change="emit('patch', { iisOpenYear: Math.min(2035, Math.max(2024, Math.round(numVal($event, 2026)))) })">
      </label>

      <label class="sbx-field">
        <span>Реинвест купонов</span>
        <select class="form-control form-select" :value="props.draft.reinvestMode"
          @change="emit('patch', { reinvestMode: ($event.target as HTMLSelectElement).value as SandboxReinvestMode })">
          <option value="fdm_curve">В ФДМ по кривой КС (ср. {{ avgKeyRateRu }})</option>
          <option value="target_roll">Ролловер в облигации (+1,0 / +1,5 п.п. к КС)</option>
          <option value="none">Без реинвеста (вывод / 0%)</option>
        </select>
      </label>

      <label class="sbx-field">
        <span>Шкала НДФЛ (БС)</span>
        <select class="form-control form-select" :value="props.draft.taxScaleMode"
          @change="emit('patch', { taxScaleMode: ($event.target as HTMLSelectElement).value as SandboxTaxScaleMode })">
          <option value="2026_13_15">13 / 15 % (порог 2,4 млн ₽)</option>
          <option value="2027_363fz">363-ФЗ: 13–22 %</option>
        </select>
      </label>

      <div class="sbx-field">
        <span>Вход в портфель</span>
        <div class="sbx-entry-mode-row">
          <select class="form-control form-select" :value="props.draft.entryMode"
            @change="emit('patch', { entryMode: ($event.target as HTMLSelectElement).value as SandboxEntryMode })">
            <option v-for="opt in ENTRY_MODE_OPTIONS" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
          </select>
          <button type="button" class="btn btn-secondary btn-sm sbx-entry-info-btn"
            aria-label="План входа в портфель" title="План входа в портфель"
            @click="emit('openEntryPlan')">i</button>
        </div>
      </div>
    </div>

    <div class="sbx-keyrate-block">
      <div class="sbx-keyrate-head">
        <span>Прогноз ключевой ставки ЦБ (текущая КС + 3 точки)</span>
        <button v-if="props.draft.customKeyRatePercent !== null" type="button" class="btn btn-secondary btn-sm"
          title="Сбросить стартовую КС к живой КС ЦБ" @click="emit('patch', { customKeyRatePercent: null })">
          ЦБ ({{ props.spotKeyRatePercent }}%)
        </button>
      </div>
      <KeyRateForecastEditor
        :spot-percent="props.effectiveKeyRate"
        :preset="props.draft.keyRatePreset"
        :points="displayPoints"
        :horizon-years="props.draft.horizonYears"
        :allow-spot-edit="true"
        @update:preset="onRatePreset"
        @update:points="onRatePoints"
        @update:spot-percent="onRateSpot"
      />
    </div>

    <div class="sbx-macro-row">
      <label class="sbx-field sbx-macro-select">
        <span>Прогноз динамики рубля (USD/RUB) и золота (XAU/USD)</span>
        <select class="form-control form-select" :value="props.draft.macroPreset"
          @change="onMacroPresetChange">
          <option v-for="opt in MACRO_OPTIONS" :key="opt.id" :value="opt.id">{{ opt.label }}</option>
        </select>
      </label>

      <template v-if="props.draft.macroPreset === 'custom'">
        <label class="sbx-field">
          <span>Рост USD/RUB, %/год</span>
          <input type="number" class="form-control tabular-nums" min="-20" max="40" step="0.1"
            :value="props.draft.customFxCagrPercent"
            @input="emit('patch', { customFxCagrPercent: numVal($event, 2.5) })">
        </label>
        <label class="sbx-field">
          <span>Рост XAU/USD, %/год</span>
          <input type="number" class="form-control tabular-nums" min="-20" max="40" step="0.1"
            :value="props.draft.customXauUsdCagrPercent"
            @input="emit('patch', { customXauUsdCagrPercent: numVal($event, 5.0) })">
        </label>
      </template>
    </div>

    <p class="sbx-implied-line tabular-nums">
      Через <strong>{{ props.draft.horizonYears }} г.</strong>:
      1 $ = <strong>{{ props.macroSummary.endUsdRub.toFixed(2) }} ₽</strong>
      <span class="sbx-muted">(сейчас {{ props.spotUsdRub.toFixed(2) }} ₽)</span>
      · Золото = <strong>{{ formatNumber(Math.round(props.macroSummary.endGoldRubPerGram)) }} ₽/г</strong>
      / <strong>${{ formatNumber(Math.round(props.macroSummary.endXauUsdPerOz)) }}/oz</strong>
      <span class="sbx-muted">(сейчас {{ formatNumber(Math.round(props.spotGoldRubPerGram)) }} ₽/г)</span>
    </p>
  </section>
</template>
