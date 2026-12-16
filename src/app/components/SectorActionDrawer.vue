<script setup lang="ts">
import { computed } from "vue";
import { SECTOR_LABELS_RU, SECTOR_WATCHLIST } from "@shared/sector-rules";
import { sectorEventWatchNext, sectorMarginWatchNext } from "@shared/sector-interpretation";
import AppDrawer from "./ui/AppDrawer.vue";

defineProps<{
  mode: "margin" | "event" | null;
  mError: string;
  mBusy: boolean;
  eError: string;
  eBusy: boolean;
}>();

const emit = defineEmits<{
  close: [];
  submitMargin: [];
  submitEvent: [];
}>();

const mSector = defineModel<string>("mSector", { required: true });
const mTrend = defineModel<string>("mTrend", { required: true });
const mStreak = defineModel<string>("mStreak", { required: true });
const eSector = defineModel<string>("eSector", { required: true });
const eNote = defineModel<string>("eNote", { required: true });

const sectorName = (key: string): string => SECTOR_LABELS_RU[key as keyof typeof SECTOR_LABELS_RU] ?? key;

const marginWatchNext = computed((): string =>
  sectorMarginWatchNext(mTrend.value, Number.parseInt(mStreak.value, 10)));
</script>

<template>
  <AppDrawer :open="mode !== null" :title="mode === 'margin' ? 'Обновить маржу сектора' : 'Новое событие по сектору'"
    @close="emit('close')">
    <form v-if="mode === 'margin'" id="sector-margin-form" @submit.prevent="emit('submitMargin')">
      <div class="form-group">
        <label for="sector-margin-sector">Сектор</label>
        <select id="sector-margin-sector" class="form-control form-select" v-model="mSector">
          <option v-for="s in SECTOR_WATCHLIST" :key="s.key" :value="s.key">{{ sectorName(s.key) }}</option>
        </select>
      </div>
      <div class="form-group">
        <label for="sector-margin-trend">Тренд</label>
        <select id="sector-margin-trend" class="form-control form-select" v-model="mTrend">
          <option value="down">падает</option>
          <option value="flat">ровно</option>
          <option value="up">растёт</option>
        </select>
      </div>
      <div class="form-group">
        <label for="sector-margin-streak">Кварталов подряд</label>
        <input id="sector-margin-streak" type="number" min="0" class="form-control" v-model="mStreak">
        <p class="field-hint">Поставьте 2, если падение маржи второе подряд — от этого зависит цвет.</p>
      </div>
      <p class="field-hint">Что смотреть дальше: {{ marginWatchNext }}</p>
      <p v-if="mError" class="form-error" role="alert">{{ mError }}</p>
    </form>

    <form v-else-if="mode === 'event'" id="sector-event-form" @submit.prevent="emit('submitEvent')">
      <div class="form-group">
        <label for="sector-event-sector">Сектор</label>
        <select id="sector-event-sector" class="form-control form-select" v-model="eSector">
          <option v-for="s in SECTOR_WATCHLIST" :key="s.key" :value="s.key">{{ sectorName(s.key) }}</option>
        </select>
      </div>
      <div class="form-group">
        <label for="sector-event-note">Заметка</label>
        <input id="sector-event-note" type="text" class="form-control" v-model="eNote">
      </div>
      <p class="field-hint">Что смотреть дальше: {{ sectorEventWatchNext(false) }}</p>
      <p v-if="eError" class="form-error" role="alert">{{ eError }}</p>
    </form>

    <template #footer>
      <button type="button" class="btn btn-secondary" @click="emit('close')">Отмена</button>
      <button v-if="mode === 'margin'" type="submit" class="btn btn-primary" form="sector-margin-form"
        :disabled="mBusy">Сохранить маржу</button>
      <button v-else-if="mode === 'event'" type="submit" class="btn btn-primary" form="sector-event-form"
        :disabled="eBusy">Добавить событие</button>
    </template>
  </AppDrawer>
</template>
