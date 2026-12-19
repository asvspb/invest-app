<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { calcIis3MinYears } from "@shared/advisor-tax";
import type { Iis3ForecastBranch } from "@shared/advisor-iis3-types";
import type { KeyRateForecastPoint, KeyRatePresetId } from "@shared/key-rate-curve";
import { resolveSandboxKeyRatePoints } from "@shared/sandbox-macro";
import { apiRequestJson } from "../api-client";
import { setKeyRateForecast, useKeyRateForecastStore } from "../key-rate-forecast-store";
import AdvisorIis3Composer from "./AdvisorIis3Composer.vue";
import AdvisorIis3Matrix from "./AdvisorIis3Matrix.vue";
import KeyRateForecastEditor from "./KeyRateForecastEditor.vue";
import { IIS3_API_TIMEOUT_MS } from "./advisor-iis3-data";
import {
  IIS3_FORECAST_DEFAULT_SPOT_PERCENT, IIS3_FORECAST_UI_TEXT,
  MAX_FORECAST_SPREAD_PP, MIN_FORECAST_SPREAD_PP,
} from "@shared/advisor-iis3-forecast";
import { useAdvisorIis3 } from "./useAdvisorIis3";

const api = useAdvisorIis3();
const {
  config, comparison, loading, loaded, errorText, candidates, busySecid,
  activePortfolioId, loadData, resetAll, applyLadderPreset, takeFromProfile, setCapital,
} = api;

type MacroField =
  | "usdCagrPct" | "cnyCagrPct" | "eurCagrPct" | "goldUsdCagrPct"
  | "fxSpotUsdRub" | "fxSpotCnyRub" | "fxSpotEurRub";

function readNumber(event: Event): number {
  return Number((event.target as HTMLInputElement).value);
}

function onCapital(event: Event): void {
  const value = readNumber(event);
  setCapital(Number.isFinite(value) ? value : 0);
}
function onHorizon(event: Event): void {
  const value = Math.round(readNumber(event));
  config.value = { ...config.value, horizonYears: Math.min(20, Math.max(1, Number.isFinite(value) ? value : 5)) };
}
function onOpenYear(event: Event): void {
  const value = Math.round(readNumber(event));
  config.value = { ...config.value, iisOpenYear: Math.min(2040, Math.max(2024, Number.isFinite(value) ? value : 2026)) };
}
function onRate(field: "cbrLowPct" | "cbrHighPct", event: Event): void {
  const value = readNumber(event);
  if (Number.isFinite(value)) config.value = { ...config.value, [field]: Math.min(50, Math.max(0, value)) };
}
function onMacro(field: MacroField, event: Event): void {
  const value = readNumber(event);
  if (Number.isFinite(value)) config.value = { ...config.value, macro: { ...config.value.macro, [field]: value } };
}
function onStressRate(field: "cbrRatePct" | "exitYtmPct", event: Event): void {
  const value = readNumber(event);
  if (!Number.isFinite(value)) return;
  config.value = { ...config.value, stressBranch: { ...config.value.stressBranch, [field]: Math.min(50, Math.max(0, value)) } };
}
function onStressLabel(event: Event): void {
  const value = (event.target as HTMLInputElement).value.trim().slice(0, 60);
  config.value = { ...config.value, stressBranch: { ...config.value.stressBranch, labelRu: value || "Кривая не следует" } };
}
function onStressEnabled(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  config.value = { ...config.value, stressBranch: { ...config.value.stressBranch, enabled: checked } };
}
function onIncludeStress(event: Event): void {
  config.value = { ...config.value, includeStressInStats: (event.target as HTMLInputElement).checked };
}
function onSpreads(event: Event): void {
  const parsed = (event.target as HTMLInputElement).value
    .split(/[,;\s]+/)
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part) && part >= 0 && part <= 10);
  config.value = { ...config.value, terminalSpreadsPp: parsed.length > 0 ? parsed.slice(0, 8) : [0] };
}

const forecastStore = useKeyRateForecastStore();
const liveSpot = ref<number | null>(null);
const forecastSpotError = ref("");
const forecastEnabled = computed(() => config.value.forecastBranch?.enabled === true);
const forecastSpread = computed(() => config.value.forecastBranch?.spreadPp ?? 0);
const forecastSpot = computed(() => {
  if (liveSpot.value !== null) return liveSpot.value;
  const saved = config.value.forecastBranch?.spotPercent;
  return typeof saved === "number" && Number.isFinite(saved) && saved >= 0
    ? Math.min(50, saved)
    : IIS3_FORECAST_DEFAULT_SPOT_PERCENT;
});
const forecastPoints = computed(() => resolveSandboxKeyRatePoints(
  forecastSpot.value, forecastStore.value.preset, forecastStore.value.points,
));

