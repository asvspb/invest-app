<script setup lang="ts">
import { formatDecimal, formatNumber } from "@shared/format";
import { useBondCalculator } from "./useBondCalculator";

const {
  quantity,
  faceValue,
  buyPricePercent,
  sellPricePercent,
  couponRate,
  couponsPerYear,
  holdingMonths,
  buyNkd,
  sellNkd,
  brokerCommissionPercent,
  noTax,
  showDetails,
  errorMessage,
  result,
  isModalOpen,
  onAmountInput,
  onDecimalInput,
  calculate,
  reset,
  closeModal,
} = useBondCalculator();

const money = (value: number | undefined): string => formatDecimal(value ?? 0) + " ₽";
const percent = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор облигаций</h2>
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

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-months">Срок удержания, мес.</label>
              <input id="bond-months" type="number" class="form-control" min="1" step="1"
                v-model="holdingMonths">
            </div>
            <div class="form-group col-md-6">
              <label for="bond-commission">Комиссия брокера, %</label>
              <input id="bond-commission" type="text" class="form-control" inputmode="decimal"
                :value="brokerCommissionPercent" @input="brokerCommissionPercent = onDecimalInput($event)">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="bond-buy-nkd">НКД при покупке, ₽</label>
              <input id="bond-buy-nkd" type="text" class="form-control" inputmode="numeric"
                :value="buyNkd" @input="buyNkd = onAmountInput($event)">
            </div>
            <div class="form-group col-md-6">
              <label for="bond-sell-nkd">НКД при продаже, ₽</label>
              <input id="bond-sell-nkd" type="text" class="form-control" inputmode="numeric"
                :value="sellNkd" @input="sellNkd = onAmountInput($event)">
            </div>
          </div>

          <div class="form-check">
            <input id="bond-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
            <label class="form-check-label" for="bond-no-tax">Без налога (НДФЛ)</label>
            <input id="bond-show-details" type="checkbox" class="form-check-input" v-model="showDetails">
            <label class="form-check-label" for="bond-show-details">Показать вычисление</label>
          </div>

          <p v-if="errorMessage" class="field-hint">{{ errorMessage }}</p>

          <div class="button-group">
            <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
            <button type="button" class="btn btn-secondary" @click="reset">Очистить</button>
          </div>
        </form>
      </div>

      <div class="calc-result">
        <div class="result">
          <p v-if="!result" class="field-hint">Заполните параметры и нажмите «Рассчитать»</p>

          <template v-else>
            <h2>Чистая прибыль: <span>{{ money(result.netProfit) }}</span></h2>
            <p>Вложено: <span>{{ money(result.totalInvested) }}</span></p>
            <p>Купонный доход: <span>{{ money(result.totalCoupons) }} ({{ formatNumber(result.couponCount) }} шт.)</span></p>
            <p>Курсовая разница: <span>{{ money(result.priceDiff) }}</span></p>
            <p>Сальдо НКД: <span>{{ money(result.nkdDiff) }}</span></p>
            <p>Комиссии: <span>{{ money(result.totalCommission) }}</span></p>

            <hr class="result-divider">
            <h3 class="deposit-title">До налога</h3>
            <p>Прибыль до налога: <span>{{ money(result.profitBeforeTax) }}</span></p>
            <p class="tax-info">Налоговая база: <span>{{ money(result.taxableBase) }}</span></p>
            <p class="tax-info tax-highlight">НДФЛ: <span>{{ money(result.taxAmount) }}</span></p>
            <p class="field-hint">Оценочный расчёт, не налоговая консультация.</p>

            <hr class="result-divider">
            <p class="deposit-highlight">Доходность за период: <span>{{ percent(result.periodYieldPercent) }}</span></p>
            <p class="deposit-detail">Простая годовая: <span>{{ percent(result.annualYieldPercent) }}</span></p>
            <p class="deposit-highlight final-deposit">ИТОГО на руках: <span>{{ money(result.finalAmount) }}</span></p>
          </template>
        </div>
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
                <th>Месяц</th>
                <th>Сумма, ₽</th>
                <th>Накоплено, ₽</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="event in result.events" :key="event.index">
                <td>{{ event.index }}</td>
                <td>{{ event.label }}</td>
                <td>{{ event.month }}</td>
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
