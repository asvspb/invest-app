<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { fetchCbrRateValue } from "../../cbr";
import { formatDecimal, formatInputNumber, formatNumber, parseFormattedNumber } from "@shared/format";
import { calculateDeposit, type DepositResult } from "@shared/deposit";
import AppModal from "./ui/AppModal.vue";

const amount = ref("0");
const period = ref("");
const percent = ref("10");
const cbrRate = ref("21");
const monthlyDeposit = ref("0");
const reinvest = ref(false);
const escrow = ref(false);
const lowRate = ref(false);
const showHow = ref(false);

const error = ref("");
const result = ref<DepositResult | null>(null);
const details = ref<string[][]>([]);
const modalOpen = ref(false);
const rateLoading = ref(false);

const r = computed<DepositResult | null>(() => result.value);

/** Templates cannot mutate a ref passed as an argument (refs are unwrapped), so handlers return the new value. */
function onDigits(event: Event): string {
  const input = event.target as HTMLInputElement;
  formatInputNumber(input);
  return input.value;
}

function onDecimal(event: Event): string {
  const input = event.target as HTMLInputElement;
  let value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
  const parts = value.split(".");
  if (parts.length > 2) value = parts[0] + "." + parts.slice(1).join("");
  input.value = value;
  return value;
}

function onDigitsBlur(event: Event): string {
  const input = event.target as HTMLInputElement;
  return input.value === "" ? "0" : input.value;
}

function buildDetails(res: DepositResult, monthlyDepositValue: number): string[][] {
  return res.months.map((m) => {
    const lines = [`Месяц ${m.month}:`, `Прибыль: ${formatDecimal(m.profit)} ₽`];
    if (m.reinvested) lines.push(`Реинвестировано: ${formatDecimal(m.profit)} ₽`);
    if (monthlyDepositValue > 0) lines.push(`Пополнение: ${formatDecimal(monthlyDepositValue)} ₽`);
    lines.push(`Итого на конец месяца: ${formatDecimal(m.endBalance)} ₽`);
    return lines;
  });
}

function calculate(): void {
  error.value = "";
  const initialAmount = parseFormattedNumber(amount.value);
  const months = parseInt(period.value, 10);
  const annualPercent = parseFloat(percent.value);
  const monthlyDepositValue = parseFormattedNumber(monthlyDeposit.value);
  const cbrRateValue = parseFloat(cbrRate.value) || 21;

  if (isNaN(initialAmount) || initialAmount <= 0) {
    error.value = "Введите корректную сумму";
    return;
  }
  if (isNaN(months) || months <= 0) {
    error.value = "Введите корректный период";
    return;
  }
  if (isNaN(annualPercent) || annualPercent < 0) {
    error.value = "Введите корректный годовой процент";
    return;
  }
  if (isNaN(monthlyDepositValue) || monthlyDepositValue < 0) {
    error.value = "Введите корректное пополнение";
    return;
  }

  const res = calculateDeposit({
    initialAmount,
    months,
    annualPercent,
    monthlyDeposit: monthlyDepositValue,
    reinvest: reinvest.value,
    cbrRate: cbrRateValue,
    noTax: escrow.value || lowRate.value,
    showDetails: showHow.value,
  });
  result.value = res;
  if (showHow.value) {
    details.value = buildDetails(res, monthlyDepositValue);
    modalOpen.value = true;
  }
}

function clear(): void {
  amount.value = "0";
  period.value = "12";
  percent.value = "10";
  cbrRate.value = "21";
  monthlyDeposit.value = "0";
  reinvest.value = false;
  escrow.value = false;
  lowRate.value = false;
  showHow.value = false;
  error.value = "";
  result.value = null;
  details.value = [];
  modalOpen.value = false;
}

async function refreshRate(): Promise<void> {
  rateLoading.value = true;
  try {
    const rate = await fetchCbrRateValue();
    cbrRate.value = rate.toFixed(1);
  } catch (err) {
    console.error("Failed to fetch CBR rate:", err);
  } finally {
    rateLoading.value = false;
  }
}

// Актуальная ставка подставляется сама при открытии: тихий GET кеша сервера
// (без ?refresh — не бьём ЦБ на каждый заход; ↻ остаётся принудительным обновлением).
onMounted(async () => {
  rateLoading.value = true;
  try {
    const resp = await fetch("/api/cbr-key-rate");
    if (!resp.ok) return;
    const data = (await resp.json()) as { rate?: number | string };
    const rate = parseFloat(String(data.rate));
    if (!isNaN(rate)) cbrRate.value = rate.toFixed(1);
  } catch (err) {
    console.error("Failed to load cached CBR rate:", err);
  } finally {
    rateLoading.value = false;
  }
});

