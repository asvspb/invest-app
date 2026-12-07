<script setup lang="ts">
import { formatDecimal, formatRate } from "@shared/format";
import { useMarketSnapshot } from "./useMarketSnapshot";
import SectorTrafficLight from "./SectorTrafficLight.vue";
import SkeletonBlock from "./ui/SkeletonBlock.vue";

const { MOEX_CODES, keyRate, cbrRates, metals, moex, moexMeta, lastUpdated, refreshing, refreshAll } =
  useMarketSnapshot();

const METAL_NAMES: Record<string, string> = { Au: "Золото", Ag: "Серебро", Pt: "Платина", Pd: "Палладий" };

const rateOne = (value: number): string => value.toFixed(1).replace(".", ",");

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
        <button type="button" class="btn btn-secondary btn-sm" :disabled="refreshing" @click="refreshAll">
          {{ refreshing ? "Обновление…" : "Обновить" }}
        </button>
      </div>
    </div>

    <div class="market-top-grid">
      <section class="data-section">
        <div class="data-section-head"><h3>Ключевая ставка ЦБ</h3></div>
        <p v-if="keyRate.error" class="data-empty" :title="keyRate.detail">нет данных</p>
        <p v-else-if="keyRate.data !== null" class="market-rate-big">{{ rateOne(keyRate.data) }} %</p>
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
  </div>
</template>
