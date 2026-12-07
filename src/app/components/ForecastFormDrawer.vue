<script setup lang="ts">
import AppDrawer from "./ui/AppDrawer.vue";
import { FORECAST_GROUPS, forecastLabel } from "./forecast-labels";

defineProps<{
  mode: "forecast" | "observation" | null;
  formError: string;
  formBusy: boolean;
  obsError: string;
  obsBusy: boolean;
  obsConflict: boolean;
  isRetrospective: boolean;
}>();

const emit = defineEmits<{
  close: [];
  submitForecast: [];
  submitObservation: [replace: boolean];
}>();

const fMetric = defineModel<string>("fMetric", { required: true });
const fTarget = defineModel<string>("fTarget", { required: true });
const fValue = defineModel<string>("fValue", { required: true });
const fDirection = defineModel<string>("fDirection", { required: true });
const fProbability = defineModel<string>("fProbability", { required: true });
const fSource = defineModel<string>("fSource", { required: true });
const fAuthor = defineModel<string>("fAuthor", { required: true });
const fNotes = defineModel<string>("fNotes", { required: true });
const oMetric = defineModel<string>("oMetric", { required: true });
const oDate = defineModel<string>("oDate", { required: true });
const oValue = defineModel<string>("oValue", { required: true });
const oSource = defineModel<string>("oSource", { required: true });
</script>

<template>
  <AppDrawer :open="mode !== null" :title="mode === 'forecast' ? 'Новый прогноз' : 'Внести факт'"
    @close="emit('close')">
    <form v-if="mode === 'forecast'" id="book-forecast-form" @submit.prevent="emit('submitForecast')">
      <div class="form-group">
        <label for="book-metric">Метрика</label>
        <select id="book-metric" class="form-control form-select" v-model="fMetric">
          <optgroup v-for="group in FORECAST_GROUPS" :key="group.title" :label="group.title">
            <option v-for="id in group.ids" :key="id" :value="id">{{ forecastLabel(id) }}</option>
          </optgroup>
        </select>
      </div>
      <div class="form-group">
        <label for="book-target">Дата цели</label>
        <input id="book-target" type="date" class="form-control" v-model="fTarget">
        <small v-if="isRetrospective" class="field-hint">прогноз ретроспективный — он не проверяет предсказание</small>
      </div>
      <div class="form-group">
        <label for="book-value">Прогноз</label>
        <input id="book-value" type="text" class="form-control" inputmode="decimal" v-model="fValue">
      </div>
      <div class="form-group">
        <label for="book-direction">Направление</label>
        <select id="book-direction" class="form-control form-select" v-model="fDirection">
          <option value="">—</option>
          <option value="up">рост</option>
          <option value="down">падение</option>
          <option value="flat">без изменений</option>
        </select>
      </div>
      <div class="form-group">
        <label for="book-prob">Вероятность (0…1)</label>
        <input id="book-prob" type="text" class="form-control" inputmode="decimal" v-model="fProbability">
      </div>
      <div class="form-group">
        <label for="book-source">Источник</label>
        <select id="book-source" class="form-control form-select" v-model="fSource">
          <option value="manual">manual</option>
          <option value="advisor">advisor</option>
          <option value="consensus">consensus</option>
          <option value="polymarket">polymarket</option>
          <option value="metaculus">metaculus</option>
        </select>
      </div>
      <div class="form-group">
        <label for="book-author">Автор</label>
        <input id="book-author" type="text" class="form-control" v-model="fAuthor">
      </div>
      <div class="form-group">
        <label for="book-notes">Заметка {{ fMetric === "event" ? "(обязательно)" : "" }}</label>
        <input id="book-notes" type="text" class="form-control" v-model="fNotes">
      </div>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
    </form>

    <form v-else-if="mode === 'observation'" id="book-observation-form" @submit.prevent="emit('submitObservation', false)">
      <div class="form-group">
        <label for="book-obs-metric">Метрика</label>
        <select id="book-obs-metric" class="form-control form-select" v-model="oMetric">
          <optgroup v-for="group in FORECAST_GROUPS" :key="group.title" :label="group.title">
            <option v-for="id in group.ids" :key="id" :value="id">{{ forecastLabel(id) }}</option>
          </optgroup>
        </select>
      </div>
      <div class="form-group">
        <label for="book-obs-date">Дата факта</label>
        <input id="book-obs-date" type="date" class="form-control" v-model="oDate">
      </div>
      <div class="form-group">
        <label for="book-obs-value">Значение</label>
        <input id="book-obs-value" type="text" class="form-control" inputmode="decimal" v-model="oValue">
      </div>
      <div class="form-group">
        <label for="book-obs-source">Источник</label>
        <select id="book-obs-source" class="form-control form-select" v-model="oSource">
          <option value="manual">manual</option>
          <option value="cbr">cbr</option>
          <option value="moex">moex</option>
        </select>
      </div>
      <p v-if="obsError" class="form-error" role="alert">{{ obsError }}</p>
    </form>

    <template #footer>
      <button type="button" class="btn btn-secondary" @click="emit('close')">Отмена</button>
      <template v-if="mode === 'forecast'">
        <button type="submit" class="btn btn-primary" form="book-forecast-form" :disabled="formBusy">
          Сохранить прогноз</button>
      </template>
      <template v-else-if="mode === 'observation'">
        <button v-if="obsConflict" type="button" class="btn btn-secondary" :disabled="obsBusy"
          @click="emit('submitObservation', true)">Перезаписать</button>
        <button type="submit" class="btn btn-primary" form="book-observation-form" :disabled="obsBusy">
          Сохранить факт</button>
      </template>
    </template>
  </AppDrawer>
</template>
