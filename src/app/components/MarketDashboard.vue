<script setup lang="ts">
import { computed, ref } from "vue";
import { formatDecimal, formatRate } from "@shared/format";
import { formatImpliedWeekDelta, impliedDeltaClass } from "@shared/implied-money-rate";
import { useMarketSnapshot } from "./useMarketSnapshot";
import SectorTrafficLight from "./SectorTrafficLight.vue";
import EventCalendarPanel from "./EventCalendarPanel.vue";
import MarketRatiosCard from "./MarketRatiosCard.vue";
import MarketStressRadarCard from "./MarketStressRadarCard.vue";
import MarketBreadthCard from "./MarketBreadthCard.vue";
import MarketValuationCard from "./MarketValuationCard.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { openChartTicker } from "./chart-initial-ticker";

const { MOEX_CODES, keyRate, cbrRates, metals, moneyMarket, moex, moexMeta, lastUpdated, refreshing, refreshAll } =
  useMarketSnapshot();
const ratiosTick = ref(0);
const refreshAllWithRatios = (): void => {
  ratiosTick.value += 1;
  refreshAll();
};

const METAL_NAMES: Record<string, string> = { Au: "Золото", Ag: "Серебро", Pt: "Платина", Pd: "Палладий" };
const KEY_RATE_TICKER = "KEYRATE";

const rateOne = (value: number): string => value.toFixed(1).replace(".", ",");

/** Значение ставки — ссылка на график ключевой ставки (единый openChartTicker). */
const openKeyRateChart = (): void => {
  openChartTicker(KEY_RATE_TICKER);
};

const deviationPct = (code: (typeof MOEX_CODES)[number]): number | null => {
  const cbr = cbrRates.data?.[code];
  const market = moex[code].data;
  if (!cbr || market === null) return null;
  return (market / cbr - 1) * 100;
};

const deviationText = (code: (typeof MOEX_CODES)[number]): string => {
  const pct = deviationPct(code);
  if (pct === null) return "—";
  return (pct > 0 ? "+" : pct < 0 ? "−" : "") + formatDecimal(Math.abs(pct)) + " %";
};

const deviationClass = (code: (typeof MOEX_CODES)[number]): string => {
  const pct = deviationPct(code);
  if (pct === null) return "";
  return pct > 0 ? "num-pos" : pct < 0 ? "num-neg" : "";
};

const moexTitle = (code: (typeof MOEX_CODES)[number]): string => {
  const part = moex[code];
  if (part.error) return part.detail || part.error;
  const time = moexMeta[code].time;
  return part.date ? `${part.date}${time ? ` ${time}` : ""}` : "";
};

const metalPrice = (code: string): string =>
  metals.data?.[code] !== undefined ? formatDecimal(metals.data[code]) + " ₽/г" : "—";

