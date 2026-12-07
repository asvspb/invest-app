<script setup lang="ts">
import FxCompareResult from "./FxCompareResult.vue";
import { useCurrencyCalculator } from "./useCurrencyCalculator";

const {
  code, mode, amount, holdPeriod, hasDocs, sellRate, buyRate,
  cbrHint, cbrLoading, marketPrice, marketHint, marketLoading, bankSpread, brokerFee,
  warning, error, fxStatus, result, compare, hasExchangePair,
  onDigits, onDecimal, refreshCbrRates, refreshMoex, calculate, clear,
  money, pct, signedMoney, units,
} = useCurrencyCalculator();
</script>


<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор валюты</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-currency">
          <form @submit.prevent>
            <div class="form-group">
              <label for="currency-code">Валюта</label>
              <div class="input-with-btn">
                <select id="currency-code" class="form-control form-select" v-model="code">
                  <option value="USD">USD — Доллар США</option>
                  <option value="EUR">EUR — Евро</option>
                  <option value="CNY">CNY — Китайский юань</option>
                  <option value="GBP">GBP — Фунт стерлингов</option>
                  <option value="TRY">TRY — Турецкая лира</option>
                  <option value="KZT">KZT — Тенге</option>
                </select>
                <button type="button" class="btn btn-fetch" :class="{ loading: cbrLoading }"
                  @click="refreshCbrRates">↻</button>
              </div>
              <small class="field-hint">Курс ЦБ: <span>{{ cbrHint }}</span></small>
            </div>

            <div class="form-group">
              <label for="currency-amount">Сумма в рублях (₽)</label>
              <input id="currency-amount" type="text" class="form-control" inputmode="numeric"
                :value="amount" @input="amount = onDigits($event)">
            </div>

            <div class="form-group">
              <label>Режим расчёта</label>
              <div class="form-check">
                <input id="fx-mode-trade" type="radio" name="fx-mode" value="trade" v-model="mode">
                <label for="fx-mode-trade">По ценам сделки</label>
              </div>
              <div class="form-check">
                <input id="fx-mode-compare" type="radio" name="fx-mode" value="compare" v-model="mode">
                <label for="fx-mode-compare">Банк против биржи</label>
              </div>
            </div>

            <div class="form-row" v-if="mode === 'trade'">
              <div class="form-group col-md-6">
                <label for="currency-sell-rate">Банк продаёт вам (₽/ед.)</label>
                <input id="currency-sell-rate" type="text" class="form-control" inputmode="decimal"
                  :value="sellRate" @input="sellRate = onDecimal($event)">
                <small class="field-hint">курс, по которому вы покупаете валюту</small>
              </div>
              <div class="form-group col-md-6">
                <label for="currency-buy-rate">Банк покупает у вас (₽/ед.)</label>
                <input id="currency-buy-rate" type="text" class="form-control" inputmode="decimal"
                  :value="buyRate" @input="buyRate = onDecimal($event)">
                <small class="field-hint">курс, по которому вы продаёте валюту</small>
              </div>
            </div>

            <div v-else>
              <div class="form-group">
                <label for="fx-market-price">Биржевая цена (₽/ед.)</label>
                <div class="input-with-btn">
                  <input id="fx-market-price" type="text" class="form-control" inputmode="decimal"
                    :value="marketPrice" @input="marketPrice = onDecimal($event)">
                  <button type="button" class="btn btn-fetch" :class="{ loading: marketLoading }"
                    v-if="hasExchangePair" @click="refreshMoex">↻</button>
                </div>
                <small class="field-hint">{{ marketHint }}</small>
              </div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="fx-bank-spread">Спред банка, %</label>
                  <input id="fx-bank-spread" type="text" class="form-control" inputmode="decimal"
                    :value="bankSpread" @input="bankSpread = onDecimal($event)">
                </div>
                <div class="form-group col-md-6">
                  <label for="fx-broker-fee">Комиссия брокера и биржи, %</label>
                  <input id="fx-broker-fee" type="text" class="form-control" inputmode="decimal"
                    :value="brokerFee" @input="brokerFee = onDecimal($event)">
                </div>
              </div>
              <p class="field-hint" v-if="fxStatus">{{ fxStatus }}</p>
            </div>

            <div class="form-group">
              <label for="currency-hold-period">Период владения (дней)</label>
              <input id="currency-hold-period" type="number" class="form-control" min="1" v-model="holdPeriod">
            </div>

            <div class="form-check">
              <input id="currency-has-docs" type="checkbox" v-model="hasDocs">
              <label for="currency-has-docs">Есть документы на покупку (иначе — вычет 250 000 ₽)</label>
            </div>

            <div class="button-group">
              <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
              <button type="button" class="btn btn-secondary" @click="clear">Очистить</button>
            </div>
          </form>
        </div>
      </div>

      <div class="calc-result">
        <div class="result" v-if="mode === 'trade'">
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>
          <h2>Результат:
            <span :class="(result?.profit ?? 0) >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ result ? signedMoney(result.profit) : "0 ₽" }}
            </span>
          </h2>
          <p class="warning-hint" v-if="warning">{{ warning }}</p>
          <p>Куплено валюты: <span>{{ units(result?.units) }}</span></p>
          <p>Получено ₽ при обратной продаже: <span>{{ money(result?.rubAfterSell) }}</span></p>
          <p>Доходность за период: <span>{{ pct(result?.periodYield) }}</span></p>
          <p>Годовая доходность: <span>{{ pct(result?.yearlyYield) }}</span></p>
          <hr class="result-divider">
          <h3 class="deposit-title">Спред банка</h3>
          <p>Спред покупки: <span>{{ signedMoney(result?.spreadBuy ?? 0) }}</span>
            <span class="spread-pct">{{ pct(result?.marginBuy) }}</span></p>
          <p>Спред продажи: <span>{{ signedMoney(result?.spreadSell ?? 0) }}</span>
            <span class="spread-pct">{{ pct(result?.marginSell) }}</span></p>
          <p>Общий спред: <span>{{ money(result?.totalSpread) }}</span>
            <span class="spread-pct">{{ pct(result?.marginTotal) }}</span></p>
          <p class="tax-info">Курсовая разница (не облагается): <span>{{ money(result?.profit) }}</span></p>
          <hr class="result-divider">
          <h3 class="tax-title">Налог с продажи валюты (ст. 217, 220 НК РФ)</h3>
          <p class="tax-info">Период владения: <span>{{ (result?.tax.holdingYears ?? 0).toFixed(1) }}</span> лет</p>
          <p class="tax-info">Льгота (≥3 лет): <span>{{ result?.tax.isExempt ? "Да (≥3 лет)" : "Нет" }}</span></p>
          <p class="tax-info">Вычет: <span>{{ money(result?.tax.deductionApplied) }}</span></p>
          <p class="tax-info">Облагаемый доход: <span>{{ money(result?.tax.taxableIncome) }}</span></p>
          <p class="tax-info tax-highlight">Налог к уплате:
            <span>{{ result?.tax.isExempt ? "0 ₽ (освобождено)" : money(result?.tax.taxAmount) }}</span></p>
          <p class="deposit-highlight final-deposit">ИТОГО на руках: <span>{{ money(result?.finalAmount) }}</span></p>
        </div>
        <FxCompareResult v-else-if="compare" :result="compare" />
      </div>
    </div>
  </div>
</template>

