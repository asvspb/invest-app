<script setup lang="ts">
import { computed } from "vue";
import { formatRuDate } from "@shared/bond-dates";
import { formatNumber } from "@shared/format";
import type { SandboxEntryMode, SandboxEntryPlanSummary } from "@shared/sandbox-types";

const props = defineProps<{
  plan: SandboxEntryPlanSummary;
  compare: { deltaNetRub: number; deltaCagrPp: number } | null;
}>();

const UI_TEXT = {
  title: "График покупок по траншам",
  parking: "Парковка на t = 0:",
  vsLump: "vs «всё сразу»:",
  peakOnStart: "Пик КС на старте — покупка на t = 0",
  adaptiveAtStart: "Оптимум входа на t = 0 — покупка сразу",
  adaptiveDeferred: "Отложенный вход по кривой КС",
  empty: "Нет длинных фиксированных облигаций для поэтапного входа — покупка на t = 0",
  emptyAdaptive: "По текущей кривой КС оптимум входа для всех бумаг равен t = 0 — покупка сразу",
  note: "Ориентир цены входа — параллельный сдвиг YTM по кривой КС без спреда стакана и комиссии (TD-68); парковочный буфер — единая ставка LQDT TER без реинвеста НДФЛ буфера (TD-69).",
  cols: {
    date: "Дата / срок", instrument: "Инструмент", share: "Доля",
    budget: "Бюджет t=0, ₽", buy: "К покупке (с буфером), ₽",
    ytm: "Ориентир YTM / цены", qty: "Кол-во, шт.",
  },
  modeLabels: {
    lump_sum: "Всё сразу (t = 0)",
    auto_adaptive: "Авто (адаптивный): оптимум по кривой КС",
    auto_balanced: "Авто: 3 равных транша по пику КС",
    auto_peak: "Авто: смещение к пику (25/35/40 %)",
    split_50_50: "50 % сразу + 50 % на пике КС / 12 мес.",
    dca_4q: "DCA: 4 квартальных транша",
  } satisfies Record<SandboxEntryMode, string>,
} as const;

const money = (n: number): string => formatNumber(Math.round(n));
const signedMoney = (n: number): string => `${n >= 0 ? "+" : "−"}${money(Math.abs(n))}`;
const signedPp = (n: number): string => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}`;
const priceText = (n: number): string => (n < 100 ? n.toFixed(4).replace(".", ",") : money(n));

const peakText = computed(() => {
  const { peakMonths, deltaPeakPp, mode, schedule } = props.plan;
  if (mode === "auto_adaptive" && schedule.length === 0) {
    return UI_TEXT.adaptiveAtStart;
  }
  if (peakMonths > 0 && deltaPeakPp > 0) {
    return `Пик КС через ${peakMonths} мес. (+${deltaPeakPp.toFixed(1)} п.п. к старту)`;
  }
  if (mode === "auto_adaptive" && schedule.length > 0) {
    return UI_TEXT.adaptiveDeferred;
  }
  return UI_TEXT.peakOnStart;
});

const emptyText = computed(() => (
  props.plan.mode === "auto_adaptive" ? UI_TEXT.emptyAdaptive : UI_TEXT.empty
));

function ytmPriceText(ytmPercent: number | null, dirtyPriceRub: number): string {
  const ytm = ytmPercent !== null ? `${ytmPercent.toFixed(2).replace(".", ",")} %` : "—";
  return `${ytm} · ${priceText(dirtyPriceRub)} ₽`;
}
</script>

<template>
  <section class="sbx-entry-card">
    <div class="sbx-entry-head">
      <div class="sbx-entry-head-main">
        <h3 class="sbx-entry-title">{{ UI_TEXT.title }}</h3>
        <p class="sbx-muted sbx-entry-sub">{{ UI_TEXT.modeLabels[props.plan.mode] }} · {{ peakText }}</p>
        <p v-if="props.plan.reasonRu" class="sbx-muted sbx-entry-sub">{{ props.plan.reasonRu }}</p>
      </div>
      <div class="sbx-entry-meta tabular-nums">
        <span>{{ UI_TEXT.parking }} <strong>{{ money(props.plan.parkedAtStartRub) }} ₽</strong></span>
        <span v-if="props.compare" class="sbx-entry-delta"
          :class="props.compare.deltaNetRub >= 0 ? 'profit-positive' : 'profit-negative'">
          {{ UI_TEXT.vsLump }} {{ signedMoney(props.compare.deltaNetRub) }} ₽
          ({{ signedPp(props.compare.deltaCagrPp) }} п.п. CAGR)
        </span>
      </div>
    </div>

    <p v-if="props.plan.schedule.length === 0" class="sbx-muted sbx-entry-sub">{{ emptyText }}</p>
    <div v-else class="table-scroll">
      <table class="data-table sbx-table sbx-entry-table">
        <thead>
          <tr>
            <th>{{ UI_TEXT.cols.date }}</th>
            <th>{{ UI_TEXT.cols.instrument }}</th>
            <th class="num">{{ UI_TEXT.cols.share }}</th>
            <th class="num">{{ UI_TEXT.cols.budget }}</th>
            <th class="num">{{ UI_TEXT.cols.buy }}</th>
            <th>{{ UI_TEXT.cols.ytm }}</th>
            <th class="num">{{ UI_TEXT.cols.qty }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in props.plan.schedule" :key="`${item.secid}-${item.trancheIndex}`"
            :class="{ 'sbx-entry-deferred': !item.executed }">
            <td class="tabular-nums">
              {{ formatRuDate(item.entryDate) }}
              <span class="sbx-sec-meta"> · {{ item.offsetMonths }} мес.</span>
            </td>
            <td>
              <span class="sbx-sec-name">{{ item.shortName }}</span>
              <span class="sbx-sec-meta"> {{ item.secid }}</span>
            </td>
            <td class="num tabular-nums">{{ item.sharePercent.toFixed(1).replace(".", ",") }} %</td>
            <td class="num tabular-nums">{{ money(item.allocatedAtStartRub) }}</td>
            <td class="num tabular-nums">{{ money(item.bufferGrossRub) }}</td>
            <td class="tabular-nums">{{ ytmPriceText(item.entryYtmPercent, item.dirtyPriceRub) }}</td>
            <td class="num tabular-nums">
              {{ item.executed ? formatNumber(item.quantity) : "—" }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="sbx-entry-note sbx-muted">{{ UI_TEXT.note }}</p>
  </section>
</template>
