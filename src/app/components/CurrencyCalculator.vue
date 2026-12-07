<script setup lang="ts">
import { computed } from "vue";
import FxCompareResult from "./FxCompareResult.vue";
import { useCurrencyCalculator } from "./useCurrencyCalculator";

const {
  code, mode, amount, holdPeriod, hasDocs, sellRate, buyRate,
  cbrHint, cbrLoading, marketPrice, marketHint, marketLoading, bankSpread, brokerFee,
  warning, error, fxStatus, result, compare, hasExchangePair,
  onDigits, onDecimal, refreshCbrRates, refreshMoex, calculate, clear,
  money, pct, signedMoney, units,
} = useCurrencyCalculator();

const tradeRows = computed(() => {
  const r = result.value;
  if (!r) return [];
  const isExempt = r.tax.isExempt;
  return [
    { term: "Куплено валюты", value: units(r.units) },
    { term: "Получено ₽ при обратной продаже", value: money(r.rubAfterSell) },
    { term: "Доходность за период", value: pct(r.periodYield) },
    { term: "Годовая доходность", value: pct(r.yearlyYield) },
    { term: "Спред покупки", value: `${signedMoney(r.spreadBuy)} (${pct(r.marginBuy)})` },
    { term: "Спред продажи", value: `${signedMoney(r.spreadSell)} (${pct(r.marginSell)})` },
    { term: "Общий спред", value: `${money(r.totalSpread)} (${pct(r.marginTotal)})` },
    { term: "Курсовая разница (не облагается)", value: money(r.profit) },
    { term: "Период владения", value: `${r.tax.holdingYears.toFixed(1)} лет` },
    { term: "Льгота (≥3 лет)", value: isExempt ? "Да (≥3 лет)" : "Нет" },
    { term: "Вычет", value: money(r.tax.deductionApplied) },
    { term: "Облагаемый доход", value: money(r.tax.taxableIncome) },
    { term: "Налог к уплате", value: isExempt ? "0 ₽ (освобождено)" : money(r.tax.taxAmount), strong: true },
    { term: "ИТОГО на руках", value: money(r.finalAmount), strong: true },
  ];
});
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
              <label for="currency-amount">Сумма в рублях</label>
              <div class="input-unit" data-unit="₽">
                <input id="currency-amount" type="text" class="form-control" inputmode="numeric"
                  :value="amount" @input="amount = onDigits($event)">
              </div>
            </div>

            <div class="form-group">
              <label>Режим расчёта</label>
              <div class="calc-checks">
                <div class="form-check">
                  <input id="fx-mode-trade" type="radio" name="fx-mode" value="trade" v-model="mode">
                  <label for="fx-mode-trade">По ценам сделки</label>
                </div>
                <div class="form-check">
                  <input id="fx-mode-compare" type="radio" name="fx-mode" value="compare" v-model="mode">
                  <label for="fx-mode-compare">Банк против биржи</label>
                </div>
              </div>
            </div>

            <div class="form-row" v-if="mode === 'trade'">
              <div class="form-group col-md-6">
                <label for="currency-sell-rate">Банк продаёт вам</label>
                <div class="input-unit" data-unit="₽/ед.">
                  <input id="currency-sell-rate" type="text" class="form-control" inputmode="decimal"
                    :value="sellRate" @input="sellRate = onDecimal($event)">
                </div>
                <small class="field-hint">курс, по которому вы покупаете валюту</small>
              </div>
              <div class="form-group col-md-6">
                <label for="currency-buy-rate">Банк покупает у вас</label>
                <div class="input-unit" data-unit="₽/ед.">
                  <input id="currency-buy-rate" type="text" class="form-control" inputmode="decimal"
                    :value="buyRate" @input="buyRate = onDecimal($event)">
                </div>
                <small class="field-hint">курс, по которому вы продаёте валюту</small>
              </div>
            </div>

            <div v-else>
              <div class="form-group">
                <label for="fx-market-price">Биржевая цена</label>
                <div class="input-with-btn">
                  <div class="input-unit" data-unit="₽/ед.">
                    <input id="fx-market-price" type="text" class="form-control" inputmode="decimal"
                      :value="marketPrice" @input="marketPrice = onDecimal($event)">
                  </div>
                  <button type="button" class="btn btn-fetch" :class="{ loading: marketLoading }"
                    v-if="hasExchangePair" @click="refreshMoex">↻</button>
                </div>
                <small class="field-hint">{{ marketHint }}</small>
              </div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="fx-bank-spread">Спред банка</label>
                  <div class="input-unit" data-unit="%">
                    <input id="fx-bank-spread" type="text" class="form-control" inputmode="decimal"
                      :value="bankSpread" @input="bankSpread = onDecimal($event)">
                  </div>
                </div>
                <div class="form-group col-md-6">
                  <label for="fx-broker-fee">Комиссия брокера и биржи</label>
                  <div class="input-unit" data-unit="%">
                    <input id="fx-broker-fee" type="text" class="form-control" inputmode="decimal"
                      :value="brokerFee" @input="brokerFee = onDecimal($event)">
                  </div>
                </div>
              </div>
              <p class="field-hint" v-if="fxStatus">{{ fxStatus }}</p>
            </div>

            <div class="form-group">
              <label for="currency-hold-period">Период владения</label>
              <div class="input-unit" data-unit="мес">
                <input id="currency-hold-period" type="number" class="form-control" min="1"
                  v-model="holdPeriod">
              </div>
            </div>

            <div class="calc-checks">
              <div class="form-check">
                <input id="currency-has-docs" type="checkbox" v-model="hasDocs">
                <label for="currency-has-docs">Есть документы на покупку (иначе — вычет 250 000 ₽)</label>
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
        <div class="result" v-if="mode === 'trade'">
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>

          <div v-if="result" class="calc-hero">
            <span class="calc-hero-label">Чистая прибыль</span>
            <span class="calc-hero-value"
              :class="result.profit >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ signedMoney(result.profit) }}
            </span>
            <div class="calc-hero-metrics">
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Итого на руках</span>
                <span class="calc-hero-metric-value">{{ money(result.finalAmount) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Доходность годовых</span>
                <span class="calc-hero-metric-value">{{ pct(result.yearlyYield) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">НДФЛ</span>
                <span class="calc-hero-metric-value">
                  {{ result.tax.isExempt ? "0 ₽ (освобождено)" : money(result.tax.taxAmount) }}</span>
              </div>
            </div>
          </div>

          <p v-else-if="!error" class="empty-state">
            <span class="empty-state-title">Расчёт ещё не выполнен</span>
            Заполните параметры слева, чтобы увидеть расчёт.
          </p>

          <p class="warning-hint" v-if="warning">{{ warning }}</p>
          <dl v-if="result" class="calc-kv-list">
            <div v-for="row in tradeRows" :key="row.term" class="calc-kv-row"
              :class="{ 'calc-kv-strong': row.strong }">
              <dt>{{ row.term }}</dt>
              <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
            </div>
          </dl>
        </div>
        <FxCompareResult v-else-if="compare" :result="compare" />
      </div>
    </div>
  </div>
</template>
