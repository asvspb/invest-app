<script setup lang="ts">
import { ref } from "vue";
import { formatDecimal, formatInputNumber, formatNumber, parseFormattedNumber } from "@shared/format";
import { calculateRetailMetrics } from "@shared/retail-metrics";
import { calculateRetailTax, type NpdClientType } from "@shared/retail-tax";
import type { RetailMetrics, RetailTaxRegime, RetailTaxResult } from "@shared/types";

interface RetailView {
  metrics: RetailMetrics;
  tax: RetailTaxResult;
  revenue: number;
  cost: number;
  expenses: number;
}

const revenue = ref("0");
const cost = ref("0");
const expenses = ref("0");
const period = ref("1");
const regime = ref<RetailTaxRegime>("osno");
const npdType = ref<NpdClientType>("individual");

const error = ref("");
const view = ref<RetailView | null>(null);

/** Templates cannot mutate a ref passed as an argument, so the handler returns the new value. */
function onDigits(event: Event): string {
  const input = event.target as HTMLInputElement;
  formatInputNumber(input);
  return input.value;
}

function onDigitsBlur(event: Event): string {
  const input = event.target as HTMLInputElement;
  return input.value === "" ? "0" : input.value;
}

function calculate(): void {
  error.value = "";
  view.value = null;
  const revenueEmpty = revenue.value.trim() === "";
  const costEmpty = cost.value.trim() === "";
  const expensesEmpty = expenses.value.trim() === "";
  const revenueValue = parseFormattedNumber(revenue.value);
  const costValue = parseFormattedNumber(cost.value);
  const expensesValue = parseFormattedNumber(expenses.value);
  const periodValue = parseInt(period.value, 10) || 0;

  if (revenueEmpty || isNaN(revenueValue) || revenueValue < 0) {
    error.value = "Введите корректную выручку";
    return;
  }
  if (costEmpty || isNaN(costValue) || costValue < 0) {
    error.value = "Введите корректную себестоимость";
    return;
  }
  if (expensesEmpty || isNaN(expensesValue) || expensesValue < 0) {
    error.value = "Введите корректные расходы";
    return;
  }
  if (isNaN(periodValue) || periodValue <= 0) {
    error.value = "Введите корректный период";
    return;
  }

  const metrics = calculateRetailMetrics(revenueValue, costValue, expensesValue, periodValue);
  const tax = calculateRetailTax(
    regime.value,
    revenueValue,
    costValue,
    expensesValue,
    npdType.value,
  );
  view.value = { metrics, tax, revenue: revenueValue, cost: costValue, expenses: expensesValue };
}

function clear(): void {
  revenue.value = "0";
  cost.value = "0";
  expenses.value = "0";
  period.value = "1";
  regime.value = "osno";
  npdType.value = "individual";
  error.value = "";
  view.value = null;
}

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
const pct = (value: number | undefined): string => formatDecimal(value ?? 0) + " %";
const note = (): string => view.value?.tax.note ?? "—";
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Ретейл калькулятор</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-retail">
          <form @submit.prevent>
            <div class="form-group">
              <label for="retail-revenue">Выручка (₽)</label>
              <input id="retail-revenue" type="text" class="form-control" inputmode="numeric"
                :value="revenue" @input="revenue = onDigits($event)" @blur="revenue = onDigitsBlur($event)">
            </div>

            <div class="form-group">
              <label for="retail-cost-price">Себестоимость (₽)</label>
              <input id="retail-cost-price" type="text" class="form-control" inputmode="numeric"
                :value="cost" @input="cost = onDigits($event)" @blur="cost = onDigitsBlur($event)">
            </div>

            <div class="form-group">
              <label for="retail-expenses">Расходы (₽)</label>
              <input id="retail-expenses" type="text" class="form-control" inputmode="numeric"
                :value="expenses" @input="expenses = onDigits($event)" @blur="expenses = onDigitsBlur($event)">
              <small class="field-hint">Аренда, реклама, логистика и т.д.</small>
            </div>

            <div class="form-group">
              <label for="retail-regime">Режим налогообложения</label>
              <select id="retail-regime" class="form-control form-select" v-model="regime">
                <option value="osno">ОСНО (НДФЛ 13%/15%)</option>
                <option value="usn-income">УСН «доходы» 6%</option>
                <option value="usn-dr">УСН «доходы−расходы» 15%</option>
                <option value="npd">Самозанятость (НПД)</option>
              </select>
            </div>

            <div class="form-group" v-if="regime === 'npd'">
              <label for="retail-npd-client">Кому продаёте (для НПД)</label>
              <select id="retail-npd-client" class="form-control form-select" v-model="npdType">
                <option value="individual">Физлицам — 4%</option>
                <option value="business">Юрлицам и ИП — 6%</option>
              </select>
            </div>

            <div class="form-group">
              <label for="retail-period">Период (месяцев)</label>
              <input id="retail-period" type="number" class="form-control" min="1" v-model="period">
            </div>

            <div class="button-group">
              <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
              <button type="button" class="btn btn-secondary" @click="clear">Очистить</button>
            </div>
          </form>
        </div>
      </div>

      <div class="calc-result">
        <div class="result">
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <h2>Прибыль: <span>{{ money(view?.metrics.profit) }}</span></h2>
          <p>Наценка: <span>{{ pct(view?.metrics.markup) }}</span></p>
          <p>Маржа: <span>{{ pct(view?.metrics.margin) }}</span></p>
          <p>Рентабельность: <span>{{ pct(view?.metrics.roi) }}</span></p>
          <p>Годовая доходность: <span>{{ pct(view?.metrics.yearlyYield) }}</span></p>
          <hr class="result-divider">
          <h3 class="deposit-title">Детализация</h3>
          <p class="deposit-detail">Выручка: <span>{{ money(view?.revenue) }}</span></p>
          <p class="deposit-detail">Себестоимость: <span>{{ money(view?.cost) }}</span></p>
          <p class="deposit-detail">Расходы: <span>{{ money(view?.expenses) }}</span></p>
          <hr class="result-divider">
          <h3 class="tax-title">Налог: <span>{{ note() }}</span></h3>
          <p class="tax-info">Налоговая база: <span>{{ money(view?.tax.taxableIncome) }}</span></p>
          <p class="tax-info">Эффективная ставка: <span>{{ pct(view?.tax.effectiveRatePct) }}</span></p>
          <p class="tax-info tax-highlight">Налог к уплате: <span>{{ money(view?.tax.taxAmount) }}</span></p>
          <p class="deposit-highlight final-deposit">ИТОГО на руках (после налога):
            <span>{{ money((view?.metrics.profit ?? 0) - (view?.tax.taxAmount ?? 0)) }}</span></p>
        </div>
      </div>
    </div>
  </div>
</template>
