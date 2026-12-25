<script setup lang="ts">
import { computed, ref } from "vue";
import { formatDecimal } from "@shared/format";
import { summarizeScoresBySource, type SourceScoreSummary } from "@shared/forecast-calibration";
import { useForecastBook } from "./useForecastBook";
import { DIRECTION_LABELS, forecastLabel, sourceLabel } from "./forecast-labels";
import ForecastFormDrawer from "./ForecastFormDrawer.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { showToast } from "../../ui/toast";

const {
  forecasts, scored, openOnly, listLoading, listError, scoreLoading, scoreError,
  fMetric, fTarget, fValue, fDirection, fProbability, fSource, fAuthor, fNotes,
  formError, formBusy,
  oMetric, oDate, oValue, oSource, obsError, obsBusy, obsConflict,
  deleteArmedId, isRetrospective, snapshotBusy,
  loadForecasts, refreshAll, createForecast, armDelete, createObservation,
  captureMarketImplied,
} = useForecastBook();

const drawerMode = ref<"forecast" | "observation" | null>(null);
const activeTab = ref<"forecasts" | "scoring">("forecasts");
const filterQuery = ref("");

const signed = (value: number | null): string =>
  value === null ? "—" : (value > 0 ? "+" : "") + formatDecimal(value);

const directionText = (value: string | null): string => (value ? DIRECTION_LABELS[value] ?? value : "—");

const filteredForecasts = computed(() => {
  const q = filterQuery.value.toLowerCase();
  if (!q) return forecasts.value;
  return forecasts.value.filter((f) =>
    [forecastLabel(f.metric), f.metric, f.source, f.author ?? "", f.notes ?? ""]
      .some((field) => field.toLowerCase().includes(q)),
  );
});

const evaluated = computed(() => scored.value.filter((row) => row.score.actualValue !== null));
const withDirection = computed(() => evaluated.value.filter((row) => row.score.directionHit !== null));
const directionShare = computed(() => {
  if (withDirection.value.length === 0) return null;
  const hits = withDirection.value.filter((row) => row.score.directionHit === true).length;
  return (hits / withDirection.value.length) * 100;
});
const withBrier = computed(() => scored.value.filter((row) => row.score.brier !== null));
const avgBrier = computed(() => {
  if (withBrier.value.length === 0) return null;
  const sum = withBrier.value.reduce((acc, row) => acc + (row.score.brier ?? 0), 0);
  return sum / withBrier.value.length;
});

const sourceSummaries = computed<SourceScoreSummary[]>(() => summarizeScoresBySource(scored.value));

async function captureImplied(): Promise<void> {
  const result = await captureMarketImplied();
  showToast(result.message, result.ok ? (result.created ? "success" : "info") : "error");
}

async function submitForecast(): Promise<void> {
  await createForecast();
  if (!formError.value) {
    drawerMode.value = null;
    showToast("Прогноз сохранён", "success");
  }
}

async function submitObservation(replace: boolean): Promise<void> {
  await createObservation(replace);
  if (!obsError.value && !obsConflict.value) {
    drawerMode.value = null;
    showToast("Факт внесён", "success");
  }
}
</script>

