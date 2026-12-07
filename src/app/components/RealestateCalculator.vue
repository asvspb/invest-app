<script setup lang="ts">
import { computed } from "vue";
import { useRealestateCalculator } from "./useRealestateCalculator";
import CompareBars, { type CompareBarItem } from "./ui/CompareBars.vue";

const {
  purchasePrice, buyCosts, monthlyRent, annualCosts, vacancy,
  rentGrowth, appreciation, sellCosts, altRate, horizon,
  rentRegime, holdingCategory, hasDocs,
  error, result, keyRateHint, keyRateLoading,
  onDigits, onDecimal, refreshKeyRate, calculate, clear,
  money, pct, signed, irrOrDash, irrDeltaText, irrDeltaSign,
} = useRealestateCalculator();

const compareItems = computed<CompareBarItem[]>(() => {
  const r = result.value;
  if (!r) return [];
  const reWins = r.totalProfit >= r.altProfit;
  return [
    {
      id: "realestate",
      label: "Недвижимость",
      value: r.totalProfit,
      formattedValue: signed(r.totalProfit),
      highlight: reWins,
      badge: reWins ? "выгоднее" : undefined,
    },
    {
      id: "deposit",
      label: `Вклад под ${altRate.value || "0"} %`,
      value: r.altProfit,
      formattedValue: signed(r.altProfit),
      highlight: !reWins,
      badge: !reWins ? "выгоднее" : undefined,
    },
  ];
});

