<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import { parseIsoDate } from "@shared/bond-dates";
import { BOND_COUPON_UI_TEXT } from "@shared/bond-schedule";
import {
  floaterEffectiveOffsetPp, formatFloaterFormulaRu, pickFixedFloaterKnownCoupons,
  type FloaterBenchmark,
} from "@shared/floater-benchmark";
import { formatKeyRatePercentRu } from "@shared/key-rate-curve";
import { resolveSandboxKeyRatePoints } from "@shared/sandbox-macro";
import {
  estimateEarlySaleByCurve, generateFloaterCouponsByCurve,
  type EarlySaleEstimate, type FloaterCouponsByCurveParams, type KeyRateFloaterSchedule,
} from "@shared/bond-keyrate-apply";
import type { BondCouponItem } from "@shared/types";
import KeyRateForecastEditor from "./KeyRateForecastEditor.vue";
import { setKeyRateForecast, useKeyRateForecastStore } from "../key-rate-forecast-store";

const props = defineProps<{
  buyDate: string;
  sellDate: string;
  matDate: string | null;
  faceValue: number;
  couponsPerYear: number;
  couponPeriodDays: number | null;
  baseCoupons: readonly BondCouponItem[];
  coupons: readonly BondCouponItem[];
  nextCouponDate: string | null;
  nextCouponValue: number | null;
  bondSecid: string | null;
  isFloater: boolean;
  floaterBenchmark: FloaterBenchmark | null;
  floaterSpreadPp: number | null;
}>();

const emit = defineEmits<{
  "apply-coupons": [schedule: KeyRateFloaterSchedule];
  "apply-exit": [estimate: EarlySaleEstimate];
}>();

const PANEL_UI_TEXT = {
  summary: "Прогноз КС ЦБ: купоны флоатера и досрочная продажа",
  spreadLabel: "Спред к КС, п.п.",
  applyCoupons: "Заполнить купоны флоатера",
  applyExit: "Подставить цену и НКД продажи",
  floaterPreview: (count: number, avg: number, sum: string): string =>
    `Расчётных купонов: ${count} · средняя купонная ставка ${formatKeyRatePercentRu(avg)} · сумма ≈ ${sum} ₽`,
  exitPreview: (exitRate: string, ytm: string, price: string, nkd: string): string =>
    `КС на дату продажи ${exitRate} → YTM выхода ${ytm} · цена ≈ ${price} % ном. · НКД ≈ ${nkd} ₽`,
  issFormulaPrefix: "Формула ISS:",
  issRuoniaBasisSuffix: "с учётом базиса −0,15 п.п.",
  spotError: "Текущая КС ЦБ недоступна — используется резервное значение 14 %",
  invalidDates: "Заполните корректные даты покупки/продажи (продажа после покупки)",
} as const;

const DEFAULT_SPOT_PERCENT = 14;
const SPOT_TIMEOUT_MS = 8000;
const MIN_SPREAD_PP = -10;
const MAX_SPREAD_PP = 20;

const forecast = useKeyRateForecastStore();
const isOpen = ref(false);
const spreadPp = ref(0);
const spotLive = ref<number | null>(null);
const spotOverride = ref<number | null>(null);
const spotError = ref("");

const spotPercent = computed(() => spotOverride.value ?? spotLive.value ?? DEFAULT_SPOT_PERCENT);

// Автоподстановка спреда по формуле ISS: смена бумаги → эффективный сдвиг (или 0 для фикса/нефлоатера).
let presetSecid: string | null = null;
watch(
  () => [props.bondSecid, props.floaterBenchmark, props.floaterSpreadPp] as const,
  ([secid, benchmark, issSpreadPp]) => {
    if (benchmark !== null && issSpreadPp !== null) {
      spreadPp.value = Number(floaterEffectiveOffsetPp(benchmark, issSpreadPp).toFixed(2));
    } else if (secid !== presetSecid) {
      spreadPp.value = 0; // сброс только при фактической смене бумаги — ручной ввод не затирается
    }
    presetSecid = secid;
  },
  { immediate: true },
);

const issFormulaHint = computed((): string => {
  if (props.floaterBenchmark === null || props.floaterSpreadPp === null) return "";
  const formula = formatFloaterFormulaRu(props.floaterBenchmark, props.floaterSpreadPp);
  return props.floaterBenchmark === "KEY_RATE"
    ? `${PANEL_UI_TEXT.issFormulaPrefix} ${formula}`
    : `${PANEL_UI_TEXT.issFormulaPrefix} ${formula} (≈ ${formatFloaterFormulaRu(
      "KEY_RATE", floaterEffectiveOffsetPp(props.floaterBenchmark, props.floaterSpreadPp),
    )} ${PANEL_UI_TEXT.issRuoniaBasisSuffix})`;
});
const curve = computed(() => ({
  kind: "points" as const,
  spotPercent: spotPercent.value,
  points: resolveSandboxKeyRatePoints(spotPercent.value, forecast.value.preset, forecast.value.points),
}));

const horizonYears = computed<number>(() => {
  const buyMs = parseIsoDate(props.buyDate);
  const sellMs = parseIsoDate(props.sellDate);
  if (buyMs === null || sellMs === null || sellMs <= buyMs) return 0;
  return (sellMs - buyMs) / (86_400_000 * 365);
});

