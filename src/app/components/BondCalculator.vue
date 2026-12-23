<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { showToast } from "../../ui/toast";
import { BOND_FX_UI_TEXT } from "@shared/bond-fx";
import { useBondCalculator } from "./useBondCalculator";
import BondAutoloadBar from "./BondAutoloadBar.vue";
import BondCouponEditor from "./BondCouponEditor.vue";
import BondKeyRatePanel from "./BondKeyRatePanel.vue";
import BondReinvestPanel from "./BondReinvestPanel.vue";
import BondResultPanel from "./BondResultPanel.vue";
import BondFxControls from "./BondFxControls.vue";
import BondFxResultPanel from "./BondFxResultPanel.vue";
import BondPortfolioHandoff from "./BondPortfolioHandoff.vue";
import BondPriceHistoryCard from "./BondPriceHistoryCard.vue";
import BondDetailsModal from "./BondDetailsModal.vue";
import BondInfoCard from "./BondInfoCard.vue";
import BondCreditStressCard from "./BondCreditStressCard.vue";
import DateInput from "./DateInput.vue";
import { parseFormattedNumber } from "@shared/format";
import { isFloaterBondType } from "@shared/floater-model";
import { buildFxDetailRows, buildRubDetailRows } from "./bond-detail-rows";

const emit = defineEmits<{ "open-ladder": [] }>();
const DEBOUNCE_MS = 150;
const {
  quantity, faceValue, buyPricePercent, sellPricePercent, buyDate, sellDate,
  coupons, couponRate, couponsPerYear, buyNkd, sellNkd, brokerCommissionPercent, noTax,
  errorMessage, result, isModalOpen,
  reinvestMode, reinvestRatePercent, yieldShiftPp, reinvestError, setYieldShiftPreset,
  searchQuery, candidates, isSearching, isLoadingDetails, autoloadError, loadedBond, warnings,
  canGenerate, BOND_COUPON_UI_TEXT, pendingBondOverwrite, isSameSecidPending,
  confirmOverwriteAll, confirmKeepCoupons, cancelBondOverwrite,
  applyKeyRateCoupons, applyKeyRateExitPrice,
  onAmountInput, onDecimalInput, searchBonds, loadBond, clearAutoload,
  addCoupon, removeCoupon, generateCoupons,
  isUnsupportedCurrency, assetClassLabel,
  fx, isFxMode, currencyLabel, settlementLabel,
  calculate, recalculateSilent, openDetails, addToLadder, reset,
} = useBondCalculator();
const {
  buyFxRate, sellFxRate, taxMode, fxRateDate, isLoadingFxRate, fxRateError, nkdNote,
  fxResult, fxScenarios, cbrButton,
} = fx;

const ladderMessage = ref("");
const unitLabel = computed(() => (isFxMode.value ? currencyLabel.value : "₽"));
const faceValueNum = computed(() => parseFormattedNumber(faceValue.value));

const detailRows = computed(() =>
  (isFxMode.value ? buildFxDetailRows(fxResult.value) : buildRubDetailRows(result.value)));

function onAddToLadder(): void {
  const status = addToLadder();
  if (status === "added") { ladderMessage.value = "Добавлено в лестницу"; showToast("Добавлено в лестницу", "success"); }
  else if (status === "updated") { ladderMessage.value = "Позиция обновлена"; showToast("Позиция обновлена", "success"); }
}

async function onSearch(): Promise<void> {
  await searchBonds();
  const only = candidates.value[0];
  if (candidates.value.length === 1 && only !== undefined) await loadBond(only.secid);
}

