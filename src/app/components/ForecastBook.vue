<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal, formatNumber } from "@shared/format";
import { useForecastBook } from "./useForecastBook";

const {
  forecasts, scored, openOnly, listLoading, listError, scoreLoading, scoreError,
  fMetric, fTarget, fValue, fDirection, fProbability, fSource, fAuthor, fNotes,
  formError, formBusy,
  oMetric, oDate, oValue, oSource, obsError, obsBusy, obsConflict,
  deleteArmedId, isRetrospective,
  loadForecasts, refreshAll, createForecast, armDelete, createObservation,
} = useForecastBook();

const LABELS: Record<string, string> = {
  key_rate: "Ключевая ставка, %",
  dep_top_1y: "Топ-вклады, %",
  usd_rub: "USD/RUB (ЦБ), ₽",
  eur_rub: "EUR/RUB (ЦБ), ₽",
  usd_moex: "USD/RUB биржа, ₽",
  gold: "Золото ЦБ, ₽/г",
  gold_rub: "Золото биржа, ₽/г",
  imoex: "IMOEX, п.",
  rtsi: "РТС, п.",
  rgbi: "RGBI, п.",
  mcftr: "MCFTR, п.",
  rgbitr_1y: "ОФЗ 1 год, п.",
  rgbitr_3y: "ОФЗ 3 года, п.",
  rgbitr_5y: "ОФЗ 5 лет, п.",
  rgbitr_5p: "ОФЗ 5+ лет, п.",
  rgbitr_10y: "ОФЗ 10 лет, п.",
  usd_share_reserves: "Доля USD в резервах, %",
  us_debt: "Госдолг США, $ млрд",
  event: "Событие, вероятность",
};

const GROUPS: Array<{ title: string; ids: string[] }> = [
  { title: "Ставки и вклады", ids: ["key_rate", "dep_top_1y"] },
  { title: "Курсы и металлы", ids: ["usd_rub", "eur_rub", "usd_moex", "gold", "gold_rub"] },
  {
    title: "Индексы и ОФЗ",
    ids: ["imoex", "rtsi", "rgbi", "mcftr", "rgbitr_1y", "rgbitr_3y", "rgbitr_5y", "rgbitr_5p", "rgbitr_10y"],
  },
  { title: "Внешнее", ids: ["usd_share_reserves", "us_debt"] },
  { title: "События", ids: ["event"] },
];

const label = (metric: string): string => LABELS[metric] ?? metric;
const signed = (value: number | null): string =>
  value === null ? "—" : (value > 0 ? "+" : "") + formatDecimal(value);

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
</script>

