<script setup lang="ts">
import { formatDecimal, formatRate } from "@shared/format";
import { useMarketSnapshot } from "./useMarketSnapshot";
import SectorTrafficLight from "./SectorTrafficLight.vue";

const { MOEX_CODES, keyRate, cbrRates, metals, moex, moexMeta, lastUpdated, refreshing, refreshAll } =
  useMarketSnapshot();

const METAL_NAMES: Record<string, string> = { Au: "Золото", Ag: "Серебро", Pt: "Платина", Pd: "Палладий" };

const rateOne = (value: number): string => value.toFixed(1).replace(".", ",");

const deviation = (code: (typeof MOEX_CODES)[number]): string => {
  const cbr = cbrRates.data?.[code];
  const market = moex[code].data;
  if (!cbr || market === null) return "—";
  const pct = (market / cbr - 1) * 100;
  return (pct > 0 ? "+" : "") + formatDecimal(pct) + " %";
};

const moexTitle = (code: (typeof MOEX_CODES)[number]): string => {
  const part = moex[code];
  if (part.error) return part.detail || part.error;
  const time = moexMeta[code].time;
  return part.date ? `${part.date}${time ? ` ${time}` : ""}` : "";
};
</script>

<template>
  <div class="calculator-container">
    <div class="market-head">
      <h2 class="calculator-title">Рынок</h2>
      <div class="market-actions">
        <button type="button" class="btn btn-secondary" :disabled="refreshing" @click="refreshAll">
          {{ refreshing ? "Обновление…" : "Обновить" }}
        </button>
        <span class="field-hint">{{ lastUpdated ? `обновлено в ${lastUpdated}` : "" }}</span>
      </div>
    </div>

    <div class="market-grid">
      <section class="result">
        <h3 class="deposit-title">Ключевая ставка ЦБ</h3>
        <p v-if="keyRate.error" class="field-hint" :title="keyRate.detail">нет данных</p>
        <p v-else-if="keyRate.data !== null" class="market-rate-big">{{ rateOne(keyRate.data) }} %</p>
        <p v-else class="field-hint">загрузка…</p>
      </section>

      <section class="result">
        <h3 class="deposit-title">Курсы валют</h3>
        <p v-if="cbrRates.error" class="field-hint" :title="cbrRates.detail">нет данных</p>
      <div v-else class="table-scroll">
        <table class="fx-table market-table">
          <thead>
            <tr>
              <th>Валюта</th>
              <th>ЦБ</th>
              <th>Биржа</th>
              <th>Отклонение</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="code in MOEX_CODES" :key="code">
              <td>{{ code }}</td>
              <td>{{ cbrRates.data?.[code] ? formatRate(cbrRates.data[code]) : "—" }}</td>
              <td :title="moexTitle(code)">{{ moex[code].data !== null ? formatRate(moex[code].data) : "—" }}</td>
              <td>{{ deviation(code) }}</td>
            </tr>
          </tbody>
        </table>
    </div>
        <p class="field-hint" v-if="cbrRates.date">ЦБ · на {{ cbrRates.date }}</p>
      </section>

      <section class="result">
        <h3 class="deposit-title">Металлы ЦБ</h3>
        <p v-if="metals.error" class="field-hint" :title="metals.detail">нет данных</p>
        <template v-else>
          <p v-for="(name, code) in METAL_NAMES" :key="code" class="tax-info">
            {{ name }} ({{ code }}):
            <span>{{ metals.data?.[code] !== undefined ? formatDecimal(metals.data[code]) + " ₽/г" : "—" }}</span>
          </p>
          <p class="field-hint" v-if="metals.date">ЦБ · на {{ metals.date }}</p>
        </template>
      </section>
    </div>

    <p class="field-hint">Данные — справочные: ЦБ обновляет курсы по рабочим дням, биржевая
      котировка меняется в течение торговой сессии.</p>

    <SectorTrafficLight />
  </div>
</template>
