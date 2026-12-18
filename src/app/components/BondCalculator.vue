<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { formatDecimal } from "@shared/format";
import { activateTab } from "../../ui/tabs";
import { showToast } from "../../ui/toast";
import { useBondCalculator } from "./useBondCalculator";
import BondAutoloadBar from "./BondAutoloadBar.vue";
import BondCouponEditor from "./BondCouponEditor.vue";
import BondReinvestPanel from "./BondReinvestPanel.vue";
import BondResultPanel from "./BondResultPanel.vue";
import BondPortfolioHandoff from "./BondPortfolioHandoff.vue";
import BondPriceHistoryCard from "./BondPriceHistoryCard.vue";
import DateInput from "./DateInput.vue";
import AppModal from "./ui/AppModal.vue";

const DEBOUNCE_MS = 150;

const {
  quantity, faceValue, buyPricePercent, sellPricePercent, buyDate, sellDate,
  coupons, couponRate, couponsPerYear, buyNkd, sellNkd, brokerCommissionPercent, noTax,
  errorMessage, result, isModalOpen,
  reinvestMode, reinvestRatePercent, yieldShiftPp, reinvestError, setYieldShiftPreset,
  searchQuery, candidates, isSearching, isLoadingDetails, autoloadError, loadedBond, warnings,
  canGenerate, BOND_COUPON_UI_TEXT, pendingBondOverwrite, isSameSecidPending,
  confirmOverwriteAll, confirmKeepCoupons, cancelBondOverwrite,
  onAmountInput, onDecimalInput, searchBonds, loadBond, clearAutoload,
  addCoupon, removeCoupon, generateCoupons,
  isUnsupportedCurrency, assetClassLabel,
  calculate, recalculateSilent, openDetails, addToLadder, reset,
} = useBondCalculator();

const ladderMessage = ref("");

const offerTypeLabel = computed(() => {
  const b = loadedBond.value;
  if (!b) return "—";
  if (b.offerDate) return `Оферта (${b.offerDate})`;
  return "Нет";
});

const detailEvents = computed(() => {
  const value = result.value;
  if (!value) return [];
  return value.reinvest && value.reinvest.events.length > 0 ? value.reinvest.events : value.events;
});

function onAddToLadder(): void {
  const status = addToLadder();
  if (status === "added") {
    ladderMessage.value = "Добавлено в лестницу";
    showToast("Добавлено в лестницу", "success");
  } else if (status === "updated") {
    ladderMessage.value = "Позиция обновлена";
    showToast("Позиция обновлена", "success");
  }
}

/** A single search hit is almost always the intended bond — load it immediately. */
async function onSearch(): Promise<void> {
  await searchBonds();
  const only = candidates.value[0];
  if (candidates.value.length === 1 && only !== undefined) {
    await loadBond(only.secid);
  }
}

