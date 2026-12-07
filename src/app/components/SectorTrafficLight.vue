<script setup lang="ts">
import { formatDecimal } from "@shared/format";
import { SECTOR_WATCHLIST } from "@shared/sector-rules";
import type { SectorSnapshot } from "@shared/types";
import { useSectorTrafficLight } from "./useSectorTrafficLight";

const {
  week, sectors, loading, error, counts,
  mSector, mTrend, mStreak, mError, mBusy, saveMargin,
  eSector, eNote, eError, eBusy, createEvent,
  armedSector, armDismiss,
  copyState, copyForAdvisor,
} = useSectorTrafficLight();

const SECTOR_NAMES: Record<string, string> = {
  energy: "Электроэнергетика",
  it: "ИТ",
  oilgas: "Нефть и газ",
  metals: "Металлургия",
  consumer: "Потребительский сектор",
  finance: "Финансы",
};

const sectorName = (key: string): string => SECTOR_NAMES[key] ?? key;

const rsText = (item: SectorSnapshot): string =>
  item.row.rs_6m === null
    ? "—"
    : (item.row.rs_6m > 0 ? "+" : "") + formatDecimal(item.row.rs_6m) + " %";

const marginText = (item: SectorSnapshot): string => {
  const streak = item.row.margin_streak ?? 0;
  if (!item.row.margin_trend) return "—";
  return streak > 0 ? `${item.row.margin_trend} ×${streak}` : item.row.margin_trend;
};
</script>

<template>
  <section class="result book-block">
    <h3 class="deposit-title">Светофор секторов</h3>
    <p class="field-hint">
      неделя {{ week || "—" }} · red {{ counts.red }} · yellow {{ counts.yellow }} ·
      green {{ counts.green }} · предварительных {{ counts.provisional }}
    </p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-else-if="loading" class="field-hint">загрузка…</p>
  <div v-else class="table-scroll">
    <table class="fx-table book-table">
      <thead>
        <tr>
          <th>Сектор</th><th>Тикер</th><th>RS 6м</th><th>Маржа</th><th>Флаг</th>
          <th>Цвет</th><th>Причина</th><th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in sectors" :key="item.sector">
          <td>{{ sectorName(item.sector) }}
            <span class="book-toggle">{{ item.inPortfolio ? "портфель" : "кандидат" }}</span></td>
          <td>{{ item.ticker }}</td>
          <td>{{ rsText(item) }}</td>
          <td>{{ marginText(item) }}</td>
          <td :title="item.row.regulatory_note ?? ''">{{ item.row.regulatory_flag ? "есть" : "—" }}</td>
          <td>
            <span class="traffic-badge" :class="`traffic-${item.signal.color}`">
              {{ item.signal.color }}</span>
            <span v-if="item.signal.provisional" class="book-toggle"> предварительно</span>
          </td>
          <td class="traffic-reasons">{{ item.signal.reasons.join("; ") }}</td>
          <td>
            <button v-if="item.row.event_id" type="button" class="btn btn-secondary book-del"
              @click="armDismiss(item.sector)">
              {{ armedSector === item.sector ? "Точно снять?" : "Снять событие" }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    </div>

    <button v-if="sectors.length" type="button" class="btn btn-secondary" @click="copyForAdvisor">
      {{ copyState === "ok" ? "Скопировано ✓"
        : copyState === "fail" ? "Не удалось скопировать"
        : "Скопировать для советника" }}
    </button>

    <div class="form-row">
      <div class="form-group col-md-4">
        <label for="sector-margin-sector">Маржа: сектор</label>
        <select id="sector-margin-sector" class="form-control form-select" v-model="mSector">
          <option v-for="s in SECTOR_WATCHLIST" :key="s.key" :value="s.key">{{ sectorName(s.key) }}</option>
        </select>
      </div>
      <div class="form-group col-md-2">
        <label for="sector-margin-trend">Тренд</label>
        <select id="sector-margin-trend" class="form-control form-select" v-model="mTrend">
          <option value="down">падает</option>
          <option value="flat">ровно</option>
          <option value="up">растёт</option>
        </select>
      </div>
      <div class="form-group col-md-2">
        <label for="sector-margin-streak">Кварталов подряд</label>
        <input id="sector-margin-streak" type="number" min="0" class="form-control" v-model="mStreak">
      </div>
      <div class="form-group col-md-4">
        <button type="button" class="btn btn-primary" :disabled="mBusy" @click="saveMargin">Сохранить маржу</button>
      </div>
    </div>
    <p class="field-hint">Поставьте 2, если падение маржи второе подряд — от этого зависит цвет.</p>
    <p v-if="mError" class="form-error" role="alert">{{ mError }}</p>

    <div class="form-row">
      <div class="form-group col-md-3">
        <label for="sector-event-sector">Событие: сектор</label>
        <select id="sector-event-sector" class="form-control form-select" v-model="eSector">
          <option v-for="s in SECTOR_WATCHLIST" :key="s.key" :value="s.key">{{ sectorName(s.key) }}</option>
        </select>
      </div>
      <div class="form-group col-md-6">
        <label for="sector-event-note">Заметка</label>
        <input id="sector-event-note" type="text" class="form-control" v-model="eNote">
      </div>
      <div class="form-group col-md-3">
        <button type="button" class="btn btn-primary" :disabled="eBusy" @click="createEvent">Добавить событие</button>
      </div>
    </div>
    <p v-if="eError" class="form-error" role="alert">{{ eError }}</p>
  </section>
</template>
