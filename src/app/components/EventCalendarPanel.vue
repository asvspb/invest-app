<script setup lang="ts">
import { onMounted, ref } from "vue";
import type { CalendarEvent } from "@shared/calendar-types";
import {
  CALENDAR_CATEGORIES, CALENDAR_SECTOR_OPTIONS, CALENDAR_UI_TEXT, CALENDAR_WINDOW_OPTIONS,
  formatEventDate, eventTypeLabel, eventImportanceClass, useEventCalendar,
} from "./useEventCalendar";
import CalendarManualDrawer from "./CalendarManualDrawer.vue";

const calendar = useEventCalendar();
const drawerOpen = ref(false);
const drawerOverrideId = ref<string | null>(null);

function openDrawer(): void {
  drawerOverrideId.value = null;
  drawerOpen.value = true;
}

/** «Перенести/уточнить» авто-событие: дровер в режиме оверрайда. */
function openOverride(event: CalendarEvent): void {
  drawerOverrideId.value = event.id;
  drawerOpen.value = true;
}

async function onDelete(event: CalendarEvent): Promise<void> {
  if (event.manualId !== null && event.manualId !== undefined) {
    await calendar.removeManualEvent(event.manualId);
  }
}

onMounted(() => { void calendar.load(); });
</script>

<template>
  <section class="data-section cal-panel" aria-label="Календарь событий">
    <div class="data-section-head">
      <h3>{{ CALENDAR_UI_TEXT.TITLE }}</h3>
      <span class="data-section-sub">
        <template v-if="calendar.data.value !== null">{{ calendar.data.value.todayMsk }}</template>
        <template v-if="calendar.refreshing.value || calendar.data.value?.revalidating"> · {{ CALENDAR_UI_TEXT.REFRESHING }}</template>
        <template v-if="calendar.data.value?.stale"> · stale-кеш</template>
        <template v-if="calendar.syncNote.value"> · {{ calendar.syncNote.value }}</template>
      </span>
      <div class="cal-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="calendar.syncing.value"
          @click="calendar.syncSources()">{{ CALENDAR_UI_TEXT.SYNC }}</button>
        <button type="button" class="btn btn-primary btn-sm" @click="openDrawer">
          {{ CALENDAR_UI_TEXT.ADD_EVENT }}</button>
      </div>
    </div>
    <div class="cal-filters">
      <div class="cal-chips" role="group" :aria-label="'Горизонт'">
        <button v-for="option in CALENDAR_WINDOW_OPTIONS" :key="option.days" type="button"
          class="cal-chip" :class="{ active: calendar.windowDays.value === option.days }"
          @click="calendar.windowDays.value = option.days">{{ option.label }}</button>
      </div>
      <div class="cal-chips" role="group" :aria-label="'Категории'">
        <button v-for="option in CALENDAR_CATEGORIES" :key="option.key" type="button"
          class="cal-chip" :class="{ active: calendar.category.value === option.key }"
          @click="calendar.category.value = option.key">{{ option.label }}</button>
      </div>
      <label class="cal-portfolio-toggle">
        <input v-model="calendar.onlyPortfolio.value" type="checkbox"> {{ CALENDAR_UI_TEXT.ONLY_PORTFOLIO }}
      </label>
      <input v-model="calendar.tickerQuery.value" class="form-control cal-ticker-search" type="search"
        placeholder="Тикер, напр. SBER" aria-label="Поиск по тикеру">
    </div>
    <p v-if="calendar.onlyPortfolio.value && calendar.data.value?.portfolioLocked" class="data-section-sub">
      {{ CALENDAR_UI_TEXT.PORTFOLIO_LOCKED }}
    </p>

    <p v-if="calendar.error.value" class="data-empty">{{ calendar.error.value }}</p>
    <div v-else-if="calendar.loading.value && calendar.data.value === null" class="cal-empty">Загрузка…</div>
    <ul v-else-if="calendar.visibleEvents.value.length > 0" class="cal-list">
      <li v-for="event in calendar.visibleEvents.value" :key="event.id" class="cal-item">
        <span class="cal-dot" :class="eventImportanceClass(event)" :title="event.importance"></span>
        <span class="cal-date">
          {{ formatEventDate(event.date) }}<template v-if="event.timeMsk"> · {{ event.timeMsk }} {{ CALENDAR_UI_TEXT.MSK }}</template>
          <span class="cal-badge" :class="{ 'cal-badge-today': event.daysUntil === 0 }">
            {{ event.daysUntil === 0 ? CALENDAR_UI_TEXT.TODAY_BADGE : CALENDAR_UI_TEXT.DAYS_UNTIL(event.daysUntil ?? 0) }}
          </span>
        </span>
        <span class="cal-body">
          <span class="cal-title">
            <em class="cal-type">{{ eventTypeLabel(event) }}</em> {{ event.title }}
          </span>
          <span v-if="event.tickers.length > 0 || event.sectors.length > 0" class="cal-bind">
            <span v-for="t in event.tickers" :key="t" class="cal-tag mono">{{ t }}</span>
            <span v-for="s in event.sectors" :key="s" class="cal-tag">{{ s }}</span>
          </span>
          <span v-if="event.portfolioMatch" class="cal-badge cal-badge-portfolio">{{ CALENDAR_UI_TEXT.IN_PORTFOLIO }}</span>
          <span v-if="event.status === 'moved'" class="cal-badge cal-badge-warn">{{ CALENDAR_UI_TEXT.MOVED(event.movedFromDate ?? "") }}</span>
          <span v-else-if="event.status === 'cancelled'" class="cal-badge cal-badge-warn">{{ CALENDAR_UI_TEXT.CANCELLED }}</span>
          <span v-else-if="event.status === 'done'" class="cal-badge">{{ CALENDAR_UI_TEXT.DONE }}</span>
          <span v-if="event.unconfirmed" class="cal-badge cal-badge-warn">{{ CALENDAR_UI_TEXT.UNCONFIRMED }}</span>
          <span v-if="event.forecast" class="cal-meta">прогноз: {{ event.forecast }}</span>
          <span v-if="event.actual" class="cal-meta">факт: {{ event.actual }}</span>
          <span v-if="event.details" class="cal-meta">{{ event.details }}</span>
        </span>
        <span class="cal-links">
          <a v-if="event.sourceUrl" :href="event.sourceUrl" target="_blank" rel="noopener noreferrer">{{ event.sourceName }}</a>
          <button v-if="event.manualId" type="button" class="btn btn-secondary btn-sm"
            @click="onDelete(event)">{{ CALENDAR_UI_TEXT.DELETE }}</button>
          <button v-else type="button" class="btn btn-secondary btn-sm" @click="openOverride(event)">
            {{ CALENDAR_UI_TEXT.EDIT }}</button>
        </span>
      </li>
    </ul>
    <p v-else class="data-empty">{{ CALENDAR_UI_TEXT.EMPTY }}</p>

    <CalendarManualDrawer :open="drawerOpen" :override-event-id="drawerOverrideId"
      :sectors="CALENDAR_SECTOR_OPTIONS" :save-handler="calendar.saveManualEvent"
      @close="drawerOpen = false" @saved="drawerOpen = false" />
  </section>
</template>
