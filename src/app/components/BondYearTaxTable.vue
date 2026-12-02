<script setup lang="ts">
import { formatDecimal } from "@shared/format";
import type { BondYearTax } from "@shared/bonds-v2";

defineProps<{ rows: BondYearTax[] }>();

const money = (value: number): string => formatDecimal(value) + " ₽";
</script>

<template>
  <div class="year-tax-scroll">
    <table class="year-tax">
      <thead>
        <tr>
          <th>Год</th>
          <th>Купоны</th>
          <th>Реализация + НКД</th>
          <th>Комиссии</th>
          <th>База</th>
          <th>НДФЛ</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.year">
          <td>{{ row.year }}</td>
          <td>{{ money(row.couponIncome) }}</td>
          <td>{{ money(row.priceResult + row.nkdResult) }}</td>
          <td>{{ money(row.commissions) }}</td>
          <td>{{ money(row.taxableBase) }}</td>
          <td>{{ money(row.taxAmount) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.year-tax-scroll {
  overflow-x: auto;
}

.year-tax {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
}

.year-tax th,
.year-tax td {
  padding: 0.35rem 0.4rem;
  text-align: right;
  border-bottom: 1px solid var(--color-divider);
  white-space: nowrap;
}

.year-tax th:first-child,
.year-tax td:first-child {
  text-align: left;
}
</style>
