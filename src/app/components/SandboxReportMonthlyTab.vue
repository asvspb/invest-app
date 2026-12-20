<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { SandboxMonthlySnapshotRow } from "@shared/sandbox-report-types";

const props = defineProps<{
  rows: SandboxMonthlySnapshotRow[];
}>();

const money = (n: number): string => formatNumber(Math.round(n));
const isYearBoundary = (monthIndex: number): boolean => monthIndex > 0 && monthIndex % 12 === 0;
</script>

<template>
  <div>
    <p class="sbr-note">
      Сноска (TD-70): помесячный профиль для инструментов с закрытой формулой (1 + r)<sup>t</sup> и парковочного
      буфера ФДМ является аналитической проекцией; точная сверка 1:1 выполняется на дату закрытия <code>endDate</code>.
    </p>

    <div class="sbr-table-wrap">
      <table class="data-table sbx-table">
        <thead>
          <tr>
            <th>Мес.</th>
            <th>Дата</th>
            <th class="num">КС, %</th>
            <th class="num">Буфер ФДМ, ₽</th>
            <th class="num">Бумаги, ₽</th>
            <th class="num">Реинвест-пул, ₽</th>
            <th class="num">Кэш, ₽</th>
            <th class="num">Итого портфель, ₽</th>
            <th class="num">Купоны, ₽</th>
            <th class="num">Дивиденды, ₽</th>
            <th class="num">НДФЛ, ₽</th>
            <th>События</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in props.rows"
            :key="row.monthIndex"
            :class="{ 'sbr-year-row': isYearBoundary(row.monthIndex) }"
          >
            <td class="tabular-nums">{{ row.monthIndex }}</td>
            <td class="tabular-nums">{{ row.date }}</td>
            <td class="num tabular-nums">{{ row.keyRatePercent.toFixed(2) }}</td>
            <td class="num tabular-nums">{{ money(row.bufferBalanceRub) }}</td>
            <td class="num tabular-nums">{{ money(row.securitiesValueRub) }}</td>
            <td class="num tabular-nums">{{ money(row.reinvestPoolRub) }}</td>
            <td class="num tabular-nums">{{ money(row.cashBalanceRub) }}</td>
            <td class="num tabular-nums"><strong>{{ money(row.portfolioValueRub) }}</strong></td>
            <td class="num tabular-nums">{{ row.monthCouponsRub > 0 ? money(row.monthCouponsRub) : "—" }}</td>
            <td class="num tabular-nums">{{ row.monthDividendsRub > 0 ? money(row.monthDividendsRub) : "—" }}</td>
            <td class="num tabular-nums">{{ row.monthTaxRub > 0 ? money(row.monthTaxRub) : "—" }}</td>
            <td>{{ row.eventsSummaryRu }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
