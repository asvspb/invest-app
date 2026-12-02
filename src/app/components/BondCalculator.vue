<script setup lang="ts">
import { formatDecimal } from "@shared/format";
import { useBondCalculator } from "./useBondCalculator";
import BondCouponEditor from "./BondCouponEditor.vue";
import BondResultPanel from "./BondResultPanel.vue";

const {
  quantity,
  faceValue,
  buyPricePercent,
  sellPricePercent,
  buyDate,
  sellDate,
  coupons,
  couponRate,
  couponsPerYear,
  buyNkd,
  sellNkd,
  brokerCommissionPercent,
  noTax,
  showDetails,
  errorMessage,
  result,
  isModalOpen,
  searchQuery,
  candidates,
  isSearching,
  isLoadingDetails,
  autoloadError,
  loadedBond,
  warnings,
  onAmountInput,
  onDecimalInput,
  searchBonds,
  loadBond,
  clearAutoload,
  addCoupon,
  removeCoupon,
  generateCoupons,
  calculate,
  reset,
  closeModal,
} = useBondCalculator();
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор облигаций</h2>

    <div class="bond-autoload">
      <div class="autoload-row">
        <input v-model="searchQuery" type="text" class="form-control"
          placeholder="ISIN, код или название" @keyup.enter="searchBonds">
        <button type="button" class="btn btn-secondary" :disabled="isSearching" @click="searchBonds">
          {{ isSearching ? "Поиск..." : "Найти" }}
        </button>
      </div>
      <p v-if="autoloadError" class="field-hint">{{ autoloadError }}</p>
      <ul v-if="candidates.length > 0" class="candidate-list">
        <li v-for="candidate in candidates" :key="candidate.secid">
          <button type="button" class="candidate" :disabled="isLoadingDetails"
            @click="loadBond(candidate.secid)">
            {{ candidate.shortName }} · {{ candidate.isin ?? candidate.secid }}
          </button>
        </li>
      </ul>
      <p v-if="loadedBond" class="loaded-bond">
        {{ loadedBond.shortName }} · {{ loadedBond.isin ?? loadedBond.secid }}
        <button type="button" class="link-btn" @click="clearAutoload">сбросить</button>
      </p>
      <p v-if="loadedBond?.quoteTime" class="field-hint">
        Котировка: {{ loadedBond.priceSource }} в {{ loadedBond.quoteTime }}
      </p>
    </div>

    <div class="calc-layout">
      <div class="calc-form">
        <form @submit.prevent>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-quantity">Количество, шт.</label>
              <input id="bond-quantity" type="number" class="form-control" min="1" step="1"
                v-model="quantity">
            </div>
            <div class="form-group col-md-6">
              <label for="bond-face">Номинал, ₽</label>
              <input id="bond-face" type="text" class="form-control" inputmode="numeric"
                :value="faceValue" @input="faceValue = onAmountInput($event)">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-price">Цена покупки, %</label>
              <input id="bond-buy-price" type="text" class="form-control" inputmode="decimal"
                :value="buyPricePercent" @input="buyPricePercent = onDecimalInput($event)">
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-price">Цена продажи, %</label>
              <input id="bond-sell-price" type="text" class="form-control" inputmode="decimal"
                :value="sellPricePercent" @input="sellPricePercent = onDecimalInput($event)">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-date">Дата покупки</label>
              <input id="bond-buy-date" type="date" class="form-control" v-model="buyDate">
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-date">Дата продажи</label>
              <input id="bond-sell-date" type="date" class="form-control" v-model="sellDate">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-coupon">Ставка купона, %</label>
              <input id="bond-coupon" type="text" class="form-control" inputmode="decimal"
                :value="couponRate" @input="couponRate = onDecimalInput($event)">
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

          <button type="button" class="btn btn-secondary generate-btn" @click="generateCoupons">
            Сгенерировать купоны по ставке
          </button>

          <BondCouponEditor v-model="coupons" @add="addCoupon" @remove="removeCoupon" />

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-nkd">НКД при покупке, ₽</label>
              <input id="bond-buy-nkd" type="text" class="form-control" inputmode="decimal"
                :value="buyNkd" @input="buyNkd = onDecimalInput($event)">
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-nkd">НКД при продаже, ₽</label>
              <input id="bond-sell-nkd" type="text" class="form-control" inputmode="decimal"
                :value="sellNkd" @input="sellNkd = onDecimalInput($event)">
            </div>
          </div>

          <div class="form-group">
            <label for="bond-commission">Комиссия брокера, %</label>
            <input id="bond-commission" type="text" class="form-control" inputmode="decimal"
              :value="brokerCommissionPercent" @input="brokerCommissionPercent = onDecimalInput($event)">
          </div>

          <div class="form-check">
            <input id="bond-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
            <label class="form-check-label" for="bond-no-tax">Без налога (НДФЛ)</label>
            <input id="bond-show-details" type="checkbox" class="form-check-input" v-model="showDetails">
            <label class="form-check-label" for="bond-show-details">Показать вычисление</label>
          </div>

          <ul v-if="warnings.length > 0" class="bond-warnings">
            <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
          </ul>

          <p v-if="errorMessage" class="field-hint">{{ errorMessage }}</p>

          <div class="button-group">
            <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
            <button type="button" class="btn btn-secondary" @click="reset">Очистить</button>
          </div>
        </form>
      </div>

      <div class="calc-result">
        <BondResultPanel :result="result" />
      </div>
    </div>

    <div v-if="isModalOpen && result && result.events.length" class="modal"
      style="display: block" @click.self="closeModal">
      <div class="modal-content">
        <span class="close" @click="closeModal">&times;</span>
        <h2>Детали вычислений</h2>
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
              <tr v-for="event in result.events" :key="event.index">
                <td>{{ event.index }}</td>
                <td>{{ event.label }}</td>
                <td>{{ event.date }}</td>
                <td>{{ formatDecimal(event.amount) }}</td>
                <td>{{ formatDecimal(event.cumulativeCashflow) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bond-autoload {
  margin-bottom: 1.25rem;
}

.autoload-row {
  display: flex;
  gap: 0.5rem;
}

.autoload-row .form-control {
  flex: 1;
}

.candidate-list {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
}

.candidate {
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-primary);
  text-align: left;
  cursor: pointer;
}

.loaded-bond {
  margin-top: 0.5rem;
  font-size: 0.9rem;
  color: var(--color-text-secondary);
}

.link-btn {
  border: none;
  background: none;
  color: var(--color-accent);
  cursor: pointer;
  text-decoration: underline;
  padding: 0;
}

.generate-btn {
  margin-top: 0.25rem;
}

.bond-warnings {
  margin: 0.75rem 0;
  padding-left: 1.1rem;
  color: var(--color-warning, #b45309);
  font-size: 0.85rem;
}

.events-scroll {
  overflow: auto;
  min-height: 0;
  padding-right: 0.5rem;
}

.events-scroll table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}

.events-scroll th,
.events-scroll td {
  padding: 0.4rem 0.5rem;
  text-align: right;
  border-bottom: 1px solid var(--color-divider);
  white-space: nowrap;
}

.events-scroll th:first-child,
.events-scroll td:first-child,
.events-scroll th:nth-child(2),
.events-scroll td:nth-child(2) {
  text-align: left;
}
</style>
