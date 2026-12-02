<script setup lang="ts">
import { useBondLadder } from "./useBondLadder";
import BondLadderTable from "./BondLadderTable.vue";
import BondLadderSummary from "./BondLadderSummary.vue";

const {
  capital,
  startDate,
  rungCount,
  stepMonths,
  risk,
  toleranceDays,
  minLiquidity,
  brokerCommissionPercent,
  noTax,
  errorMessage,
  isLoading,
  result,
  onAmountInput,
  onDecimalInput,
  buildLadder,
  replaceRung,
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
              <input id="ladder-start" type="date" class="form-control" v-model="startDate">
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-rungs">Число ступеней</label>
              <input id="ladder-rungs" type="number" class="form-control" min="1" max="12" step="1"
                v-model.number="rungCount">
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

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-risk">Фильтр риска</label>
              <select id="ladder-risk" class="form-control" v-model="risk">
                <option value="ofz">Только ОФЗ</option>
                <option value="ofz_corp">ОФЗ + корпораты (ур. 1–2)</option>
              </select>
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-tolerance">Допуск по дате, дней</label>
              <select id="ladder-tolerance" class="form-control" v-model.number="toleranceDays">
                <option :value="30">±30</option>
                <option :value="90">±90</option>
                <option :value="180">±180</option>
              </select>
            </div>
          </div>

          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-liquidity">Порог ликвидности</label>
              <select id="ladder-liquidity" class="form-control" v-model.number="minLiquidity">
                <option :value="0">Без порога</option>
                <option :value="100000">100 тыс.</option>
                <option :value="1000000">1 млн</option>
              </select>
            </div>
            <div class="form-group col-md-6">
              <label for="ladder-commission">Комиссия брокера, %</label>
              <input id="ladder-commission" type="text" class="form-control" inputmode="decimal"
                :value="brokerCommissionPercent" @input="brokerCommissionPercent = onDecimalInput($event)">
            </div>
          </div>

          <div class="form-check">
            <input id="ladder-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
            <label class="form-check-label" for="ladder-no-tax">Без налога (НДФЛ)</label>
          </div>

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
          <BondLadderTable :rungs="result.rungs" :unfilled="result.unfilled" @replace="replaceRung" />
          <BondLadderSummary :result="result" />
        </template>
      </div>
    </div>
  </div>
</template>