/** «1 год» / «2 года» / «5 лет». */
const tenorWord = (years: number): string => {
  const mod10 = years % 10;
  const mod100 = years % 100;
  if (mod10 === 1 && mod100 !== 11) return `${years} год`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${years} года`;
  return `${years} лет`;
};

const numText = (value: number | null): string =>
  value === null ? "—" : formatDecimal(value) + " %";

/** Сводка недельной динамики implied-ставки по короткому концу (1 год), ответ В2 = 2б. */
const oneYearRow = computed(() => moneyMarket.data?.items.find((row) => row.tenorYears === 1) ?? null);
const weekDelta = computed(() => oneYearRow.value?.deltaWeekPct ?? null);
const weekDeltaText = computed(() => formatImpliedWeekDelta(weekDelta.value, "pct"));
const weekDeltaClass = computed(() => impliedDeltaClass(weekDelta.value));
const weekDeltaTitle = computed(() => {
  const row = oneYearRow.value;
  if (!row || row.deltaWeekPct === null) return "Нет данных за прошлую неделю";
  const prev = row.prevImpliedPercent === null ? "—" : formatDecimal(row.prevImpliedPercent) + " %";
  const curr = row.impliedPercent === null ? "—" : formatDecimal(row.impliedPercent) + " %";
  const pp = formatImpliedWeekDelta(row.deltaWeekPp, "pp");
  const pct = formatImpliedWeekDelta(row.deltaWeekPct, "pct");
  return `1 год · с ${row.prevDate ?? "—"} к ${moneyMarket.data?.asOf ?? "—"}: ${prev} → ${curr} (${pp} · ${pct})`;
});
</script>

<template>
  <div class="data-workspace">
    <div class="data-header">
      <div>
        <h2 class="data-title">Рынок и светофор</h2>
        <p class="data-meta">
          {{ lastUpdated ? `обновлено в ${lastUpdated} · ` : "" }}справочные данные ЦБ РФ и MOEX
        </p>
      </div>
      <div class="data-actions">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="refreshing" @click="refreshAllWithRatios">
          {{ refreshing ? "Обновление…" : "Обновить" }}
        </button>
      </div>
    </div>

    <EventCalendarPanel />

    <div class="market-top-grid">
      <section class="data-section">
        <div class="data-section-head"><h3>Ключевая ставка ЦБ</h3></div>
        <p v-if="keyRate.error" class="data-empty" :title="keyRate.detail">нет данных</p>
        <p v-else-if="keyRate.data !== null" class="market-rate-big">
          <a class="market-rate-link" href="#chart" title="Открыть график ключевой ставки ЦБ"
            @click="openKeyRateChart">{{ rateOne(keyRate.data) }} %</a>
        </p>
        <div v-else class="skeleton-slot">
          <SkeletonBlock variant="table" :rows="1" />
        </div>
        <p class="data-section-sub">ЦБ РФ · обновляется по рабочим дням</p>
      </section>

      <section class="data-section">
        <div class="data-section-head">
          <h3>Валюты (ЦБ vs MOEX)</h3>
          <span v-if="cbrRates.date" class="data-section-sub">ЦБ · на {{ cbrRates.date }}</span>
        </div>
        <p v-if="cbrRates.error" class="data-empty" :title="cbrRates.detail">нет данных</p>
        <div v-else-if="cbrRates.data === null" class="table-scroll">
          <SkeletonBlock variant="table" :rows="5" />
        </div>
        <div v-else class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>Валюта</th><th class="num">ЦБ</th><th class="num">Биржа</th><th class="num">Отклонение</th></tr>
            </thead>
            <tbody>
              <tr v-for="code in MOEX_CODES" :key="code">
                <td class="mono">{{ code }}</td>
                <td class="num">{{ cbrRates.data?.[code] ? formatRate(cbrRates.data[code]) : "—" }}</td>
                <td class="num" :title="moexTitle(code)">
                  {{ moex[code].data !== null ? formatRate(moex[code].data) : "—" }}
                </td>
                <td class="num" :class="deviationClass(code)">{{ deviationText(code) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="data-section">
        <div class="data-section-head">
          <h3>Драгметаллы ЦБ</h3>
          <span v-if="metals.date" class="data-section-sub">ЦБ · на {{ metals.date }}</span>
        </div>
        <p v-if="metals.error" class="data-empty" :title="metals.detail">нет данных</p>
        <div v-else-if="metals.data === null" class="table-scroll">
          <SkeletonBlock variant="table" :rows="4" />
        </div>
        <div v-else class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>Металл</th><th>Код</th><th class="num">Цена, ₽/г</th></tr>
            </thead>
            <tbody>
              <tr v-for="(name, code) in METAL_NAMES" :key="code">
                <td>{{ name }}</td>
                <td class="mono">{{ code }}</td>
                <td class="num">{{ metalPrice(code) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <SectorTrafficLight />

    <MarketStressRadarCard :refresh-tick="ratiosTick" />

    <MarketBreadthCard :refresh-tick="ratiosTick" />

    <MarketValuationCard :refresh-tick="ratiosTick" />

    <MarketRatiosCard :refresh-tick="ratiosTick" />

    <section class="data-section">
      <div class="data-section-head">
        <h3>Денежный рынок: implied-ставка из КБД</h3>
        <span v-if="moneyMarket.data" class="data-section-sub">
          КБД ЦБ · на {{ moneyMarket.date || "—" }} · 1 г. за неделю:
          <span :class="weekDeltaClass" :title="weekDeltaTitle">{{ weekDeltaText }}</span>
        </span>
      </div>
      <p class="data-section-sub">
        Оценка средней ставки денежного рынка на горизонт N = доходность ОФЗ (КБД) − премия за срок
        (константа). Зеркало кривой, не прогноз.
      </p>
      <p v-if="moneyMarket.error" class="data-empty" :title="moneyMarket.detail">нет данных</p>
      <div v-else-if="moneyMarket.data === null" class="table-scroll">
        <SkeletonBlock variant="table" :rows="5" />
      </div>
      <div v-else class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Горизонт</th>
              <th class="num">ОФЗ (КБД)</th>
              <th class="num">Премия за срок</th>
              <th class="num">Implied ставка</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in moneyMarket.data.items" :key="row.tenorYears">
              <td>{{ tenorWord(row.tenorYears) }}</td>
              <td class="num">{{ numText(row.ytmPercent) }}</td>
              <td class="num">{{ formatDecimal(row.premiumPp) }} п.п.</td>
              <td class="num">{{ numText(row.impliedPercent) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