const floaterPreview = computed<KeyRateFloaterSchedule | null>(() => {
  // Для флоатера режем фейковые купоны-заглушки ISS: строго до следующего купона.
  const knownBase = props.isFloater
    ? pickFixedFloaterKnownCoupons(props.baseCoupons, props.buyDate, props.nextCouponDate)
    : [...props.baseCoupons];
  const params: FloaterCouponsByCurveParams = {
    baseCoupons: knownBase,
    buyDate: props.buyDate,
    sellDate: props.sellDate,
    faceValue: props.faceValue,
    couponsPerYear: props.couponsPerYear,
    couponPeriodDays: props.couponPeriodDays,
    nextCouponDate: props.nextCouponDate,
    nextCouponValue: props.nextCouponValue,
    curve: curve.value,
    spreadPp: spreadPp.value,
  };
  if (props.faceValue <= 0 || props.couponsPerYear <= 0 || horizonYears.value <= 0) return null;
  return generateFloaterCouponsByCurve(params);
});

const exitPreview = computed<EarlySaleEstimate | null>(() => {
  if (props.matDate === null || props.faceValue <= 0 || horizonYears.value <= 0) return null;
  return estimateEarlySaleByCurve({
    curve: curve.value,
    buyDate: props.buyDate,
    sellDate: props.sellDate,
    matDate: props.matDate,
    faceValue: props.faceValue,
    coupons: [...props.coupons],
    exitSpreadPp: spreadPp.value,
    couponPeriodDays: props.couponPeriodDays,
  });
});

const floaterSum = computed((): string => {
  const preview = floaterPreview.value;
  if (preview === null) return "0";
  const sum = preview.coupons
    .filter((c) => c.date > props.buyDate && c.date <= props.sellDate)
    .reduce((s, c) => s + c.valueRub, 0);
  return sum.toFixed(2);
});

async function fetchSpot(): Promise<void> {
  try {
    const data = await apiRequestJson<{ rate: number }>("/api/cbr-key-rate", { timeoutMs: SPOT_TIMEOUT_MS });
    spotLive.value = typeof data.rate === "number" && data.rate > 0 ? data.rate : null;
    spotError.value = spotLive.value === null ? PANEL_UI_TEXT.spotError : "";
  } catch {
    spotError.value = PANEL_UI_TEXT.spotError;
  }
}

function onToggle(event: Event): void {
  const open = (event.target as HTMLDetailsElement).open;
  isOpen.value = open;
  if (open && spotLive.value === null) void fetchSpot();
}

function onSpreadChange(event: Event): void {
  const raw = Number((event.target as HTMLInputElement).value);
  spreadPp.value = Number.isFinite(raw) ? Math.min(MAX_SPREAD_PP, Math.max(MIN_SPREAD_PP, raw)) : 0;
}
</script>

<template>
  <details class="bond-keyrate-panel" @toggle="onToggle">
    <summary>{{ PANEL_UI_TEXT.summary }}</summary>
    <div v-if="isOpen" class="bkp-body">
      <KeyRateForecastEditor
        :spot-percent="spotPercent"
        :preset="forecast.preset"
        :points="curve.points"
        :horizon-years="horizonYears"
        :allow-spot-edit="true"
        @update:preset="setKeyRateForecast({ preset: $event })"
        @update:points="setKeyRateForecast({ points: $event })"
        @update:spot-percent="spotOverride = $event"
      />
      <p v-if="spotError" class="field-hint">{{ spotError }}</p>
      <p v-if="horizonYears <= 0" class="form-error" role="alert">{{ PANEL_UI_TEXT.invalidDates }}</p>

      <label class="bkp-spread">
        <span>{{ PANEL_UI_TEXT.spreadLabel }}</span>
        <input type="number" class="form-control tabular-nums" :min="MIN_SPREAD_PP" :max="MAX_SPREAD_PP"
          step="0.25" :value="spreadPp" @change="onSpreadChange">
      </label>
      <p v-if="issFormulaHint !== ''" class="field-hint">{{ issFormulaHint }}</p>

      <div v-if="floaterPreview !== null && floaterPreview.estimatedCount > 0" class="bkp-preview tabular-nums">
        <p class="bkp-preview-line">{{ PANEL_UI_TEXT.floaterPreview(floaterPreview.estimatedCount, floaterPreview.averageRatePercent, floaterSum) }}</p>
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('apply-coupons', floaterPreview)">
          {{ PANEL_UI_TEXT.applyCoupons }}
        </button>
        <p class="field-hint">{{ BOND_COUPON_UI_TEXT.FLOATER_ESTIMATE_DISCLAIMER }}</p>
      </div>

      <div v-if="exitPreview !== null" class="bkp-preview tabular-nums">
        <p class="bkp-preview-line">{{ PANEL_UI_TEXT.exitPreview(
          formatKeyRatePercentRu(exitPreview.exitKeyRatePercent),
          formatKeyRatePercentRu(exitPreview.exitYtmPercent),
          exitPreview.cleanPricePercent.toFixed(2),
          exitPreview.sellNkdRub.toFixed(2)) }}</p>
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('apply-exit', exitPreview)">
          {{ PANEL_UI_TEXT.applyExit }}
        </button>
      </div>
    </div>
  </details>
</template>

<style scoped>
.bond-keyrate-panel { margin: 0.75rem 0; border: 1px solid var(--color-border); border-radius: 6px; padding: 0.4rem 0.6rem; }
.bond-keyrate-panel summary { cursor: pointer; font-weight: 600; }
.bkp-body { margin-top: 0.6rem; display: grid; gap: 0.6rem; }
.bkp-spread { display: flex; align-items: center; gap: 0.5rem; }
.bkp-spread span { white-space: nowrap; }
.bkp-spread input { max-width: 110px; }
.bkp-preview { display: grid; gap: 0.3rem; justify-items: start; padding: 0.4rem; border: 1px dashed var(--color-border); border-radius: 4px; }
.bkp-preview-line { margin: 0; font-size: 0.85rem; }
</style>
