<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { CALENDAR_UI_TEXT, formatEventDate } from "./useEventCalendar";
import { moscowTodayIso } from "@shared/calendar-core";

const props = defineProps<{
  open: boolean;
  overrideEventId: string | null;
  sectors: ReadonlyArray<{ key: string; label: string }>;
  /** Ручное событие: { event_date, event_type, title, … } → null при успехе, иначе текст ошибки. */
  saveHandler: (payload: Record<string, unknown>) => Promise<string | null>;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();

const EVENT_TYPES = [
  { key: "earnings", label: "Отчётность эмитента" },
  { key: "agm", label: "ГОСА" },
  { key: "cbr_survey", label: "Макро-опрос ЦБ (консенсус)" },
  { key: "rosstat_cpi", label: "Инфляция Росстата" },
  { key: "dividend_board", label: "Совет директоров (рекомендация)" },
  { key: "tax_deadline", label: "Налоговый дедлайн" },
  { key: "legislation", label: "Закон" },
  { key: "bond_offer", label: "Оферта облигации" },
  { key: "bond_maturity", label: "Погашение облигации" },
] as const;

const IMPORTANCES = [
  { key: "high", label: "Высокая" },
  { key: "med", label: "Средняя" },
  { key: "low", label: "Низкая" },
] as const;

const STATUSES = [
  { key: "planned", label: "Запланировано" },
  { key: "done", label: "Состоялось" },
  { key: "moved", label: "Перенесено" },
  { key: "cancelled", label: "Отменено" },
] as const;

const eventType = ref<string>("earnings");
const eventDate = ref<string>(moscowTodayIso());
const timeMsk = ref("");
const importance = ref<string>("med");
const status = ref<string>("planned");
const movedFrom = ref("");
const unconfirmed = ref(false);
const title = ref("");
const details = ref("");
const tickers = ref("");
const sector = ref("");
const sourceUrl = ref("");
const forecast = ref("");
const actual = ref("");
const busy = ref(false);
const formError = ref<string | null>(null);

watch(() => props.open, (open) => {
  if (open) {
    formError.value = null;
    if (props.overrideEventId !== null) {
      title.value = `Перенос/уточнение: ${props.overrideEventId}`;
      status.value = "moved";
      eventDate.value = moscowTodayIso();
      movedFrom.value = "";
    } else {
      title.value = "";
    }
  }
});

const previewDate = computed(() => formatEventDate(eventDate.value));

async function onSave(): Promise<void> {
  if (title.value.trim() === "") {
    formError.value = "Укажите заголовок события";
    return;
  }
  if (status.value === "moved" && movedFrom.value === "") {
    formError.value = "Для переноса укажите исходную дату";
    return;
  }
  busy.value = true;
  formError.value = null;
  const payload: Record<string, unknown> = {
    event_date: eventDate.value,
    event_type: eventType.value,
    importance: importance.value,
    status: status.value,
    title: title.value.trim(),
    details: details.value.trim() === "" ? null : details.value.trim(),
    tickers: tickers.value.trim() === "" ? null : tickers.value.trim(),
    sectors: sector.value === "" ? null : sector.value,
    source_url: sourceUrl.value.trim() === "" ? null : sourceUrl.value.trim(),
    forecast: forecast.value.trim() === "" ? null : forecast.value.trim(),
    actual: actual.value.trim() === "" ? null : actual.value.trim(),
    unconfirmed: unconfirmed.value,
    moved_from_date: movedFrom.value === "" ? null : movedFrom.value,
  };
  if (props.overrideEventId !== null) payload.overrideEventId = props.overrideEventId;
  if (timeMsk.value !== "") payload.time_msk = timeMsk.value;
  const error = await props.saveHandler(payload);
  busy.value = false;
  if (error === null) {
    emit("saved");
    return;
  }
  formError.value = error;
}
</script>

<template>
  <div v-if="open" class="cal-drawer-backdrop" @click.self="emit('close')">
    <div class="cal-drawer" role="dialog" aria-modal="true" :aria-label="CALENDAR_UI_TEXT.ADD_EVENT">
      <div class="cal-drawer-head">
        <strong>{{ overrideEventId === null ? "Новое событие" : `Оверрайд ${overrideEventId}` }}</strong>
        <button type="button" class="cal-drawer-close" aria-label="Закрыть" @click="emit('close')">✕</button>
      </div>
      <form class="cal-drawer-body" @submit.prevent="onSave">
        <label>Тип
          <select v-model="eventType" class="form-control">
            <option v-for="t in EVENT_TYPES" :key="t.key" :value="t.key">{{ t.label }}</option>
          </select>
        </label>
        <label>Дата ({{ previewDate }})
          <input v-model="eventDate" class="form-control" type="date" required>
        </label>
        <label>Время МСК
          <input v-model="timeMsk" class="form-control" type="time">
        </label>
        <label>Важность
          <select v-model="importance" class="form-control">
            <option v-for="i in IMPORTANCES" :key="i.key" :value="i.key">{{ i.label }}</option>
          </select>
        </label>
        <label>Статус
          <select v-model="status" class="form-control">
            <option v-for="s in STATUSES" :key="s.key" :value="s.key">{{ s.label }}</option>
          </select>
        </label>
        <label v-if="status === 'moved'">Исходная дата (перенос с)
          <input v-model="movedFrom" class="form-control" type="date" required>
        </label>
        <label class="cal-check">
          <input v-model="unconfirmed" type="checkbox"> Не подтверждено
        </label>
        <label>Заголовок
          <input v-model="title" class="form-control" type="text" maxlength="200" required>
        </label>
        <label>Тикеры (через запятую)
          <input v-model="tickers" class="form-control" type="text" placeholder="SBER, SU26238RMFS4">
        </label>
        <label>Сектор
          <select v-model="sector" class="form-control">
            <option value="">—</option>
            <option v-for="s in sectors" :key="s.key" :value="s.key">{{ s.label }}</option>
          </select>
        </label>
        <label>Ссылка на источник (http(s))
          <input v-model="sourceUrl" class="form-control" type="url" placeholder="https://">
        </label>
        <label>Прогноз
          <input v-model="forecast" class="form-control" type="text" maxlength="80">
        </label>
        <label>Факт
          <input v-model="actual" class="form-control" type="text" maxlength="80">
        </label>
        <label>Детали
          <textarea v-model="details" class="form-control" rows="2" maxlength="500"></textarea>
        </label>
        <p v-if="formError !== null" class="cal-drawer-error" role="alert">{{ formError }}</p>
        <div class="cal-drawer-actions">
          <button type="button" class="btn btn-secondary btn-sm" @click="emit('close')">Отмена</button>
          <button type="submit" class="btn btn-primary btn-sm" :disabled="busy">
            {{ busy ? "Сохранение…" : "Сохранить" }}</button>
        </div>
      </form>
    </div>
  </div>
</template>
