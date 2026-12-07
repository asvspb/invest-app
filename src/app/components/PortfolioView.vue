<script setup lang="ts">
import { reactive, ref } from "vue";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import { usePortfolio, type NewLot } from "./usePortfolio";
import PortfolioPlanPanel from "./PortfolioPlanPanel.vue";
import PortfolioNavPanel from "./PortfolioNavPanel.vue";
import { usePortfolioNav } from "./usePortfolioNav";
import { usePortfolioPlan } from "./usePortfolioPlan";

const {
  openLots,
  transactions,
  activePolicy,
  gatesStatus,
  drift,
  factTotal,
  valuation,
  valuationByLot,
  g8,
  marketPnl,
  loading,
  busy,
  errorText,
  addLot,
  closeLot,
  load,
  money,
  round2,
} = usePortfolio();

const {
  plan,
  events,
  planBusy,
  planMessage,
  planError,
  confirmPlan,
  refreshAll,
} = usePortfolioPlan(() => load(true));

const {
  points: navPoints,
  current: navCurrent,
  trigger: navTrigger,
  recomputing: navBusy,
  message: navMessage,
  recompute: recomputeNav,
  load: loadNav,
} = usePortfolioNav();

async function recomputeNavAndEvents(): Promise<void> {
  await recomputeNav();
  await refreshAll();
}

function refreshAllData(): void {
  void load(true);
  void refreshAll();
  void loadNav();
}

const ACCOUNT_TYPES = ["IIS3", "BROKER", "DEPOSIT"] as const;
const today = new Date().toISOString().slice(0, 10);
const closeReason = ref("закрыт вручную");
const formMessage = ref("");

const form = reactive<NewLot>({
  accountType: "IIS3",
  assetClass: "ofz_pd_ladder",
  secid: "",
  title: "",
  quantity: 1,
  avgBuyPrice: 0,
  buyDate: today,
  maturityDate: null,
});

function driftClass(delta: number, target: number): string {
  const corridor = Math.max(3, 0.25 * target);
  return Math.abs(delta) > corridor ? "portfolio-drift-warn" : "";
}

async function submit(): Promise<void> {
  formMessage.value = "";
  const ok = await addLot({
    ...form,
    secid: form.secid.trim(),
    title: form.title.trim(),
    maturityDate: form.maturityDate?.trim() ? form.maturityDate.trim() : null,
  });
  formMessage.value = ok ? "Лот добавлен" : "";
  if (ok) {
    form.secid = "";
    form.title = "";
    form.quantity = 1;
    form.avgBuyPrice = 0;
  }
}

