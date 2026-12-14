<script setup lang="ts">
import { computed, ref } from "vue";
import { usePortfolio, type LotRow, type NewLot } from "./usePortfolio";
import PortfolioPlanPanel from "./PortfolioPlanPanel.vue";
import PortfolioNavPanel from "./PortfolioNavPanel.vue";
import PortfolioPositionsTab from "./PortfolioPositionsTab.vue";
import PortfolioJournalTab from "./PortfolioJournalTab.vue";
import PortfolioAddLotDrawer from "./PortfolioAddLotDrawer.vue";
import PortfolioPolicyHistory from "./PortfolioPolicyHistory.vue";
import AppModal from "./ui/AppModal.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { showToast } from "../../ui/toast";
import { usePortfolioNav } from "./usePortfolioNav";
import { usePortfolioPlan } from "./usePortfolioPlan";
import PortfolioSandboxView from "./PortfolioSandboxView.vue";
import { useSandboxStore } from "../sandbox-store";

const TABS = [
  { id: "positions", label: "Позиции и дрейф" },
  { id: "nav", label: "Динамика NAV" },
  { id: "rebalance", label: "Ребалансировка" },
  { id: "journal", label: "Журнал операций" },
  { id: "policies", label: "Политики" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const {
  openLots, transactions, policies, activePolicy, gatesStatus, drift, factTotal, valuation,
  valuationByLot, g8, marketPnl, loading, busy, errorText, addLot, closeLot, load,
  money, round2,
} = usePortfolio();

const {
  plan, events, planBusy, planMessage, planError, cashRubInput,
  confirmPlan, refreshAll, recalcPlan,
} = usePortfolioPlan(() => load(true));

const {
  points: navPoints, current: navCurrent, trigger: navTrigger,
  recomputing: navBusy, message: navMessage, recompute: recomputeNav, load: loadNav,
} = usePortfolioNav();

const activeTab = ref<TabId>("positions");
const { draft: sandboxDraft, portfolioMode, setPortfolioMode } = useSandboxStore();
const addDrawerOpen = ref(false);
const closingLot = ref<LotRow | null>(null);
const closeReason = ref("закрыт вручную");
const formMessage = ref("");

async function onPolicyActivated(): Promise<void> {
  await load(false);
  await refreshAll();
  await loadNav();
}

function onPolicySwitched(payload: { versionLabel: string; changed: boolean }): void {
  showToast(
    payload.changed ? `Активна политика ${payload.versionLabel}` : `Политика ${payload.versionLabel} уже активна`,
    "success",
  );
}

const afterById = computed(() => plan.value?.after ?? null);
const pnlPct = computed(() => {
  const cost = valuation.value?.totals.costBasisRub ?? 0;
  return cost > 0 ? (marketPnl.value / cost) * 100 : null;
});

const drawdownText = computed(() => {
  if (!navCurrent.value) return "—";
  return `${(navCurrent.value.drawdown * 100).toFixed(2)} %`;
});

const triggerSub = computed(() => {
  const level = navTrigger.value?.level ?? "normal";
  const prefix = level === "L1" ? "Уровень L1" : level === "L2" ? "Уровень L2" : "Норма";
  return navTrigger.value ? `${prefix} · ${navTrigger.value.reasonRu}` : prefix;
});

const g8Text = computed(() => g8.value?.status ?? (gatesStatus.value || "—"));
const g8Class = computed(() => {
  const status = g8.value?.status;
  return status === "PASS" ? "profit-positive" : status === "FAIL" ? "profit-negative" : "";
});

function triggerClass(): string {
  const level = navTrigger.value?.level ?? "normal";
  return level === "L1" ? "pf-kpi-warn" : level === "L2" ? "profit-negative" : "";
}

async function recomputeNavAndEvents(): Promise<void> {
  await recomputeNav();
  await refreshAll();
  if (!errorText.value) showToast("NAV пересчитан", "success");
}

function refreshAllData(): void {
  void load(true);
  void refreshAll();
  void loadNav();
}

function onSandboxTransferred(): void {
  setPortfolioMode("live");
  activeTab.value = "positions";
  refreshAllData();
}

function openAddDrawer(): void {
  formMessage.value = "";
  addDrawerOpen.value = true;
}

function onLotAdded(): void {
  formMessage.value = "Лот добавлен";
  showToast("Лот добавлен", "success");
}

async function submitLot(payload: NewLot): Promise<boolean> {
  formMessage.value = "";
  return addLot(payload);
}

async function confirmCloseLot(): Promise<void> {
  const lot = closingLot.value;
  if (!lot) return;
  await closeLot(lot.id, closeReason.value.trim() || "закрыт вручную");
  if (!errorText.value) {
    closingLot.value = null;
    formMessage.value = "Лот закрыт";
    showToast("Лот закрыт", "success");
  }
}
</script>

<template>
  <div class="pf-workspace">
    <div class="pf-header">
      <div>
        <h2 class="pf-title">Портфель</h2>
        <p class="pf-meta" v-if="activePolicy">
          {{ activePolicy.version_label }} · срез {{ activePolicy.as_of_date }} ·
          утверждена {{ activePolicy.approved_at.slice(0, 10) }}
        </p>
        <p class="pf-meta" v-else>Политика не утверждена — целевые доли и план ребалансировки недоступны</p>
      </div>
      <div class="pf-actions">
        <div class="sbx-mode-switch" role="group" aria-label="Режим портфеля">
          <button type="button" class="sbx-mode-btn" :class="{ active: portfolioMode === 'live' }"
            @click="setPortfolioMode('live')">Боевой учёт</button>
          <button type="button" class="sbx-mode-btn" :class="{ active: portfolioMode === 'sandbox' }"
            @click="setPortfolioMode('sandbox')">Модельный конструктор ({{ sandboxDraft.rows.length }})</button>
        </div>
        <template v-if="portfolioMode === 'live'">
          <button type="button" class="btn btn-secondary" :disabled="loading" @click="refreshAllData">
            {{ loading ? "Обновление…" : "Обновить" }}
          </button>
          <button type="button" class="btn btn-primary" @click="openAddDrawer">+ Добавить лот</button>
        </template>
      </div>
    </div>

    <PortfolioSandboxView v-if="portfolioMode === 'sandbox'" @transferred="onSandboxTransferred" />

    <template v-else>


    <p v-if="errorText && !addDrawerOpen && !closingLot" class="form-error" role="alert">{{ errorText }}</p>
    <p v-if="formMessage" class="pf-status-ok" role="status">{{ formMessage }}</p>
    <SkeletonBlock v-if="loading && openLots.length === 0 && !valuation" variant="kpi" />
    <SkeletonBlock v-if="loading && openLots.length === 0 && !valuation" variant="table" :rows="4" />

    <div class="pf-kpi-grid">
      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Рыночная стоимость</span>
        <span class="pf-kpi-value tabular-nums">{{ money(factTotal) }} ₽</span>
        <span class="pf-kpi-sub">
          <template v-if="valuation">срез {{ valuation.asOfDate }}{{ valuation.stale ? " · есть устаревшие цены" : "" }}</template>
          <template v-else>оценка по цене покупки</template>
        </span>
      </div>
      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Нереализованный P&L</span>
        <span v-if="valuation && openLots.length > 0" class="pf-kpi-value tabular-nums"
          :class="marketPnl >= 0 ? 'profit-positive' : 'profit-negative'">
          {{ marketPnl >= 0 ? "+" : "−" }}{{ money(Math.abs(marketPnl)) }} ₽
        </span>
        <span v-else class="pf-kpi-value">—</span>
        <span class="pf-kpi-sub">
          <template v-if="pnlPct !== null && valuation">
            {{ pnlPct >= 0 ? "+" : "" }}{{ round2(pnlPct) }} % от {{ money(valuation.totals.costBasisRub) }} ₽
          </template>
          <template v-else>нет рыночной переоценки</template>
        </span>
      </div>
      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Просадка vs HWM</span>
        <span class="pf-kpi-value tabular-nums" :class="triggerClass()">{{ drawdownText }}</span>
        <span class="pf-kpi-sub" :class="triggerClass()">{{ triggerSub }}</span>
      </div>
      <div class="pf-kpi-card">
        <span class="pf-kpi-label">Политика и G8</span>
        <span class="pf-kpi-value tabular-nums" :class="g8Class">{{ g8Text }}</span>
        <span class="pf-kpi-sub" :title="g8?.reasons.join('; ')">
          <template v-if="activePolicy">
            стоп {{ round2(activePolicy.d_stop * 100) }} %<template v-if="g8"> · лотов G8: {{ g8.checkedLots }}</template>
          </template>
          <template v-else>утвердите политику в Советнике</template>
        </span>
        <span v-if="g8?.reasons.length" class="pf-kpi-sub">{{ g8.reasons[0] }}</span>
      </div>
    </div>

    <div class="pf-tabs" role="tablist" aria-label="Разделы портфеля">
      <button v-for="tab in TABS" :key="tab.id" type="button" role="tab" class="pf-tab"
        :class="{ 'pf-tab-active': activeTab === tab.id }" :aria-selected="activeTab === tab.id"
        @click="activeTab = tab.id">
        {{ tab.label }}
        <template v-if="tab.id === 'positions'"> ({{ openLots.length }})</template>
        <template v-else-if="tab.id === 'rebalance' && events.length > 0"> ({{ events.length }})</template>
        <template v-else-if="tab.id === 'journal'"> ({{ transactions.length }})</template>
      </button>
    </div>

    <template v-if="activeTab === 'positions'">
      <PortfolioPositionsTab :drift="drift" :has-policy="!!activePolicy" :open-lots="openLots"
        :valuation-by-lot="valuationByLot" :fact-total="factTotal" :after-by-id="afterById"
        :busy="busy" :money="money" :round2="round2" @open-add="openAddDrawer"
        @request-close="closingLot = $event; closeReason = 'закрыт вручную'"
      />
    </template>
    <template v-else-if="activeTab === 'nav'">
      <PortfolioNavPanel :points="navPoints" :current="navCurrent" :trigger="navTrigger"
        :recomputing="navBusy" :message="navMessage" @recompute="recomputeNavAndEvents" />
    </template>
    <template v-else-if="activeTab === 'rebalance'">
      <PortfolioPlanPanel :plan="plan" :events="events" :busy="planBusy"
        :message="planMessage" :error-text="planError" :cash-rub="cashRubInput"
        @update:cash-rub="cashRubInput = $event" @recalc="recalcPlan"
        @confirm="confirmPlan" />
    </template>
    <template v-else-if="activeTab === 'policies'">
      <PortfolioPolicyHistory :policies="policies" :active-policy="activePolicy"
        :after-activate="onPolicyActivated" @activated="onPolicySwitched" />
    </template>
    <template v-else>
      <PortfolioJournalTab :transactions="transactions" :money="money" />
    </template>

    <PortfolioAddLotDrawer :open="addDrawerOpen" :busy="busy" :error-text="errorText"
      :submit-lot="submitLot" @close="addDrawerOpen = false" @added="onLotAdded" />

    <AppModal :open="closingLot !== null" title="Закрыть лот" @close="closingLot = null">
      <p v-if="closingLot" class="pf-section-meta">
        {{ closingLot.secid }} — {{ closingLot.title }} ({{ closingLot.quantity }} шт., {{ closingLot.account_type }})
      </p>
      <form id="pf-close-lot-form" @submit.prevent="confirmCloseLot">
        <div class="form-group">
          <label for="pf-close-reason">Причина закрытия</label>
          <input id="pf-close-reason" class="form-control" type="text" v-model="closeReason">
        </div>
        <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
        <div class="pf-modal-actions">
          <button type="button" class="btn btn-secondary" @click="closingLot = null">Отмена</button>
          <button type="submit" class="btn btn-primary" :disabled="busy">Закрыть лот</button>
        </div>
      </form>
    </AppModal>
    </template>
  </div>
</template>
