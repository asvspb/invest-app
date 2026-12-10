<script setup lang="ts">
import { formatNumber } from "@shared/format";
import type { ScreenerGroup, ScreenerItem } from "@shared/screener-types";

const props = defineProps<{
  items: ScreenerItem[];
  group: ScreenerGroup;
}>();

const emit = defineEmits<{
  inspect: [item: ScreenerItem];
}>();

const GRADE_LABEL: Record<ScreenerItem["grade"], string> = {
  A: "A · Лидер",
  B: "B · Надёжный",
  C: "C · Допустимый",
  REJECT: "REJECT · Отсев",
};

const yieldColTitle = (g: ScreenerGroup): string =>
  g === "funds" ? "TER, %" : g === "gold" ? "TCO / год, %" : "YTM, %";

const fmtVol = (v: number | null): string => {
  if (v === null) return "—";
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)} млрд ₽`;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)} млн ₽`;
  return `${formatNumber(v)} ₽`;
};
</script>

<template>
  <div class="table-scroll">
    <table class="data-table scr-table">
      <thead>
        <tr>
          <th>Грейд</th>
          <th>Инструмент</th>
          <th>Категория</th>
          <th class="num">{{ yieldColTitle(props.group) }}</th>
          <th class="num">Лот, ₽</th>
          <th class="num">Оборот/день</th>
          <th class="num">Спред</th>
          <th class="num">Балл</th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="props.items.length === 0">
          <td colspan="8" class="data-empty">Нет инструментов, прошедших жёсткое сито в выбранной категории.</td>
        </tr>
        <tr v-for="item in props.items" :key="item.secid" :class="{ 'scr-row-reject': !item.passedGates }">
          <td>
            <span class="scr-grade" :class="`scr-grade-${item.grade.toLowerCase()}`">
              {{ GRADE_LABEL[item.grade] }}
            </span>
          </td>
          <td>
            <div class="scr-name">{{ item.shortName }}</div>
            <div class="scr-secid mono">{{ item.secid }}</div>
            <div v-if="!item.passedGates" class="scr-reject-inline">
              {{ item.rejectReasonsRu[0] }}
            </div>
          </td>
          <td>{{ item.subCategoryRu }}</td>
          <td class="num tabular-nums">
            {{ item.yieldOrTerPercent !== null ? `${item.yieldOrTerPercent.toFixed(2)} %` : "—" }}
          </td>
          <td class="num tabular-nums">{{ item.lotCostRub !== null ? `${formatNumber(item.lotCostRub)} ₽` : "—" }}</td>
          <td class="num tabular-nums">{{ fmtVol(item.dailyVolumeRub) }}</td>
          <td class="num tabular-nums">{{ item.spreadBps !== null ? `${item.spreadBps} б.п.` : "—" }}</td>
          <td class="num">
            <button type="button" class="btn btn-secondary btn-sm scr-score-btn tabular-nums" @click="emit('inspect', item)">
              {{ item.passedGates ? `${item.score} · Расчёт` : "Причины" }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