async function close(lotId: number): Promise<void> {
  formMessage.value = "";
  await closeLot(lotId, closeReason.value);
}
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Портфель — лоты и политика</h2>
    <p class="field-hint">
      Цель — утверждённая политика; факт — рыночная оценка открытых лотов
      (при недоступной котировке — цена покупки).
    </p>
    <p v-if="errorText" class="adv-error">{{ errorText }}</p>
    <p v-if="loading" class="field-hint">Загрузка…</p>

    <div class="calc-layout">
      <div class="calc-form">
        <div class="result">
          <h3 class="tax-title">Активная политика</h3>
          <template v-if="activePolicy">
            <p><strong>{{ activePolicy.version_label }}</strong> — срез {{ activePolicy.as_of_date }}</p>
            <p class="field-hint">
              Утверждена {{ activePolicy.approved_at.slice(0, 10) }}; стоп
              {{ round2(activePolicy.d_stop * 100) }} %; гейты: {{ gatesStatus || "—" }}
            </p>
          </template>
          <p v-else class="field-hint">Политика не утверждена — цель и Δ не считаются.</p>
          <p v-if="valuation" class="field-hint">
            Рыночная стоимость: {{ money(valuation.totals.marketValueRub) }} ₽;
            P&L: {{ money(marketPnl) }} ₽; срез {{ valuation.asOfDate }}
            <template v-if="valuation.stale"> — есть устаревшие цены</template>
          </p>
          <p v-if="g8" class="field-hint">
            G8: {{ g8.status }} — проверено лотов: {{ g8.checkedLots }}
            <template v-if="g8.reasons.length">({{ g8.reasons.join("; ") }})</template>
          </p>
          <button type="button" class="btn btn-secondary" :disabled="loading" @click="refreshAllData">
            Обновить
          </button>
        </div>

        <div class="result">
          <h3 class="tax-title">Добавить лот</h3>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="pf-account">Счёт</label>
              <select id="pf-account" class="form-control" v-model="form.accountType">
                <option v-for="account in ACCOUNT_TYPES" :key="account" :value="account">{{ account }}</option>
              </select>
            </div>
            <div class="form-group col-md-6">
              <label for="pf-class">Класс актива</label>
              <select id="pf-class" class="form-control" v-model="form.assetClass">
                <option v-for="id in ASSET_ORDER" :key="id" :value="id">{{ ASSET_CLASSES[id].nameRu }}</option>
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group col-md-6">
              <label for="pf-secid">Тикер / ISIN</label>
              <input id="pf-secid" class="form-control" type="text" v-model="form.secid">
            </div>
            <div class="form-group col-md-6">
              <label for="pf-title">Название</label>
              <input id="pf-title" class="form-control" type="text" v-model="form.title">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group col-md-4">
              <label for="pf-qty">Количество</label>
              <input id="pf-qty" class="form-control" type="number" min="0" step="any" v-model.number="form.quantity">
            </div>
            <div class="form-group col-md-4">
              <label for="pf-price">Цена покупки (₽)</label>
              <input id="pf-price" class="form-control" type="number" min="0" step="any" v-model.number="form.avgBuyPrice">
            </div>
            <div class="form-group col-md-4">
              <label for="pf-date">Дата покупки</label>
              <input id="pf-date" class="form-control" type="date" v-model="form.buyDate">
            </div>
          </div>
          <div class="form-group">
            <label for="pf-maturity">Погашение (необязательно)</label>
            <input id="pf-maturity" class="form-control" type="date"
              :value="form.maturityDate ?? ''"
              @change="form.maturityDate = ($event.target as HTMLInputElement).value || null">
          </div>
          <button type="button" class="btn btn-primary" :disabled="busy" @click="submit">
            Добавить лот
          </button>
          <span v-if="formMessage" class="field-hint"> {{ formMessage }}</span>
        </div>
      </div>

      <div class="calc-result adv-results">
        <div class="result">
          <h3 class="tax-title">Факт vs Политика</h3>
          <p class="field-hint">Факт: {{ money(factTotal) }} ₽</p>
        <div class="table-scroll">
          <table class="gates-table">
            <thead>
              <tr><th>Класс</th><th>Цель</th><th>Факт</th><th>Δ</th><th>После</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in drift" :key="row.id"
                :class="activePolicy ? driftClass(row.delta, row.target) : ''">
                <td>{{ row.name }}</td>
                <td>{{ activePolicy ? `${round2(row.target)} %` : "—" }}</td>
                <td>{{ round2(row.fact) }} %</td>
                <td v-if="activePolicy">
                  {{ row.delta > 0 ? "+" : "" }}{{ round2(row.delta) }} п.п.
                </td>
                <td v-else>—</td>
                <td>{{ plan ? `${round2((plan.after[row.id] ?? 0) * 100)} %` : "—" }}</td>
              </tr>
            </tbody>
          </table>
    </div>
        </div>

        <div class="result">
          <h3 class="tax-title">Открытые лоты ({{ openLots.length }})</h3>
          <div class="form-group">
            <label for="pf-close-reason">Причина закрытия</label>
            <input id="pf-close-reason" class="form-control" type="text" v-model="closeReason">
          </div>
        <div class="table-scroll">
          <table class="gates-table">
            <thead>
              <tr><th>Счёт</th><th>Инструмент</th><th>Кол-во</th><th>Цена</th><th>Оценка</th><th></th></tr>
            </thead>
            <tbody>
              <tr v-for="lot in openLots" :key="lot.id">
                <td>{{ lot.account_type }}</td>
                <td>{{ lot.secid }} — {{ lot.title }}</td>
                <td>{{ lot.quantity }}</td>
                <td>
                  {{ money(valuationByLot[lot.id]?.priceRub ?? lot.avg_buy_price) }}
                  <span v-if="valuationByLot[lot.id]?.stale" title="устаревшая цена / цена покупки">*</span>
                </td>
                <td>{{ valuationByLot[lot.id] ? money(valuationByLot[lot.id]?.valueRub ?? 0) : "—" }}</td>
                <td>
                  <button type="button" class="btn btn-secondary" :disabled="busy"
                    @click="close(lot.id)">Закрыть</button>
                </td>
              </tr>
            </tbody>
          </table>
    </div>
          <p v-if="openLots.length === 0" class="field-hint">Открытых лотов нет.</p>
          <p v-else class="field-hint">* — цена устарела или котировка недоступна, взята цена покупки.</p>
        </div>

        <PortfolioNavPanel :points="navPoints" :current="navCurrent" :trigger="navTrigger"
          :recomputing="navBusy" :message="navMessage" @recompute="recomputeNavAndEvents" />

        <PortfolioPlanPanel :plan="plan" :events="events" :busy="planBusy"
          :message="planMessage" :error-text="planError" @confirm="confirmPlan" />

        <div class="result">
          <h3 class="tax-title">Журнал операций</h3>
        <div class="table-scroll">
          <table class="gates-table">
            <thead>
              <tr><th>Дата</th><th>Тип</th><th>Инструмент</th><th>Сумма</th><th>Причина</th></tr>
            </thead>
            <tbody>
              <tr v-for="tx in transactions" :key="tx.id">
                <td>{{ tx.ts.slice(0, 10) }}</td>
                <td>{{ tx.kind }}</td>
                <td>{{ tx.secid }}</td>
                <td>{{ money(tx.amount_rub) }}</td>
                <td>{{ tx.reason ?? "—" }}</td>
              </tr>
            </tbody>
          </table>
    </div>
          <p v-if="transactions.length === 0" class="field-hint">Операций нет.</p>
        </div>
      </div>
    </div>
  </div>
</template>