<template>
  <div class="data-workspace">
    <div class="data-header">
      <div>
        <h2 class="data-title">Книга прогнозов</h2>
        <p class="data-meta">открытых и архивных записей: {{ forecasts.length }} · оценено: {{ evaluated.length }}</p>
      </div>
      <div class="data-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="snapshotBusy"
          @click="captureImplied">{{ snapshotBusy ? "Фиксация…" : "Зафиксировать ОФЗ 1Y" }}</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="refreshAll">Обновить</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="drawerMode = 'observation'">+ Внести факт</button>
        <button type="button" class="btn btn-primary btn-sm" @click="drawerMode = 'forecast'">+ Новый прогноз</button>
      </div>
    </div>

    <div class="data-kpi-grid">
      <div class="data-kpi-card">
        <span class="data-kpi-label">Всего прогнозов</span>
        <span class="data-kpi-value">{{ forecasts.length }}</span>
        <span class="data-kpi-sub">{{ openOnly ? "только открытые" : "все записи" }}</span>
      </div>
      <div class="data-kpi-card">
        <span class="data-kpi-label">Оценено</span>
        <span class="data-kpi-value">{{ evaluated.length }}</span>
        <span class="data-kpi-sub">из {{ scored.length }} в скоринге</span>
      </div>
      <div class="data-kpi-card">
        <span class="data-kpi-label">Точность направления</span>
        <span class="data-kpi-value">{{ directionShare === null ? "—" : formatDecimal(directionShare) + " %" }}</span>
        <span class="data-kpi-sub">с направлением: {{ withDirection.length }}</span>
      </div>
      <div class="data-kpi-card">
        <span class="data-kpi-label">Средний Brier</span>
        <span class="data-kpi-value">{{ avgBrier === null ? "—" : formatDecimal(avgBrier) }}</span>
        <span class="data-kpi-sub">0 — идеал, 0,25 — монетка</span>
      </div>
    </div>

    <div class="data-tabs" role="tablist" aria-label="Разделы книги прогнозов">
      <button type="button" role="tab" class="data-tab" :aria-selected="activeTab === 'forecasts'"
        :class="{ 'data-tab-active': activeTab === 'forecasts' }" @click="activeTab = 'forecasts'">Прогнозы</button>
      <button type="button" role="tab" class="data-tab" :aria-selected="activeTab === 'scoring'"
        :class="{ 'data-tab-active': activeTab === 'scoring' }" @click="activeTab = 'scoring'">Скоринг</button>
    </div>

    <section v-if="activeTab === 'forecasts'" class="data-section">
      <div class="data-section-head">
        <div class="data-actions">
          <h3>Прогнозы</h3>
          <div class="form-check">
            <input id="book-open-only" type="checkbox" class="form-check-input" v-model="openOnly" @change="loadForecasts">
            <label class="form-check-label" for="book-open-only">Только открытые</label>
          </div>
        </div>
        <input type="search" class="form-control data-search" v-model.trim="filterQuery"
          placeholder="Поиск по метрике, источнику, автору…" aria-label="Фильтр прогнозов">
      </div>
      <p v-if="listError" class="form-error" role="alert">{{ listError }}</p>
      <!-- Скелетон только при первом заходе: при переключении «Только открытые»
           старая таблица остаётся на месте, без мигания. -->
      <SkeletonBlock v-else-if="listLoading && forecasts.length === 0" variant="table" :rows="4" />
      <p v-else-if="filteredForecasts.length === 0 && filterQuery" class="data-empty">
        Ничего не найдено по «{{ filterQuery }}».
        <button type="button" class="btn btn-secondary btn-sm" @click="filterQuery = ''">Сбросить фильтр</button>
      </p>
      <div v-else-if="filteredForecasts.length === 0" class="empty-state">
        <span class="empty-state-title">Прогнозов пока нет</span>
        Добавьте первый прогноз — книга будет считать точность направления и Brier.
        <div>
          <button type="button" class="btn btn-primary btn-sm" @click="drawerMode = 'forecast'">
            + Новый прогноз</button>
        </div>
      </div>
      <div v-else class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Цель</th><th>Метрика</th><th class="num">Прогноз</th><th>Напр. / вер.</th>
              <th>Источник</th><th>Сделано</th><th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="f in filteredForecasts" :key="f.id">
              <td>{{ f.target_date }}</td>
              <td class="wrap" :title="f.notes ?? ''">{{ forecastLabel(f.metric) }}</td>
              <td class="num">{{ formatDecimal(f.predicted_value) }}</td>
              <td>{{ directionText(f.direction) }}<span v-if="f.probability !== null"> / {{ formatDecimal(f.probability) }}</span></td>
              <td>{{ sourceLabel(f.source) }}{{ f.author ? ` · ${f.author}` : "" }}</td>
              <td>{{ f.made_at.slice(0, 10) }}</td>
              <td><button type="button" class="btn btn-secondary btn-sm" @click="armDelete(f.id)">
                {{ deleteArmedId === f.id ? "Точно удалить?" : "Удалить" }}</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-else class="data-section">
      <div class="data-section-head"><h3>Скоринг</h3></div>
      <p v-if="scoreError" class="form-error" role="alert">{{ scoreError }}</p>
      <SkeletonBlock v-else-if="scoreLoading && scored.length === 0" variant="table" :rows="4" />
      <div v-else-if="scored.length === 0" class="empty-state">
        <span class="empty-state-title">Оценок пока нет</span>
        Скоринг появится после внесения фактов по прогнозам.
      </div>
      <template v-else>
        <div class="fc-source-summary">
        <h4 class="fc-source-summary-title">Точность по источникам</h4>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th class="fc-col-left">Источник</th><th>Всего</th><th>Оценено</th>
                <th class="num">MAE</th><th class="num">Смещение</th><th class="num">Напр.</th><th class="num">Brier</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in sourceSummaries" :key="row.source">
                <td class="fc-col-left wrap">{{ sourceLabel(row.source) }}</td>
                <td class="num">{{ row.totalCount }}</td>
                <td class="num">{{ row.evaluatedCount }}</td>
                <td class="num">{{ row.mae === null ? "—" : formatDecimal(row.mae) }}</td>
                <td class="num">{{ row.meanBias === null ? "—" : signed(row.meanBias) }}</td>
                <td class="num">{{ row.directionHitPct === null ? "—" : formatDecimal(row.directionHitPct) + " %" }}</td>
                <td class="num">{{ row.avgBrier === null ? "—" : formatDecimal(row.avgBrier) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
        <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Метрика</th><th>Цель</th><th class="num">Прогноз</th><th class="num">Факт</th>
              <th class="num">abs</th><th class="num">%</th><th>Напр.</th><th class="num">Brier</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in scored" :key="row.forecast.id">
              <td>{{ forecastLabel(row.forecast.metric) }}</td>
              <td>{{ row.forecast.target_date }}</td>
              <td class="num">{{ formatDecimal(row.forecast.predicted_value) }}</td>
              <td class="num">{{ row.score.actualValue === null ? "ждёт факта" : formatDecimal(row.score.actualValue) }}</td>
              <td class="num">{{ signed(row.score.absError) }}</td>
              <td class="num">{{ row.score.pctError === null ? "—" : signed(row.score.pctError) + " %" }}</td>
              <td>
                <span v-if="row.score.directionHit === true" class="num-pos">✓</span>
                <span v-else-if="row.score.directionHit === false" class="num-neg">✗</span>
                <span v-else>—</span>
              </td>
              <td class="num">{{ row.score.brier === null ? "—" : formatDecimal(row.score.brier) }}</td>
            </tr>
          </tbody>
        </table>
        </div>
      </template>
    </section>

    <ForecastFormDrawer :mode="drawerMode" :form-error="formError" :form-busy="formBusy"
      :obs-error="obsError" :obs-busy="obsBusy" :obs-conflict="obsConflict" :is-retrospective="isRetrospective"
      v-model:f-metric="fMetric" v-model:f-target="fTarget" v-model:f-value="fValue" v-model:f-direction="fDirection"
      v-model:f-probability="fProbability" v-model:f-source="fSource" v-model:f-author="fAuthor" v-model:f-notes="fNotes"
      v-model:o-metric="oMetric" v-model:o-date="oDate" v-model:o-value="oValue" v-model:o-source="oSource"
      @close="drawerMode = null" @submit-forecast="submitForecast" @submit-observation="submitObservation" />
  </div>
</template>
