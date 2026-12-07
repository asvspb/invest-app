<script setup lang="ts">
import { useRealestateCalculator } from "./useRealestateCalculator";

const {
  purchasePrice, buyCosts, monthlyRent, annualCosts, vacancy,
  rentGrowth, appreciation, sellCosts, altRate, horizon,
  rentRegime, holdingCategory, hasDocs,
  error, result, keyRateHint, keyRateLoading,
  onDigits, onDecimal, refreshKeyRate, calculate, clear,
  money, pct, signed, irrOrDash, irrDeltaText, irrDeltaSign,
} = useRealestateCalculator();
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор недвижимости</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-metal">
          <form @submit.prevent>
            <div class="form-group">
              <label for="re-purchase-price">Цена покупки (₽)</label>
              <input id="re-purchase-price" type="text" class="form-control" inputmode="numeric"
                :value="purchasePrice" @input="purchasePrice = onDigits($event)">
            </div>
            <div class="form-group">
              <label for="re-buy-costs">Расходы на покупку (₽)</label>
              <input id="re-buy-costs" type="text" class="form-control" inputmode="numeric"
                :value="buyCosts" @input="buyCosts = onDigits($event)">
              <small class="field-hint">регистрация, нотариус, риелтор</small>
            </div>
            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="re-rent">Аренда (₽/мес)</label>
                <input id="re-rent" type="text" class="form-control" inputmode="numeric"
                  :value="monthlyRent" @input="monthlyRent = onDigits($event)">
              </div>
              <div class="form-group col-md-6">
                <label for="re-vacancy">Простой, мес в год</label>
                <input id="re-vacancy" type="text" class="form-control" inputmode="decimal"
                  :value="vacancy" @input="vacancy = onDecimal($event)">
                <small class="field-hint">0–12: сколько месяцев в год квартира без аренды</small>
              </div>
            </div>
            <div class="form-group">
              <label for="re-annual-costs">Операционные расходы (₽/год)</label>
              <input id="re-annual-costs" type="text" class="form-control" inputmode="numeric"
                :value="annualCosts" @input="annualCosts = onDigits($event)">
              <small class="field-hint">налог на имущество, страховка — подставьте свои цифры,
                мы их не считаем</small>
            </div>
            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="re-rent-growth">Индексация аренды (%/год)</label>
                <input id="re-rent-growth" type="text" class="form-control" inputmode="decimal"
                  :value="rentGrowth" @input="rentGrowth = onDecimal($event)">
              </div>
              <div class="form-group col-md-6">
                <label for="re-appreciation">Рост стоимости (%/год)</label>
                <input id="re-appreciation" type="text" class="form-control" inputmode="decimal"
                  :value="appreciation" @input="appreciation = onDecimal($event)">
              </div>
            </div>
            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="re-sell-costs">Расходы при продаже (%)</label>
                <input id="re-sell-costs" type="text" class="form-control" inputmode="decimal"
                  :value="sellCosts" @input="sellCosts = onDecimal($event)">
              </div>
              <div class="form-group col-md-6">
                <label for="re-horizon">Горизонт (лет)</label>
                <input id="re-horizon" type="number" class="form-control" min="1" v-model="horizon">
              </div>
            </div>
            <div class="form-group">
              <label for="re-rent-regime">Режим аренды</label>
              <select id="re-rent-regime" class="form-control form-select" v-model="rentRegime">
                <option value="npd">НПД — 4% (жилое, до 2,4 млн ₽/год)</option>
                <option value="ndfl">НДФЛ — 13% (основная база)</option>
              </select>
            </div>
            <div class="form-group">
              <label for="re-holding-category">Категория ЛДВ (ст. 217.1 НК РФ)</label>
              <select id="re-holding-category" class="form-control form-select" v-model="holdingCategory">
                <option value="exempt3y">3 года — единственное жильё / наследство или дар от
                  близкого / приватизация / рента</option>
                <option value="standard5y">5 лет — общий случай</option>
              </select>
            </div>
            <div class="form-check">
              <input id="re-has-docs" type="checkbox" v-model="hasDocs">
              <label for="re-has-docs">Есть документы о расходах на покупку
                (иначе — вычет 1 000 000 ₽)</label>
            </div>
            <div class="form-group">
              <label for="re-alt-rate">Альтернативная ставка (%/год)</label>
              <div class="input-with-btn">
                <input id="re-alt-rate" type="text" class="form-control" inputmode="decimal"
                  :value="altRate" @input="altRate = onDecimal($event)">
                <button id="re-key-rate-fetch" type="button" class="btn btn-fetch"
                  :class="{ loading: keyRateLoading }" @click="refreshKeyRate">↻ ключ.</button>
              </div>
              <small class="field-hint"><span>{{ keyRateHint }}</span></small>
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
          <template v-if="result">
            <p class="tax-info">Вложено: <span>{{ money(result.invested) }}</span></p>
            <p v-if="result.rentRegimeUsed === 'ndfl' && rentRegime === 'npd'"
              class="field-hint">Доход аренды превысил лимит НПД 2,4 млн ₽/год —
              год(ы) посчитаны по НДФЛ</p>
            <hr class="result-divider">
            <h3 class="deposit-title">Аренда (1-й год)</h3>
            <p class="tax-info">Gross за год: <span>{{ money(result.rentGrossPerYear1) }}</span>
              <span class="spread-pct">{{ pct(result.grossYieldPercent) }}</span></p>
            <p class="tax-info">Net за год: <span>{{ money(result.rentNetPerYear1) }}</span>
              <span class="spread-pct">{{ pct(result.netYieldPercent) }}</span></p>
          <div class="table-scroll">
            <table class="fx-table">
              <thead>
                <tr><th>Год</th><th>Аренда gross</th><th>Налог</th><th>Net</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in result.years" :key="row.year">
                  <td>{{ row.year }}</td>
                  <td>{{ money(row.gross) }}</td>
                  <td>{{ money(row.tax) }}</td>
                  <td>{{ money(row.net) }}</td>
                </tr>
              </tbody>
            </table>
    </div>
            <p class="tax-info">Аренда net за весь срок: <span>{{ money(result.rentNetTotal) }}</span></p>
            <hr class="result-divider">
            <h3 class="tax-title">Продажа через {{ result.saleTax.holdingYears }} лет</h3>
            <p class="tax-info">Прогнозная цена: <span>{{ money(result.sellPrice) }}</span></p>
            <p class="tax-info">Расходы при продаже: <span>{{ money(result.saleCosts) }}</span></p>
            <h4>Налог с продажи (ст. 217.1, 220 НК РФ)</h4>
            <p class="tax-info">Льгота (ЛДВ): <span>{{ result.saleTax.isExempt
              ? `Да (${result.saleTax.holdingYears} лет)` : "Нет" }}</span></p>
            <p class="tax-info">Вычет: <span>{{ money(result.saleTax.deductionApplied) }}</span></p>
            <p class="tax-info">Облагаемый доход: <span>{{ money(result.saleTax.taxableIncome) }}</span></p>
            <p class="tax-info tax-highlight">Налог к уплате: <span>{{ result.saleTax.isExempt
              ? "0 ₽ (освобождено)" : money(result.saleTax.taxAmount) }}</span></p>
            <p class="tax-info">На руки при продаже: <span>{{ money(result.saleProceeds) }}</span></p>
            <hr class="result-divider">
            <h3 class="deposit-title">ИТОГО</h3>
            <p class="deposit-highlight final-deposit">Общий доход: <span>{{ signed(result.totalProfit) }}</span></p>
            <p class="tax-info">IRR (годовых): <span>{{ irrOrDash(result.irrPercent) }}</span></p>
            <hr class="result-divider">
            <h3 class="deposit-title">Альтернатива — вклад под {{ altRate || "0" }} %/год</h3>
            <p class="tax-info">Итог вклада: <span>{{ money(result.altFinal) }}</span></p>
            <p class="tax-info">Доход вклада: <span>{{ money(result.altProfit) }}</span></p>
            <p class="tax-info" :class="result.altDelta >= 0 ? 'profit-positive' : 'profit-negative'">
              Недвижимость против вклада: <span>{{ signed(result.altDelta) }}</span>
              <span class="spread-pct" :class="irrDeltaSign(result, altRate)">{{ irrDeltaText(result, altRate) }}</span></p>
            <hr class="result-divider">
            <p class="field-hint">Ставки аренды и роста стоимости — допущения. НДФЛ на проценты
              вклада не учтён. Суммы номинальные, без инфляции. Нерезиденты (ставка 30%)
              не моделируются.</p>
          </template>
          <template v-else-if="!error">
            <!-- Предварительный нулевой каркас, как в остальных калькуляторах. -->
            <p class="tax-info">Вложено: <span>{{ money(0) }}</span></p>
            <hr class="result-divider">
            <h3 class="deposit-title">Аренда (1-й год)</h3>
            <p class="tax-info">Gross за год: <span>{{ money(0) }}</span>
              <span class="spread-pct">{{ pct(0) }}</span></p>
            <p class="tax-info">Net за год: <span>{{ money(0) }}</span>
              <span class="spread-pct">{{ pct(0) }}</span></p>
            <p class="tax-info">Аренда net за весь срок: <span>{{ money(0) }}</span></p>
            <hr class="result-divider">
            <h3 class="tax-title">Продажа в конце горизонта</h3>
            <p class="tax-info">Прогнозная цена: <span>{{ money(0) }}</span></p>
            <p class="tax-info">Расходы при продаже: <span>{{ money(0) }}</span></p>
            <h4>Налог с продажи (ст. 217.1, 220 НК РФ)</h4>
            <p class="tax-info">Льгота (ЛДВ): <span>Нет</span></p>
            <p class="tax-info">Вычет: <span>{{ money(0) }}</span></p>
            <p class="tax-info">Облагаемый доход: <span>{{ money(0) }}</span></p>
            <p class="tax-info tax-highlight">Налог к уплате: <span>{{ money(0) }}</span></p>
            <p class="tax-info">На руки при продаже: <span>{{ money(0) }}</span></p>
            <hr class="result-divider">
            <h3 class="deposit-title">ИТОГО</h3>
            <p class="deposit-highlight final-deposit">Общий доход: <span>{{ signed(0) }}</span></p>
            <p class="tax-info">IRR (годовых): <span>—</span></p>
            <hr class="result-divider">
            <h3 class="deposit-title">Альтернатива — вклад под {{ altRate || "0" }} %/год</h3>
            <p class="tax-info">Итог вклада: <span>{{ money(0) }}</span></p>
            <p class="tax-info">Доход вклада: <span>{{ money(0) }}</span></p>
            <p class="tax-info">Недвижимость против вклада: <span>{{ signed(0) }}</span></p>
            <hr class="result-divider">
            <p class="field-hint">Заполните параметры слева и нажмите «Рассчитать» — здесь появится
              полный расчёт по годам, налоги и сравнение с вкладом.</p>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* btn-fetch по умолчанию 40×40 под «↻»; здесь подпись длиннее — даём ширину по содержимому. */
.input-with-btn :deep(.btn-fetch) {
  width: auto;
  min-width: 40px;
  padding: 0 0.65rem;
  white-space: nowrap;
}
</style>