function updateForecastBranch(patch: Partial<Iis3ForecastBranch>): void {
  const current: Iis3ForecastBranch = config.value.forecastBranch ?? {
    enabled: false, spreadPp: 0, points: forecastPoints.value, spotPercent: forecastSpot.value,
  };
  config.value = { ...config.value, forecastBranch: { ...current, ...patch } };
}

function syncForecastPoints(): void {
  if (!forecastEnabled.value) return;
  const current = config.value.forecastBranch;
  const points = forecastPoints.value;
  const samePoints = current !== undefined
    && current.points.length === points.length
    && current.points.every(
      (p, i) => p.months === points[i]?.months && p.ratePercent === points[i]?.ratePercent,
    );
  const sameSpot = typeof current?.spotPercent === "number" && current.spotPercent === forecastSpot.value;
  if (samePoints && sameSpot) return;
  updateForecastBranch({ points, spotPercent: forecastSpot.value });
}

function onForecastEnabled(event: Event): void {
  const enabled = (event.target as HTMLInputElement).checked;
  updateForecastBranch({
    enabled, spreadPp: forecastSpread.value,
    points: forecastPoints.value, spotPercent: forecastSpot.value,
  });
}
function onForecastSpread(event: Event): void {
  const raw = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(raw)) return;
  updateForecastBranch({ spreadPp: Math.min(MAX_FORECAST_SPREAD_PP, Math.max(MIN_FORECAST_SPREAD_PP, raw)) });
}
function onForecastPreset(value: KeyRatePresetId): void {
  setKeyRateForecast({ preset: value });
}
function onForecastPoints(points: KeyRateForecastPoint[]): void {
  setKeyRateForecast({ points, preset: "custom" });
}

async function loadForecastSpot(): Promise<void> {
  try {
    const data = await apiRequestJson<{ rate: number }>("/api/cbr-key-rate", { timeoutMs: IIS3_API_TIMEOUT_MS });
    if (typeof data.rate === "number" && data.rate > 0) {
      liveSpot.value = data.rate;
      forecastSpotError.value = "";
      syncForecastPoints();
    } else {
      forecastSpotError.value = IIS3_FORECAST_UI_TEXT.spotFallback(IIS3_FORECAST_DEFAULT_SPOT_PERCENT);
    }
  } catch {
    forecastSpotError.value = IIS3_FORECAST_UI_TEXT.spotFallback(IIS3_FORECAST_DEFAULT_SPOT_PERCENT);
  }
}

watch(forecastStore, () => syncForecastPoints(), { deep: true, immediate: true });

const minYears = computed(() => calcIis3MinYears(config.value.iisOpenYear));
const unlockYear = computed(() => config.value.iisOpenYear + minYears.value);

onMounted(() => {
  void loadData();
  void loadForecastSpot();
});
</script>

