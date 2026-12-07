<script setup lang="ts">
import { ref } from "vue";
import { formatDecimal } from "@shared/format";
import type { SectorSnapshot } from "@shared/types";
import { useSectorTrafficLight } from "./useSectorTrafficLight";
import SectorActionDrawer from "./SectorActionDrawer.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { showToast } from "../../ui/toast";

const {
  week, sectors, loading, error, counts,
  mSector, mTrend, mStreak, mError, mBusy, saveMargin,
  eSector, eNote, eError, eBusy, createEvent,
  armedSector, armDismiss,
  copyState, copyForAdvisor,
} = useSectorTrafficLight();

const drawerMode = ref<"margin" | "event" | null>(null);
const openDrawer = (mode: "margin" | "event"): void => { drawerMode.value = mode; };

const SECTOR_NAMES: Record<string, string> = {
  energy: "Электроэнергетика",
  it: "ИТ",
  oilgas: "Нефть и газ",
  metals: "Металлургия",
  consumer: "Потребительский сектор",
  finance: "Финансы",
};

const COLOR_LABELS: Record<string, string> = { red: "Красный", yellow: "Жёлтый", green: "Зелёный" };
const MARGIN_TRENDS: Record<string, string> = { down: "падает", flat: "ровно", up: "растёт" };

const sectorName = (key: string): string => SECTOR_NAMES[key] ?? key;
const colorLabel = (color: string): string => COLOR_LABELS[color] ?? color;

const rsText = (item: SectorSnapshot): string =>
  item.row.rs_6m === null
    ? "—"
    : (item.row.rs_6m > 0 ? "+" : "") + formatDecimal(item.row.rs_6m) + " %";

const marginText = (item: SectorSnapshot): string => {
  const trend = item.row.margin_trend;
  if (!trend) return "—";
  const label = MARGIN_TRENDS[trend] ?? trend;
  const streak = item.row.margin_streak ?? 0;
  return streak > 0 ? `${label} ×${streak}` : label;
};

async function submitMargin(): Promise<void> {
  await saveMargin();
  if (!mError.value) {
    drawerMode.value = null;
    showToast("Маржа обновлена", "success");
  }
}

async function submitEvent(): Promise<void> {
  await createEvent();
  if (!eError.value) {
    drawerMode.value = null;
    showToast("Событие добавлено", "success");
  }
}

async function copyForAdvisorWithToast(): Promise<void> {
  await copyForAdvisor();
  if (copyState.value === "ok") showToast("Светофор скопирован в буфер", "info");
}
</script>

<template>
  <section class="data-section">
    <div class="data-section-head">
      <div>
        <h3>Светофор секторов</h3>
        <p class="data-meta">
          неделя {{ week || "—" }} · красных {{ counts.red }} · жёлтых {{ counts.yellow }} ·
          зелёных {{ counts.green }} · предварительных {{ counts.provisional }}
        </p>
      </div>
      <div class="data-actions">
        <button v-if="sectors.length" type="button" class="btn btn-secondary btn-sm"
          @click="copyForAdvisorWithToast">
          {{ copyState === "ok" ? "Скопировано ✓"
            : copyState === "fail" ? "Не удалось скопировать"
            : "Скопировать для советника" }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" @click="openDrawer('margin')">Обновить маржу</button>
        <button type="button" class="btn btn-primary btn-sm" @click="openDrawer('event')">+ Событие</button>
      </div>
    </div>

    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <SkeletonBlock v-else-if="loading" variant="table" :rows="6" />
    <div v-else class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>Сектор</th><th>Тикер</th><th class="num">RS 6м</th><th>Маржа</th><th>Флаг</th>
            <th>Статус</th><th>Причина</th><th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in sectors" :key="item.sector">
            <td>{{ sectorName(item.sector) }}
              <span class="data-empty">{{ item.inPortfolio ? "· портфель" : "· кандидат" }}</span></td>
            <td class="mono">{{ item.ticker }}</td>
            <td class="num" :class="item.row.rs_6m === null ? '' : item.row.rs_6m > 0 ? 'num-pos' : 'num-neg'">
              {{ rsText(item) }}</td>
            <td>{{ marginText(item) }}</td>
            <td :title="item.row.regulatory_note ?? ''">{{ item.row.regulatory_flag ? "есть" : "—" }}</td>
            <td>
              <span class="traffic-badge" :class="`traffic-${item.signal.color}`">
                {{ colorLabel(item.signal.color) }}</span>
              <span v-if="item.signal.provisional" class="data-empty"> предварительно</span>
            </td>
            <td class="wrap traffic-reasons">{{ item.signal.reasons.join("; ") }}</td>
            <td>
              <button v-if="item.row.event_id" type="button" class="btn btn-secondary btn-sm"
                @click="armDismiss(item.sector)">
                {{ armedSector === item.sector ? "Точно снять?" : "Снять событие" }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <SectorActionDrawer :mode="drawerMode" :m-error="mError" :m-busy="mBusy" :e-error="eError" :e-busy="eBusy"
      v-model:m-sector="mSector" v-model:m-trend="mTrend" v-model:m-streak="mStreak"
      v-model:e-sector="eSector" v-model:e-note="eNote"
      @close="drawerMode = null" @submit-margin="submitMargin" @submit-event="submitEvent" />
  </section>
</template>