<template>
  <div class="calculator-container">
    <div class="book-head">
      <h2 class="calculator-title">Книга прогнозов</h2>
      <button type="button" class="btn btn-secondary" @click="refreshAll">Обновить</button>
    </div>

    <section class="result book-block">
      <h3 class="deposit-title">Новый прогноз</h3>
      <div class="form-row">
        <div class="form-group col-md-6">
          <label for="book-metric">Метрика</label>
          <select id="book-metric" class="form-control form-select" v-model="fMetric">
            <optgroup v-for="group in GROUPS" :key="group.title" :label="group.title">
              <option v-for="id in group.ids" :key="id" :value="id">{{ label(id) }}</option>
            </optgroup>
          </select>
        </div>
        <div class="form-group col-md-6">
          <label for="book-target">Дата цели</label>
          <input id="book-target" type="date" class="form-control" v-model="fTarget">
          <small v-if="isRetrospective" class="field-hint">прогноз ретроспективный — он не проверяет предсказание</small>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group col-md-3">
          <label for="book-value">Прогноз</label>
          <input id="book-value" type="text" class="form-control" inputmode="decimal" v-model="fValue">
        </div>
        <div class="form-group col-md-3">
          <label for="book-direction">Направление</label>
          <select id="book-direction" class="form-control form-select" v-model="fDirection">
            <option value="">—</option>
            <option value="up">рост</option>
            <option value="down">падение</option>
            <option value="flat">без изменений</option>
          </select>
        </div>
        <div class="form-group col-md-3">
          <label for="book-prob">Вероятность (0…1)</label>
          <input id="book-prob" type="text" class="form-control" inputmode="decimal" v-model="fProbability">
        </div>
        <div class="form-group col-md-3">
          <label for="book-source">Источник</label>
          <select id="book-source" class="form-control form-select" v-model="fSource">
            <option value="manual">manual</option>
            <option value="advisor">advisor</option>
            <option value="consensus">consensus</option>
            <option value="polymarket">polymarket</option>
            <option value="metaculus">metaculus</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group col-md-6">
          <label for="book-author">Автор</label>
          <input id="book-author" type="text" class="form-control" v-model="fAuthor">
        </div>
        <div class="form-group col-md-6">
          <label for="book-notes">Заметка {{ fMetric === "event" ? "(обязательно)" : "" }}</label>
          <input id="book-notes" type="text" class="form-control" v-model="fNotes">
        </div>
      </div>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <button type="button" class="btn btn-primary" :disabled="formBusy" @click="createForecast">Сохранить прогноз</button>
    </section>

    <section class="result book-block">
      <div class="book-head">
        <h3 class="deposit-title">Прогнозы</h3>
        <label class="book-toggle">
          <input type="checkbox" v-model="openOnly" @change="loadForecasts"> Только открытые
        </label>
      </div>
      <p v-if="listError" class="form-error" role="alert">{{ listError }}</p>
      <p v-else-if="listLoading" class="field-hint">загрузка…</p>
      <p v-else-if="forecasts.length === 0" class="field-hint">прогнозов нет</p>
    <div v-else class="table-scroll">
      <table class="fx-table book-table">
        <thead>
          <tr><th>Цель</th><th>Метрика</th><th>Прогноз</th><th>Напр./вер.</th><th>Источник</th><th>Сделано</th><th></th></tr>
        </thead>
        <tbody>
          <tr v-for="f in forecasts" :key="f.id">
            <td>{{ f.target_date }}</td>
            <td>{{ label(f.metric) }}</td>
            <td>{{ formatDecimal(f.predicted_value) }}</td>
            <td>{{ f.direction ?? "—" }}<span v-if="f.probability !== null"> / {{ formatDecimal(f.probability) }}</span></td>
            <td>{{ f.source }}{{ f.author ? ` · ${f.author}` : "" }}</td>
            <td>{{ f.made_at.slice(0, 10) }}</td>
            <td><button type="button" class="btn btn-secondary book-del" @click="armDelete(f.id)">
              {{ deleteArmedId === f.id ? "Точно удалить?" : "Удалить" }}</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    </section>

    <section class="result book-block">
      <h3 class="deposit-title">Внести факт</h3>
      <div class="form-row">
        <div class="form-group col-md-3">
          <label for="book-obs-metric">Метрика</label>
          <select id="book-obs-metric" class="form-control form-select" v-model="oMetric">
            <optgroup v-for="group in GROUPS" :key="group.title" :label="group.title">
              <option v-for="id in group.ids" :key="id" :value="id">{{ label(id) }}</option>
            </optgroup>
          </select>
        </div>
        <div class="form-group col-md-3">
          <label for="book-obs-date">Дата факта</label>
          <input id="book-obs-date" type="date" class="form-control" v-model="oDate">
        </div>
        <div class="form-group col-md-3">
          <label for="book-obs-value">Значение</label>
          <input id="book-obs-value" type="text" class="form-control" inputmode="decimal" v-model="oValue">
        </div>
        <div class="form-group col-md-3">
          <label for="book-obs-source">Источник</label>
          <select id="book-obs-source" class="form-control form-select" v-model="oSource">
            <option value="manual">manual</option>
            <option value="cbr">cbr</option>
            <option value="moex">moex</option>
          </select>
        </div>
      </div>
      <p v-if="obsError" class="form-error" role="alert">{{ obsError }}</p>
      <button type="button" class="btn btn-primary" :disabled="obsBusy" @click="createObservation(false)">Сохранить факт</button>
      <button v-if="obsConflict" type="button" class="btn btn-secondary" :disabled="obsBusy"
        @click="createObservation(true)">Перезаписать</button>
    </section>

    <section class="result book-block">
      <h3 class="deposit-title">Скоринг</h3>
      <p class="field-hint">
        Оценено: {{ evaluated.length }} ·
        направление верно: {{ directionShare === null ? "—" : formatDecimal(directionShare) + " %" }} ·
        средний Brier: {{ avgBrier === null ? "—" : formatDecimal(avgBrier) }}
      </p>
      <p v-if="scoreError" class="form-error" role="alert">{{ scoreError }}</p>
      <p v-else-if="scoreLoading" class="field-hint">загрузка…</p>
      <p v-else-if="scored.length === 0" class="field-hint">оценок пока нет</p>
    <div v-else class="table-scroll">
      <table class="fx-table book-table">
        <thead>
          <tr><th>Метрика</th><th>Цель</th><th>Прогноз</th><th>Факт</th><th>abs</th><th>%</th><th>Напр.</th><th>Brier</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in scored" :key="row.forecast.id">
            <td>{{ label(row.forecast.metric) }}</td>
            <td>{{ row.forecast.target_date }}</td>
            <td>{{ formatDecimal(row.forecast.predicted_value) }}</td>
            <td>{{ row.score.actualValue === null ? "ждёт факта" : formatDecimal(row.score.actualValue) }}</td>
            <td>{{ signed(row.score.absError) }}</td>
            <td>{{ row.score.pctError === null ? "—" : signed(row.score.pctError) + " %" }}</td>
            <td>{{ row.score.directionHit === null ? "—" : row.score.directionHit ? "✓" : "✗" }}</td>
            <td>{{ row.score.brier === null ? "—" : formatDecimal(row.score.brier) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    </section>
  </div>
</template>