<template>
  <section class="adv-section iis3-panel">
    <div class="adv-section-head">
      <h3>Сценарии ИИС-3</h3>
      <div class="iis3-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="busySecid !== '' || candidates.length === 0"
          @click="applyLadderPreset()">+ Пресет: Лестница ОФЗ</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="takeFromProfile()">Взять из профиля</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="resetAll()">Сбросить</button>
      </div>
    </div>

    <div class="iis3-params">
      <label class="iis3-field"><span>Сумма ИИС-3, ₽</span>
        <input type="number" class="form-control" min="0" step="100000" :value="config.capitalRub" @change="onCapital" />
      </label>
      <label class="iis3-field"><span>Горизонт, лет</span>
        <input type="number" class="form-control" min="1" max="20" :value="config.horizonYears" @change="onHorizon" />
      </label>
      <label class="iis3-field"><span>Год открытия ИИС-3</span>
        <input type="number" class="form-control" min="2024" max="2040" :value="config.iisOpenYear" @change="onOpenYear" />
        <small class="iis3-hint">Мин. срок {{ minYears }} лет → льгота с {{ unlockYear }} г.</small>
      </label>
      <label class="iis3-field"><span>ЦБ низкая, %</span>
        <input type="number" class="form-control" min="0" max="50" step="0.5" :value="config.cbrLowPct" @change="onRate('cbrLowPct', $event)" />
      </label>
      <label class="iis3-field"><span>ЦБ высокая, %</span>
        <input type="number" class="form-control" min="0" max="50" step="0.5" :value="config.cbrHighPct" @change="onRate('cbrHighPct', $event)" />
      </label>
      <label class="iis3-field"><span>Спреды выхода, п.п. (через запятую)</span>
        <input type="text" class="form-control" :value="config.terminalSpreadsPp.join(', ')" @change="onSpreads" />
      </label>
    </div>

    <div class="iis3-stress-row">
      <label class="form-check">
        <input type="checkbox" class="form-check-input" :checked="config.stressBranch.enabled" @change="onStressEnabled" />
        <span class="form-check-label">Стресс-ветка</span>
      </label>
      <input type="text" class="form-control iis3-stress-label" :value="config.stressBranch.labelRu" @change="onStressLabel" />
      <label class="iis3-inline"><span>ЦБ</span>
        <input type="number" class="form-control" min="0" max="50" :value="config.stressBranch.cbrRatePct" @change="onStressRate('cbrRatePct', $event)" />
      </label>
      <label class="iis3-inline"><span>выход</span>
        <input type="number" class="form-control" min="0" max="50" :value="config.stressBranch.exitYtmPct" @change="onStressRate('exitYtmPct', $event)" />
      </label>
      <label class="form-check">
        <input type="checkbox" class="form-check-input" :checked="config.includeStressInStats" @change="onIncludeStress" />
        <span class="form-check-label">Учитывать стресс в статистике</span>
      </label>
    </div>

    <div class="iis3-stress-row iis3-forecast-row">
      <label class="form-check">
        <input type="checkbox" class="form-check-input" :checked="forecastEnabled" @change="onForecastEnabled" />
        <span class="form-check-label">{{ IIS3_FORECAST_UI_TEXT.toggleLabel }}</span>
      </label>
      <label class="iis3-inline"><span>{{ IIS3_FORECAST_UI_TEXT.spreadLabel }}</span>
        <input type="number" class="form-control" :min="MIN_FORECAST_SPREAD_PP" :max="MAX_FORECAST_SPREAD_PP"
          step="0.25" :value="forecastSpread" @change="onForecastSpread" />
      </label>
    </div>
    <div v-if="forecastEnabled" class="iis3-forecast-editor">
      <KeyRateForecastEditor
        :spot-percent="forecastSpot"
        :preset="forecastStore.preset"
        :points="forecastPoints"
        :horizon-years="config.horizonYears"
        :allow-spot-edit="false"
        @update:preset="onForecastPreset"
        @update:points="onForecastPoints"
      />
      <p v-if="forecastSpotError" class="field-hint">{{ forecastSpotError }}</p>
    </div>

    <div class="iis3-params">
      <label class="iis3-field"><span>USD CAGR, %</span>
        <input type="number" class="form-control" step="0.5" :value="config.macro.usdCagrPct" @change="onMacro('usdCagrPct', $event)" />
      </label>
      <label class="iis3-field"><span>CNY CAGR, %</span>
        <input type="number" class="form-control" step="0.5" :value="config.macro.cnyCagrPct" @change="onMacro('cnyCagrPct', $event)" />
      </label>
      <label class="iis3-field"><span>EUR CAGR, %</span>
        <input type="number" class="form-control" step="0.5" :value="config.macro.eurCagrPct" @change="onMacro('eurCagrPct', $event)" />
      </label>
      <label class="iis3-field"><span>Золото (USD), %</span>
        <input type="number" class="form-control" step="0.5" :value="config.macro.goldUsdCagrPct" @change="onMacro('goldUsdCagrPct', $event)" />
      </label>
      <label class="iis3-field"><span>Курс USD, ₽</span>
        <input type="number" class="form-control" step="0.1" :value="config.macro.fxSpotUsdRub" @change="onMacro('fxSpotUsdRub', $event)" />
      </label>
      <label class="iis3-field"><span>Курс CNY, ₽</span>
        <input type="number" class="form-control" step="0.01" :value="config.macro.fxSpotCnyRub" @change="onMacro('fxSpotCnyRub', $event)" />
      </label>
      <label class="iis3-field"><span>Курс EUR, ₽</span>
        <input type="number" class="form-control" step="0.1" :value="config.macro.fxSpotEurRub" @change="onMacro('fxSpotEurRub', $event)" />
      </label>
    </div>

    <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
    <p v-if="loading" class="field-hint">Загрузка бумаг и курсов ЦБ…</p>
    <p v-else-if="loaded" class="field-hint">
      Загружено кандидатов: {{ candidates.length }} · рыночные данные подтягиваются при добавлении бумаги
    </p>

    <AdvisorIis3Composer :api="api" />
    <AdvisorIis3Matrix :comparison="comparison" :active-portfolio-id="activePortfolioId" :config="config" />
  </section>
</template>
