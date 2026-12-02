<script setup lang="ts">
import { useMetalsCalculator } from "./useMetalsCalculator";

const {
  metal, amount, buyPrice, sellPrice, holdPeriod, hasDocs,
  cbrHint, cbrLoading, error, result,
  onDigits, onDecimal, refreshCbrMetals, calculate, clear,
  money, pct, units, signed, dec,
} = useMetalsCalculator();
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор драгметаллов</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-metal">
          <form @submit.prevent>
            <div class="form-group">
              <label for="metal-type">Металл</label>
              <div class="input-with-btn">
                <select id="metal-type" class="form-control form-select" v-model="metal">
                  <option value="Au">Au — Золото</option>
                  <option value="Ag">Ag — Серебро</option>
                  <option value="Pt">Pt — Платина</option>
                  <option value="Pd">Pd — Палладий</option>
                </select>
                <button type="button" class="btn btn-fetch" :class="{ loading: cbrLoading }"
                  @click="refreshCbrMetals">↻</button>
              </div>
              <small class="field-hint">Цена ЦБ: <span>{{ cbrHint }}</span></small>
            </div>

            <div class="form-group">
              <label for="metal-amount">Сумма в рублях (₽)</label>
              <input id="metal-amount" type="text" class="form-control" inputmode="numeric"
                :value="amount" @input="amount = onDigits($event)">
            </div>

            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="metal-buy-price">Цена покупки (₽/г)</label>
                <input id="metal-buy-price" type="text" class="form-control" inputmode="decimal"
                  :value="buyPrice" @input="buyPrice = onDecimal($event)">
              </div>
              <div class="form-group col-md-6">
                <label for="metal-sell-price">Цена продажи (₽/г)</label>
                <input id="metal-sell-price" type="text" class="form-control" inputmode="decimal"
                  :value="sellPrice" @input="sellPrice = onDecimal($event)">
              </div>
            </div>
            <small class="field-hint">НДС: для серебра, платины и палладия цена покупки у банка
              обычно включает НДС 20%, а цена выкупа — нет (разрыв ≈17% помимо спреда).
              По золоту НДС при продаже слитков отменён — уточните у банка.</small>

            <div class="form-group">
              <label for="metal-hold-period">Период владения (дней)</label>
              <input id="metal-hold-period" type="number" class="form-control" min="1" v-model="holdPeriod">
            </div>

            <div class="form-check">
              <input id="metal-has-docs" type="checkbox" v-model="hasDocs">
              <label for="metal-has-docs">Есть документы на покупку (иначе — вычет 250 000 ₽)</label>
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
          <p v-if="error" class="field-hint">{{ error }}</p>
          <h2>Результат:
            <span :class="(result?.profit ?? 0) >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ result ? signed(result.profit) : "0 ₽" }}
            </span>
          </h2>
          <p>Куплено грамм: <span>{{ units(result?.units) }}</span></p>
          <p>Получено ₽ при продаже: <span>{{ money(result?.rubAfterSell) }}</span></p>
          <p>Доходность за период: <span>{{ pct(result?.periodYield) }}</span></p>
          <p>Годовая доходность: <span>{{ pct(result?.yearlyYield) }}</span></p>
          <hr class="result-divider">
          <h3 class="deposit-title">Отклонение от учётной цены ЦБ</h3>
          <p>Покупка выше учётной цены: <span>{{ dec(result?.spreadBuy) }}</span>
            <span class="spread-pct">{{ pct(result?.marginBuy) }}</span></p>
          <p>Продажа ниже учётной цены: <span>{{ dec(result?.spreadSell) }}</span>
            <span class="spread-pct">{{ pct(result?.marginSell) }}</span></p>
          <p>Суммарное отклонение: <span>{{ dec(result?.totalSpread) }}</span>
            <span class="spread-pct">{{ pct(result?.marginTotal) }}</span></p>
          <hr class="result-divider">
          <h3 class="tax-title">Налог с продажи металла (ст. 217, 220 НК РФ)</h3>
          <p class="tax-info">Период владения: <span>{{ (result?.tax.holdingYears ?? 0).toFixed(1) }}</span> лет</p>
          <p class="tax-info">Льгота (≥3 лет): <span>{{ result?.tax.isExempt ? "Да (≥3 лет)" : "Нет" }}</span></p>
          <p class="tax-info">Вычет: <span>{{ money(result?.tax.deductionApplied) }}</span></p>
          <p class="tax-info">Облагаемый доход: <span>{{ money(result?.tax.taxableIncome) }}</span></p>
          <p class="tax-info tax-highlight">Налог к уплате:
            <span>{{ result?.tax.isExempt ? "0 ₽ (освобождено)" : money(result?.tax.taxAmount) }}</span></p>
          <p class="deposit-highlight final-deposit">ИТОГО на руках: <span>{{ money(result?.finalAmount) }}</span></p>
        </div>
      </div>
    </div>
  </div>
</template>