const summaryRows = computed(() => {
  const r = result.value;
  if (!r) return [];
  return [
    { term: "Вложено", value: money(r.invested) },
    { term: "Аренда gross за 1-й год", value: `${money(r.rentGrossPerYear1)} (${pct(r.grossYieldPercent)})` },
    { term: "Аренда net за 1-й год", value: `${money(r.rentNetPerYear1)} (${pct(r.netYieldPercent)})` },
    { term: "Аренда net за весь срок", value: money(r.rentNetTotal) },
    { term: "Прогнозная цена продажи", value: money(r.sellPrice) },
    { term: "Расходы при продаже", value: money(r.saleCosts) },
    { term: "Льгота (ЛДВ)", value: r.saleTax.isExempt ? `Да (${r.saleTax.holdingYears} лет)` : "Нет" },
    { term: "Вычет", value: money(r.saleTax.deductionApplied) },
    { term: "Облагаемый доход", value: money(r.saleTax.taxableIncome) },
    { term: "Налог к уплате", value: r.saleTax.isExempt ? "0 ₽ (освобождено)" : money(r.saleTax.taxAmount), strong: true },
    { term: "На руки при продаже", value: money(r.saleProceeds) },
    { term: "IRR (годовых)", value: irrOrDash(r.irrPercent) },
    { term: "Итог вклада", value: money(r.altFinal) },
    { term: "Дельта к вкладу", value: irrDeltaText(r, altRate.value), strong: true },
    { term: "Общий доход (ИТОГО)", value: signed(r.totalProfit), strong: true },
  ];
});
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор недвижимости</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-metal">
          <form @submit.prevent>
            <div class="form-group">
              <label for="re-purchase-price">Цена покупки</label>
              <div class="input-unit" data-unit="₽">
                <input id="re-purchase-price" type="text" class="form-control" inputmode="numeric"
                  :value="purchasePrice" @input="purchasePrice = onDigits($event)">
              </div>
            </div>
            <div class="form-group">
              <label for="re-buy-costs">Расходы на покупку</label>
              <div class="input-unit" data-unit="₽">
                <input id="re-buy-costs" type="text" class="form-control" inputmode="numeric"
                  :value="buyCosts" @input="buyCosts = onDigits($event)">
              </div>
              <small class="field-hint">регистрация, нотариус, риелтор</small>
            </div>
            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="re-rent">Аренда</label>
                <div class="input-unit" data-unit="₽/мес">
                  <input id="re-rent" type="text" class="form-control" inputmode="numeric"
                    :value="monthlyRent" @input="monthlyRent = onDigits($event)">
                </div>
              </div>
              <div class="form-group col-md-6">
                <label for="re-vacancy">Простой</label>
                <div class="input-unit" data-unit="мес/год">
                  <input id="re-vacancy" type="text" class="form-control" inputmode="decimal"
                    :value="vacancy" @input="vacancy = onDecimal($event)">
                </div>
                <small class="field-hint">0–12: сколько месяцев в год квартира без аренды</small>
              </div>
            </div>
            <div class="form-group">
              <label for="re-annual-costs">Операционные расходы</label>
              <div class="input-unit" data-unit="₽/год">
                <input id="re-annual-costs" type="text" class="form-control" inputmode="numeric"
                  :value="annualCosts" @input="annualCosts = onDigits($event)">
              </div>
              <small class="field-hint">налог на имущество, страховка — подставьте свои цифры,
                мы их не считаем</small>
            </div>
            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="re-rent-growth">Индексация аренды</label>
                <div class="input-unit" data-unit="%/год">
                  <input id="re-rent-growth" type="text" class="form-control" inputmode="decimal"
                    :value="rentGrowth" @input="rentGrowth = onDecimal($event)">
                </div>
              </div>
              <div class="form-group col-md-6">
                <label for="re-appreciation">Рост стоимости</label>
                <div class="input-unit" data-unit="%/год">
                  <input id="re-appreciation" type="text" class="form-control" inputmode="decimal"
                    :value="appreciation" @input="appreciation = onDecimal($event)">
                </div>
              </div>
            </div>
            <div class="form-row">
              <div class="form-group col-md-6">
                <label for="re-sell-costs">Расходы при продаже</label>
                <div class="input-unit" data-unit="%">
                  <input id="re-sell-costs" type="text" class="form-control" inputmode="decimal"
                    :value="sellCosts" @input="sellCosts = onDecimal($event)">
                </div>
              </div>
              <div class="form-group col-md-6">
                <label for="re-horizon">Горизонт</label>
                <div class="input-unit" data-unit="лет">
                  <input id="re-horizon" type="number" class="form-control" min="1" v-model="horizon">
                </div>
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
            <div class="calc-checks">
              <div class="form-check">
                <input id="re-has-docs" type="checkbox" v-model="hasDocs">
                <label for="re-has-docs">Есть документы о расходах на покупку
                  (иначе — вычет 1 000 000 ₽)</label>
              </div>
            </div>
            <div class="form-group">
              <label for="re-alt-rate">Альтернативная ставка</label>
              <div class="input-with-btn">
                <div class="input-unit" data-unit="%/год">
                  <input id="re-alt-rate" type="text" class="form-control" inputmode="decimal"
                    :value="altRate" @input="altRate = onDecimal($event)">
                </div>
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

          <div v-if="result" class="calc-hero">
            <span class="calc-hero-label">Чистый итог за горизонт</span>
            <span class="calc-hero-value"
              :class="result.totalProfit >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ signed(result.totalProfit) }}
            </span>
            <div class="calc-hero-metrics">
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">IRR годовых</span>
                <span class="calc-hero-metric-value">{{ irrOrDash(result.irrPercent) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Дельта к вкладу</span>
                <span class="calc-hero-metric-value" :class="irrDeltaSign(result, altRate)">
                  {{ irrDeltaText(result, altRate) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Налоги всего</span>
                <span class="calc-hero-metric-value">
                  {{ result.saleTax.isExempt ? "0 ₽ (льгота)" : money(result.saleTax.taxAmount) }}</span>
              </div>
            </div>
          </div>

          <div v-else-if="!error" class="empty-state">
            <span class="empty-state-title">Расчёт ещё не выполнен</span>
            Заполните параметры слева, чтобы увидеть расчёт.
          </div>

          <template v-if="result">
            <p v-if="result.rentRegimeUsed === 'ndfl' && rentRegime === 'npd'"
              class="field-hint">Доход аренды превысил лимит НПД 2,4 млн ₽/год —
              год(ы) посчитаны по НДФЛ</p>

            <CompareBars :items="compareItems" title="Чистая прибыль за горизонт: Недвижимость vs Вклад" />

            <h3 class="calc-section-title">Аренда по годам</h3>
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

            <h3 class="calc-section-title">Продажа и налоги</h3>
            <dl class="calc-kv-list">
              <div v-for="row in summaryRows" :key="row.term" class="calc-kv-row"
                :class="{ 'calc-kv-strong': row.strong }">
                <dt>{{ row.term }}</dt>
                <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
              </div>
            </dl>

            <p class="field-hint">Ставки аренды и роста стоимости — допущения. НДФЛ на проценты
              вклада не учтён. Суммы номинальные, без инфляции. Нерезиденты (ставка 30%)
              не моделируются.</p>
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
