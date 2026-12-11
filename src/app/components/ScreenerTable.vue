<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import type { ScreenerGroup, ScreenerItem } from "@shared/screener-types";
import type { ScreenerSortKey } from "./useScreener";

const props = defineProps<{
  items: ScreenerItem[];
  group: ScreenerGroup;
  sandboxSecids?: string[];
  sortKey?: ScreenerSortKey;
  sortDir?: 1 | -1;
}>();

const emit = defineEmits<{
  inspect: [item: ScreenerItem];
  addSandbox: [item: ScreenerItem];
  sort: [key: ScreenerSortKey];
}>();

const BOND_GROUPS: ReadonlySet<ScreenerGroup> = new Set(["ofz", "corp_bonds", "replacement"]);
const isBond = computed(() => BOND_GROUPS.has(props.group));
const columnCount = computed(() => (isBond.value ? 9 : 8));

const fmtMaturity = (v: string | null): string => {
  if (!v) return "—";
  const [y, m, d] = v.split("-");
  return d && m && y ? `${d}.${m}.${y}` : v;
};

const arrow = (key: ScreenerSortKey): string => {
  if (props.sortKey !== key) return "";
  return props.sortDir === 1 ? " ↑" : " ↓";
};

const inSandbox = (secid: string): boolean => props.sandboxSecids?.includes(secid) ?? false;

const GRADE_LABEL: Record<ScreenerItem["grade"], string> = {
  A: "A · Лидер",
  B: "B · Надёжный",
  C: "C · Допустимый",
  REJECT: "REJECT · Отсев",
};

const yieldColTitle = (g: ScreenerGroup): string => {
  if (g === "funds") return "TER, %";
  if (g === "gold") return "TCO / год, %";
  if (g === "equities") return "RS 6M";
  if (g === "indices") return "6M аннуал.";
  return "YTM, %";
};

const col5Title = (g: ScreenerGroup): string =>
  g === "equities" ? "MaxDD 1Y" : g === "indices" ? "SMA-200" : "Лот, ₽";

const col6Title = (g: ScreenerGroup): string =>
  g === "equities" ? "Дивы (5 л.)" : g === "indices" ? "Режим" : "Оборот/день";

const col7Title = (g: ScreenerGroup): string =>
  g === "equities" ? "ADV/день" : g === "indices" ? "MaxDD 1Y" : "Спред";

/** Ключ сортировки колонки 6/7: null — не сортируется. */
const col6Key = computed<ScreenerSortKey | null>(() =>
  isBond.value ? "volume" : null,
);
const col7Key = computed<ScreenerSortKey | null>(() =>
  props.group === "equities" ? "volume" : isBond.value ? "spread" : null,
);

const fmtSignedPct = (v: number | null | undefined): string =>
  v === null || v === undefined ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)} %`;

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
          <th @click="emit('sort', 'score')" class="scr-sortable">Грейд{{ arrow("score") }}</th>
          <th>Инструмент</th>
          <th>Категория</th>
          <th v-if="isBond" @click="emit('sort', 'maturity')" class="scr-sortable">Погашение{{ arrow("maturity") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'yield')">{{ yieldColTitle(props.group) }}{{ arrow("yield") }}</th>
          <th v-if="isBond" class="num scr-sortable" @click="emit('sort', 'lot')">{{ col5Title(props.group) }}{{ arrow("lot") }}</th>
          <th v-else class="num">{{ col5Title(props.group) }}</th>
          <th class="num" :class="{ 'scr-sortable': col6Key !== null }" @click="col6Key !== null && emit('sort', col6Key)">{{ col6Title(props.group) }}{{ col6Key !== null ? arrow(col6Key) : "" }}</th>
          <th class="num" :class="{ 'scr-sortable': col7Key !== null }" @click="col7Key !== null && emit('sort', col7Key)">{{ col7Title(props.group) }}{{ col7Key !== null ? arrow(col7Key) : "" }}</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="props.items.length === 0">
          <td :colspan="columnCount" class="data-empty">Нет инструментов, прошедших жёсткое сито в выбранной категории.</td>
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
          <td v-if="isBond" class="tabular-nums">{{ fmtMaturity(item.maturityDate) }}</td>
          <td class="num tabular-nums">
            <template v-if="props.group === 'equities'">{{ fmtSignedPct(item.rs6mPercent) }}</template>
            <template v-else>{{ item.yieldOrTerPercent !== null ? `${item.yieldOrTerPercent.toFixed(2)} %` : "—" }}</template>
          </td>
          <td class="num tabular-nums">
            <template v-if="props.group === 'equities'">
              {{ item.maxDrawdown1yPercent !== null && item.maxDrawdown1yPercent !== undefined ? `${item.maxDrawdown1yPercent.toFixed(1)} %` : "—" }}
            </template>
            <template v-else-if="props.group === 'indices'">
              {{ item.sma200Ratio !== null && item.sma200Ratio !== undefined ? `×${item.sma200Ratio.toFixed(2)}` : "—" }}
            </template>
            <template v-else>{{ item.lotCostRub !== null ? `${formatNumber(item.lotCostRub)} ₽` : "—" }}</template>
          </td>
          <td class="num tabular-nums">
            <template v-if="props.group === 'equities'">
              {{ item.dividendYearsHit !== null && item.dividendYearsHit !== undefined ? `${item.dividendYearsHit}/5` : "—" }}
            </template>
            <template v-else-if="props.group === 'indices'">{{ item.regimeVerdictRu ?? "—" }}</template>
            <template v-else>{{ fmtVol(item.dailyVolumeRub) }}</template>
          </td>
          <td class="num tabular-nums">
            <template v-if="props.group === 'equities'">{{ fmtVol(item.dailyVolumeRub) }}</template>
            <template v-else-if="props.group === 'indices'">
              {{ item.maxDrawdown1yPercent !== null && item.maxDrawdown1yPercent !== undefined ? `${item.maxDrawdown1yPercent.toFixed(1)} %` : "—" }}
            </template>
            <template v-else>{{ item.spreadBps !== null ? `${item.spreadBps} б.п.` : "—" }}</template>
          </td>
          <td class="num">
            <div class="scr-row-actions">
              <button v-if="props.group !== 'indices' && item.passedGates" type="button"
                class="btn btn-secondary btn-sm" @click="emit('addSandbox', item)">
                {{ inSandbox(item.secid) ? "✓ В конструкторе" : "+ В конструктор" }}
              </button>
              <button type="button" class="btn btn-secondary btn-sm scr-score-btn tabular-nums" @click="emit('inspect', item)">
                {{ item.passedGates ? `${item.score} · Расчёт` : "Причины" }}
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
