<script setup lang="ts">
import { useBondLadder } from "./useBondLadder";
import BondLadderTable from "./BondLadderTable.vue";
import BondLadderSummary from "./BondLadderSummary.vue";
import DateInput from "./DateInput.vue";

const {
  capital,
  startDate,
  mode,
  horizonMonths,
  stepMonths,
  budgetPerRung,
  customDates,
  risk,
  toleranceDays,
  minLiquidity,
  brokerCommissionPercent,
  noTax,
  sortBy,
  errorMessage,
  isLoading,
  result,
  manualRungs,
  onAmountInput,
  onDecimalInput,
  buildLadder,
  replaceRung,
  removeManualRung,
  addCustomDate,
  updateCustomDate,
  removeCustomDate,
  reset,
} = useBondLadder();
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Лестница облигаций</h2>

    <div class="calc-layout">
      <div class="calc-form">
        <form @submit.prevent>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-capital">Капитал, ₽</label>
              <input id="ladder-capital" type="text" class="form-control" inputmode="numeric"
                :value="capital" @input="capital = onAmountInput($event)">
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-start">Дата старта</label>
              <DateInput id="ladder-start" v-model="startDate" />
            </div>
          </div>

          <div class="form-group">
            <label for="ladder-mode">Режим подбора</label>
            <select id="ladder-mode" class="form-control" v-model="mode">
              <option value="horizon">По горизонту</option>
              <option value="budget">По капиталу на ступень</option>
              <option value="dates">По целевым датам</option>
            </select>
          </div>

          <div v-if="mode === 'horizon'" class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-horizon">Горизонт, мес.</label>
              <input id="ladder-horizon" type="number" class="form-control" min="1" max="120"
                step="1" v-model.number="horizonMonths">
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-step">Шаг, мес.</label>
              <select id="ladder-step" class="form-control" v-model.number="stepMonths">
                <option :value="3">3</option>
                <option :value="6">6</option>
                <option :value="12">12</option>
              </select>
            </div>
          </div>

          <div v-if="mode === 'budget'" class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-budget">Бюджет ступени, ₽</label>
              <input id="ladder-budget" type="number" class="form-control" min="1"
                step="1000" v-model.number="budgetPerRung">
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-step-budget">Шаг, мес.</label>
              <select id="ladder-step-budget" class="form-control" v-model.number="stepMonths">
                <option :value="3">3</option>
                <option :value="6">6</option>
                <option :value="12">12</option>
              </select>
            </div>
          </div>

          <div v-if="mode === 'dates'" class="dates-block">
            <div v-for="(date, index) in customDates" :key="index" class="date-row">
              <DateInput :model-value="date" @update:model-value="updateCustomDate(index, $event)" />
              <button type="button" class="date-remove" @click="removeCustomDate(index)">×</button>
            </div>
            <button type="button" class="btn btn-secondary" @click="addCustomDate">
              + Дата
            </button>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-risk">Фильтр риска</label>
              <select id="ladder-risk" class="form-control" v-model="risk">
                <option value="ofz">Только ОФЗ</option>
                <option value="ofz_corp">ОФЗ + корпораты (ур. 1–2)</option>
              </select>
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-sort">Критерий выбора</label>
              <select id="ladder-sort" class="form-control" v-model="sortBy">
                <option value="date">Ближайший срок</option>
                <option value="yield">Макс. доходность</option>
              </select>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-tolerance">Допуск по дате, дней</label>
              <select id="ladder-tolerance" class="form-control" v-model.number="toleranceDays">
                <option :value="30">±30</option>
                <option :value="90">±90</option>
                <option :value="180">±180</option>
              </select>
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-liquidity">Порог ликвидности</label>
              <select id="ladder-liquidity" class="form-control" v-model.number="minLiquidity">
                <option :value="0">Без порога</option>
                <option :value="100000">100 тыс.</option>
                <option :value="1000000">1 млн</option>
              </select>
            </div>
          </div>

          <div class="form-group">
            <label for="ladder-commission">Комиссия брокера, %</label>
            <input id="ladder-commission" type="text" class="form-control" inputmode="decimal"
              :value="brokerCommissionPercent" @input="brokerCommissionPercent = onDecimalInput($event)">
          </div>

          <div class="form-check">
            <input id="ladder-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
            <label class="form-check-label" for="ladder-no-tax">Без налога (НДФЛ)</label>
          </div>

          <p v-if="manualRungs.length > 0" class="field-hint">
            Ручных ступеней: {{ manualRungs.length }} — сохранятся при пересборке.
          </p>
          <p v-if="errorMessage" class="field-hint">{{ errorMessage }}</p>

          <div class="button-group">
            <button type="button" class="btn btn-primary" :disabled="isLoading" @click="buildLadder">
              {{ isLoading ? "Подбор..." : "Подобрать лестницу" }}
            </button>
            <button type="button" class="btn btn-secondary" @click="reset">Очистить</button>
          </div>
        </form>
      </div>

      <div class="calc-result">
        <p v-if="!result" class="field-hint">
          Задайте капитал и параметры, затем нажмите «Подобрать лестницу».
        </p>

        <template v-else>
          <BondLadderTable :rungs="result.rungs" :unfilled="result.unfilled"
            @replace="replaceRung" @remove-manual="removeManualRung" />
          <BondLadderSummary :result="result" />
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dates-block {
  margin-bottom: 1rem;
}

.date-row {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 0.4rem;
}

.date-row .form-control {
  flex: 1;
}

.date-remove {
  padding: 0.4rem 0.7rem;
  border: 1px solid var(--color-divider);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  cursor: pointer;
}
</style>