function openLadder(): void { emit("open-ladder"); }

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
onMounted(() => {
  watch(
    [quantity, faceValue, buyPricePercent, sellPricePercent, buyDate, sellDate, coupons,
      couponRate, couponsPerYear, buyNkd, sellNkd, brokerCommissionPercent, noTax,
      reinvestMode, reinvestRatePercent, yieldShiftPp, buyFxRate, sellFxRate, taxMode],
    () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
    },
    { deep: true },
  );
});
onUnmounted(() => { if (debounceTimer !== null) clearTimeout(debounceTimer); });
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор облигаций</h2>
    <BondAutoloadBar
      :search-query="searchQuery" :candidates="candidates" :is-searching="isSearching"
      :is-loading-details="isLoadingDetails" :autoload-error="autoloadError" :loaded-bond="loadedBond"
      :pending-overwrite="pendingBondOverwrite" :is-same-secid="isSameSecidPending"
      @update:search-query="searchQuery = $event" @search="onSearch" @select="loadBond"
      @clear="clearAutoload" @confirm-overwrite="confirmOverwriteAll"
      @keep-coupons="confirmKeepCoupons" @cancel-overwrite="cancelBondOverwrite"
    />
    <div class="calc-layout">
      <div class="calc-form">
        <form @submit.prevent>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-quantity">Количество</label>
              <div class="input-unit" data-unit="шт.">
                <!-- v-model на number-инпуте приводит ref к числу (looseToNumber), а
                     парсеры ждут строку — пересчёт падал на str.replace (15.12.2026). -->
                <input id="bond-quantity" type="number" class="form-control" min="1" step="1" :value="quantity" @input="quantity = String($event.target.value)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-face">Номинал</label>
              <div class="input-unit" :data-unit="unitLabel">
                <input id="bond-face" type="text" class="form-control" inputmode="numeric" :value="faceValue" @input="faceValue = onAmountInput($event)">
              </div>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-price">Цена покупки</label>
              <div class="input-unit" data-unit="% ном.">
                <input id="bond-buy-price" type="text" class="form-control" inputmode="decimal" :value="buyPricePercent" @input="buyPricePercent = onDecimalInput($event)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-price">Цена продажи</label>
              <div class="input-unit" data-unit="% ном.">
                <input id="bond-sell-price" type="text" class="form-control" inputmode="decimal" :value="sellPricePercent" @input="sellPricePercent = onDecimalInput($event)">
              </div>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-date">Дата покупки</label>
              <DateInput id="bond-buy-date" v-model="buyDate" />
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-date">Дата продажи</label>
              <DateInput id="bond-sell-date" v-model="sellDate" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-coupon">Ставка купона</label>
              <div class="input-unit" data-unit="%">
                <input id="bond-coupon" type="text" class="form-control" inputmode="decimal" :value="couponRate" @input="couponRate = onDecimalInput($event)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-frequency">Выплат в год</label>
              <select id="bond-frequency" class="form-control" v-model.number="couponsPerYear">
                <option :value="1">1</option>
                <option :value="2">2</option>
                <option :value="4">4</option>
                <option :value="12">12</option>
              </select>
            </div>
          </div>
          <button type="button" class="btn btn-secondary generate-btn" :disabled="!canGenerate" @click="generateCoupons">
            Сгенерировать купоны по ставке
          </button>
          <p class="field-hint">{{ loadedBond === null ? "Ручной режим — график генерируется по ставке." : canGenerate ? BOND_COUPON_UI_TEXT.ISS_ESTIMATE_HINT : BOND_COUPON_UI_TEXT.ISS_LOCKED_HINT }}</p>
          <BondCouponEditor v-model="coupons" :min-date="buyDate" :currency-label="isFxMode ? currencyLabel : undefined"
            :use-fx-field="isFxMode" @add="addCoupon" @remove="removeCoupon" />
          <BondKeyRatePanel v-if="!isFxMode"
            :buy-date="buyDate" :sell-date="sellDate" :mat-date="loadedBond?.matDate ?? null"
            :face-value="faceValueNum" :coupons-per-year="Number(couponsPerYear)"
            :coupon-period-days="loadedBond?.couponPeriodDays ?? null"
            :base-coupons="loadedBond?.coupons ?? []" :coupons="coupons"
            :next-coupon-date="loadedBond?.nextCouponDate ?? null"
            :next-coupon-value="loadedBond?.nextCouponValue ?? null"
            :bond-secid="loadedBond?.secid ?? null"
            :is-floater="isFloaterBondType(loadedBond?.bondType ?? null)"
            :floater-benchmark="loadedBond?.floaterBenchmark ?? null"
            :floater-spread-pp="loadedBond?.floaterSpreadPp ?? null"
            @apply-coupons="applyKeyRateCoupons" @apply-exit="applyKeyRateExitPrice"
          />
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-nkd">НКД при покупке<template v-if="isFxMode">, {{ currencyLabel }}</template></label>
              <div class="input-unit" :data-unit="unitLabel">
                <input id="bond-buy-nkd" type="text" class="form-control" inputmode="decimal" :value="buyNkd" @input="buyNkd = onDecimalInput($event)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-nkd">НКД при продаже<template v-if="isFxMode">, {{ currencyLabel }}</template></label>
              <div class="input-unit" :data-unit="unitLabel">
                <input id="bond-sell-nkd" type="text" class="form-control" inputmode="decimal" :value="sellNkd" @input="sellNkd = onDecimalInput($event)">
              </div>
            </div>
          </div>

          <div class="form-group">
            <label for="bond-commission">Комиссия брокера</label>
            <div class="input-unit" data-unit="%">
              <input id="bond-commission" type="text" class="form-control" inputmode="decimal"
                :value="brokerCommissionPercent" @input="brokerCommissionPercent = onDecimalInput($event)">
            </div>
          </div>

          <BondFxControls v-if="isFxMode" :currency-label="currencyLabel" :settlement-label="settlementLabel"
            :buy-fx-rate="buyFxRate" :sell-fx-rate="sellFxRate" :tax-mode="taxMode" :rate-date="fxRateDate"
            :loading-rate="isLoadingFxRate" :rate-error="fxRateError" :nkd-note="nkdNote"
            @update:buy-fx-rate="buyFxRate = $event" @update:sell-fx-rate="sellFxRate = $event"
            @update:tax-mode="taxMode = $event" @load-cbr="cbrButton" />

          <template v-if="!isFxMode">
            <div class="calc-checks">
              <div class="form-check">
                <input id="bond-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
                <label class="form-check-label" for="bond-no-tax">Без налога (НДФЛ)</label>
              </div>
            </div>
            <BondReinvestPanel variant="bond" :mode="reinvestMode" :rate-percent="reinvestRatePercent"
              :yield-shift-pp="yieldShiftPp" :no-tax="noTax" @update:mode="reinvestMode = $event"
              @update:rate-percent="reinvestRatePercent = $event" @update:yield-shift-pp="yieldShiftPp = $event"
              @preset-shift="setYieldShiftPreset" />
          </template>

          <ul v-if="warnings.length > 0" class="bond-warnings">
            <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
          </ul>

          <p v-if="reinvestError && !isFxMode" class="form-error" role="alert">{{ reinvestError }}</p>
          <p v-if="errorMessage" class="form-error" role="alert">{{ errorMessage }}</p>

          <div class="button-group">
            <button type="button" class="btn btn-primary" :disabled="isUnsupportedCurrency" @click="calculate">Рассчитать</button>
            <button type="button" class="btn btn-secondary" :disabled="isUnsupportedCurrency || isFxMode" :title="isFxMode ? BOND_FX_UI_TEXT.LADDER_DISABLED_TITLE : undefined" @click="onAddToLadder">
              Добавить в лестницу
            </button>
            <button type="button" class="btn btn-secondary" @click="reset">Очистить</button>
          </div>
          <p v-if="ladderMessage" class="field-hint">{{ ladderMessage }} <button type="button" class="link-btn" @click="openLadder">Открыть лестницу</button></p>
        </form>
      </div>

      <div class="calc-result">
        <BondInfoCard v-if="loadedBond" :bond="loadedBond" :asset-class-label="assetClassLabel"
          :unsupported="isUnsupportedCurrency" />
        <BondCreditStressCard v-if="loadedBond" :bond="loadedBond" />
        <BondFxResultPanel v-if="isFxMode" :result="fxResult" :scenarios="fxScenarios" @open-details="openDetails" />
        <BondResultPanel v-else :result="result" @open-details="openDetails" />
        <BondPortfolioHandoff v-if="loadedBond && result && !isFxMode" :bond="loadedBond"
          :quantity="Number(quantity)" :price-percent="Number(buyPricePercent)" :buy-date="buyDate" />
      </div>
    </div>

    <BondPriceHistoryCard v-if="loadedBond" :bond="loadedBond" />

    <BondDetailsModal :open="isModalOpen" :rows="detailRows" :is-fx="isFxMode"
      :currency-label="currencyLabel" @close="isModalOpen = false" />
  </div>
</template>

<style scoped>
.link-btn { border: none; background: none; color: var(--color-primary); cursor: pointer; text-decoration: underline; padding: 0; }
.bond-warnings { margin: 0.75rem 0; padding-left: 1.1rem; color: var(--color-warning); font-size: 0.85rem; }
.generate-btn { margin-top: 0.25rem; }
</style>
