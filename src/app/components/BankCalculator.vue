<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { fetchCbrRateValue } from "../../cbr";
import { formatDecimal, formatInputNumber, parseFormattedNumber } from "@shared/format";
import { calculateDeposit, type DepositResult } from "@shared/deposit";
import AppModal from "./ui/AppModal.vue";
import BankResultPanel from "./BankResultPanel.vue";

const DEBOUNCE_MS = 150;
const DEFAULT_AMOUNT = "100 000";
const DEFAULT_PERIOD = "12";

const amount = ref(DEFAULT_AMOUNT);
const period = ref(DEFAULT_PERIOD);
const percent = ref("10");
const cbrRate = ref("21");
const monthlyDeposit = ref("0");
const reinvest = ref(false);
const escrow = ref(false);
const lowRate = ref(false);

const error = ref("");
const result = ref<DepositResult | null>(null);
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

const details = computed<string[][]>(() => {
  if (!r.value) return [];
  return buildDetails(r.value, parseFormattedNumber(monthlyDeposit.value));
});

function computeDeposit(): DepositResult | null {
  const initialAmount = parseFormattedNumber(amount.value);
  const months = parseInt(period.value, 10);
  const annualPercent = parseFloat(percent.value);
  const monthlyDepositValue = parseFormattedNumber(monthlyDeposit.value);
  const cbrRateValue = parseFloat(cbrRate.value) || 21;
  const invalid = initialAmount <= 0 || isNaN(initialAmount)
    || isNaN(months) || months <= 0
    || isNaN(annualPercent) || annualPercent < 0
    || isNaN(monthlyDepositValue) || monthlyDepositValue < 0;
  if (invalid) return null;
  return calculateDeposit({
    initialAmount,
    months,
    annualPercent,
    monthlyDeposit: monthlyDepositValue,
    reinvest: reinvest.value,
    cbrRate: cbrRateValue,
    noTax: escrow.value || lowRate.value,
    showDetails: true,
  });
}

function recalculateSilent(): void {
  const res = computeDeposit();
  if (res !== null) {
    result.value = res;
    error.value = "";
  } else {
    result.value = null;
  }
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

/** Явная кнопка «Рассчитать»: полный расчёт с конкретной ошибкой валидации. */
function calculate(): void {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  error.value = "";
  const initialAmount = parseFormattedNumber(amount.value);
  const months = parseInt(period.value, 10);
  const annualPercent = parseFloat(percent.value);
  const monthlyDepositValue = parseFormattedNumber(monthlyDeposit.value);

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
  recalculateSilent();
}

function clear(): void {
  // Полная очистка (решение владельца): нули/пусто + нулевой каркас,
  // а не возврат к дефолтам с живым расчётом.
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  amount.value = "0";
  period.value = "";
  percent.value = "10";
  cbrRate.value = "21";
  monthlyDeposit.value = "0";
  reinvest.value = false;
  escrow.value = false;
  lowRate.value = false;
  error.value = "";
  result.value = null;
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
  recalculateSilent(); // живой результат сразу при первом открытии вклада
  rateLoading.value = true;
  try {
    const resp = await fetch("/api/cbr-key-rate");
    if (!resp.ok) return;
    const data = (await resp.json()) as { rate?: number | string };
    const rate = parseFloat(String(data.rate));
    if (!isNaN(rate)) {
      cbrRate.value = rate.toFixed(1);
      recalculateSilent();
    }
  } catch (err) {
    console.error("Failed to load cached CBR rate:", err);
  } finally {
    rateLoading.value = false;
  }
});

watch([amount, period, percent, cbrRate, monthlyDeposit, reinvest, escrow, lowRate], () => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(recalculateSilent, DEBOUNCE_MS);
});

onUnmounted(() => {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
});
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
              <div class="input-unit" data-unit="₽">
                <input id="amount" type="text" class="form-control" inputmode="numeric"
                  :value="amount" @input="amount = onDigits($event)" @blur="amount = onDigitsBlur($event)">
              </div>
            </div>

            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="period">Период</label>
                <div class="input-unit" data-unit="мес">
                  <input id="period" type="number" class="form-control" min="1" v-model="period">
                </div>
              </div>
              <div class="form-group col-md-6">
                <label for="percent">Годовой процент</label>
                <div class="input-unit" data-unit="%">
                  <input id="percent" type="text" class="form-control" inputmode="decimal"
                    :value="percent" @input="percent = onDecimal($event)">
                </div>
              </div>
            </div>

            <div class="form-group">
              <label for="cbr-rate">Ключевая ставка ЦБ</label>
              <div class="input-with-btn">
                <div class="input-unit" data-unit="%">
                  <input id="cbr-rate" type="text" class="form-control" inputmode="decimal"
                    :value="cbrRate" @input="cbrRate = onDecimal($event)">
                </div>
                <button type="button" class="btn btn-fetch"
                  :class="{ loading: rateLoading }" @click="refreshRate">↻</button>
              </div>
            </div>

            <div class="form-group">
              <label for="monthly-deposit">Пополнение вклада</label>
              <div class="input-unit" data-unit="₽/мес">
                <input id="monthly-deposit" type="text" class="form-control" inputmode="numeric"
                  :value="monthlyDeposit" @input="monthlyDeposit = onDigits($event)"
                  @blur="monthlyDeposit = onDigitsBlur($event)">
              </div>
            </div>

            <div class="calc-checks">
              <div class="form-check">
                <input id="reinvest" type="checkbox" class="form-check-input" v-model="reinvest">
                <label class="form-check-label" for="reinvest">Реинвестирование</label>
              </div>
              <div class="form-check">
                <input id="bank-escrow" type="checkbox" class="form-check-input" v-model="escrow">
                <label class="form-check-label" for="bank-escrow">Счёт эскроу (без НДФЛ)</label>
              </div>
              <div class="form-check">
                <input id="bank-low-rate" type="checkbox" class="form-check-input" v-model="lowRate">
                <label class="form-check-label" for="bank-low-rate">Ставка ≤1% (без НДФЛ)</label>
              </div>
            </div>

            <div class="button-group">
              <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
              <button type="button" class="btn btn-secondary" @click="clear">Очистить</button>
            </div>
          </form>
        </div>
      </div>

      <div class="calc-result">
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <BankResultPanel :result="r" @open-details="modalOpen = true" />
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
