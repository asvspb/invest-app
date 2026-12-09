<script setup lang="ts">
import { ref } from "vue";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import { useBondLadder } from "./useBondLadder";
import BondLadderTable from "./BondLadderTable.vue";
import BondLadderSummary from "./BondLadderSummary.vue";
import DateInput from "./DateInput.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import BondReinvestPanel from "./BondReinvestPanel.vue";
import { showToast } from "../../ui/toast";
import { assetClassForSecid, postLot } from "./portfolio-handoff";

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
  reinvestMode,
  reinvestRatePercent,
  yieldShiftPp,
  reinvestError,
  onAmountInput,
  onDecimalInput,
  buildLadder,
  setYieldShiftPreset,
  replaceRung,
  removeManualRung,
  addCustomDate,
  updateCustomDate,
  removeCustomDate,
  reset,
} = useBondLadder();

const portfolioAccount = ref("IIS3");
const handoffClass = ref("auto");
const portfolioMessage = ref("");
const handoffBusy = ref(false);

async function toPortfolio(): Promise<void> {
  const current = result.value;
  if (!current || handoffBusy.value) return;
  handoffBusy.value = true;
  let added = 0;
  let failed = 0;
  for (const rung of current.rungs) {
    if (rung.quantity <= 0) continue;
    const unitPrice = (rung.cost - rung.accruedInt) / rung.quantity;
    const response = await postLot({
      accountType: portfolioAccount.value,
      assetClass: handoffClass.value === "auto"
        ? assetClassForSecid(rung.bond.secid)
        : handoffClass.value,
      secid: rung.bond.secid,
      title: rung.bond.shortName,
      quantity: rung.quantity,
      avgBuyPrice: Math.round(unitPrice * 100) / 100,
      buyDate: rung.buyDate,
      maturityDate: rung.bond.matDate,
      offerDate: rung.bond.offerDate,
    });
    if (response.ok) added += 1;
    else failed += 1;
  }
  portfolioMessage.value = failed === 0
    ? `Добавлено лотов: ${added}`
    : `Добавлено ${added}, ошибок ${failed}`;
  if (failed === 0 && added > 0) {
    showToast(`Добавлено лотов в портфель: ${added}`, "success");
  } else if (failed > 0) {
    showToast(`Ошибок при добавлении: ${failed}`, "error");
  }
  handoffBusy.value = false;
}
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Лестница облигаций</h2>

    <div class="calc-layout">
      <div class="calc-form">
        <form @submit.prevent>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="ladder-capital">Капитал</label>
              <div class="input-unit" data-unit="₽">
                <input id="ladder-capital" type="text" class="form-control" inputmode="numeric"
                  :value="capital" @input="capital = onAmountInput($event)">
              </div>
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
              <label for="ladder-horizon">Горизонт</label>
              <div class="input-unit" data-unit="мес">
                <input id="ladder-horizon" type="number" class="form-control" min="1" max="120"
                  step="1" v-model.number="horizonMonths">
              </div>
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
              <label for="ladder-budget">Бюджет ступени</label>
              <div class="input-unit" data-unit="₽">
                <input id="ladder-budget" type="number" class="form-control" min="1"
                  step="1000" v-model.number="budgetPerRung">
              </div>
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
            <label for="ladder-commission">Комиссия брокера</label>
            <div class="input-unit" data-unit="%">
              <input id="ladder-commission" type="text" class="form-control" inputmode="decimal"
                :value="brokerCommissionPercent"
                @input="brokerCommissionPercent = onDecimalInput($event)">
            </div>
          </div>

          <div class="calc-checks">
            <div class="form-check">
              <input id="ladder-no-tax" type="checkbox" class="form-check-input" v-model="noTax">
              <label class="form-check-label" for="ladder-no-tax">Без налога (НДФЛ)</label>
            </div>
          </div>

          <BondReinvestPanel v-model:mode="reinvestMode" v-model:rate-percent="reinvestRatePercent"
            v-model:yield-shift-pp="yieldShiftPp" variant="ladder" :no-tax="noTax"
            @preset-shift="setYieldShiftPreset" />
          <p v-if="reinvestError" class="form-error" role="alert">{{ reinvestError }}</p>

          <p v-if="manualRungs.length > 0" class="field-hint">
            Ручных ступеней: {{ manualRungs.length }} — сохранятся при пересборке.
          </p>
          <p v-if="errorMessage" class="form-error" role="alert">{{ errorMessage }}</p>

          <div class="button-group">
            <button type="button" class="btn btn-primary" :disabled="isLoading" @click="buildLadder">
              {{ isLoading ? "Подбор..." : "Подобрать лестницу" }}
            </button>
            <button type="button" class="btn btn-secondary" @click="reset">Очистить</button>
          </div>
        </form>
      </div>

      <div class="calc-result">
        <div v-if="isLoading" class="result">
          <SkeletonBlock variant="table" :rows="6" />
        </div>
        <div v-else-if="!result" class="empty-state">
          <span class="empty-state-title">Лестница ещё не подобрана</span>
          Задайте бюджет и параметры слева и нажмите «Подобрать лестницу» —
          подберём выпуск ОФЗ под каждую ступень с MOEX.
        </div>

        <template v-else>
          <BondLadderTable :rungs="result.rungs" :unfilled="result.unfilled"
            @replace="replaceRung" @remove-manual="removeManualRung" />
          <BondLadderSummary :result="result" />
          <div class="form-group">
            <label for="ladder-portfolio-account">Счёт для портфеля</label>
            <div class="input-with-btn">
              <select id="ladder-portfolio-account" class="form-control" v-model="portfolioAccount">
                <option value="IIS3">ИИС-3</option>
                <option value="BROKER">Брокерский</option>
              </select>
              <select id="ladder-portfolio-class" class="form-control" v-model="handoffClass">
                <option value="auto">Класс: авто</option>
                <option v-for="id in ASSET_ORDER" :key="id" :value="id">{{ ASSET_CLASSES[id].nameRu }}</option>
              </select>
              <button type="button" class="btn btn-secondary" :disabled="handoffBusy"
                @click="toPortfolio">В портфель</button>
            </div>
            <small v-if="portfolioMessage" class="field-hint">{{ portfolioMessage }}</small>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dates-block { margin-bottom: 1rem; }
.date-row { display: flex; gap: 0.5rem; margin-bottom: 0.4rem; }
.date-row .form-control { flex: 1; }
.date-remove { padding: 0.4rem 0.7rem; border: 1px solid var(--color-divider); border-radius: var(--radius-md); background: var(--color-surface); cursor: pointer; }
</style>