const money = (value: number | undefined): string => formatNumber(value ?? 0) + " ₽";
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Банковский калькулятор</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-bank">
          <form @submit.prevent>
            <div class="form-group">
              <label for="amount">Сумма инвестирования</label>
              <input id="amount" type="text" class="form-control" inputmode="numeric"
                :value="amount" @input="amount = onDigits($event)" @blur="amount = onDigitsBlur($event)">
            </div>

            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="period">Период (мес)</label>
                <input id="period" type="number" class="form-control" min="1" v-model="period">
              </div>
              <div class="form-group col-md-6">
                <label for="percent">Годовой процент (%)</label>
                <input id="percent" type="text" class="form-control" inputmode="decimal"
                  :value="percent" @input="percent = onDecimal($event)">
              </div>
            </div>

            <div class="form-group">
              <label for="cbr-rate">Ключевая ставка ЦБ (%)</label>
              <div class="input-with-btn">
                <input id="cbr-rate" type="text" class="form-control" inputmode="decimal"
                  :value="cbrRate" @input="cbrRate = onDecimal($event)">
                <button type="button" class="btn btn-fetch"
                  :class="{ loading: rateLoading }" @click="refreshRate">↻</button>
              </div>
            </div>

            <div class="form-group">
              <label for="monthly-deposit">Пополнение вклада</label>
              <input id="monthly-deposit" type="text" class="form-control" inputmode="numeric"
                :value="monthlyDeposit" @input="monthlyDeposit = onDigits($event)"
                @blur="monthlyDeposit = onDigitsBlur($event)">
            </div>

            <div class="form-check">
              <input id="reinvest" type="checkbox" class="form-check-input" v-model="reinvest">
              <label class="form-check-label" for="reinvest">Реинвестирование</label>
              <input id="show-how" type="checkbox" class="form-check-input" v-model="showHow">
              <label class="form-check-label" for="show-how">Показать вычисление</label>
            </div>
            <div class="form-check">
              <input id="bank-escrow" type="checkbox" class="form-check-input" v-model="escrow">
              <label class="form-check-label" for="bank-escrow">Счёт эскроу (без НДФЛ)</label>
              <input id="bank-low-rate" type="checkbox" class="form-check-input" v-model="lowRate">
              <label class="form-check-label" for="bank-low-rate">Ставка ≤1% (без НДФЛ)</label>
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
          <h2>Общая прибыль: <span>{{ money(r?.totalProfit) }}</span></h2>
          <p>Прибыль в месяц: <span>{{ money(r?.monthlyProfit) }}</span></p>
          <p>Прибыль за год: <span>{{ money(r?.yearlyProfit) }}</span></p>
          <hr class="result-divider">
          <h3 class="deposit-title">Итоговый депозит</h3>
          <p class="deposit-highlight">Сумма депозита: <span>{{ money(r?.totalDeposit) }}</span></p>
          <p class="deposit-detail">Начальный вклад: <span>{{ money(r?.initialAmount) }}</span></p>
          <p class="deposit-detail">Пополнения: <span>{{ money(r?.totalDeposits) }}</span></p>
          <p class="deposit-detail">Начисленные %%: <span>{{ money(r?.totalProfit) }}</span></p>
          <hr class="result-divider">
          <h3 class="tax-title">Налогообложение (ст. 214.2 НК РФ)</h3>
          <p class="tax-info">Необлагаемый лимит: <span>{{ formatNumber(r?.tax.yearlyLimit ?? 0) }} ₽/год</span></p>
          <p class="tax-info">Облагаемая сумма: <span>{{ money(r?.tax.taxableIncome) }}</span></p>
          <p class="tax-info tax-highlight">Налог к уплате (НДФЛ): <span>{{ money(r?.tax.taxAmount) }}</span></p>
          <p class="deposit-highlight final-deposit">ИТОГО на руках: <span>{{ money(r?.finalAmount) }}</span></p>
        </div>
      </div>
    </div>

    <AppModal :open="modalOpen" title="Детали вычислений" @close="modalOpen = false">
      <div class="details-list">
        <p v-for="(lines, i) in details" :key="i">
          <template v-for="(line, j) in lines" :key="j">
            <br v-if="j > 0">{{ line }}
          </template>
        </p>
      </div>
    </AppModal>
  </div>
</template>

<style scoped>
.details-list {
  padding-right: 0.25rem;
}
</style>