function openLadder(): void {
  activateTab("ladder");
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

onMounted(() => {
  watch(
    [quantity, faceValue, buyPricePercent, sellPricePercent, buyDate, sellDate, coupons,
      couponRate, couponsPerYear, buyNkd, sellNkd, brokerCommissionPercent, noTax,
      reinvestMode, reinvestRatePercent, yieldShiftPp],
    () => {
      if (debounceTimer !== null) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
    },
    { deep: true },
  );
});

onUnmounted(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
});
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
                <input id="bond-quantity" type="number" class="form-control" min="1" step="1"
                  :value="quantity" @input="quantity = String($event.target.value)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-face">Номинал</label>
              <div class="input-unit" data-unit="₽">
                <input id="bond-face" type="text" class="form-control" inputmode="numeric"
                  :value="faceValue" @input="faceValue = onAmountInput($event)">
              </div>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-price">Цена покупки</label>
              <div class="input-unit" data-unit="% ном.">
                <input id="bond-buy-price" type="text" class="form-control" inputmode="decimal"
                  :value="buyPricePercent" @input="buyPricePercent = onDecimalInput($event)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-price">Цена продажи</label>
              <div class="input-unit" data-unit="% ном.">
                <input id="bond-sell-price" type="text" class="form-control" inputmode="decimal"
                  :value="sellPricePercent" @input="sellPricePercent = onDecimalInput($event)">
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
                <input id="bond-coupon" type="text" class="form-control" inputmode="decimal"
                  :value="couponRate" @input="couponRate = onDecimalInput($event)">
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

          <button type="button" class="btn btn-secondary generate-btn"
            :disabled="!canGenerate" @click="generateCoupons">
            Сгенерировать купоны по ставке
          </button>
          <p class="field-hint">{{ loadedBond === null ? "Ручной режим — график генерируется по ставке." : canGenerate ? BOND_COUPON_UI_TEXT.ISS_ESTIMATE_HINT : BOND_COUPON_UI_TEXT.ISS_LOCKED_HINT }}</p>

          <BondCouponEditor v-model="coupons" :min-date="buyDate"
            @add="addCoupon" @remove="removeCoupon" />

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-nkd">НКД при покупке</label>
              <div class="input-unit" data-unit="₽">
                <input id="bond-buy-nkd" type="text" class="form-control" inputmode="decimal"
                  :value="buyNkd" @input="buyNkd = onDecimalInput($event)">
              </div>
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-nkd">НКД при продаже</label>
              <div class="input-unit" data-unit="₽">
                <input id="bond-sell-nkd" type="text" class="form-control" inputmode="decimal"
                  :value="sellNkd" @input="sellNkd = onDecimalInput($event)">
              </div>
            </div>
          </div>

          <div class="form-group">
            <label for="bond-commission">Комиссия брокера</label>
            <div class="input-unit" data-unit="%">
              <input id="bond-commission" type="text" class="form-control" inputmode="decimal"
                :value="brokerCommissionPercent"
                @input="brokerCommissionPercent = onDecimalInput($event)">
            </div>
          </div>

          <div class="calc-checks">
            <div class="form-check">
              <input id="bond-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
              <label class="form-check-label" for="bond-no-tax">Без налога (НДФЛ)</label>
            </div>
          </div>

          <BondReinvestPanel
            variant="bond"
            :mode="reinvestMode"
            :rate-percent="reinvestRatePercent"
            :yield-shift-pp="yieldShiftPp"
            :no-tax="noTax"
            @update:mode="reinvestMode = $event"
            @update:rate-percent="reinvestRatePercent = $event"
            @update:yield-shift-pp="yieldShiftPp = $event"
            @preset-shift="setYieldShiftPreset"
          />

          <ul v-if="warnings.length > 0" class="bond-warnings">
            <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
          </ul>

          <p v-if="reinvestError" class="form-error" role="alert">{{ reinvestError }}</p>
          <p v-if="errorMessage" class="form-error" role="alert">{{ errorMessage }}</p>

          <div class="button-group">
            <button type="button" class="btn btn-primary" :disabled="isUnsupportedCurrency" @click="calculate">Рассчитать</button>
            <button type="button" class="btn btn-secondary" @click="onAddToLadder">
              Добавить в лестницу
            </button>
            <button type="button" class="btn btn-secondary" @click="reset">Очистить</button>
          </div>
          <p v-if="ladderMessage" class="field-hint">{{ ladderMessage }} <button type="button" class="link-btn" @click="openLadder">Открыть лестницу</button></p>
        </form>
      </div>

      <div class="calc-result">
        <div v-if="loadedBond" class="card" style="padding: 0.75rem 1rem; margin-bottom: 0.75rem; font-size: 0.85rem;">
          <div><strong>Имя облигации:</strong> {{ loadedBond.name || loadedBond.shortName }}</div>
          <div><strong>Кредитный рейтинг:</strong> —</div>
          <div><strong>Тип облигации:</strong> {{ loadedBond.bondType ?? "—" }}</div>
          <div><strong>Сектор:</strong> {{ assetClassLabel || "—" }}</div>
          <div><strong>Тип оферты:</strong> {{ offerTypeLabel }}</div>
          <p v-if="isUnsupportedCurrency" class="form-error" role="alert" style="margin-top: 0.4rem;">
            Замещающая / валютная облигация: расчёт в рублёвом калькуляторе недоступен.
          </p>
        </div>
        <BondResultPanel :result="result" @open-details="openDetails" />
        <BondPortfolioHandoff v-if="loadedBond && result" :bond="loadedBond"
          :quantity="Number(quantity)" :price-percent="Number(buyPricePercent)"
          :buy-date="buyDate" />
      </div>
    </div>

    <BondPriceHistoryCard v-if="loadedBond" :bond="loadedBond" />

    <AppModal :open="isModalOpen && detailEvents.length > 0"
      title="Детали вычислений" @close="isModalOpen = false">
      <div class="events-scroll">
        <table>
          <thead>
            <tr>
              <th>№</th>
              <th>Событие</th>
              <th>Дата</th>
              <th>Сумма, ₽</th>
              <th>Накоплено, ₽</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="event in detailEvents" :key="event.index">
              <td>{{ event.index }}</td>
              <td>{{ event.label }}</td>
              <td>{{ event.date }}</td>
              <td>{{ formatDecimal(event.amount) }}</td>
              <td>{{ formatDecimal(event.cumulativeCashflow) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </AppModal>
  </div>
</template>

<style scoped>
.link-btn { border: none; background: none; color: var(--color-primary); cursor: pointer; text-decoration: underline; padding: 0; }
.bond-warnings { margin: 0.75rem 0; padding-left: 1.1rem; color: var(--color-warning); font-size: 0.85rem; }
.generate-btn { margin-top: 0.25rem; }
.events-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; } .events-scroll table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
.events-scroll th, .events-scroll td { padding: 0.4rem 0.5rem; text-align: right; border-bottom: 1px solid var(--color-divider); white-space: nowrap; } .events-scroll td:first-child, .events-scroll th:nth-child(2), .events-scroll td:nth-child(2) { text-align: left; }
</style>
