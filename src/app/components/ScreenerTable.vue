<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import type { ScreenerGroup, ScreenerItem } from "@shared/screener-types";
import type { NetScenarioResult, ScreenerTaxMode } from "@shared/bond-net-scenarios";
import type { ScreenerSortKey } from "./useScreener";

const props = defineProps<{
  items: ScreenerItem[];
  group: ScreenerGroup;
  sandboxSecids?: string[];
  netScenarios?: ReadonlyMap<string, NetScenarioResult | null>;
  taxMode?: ScreenerTaxMode;
  sortKey?: ScreenerSortKey;
  sortDir?: 1 | -1;
}>();

const emit = defineEmits<{
  inspect: [item: ScreenerItem];
  addSandbox: [item: ScreenerItem];
  removeSandbox: [item: ScreenerItem];
  sort: [key: ScreenerSortKey];
}>();

const BOND_GROUPS: ReadonlySet<ScreenerGroup> = new Set(["ofz", "corp_bonds", "replacement"]);
const isBond = computed(() => BOND_GROUPS.has(props.group));
const columnCount = computed(() => (isBond.value ? 15 : 7));

const TAX_LABEL: Record<ScreenerTaxMode, string> = { standard: "Стандарт (13%)", ldv: "ЛДВ (≥3 л.)", iis3: "ИИС-3 (0%)" };
const taxLabel = computed(() => TAX_LABEL[props.taxMode ?? "standard"]);
const isReplacement = computed(() => props.group === "replacement");

const durationCutoffs = computed(() => {
  const vals = props.items.map((x) => x.durationYears).filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (vals.length < 3) return null;
  return { q1: vals[Math.floor(vals.length / 3)]!, q2: vals[Math.floor((2 * vals.length) / 3)]! };
});

function durationClass(d: number | null): string {
  if (d === null || !durationCutoffs.value) return "";
  if (d <= durationCutoffs.value.q1) return "scr-dur-g";
  if (d <= durationCutoffs.value.q2) return "scr-dur-y";
  return "scr-dur-r";
}

function fmtPct(v: number | null | undefined): string {
  return v !== null && v !== undefined && Number.isFinite(v) ? v.toFixed(2) : "—";
}

const inSandbox = (secid: string): boolean => props.sandboxSecids?.includes(secid) ?? false;

const fmtMaturity = (v: string | null): string => {
  if (!v) return "—";
  const [y, m, d] = v.split("-");
  return d && m && y ? `${d}.${m}.${y}` : v;
};

const arrow = (key: ScreenerSortKey): string => {
  if (props.sortKey !== key) return "";
  return props.sortDir === 1 ? " ↑" : " ↓";
};

/** Чип грейда: подпись A/B/C/R, ховер — расшифровка, клик — расчёт/причины. */
const GRADE_CHIP: Record<ScreenerItem["grade"], string> = { A: "A", B: "B", C: "C", REJECT: "R" };
const GRADE_HINT: Record<ScreenerItem["grade"], string> = {
  A: "A · Лидер (75–100): эталонный кандидат первой очереди",
  B: "B · Надёжный (55–74): допустимая альтернатива",
  C: "C · Допустимый (<55): надёжен по качеству, неэффективен по цене/издержкам",
  REJECT: "R · Отсев: провал жёсткого сита Knock-Out",
};
const gradeTitle = (item: ScreenerItem): string => {
  const base = `${GRADE_HINT[item.grade]} · ${item.score}/100`;
  return item.passedGates ? `${base}. Клик — расчёт балла` : `${base}\n${item.rejectReasonsRu.join("\n")}\nКлик — причины отсева`;
};

/** Компактные единицы в заголовках — значения без повторных «₽/б.п./млн». */
const yieldColTitle = (g: ScreenerGroup): string => {
  if (g === "funds") return "TER %";
  if (g === "gold") return "TCO %/г";
  if (g === "equities") return "RS 6M";
  if (g === "indices") return "6M год.";
  return "YTM %";
};

const col5Title = (g: ScreenerGroup): string =>
  g === "equities" ? "MaxDD 1Y" : g === "indices" ? "SMA-200" : "Лот ₽";

const col6Title = (g: ScreenerGroup): string =>
  g === "equities" ? "Дивы 5л" : g === "indices" ? "Режим" : "Оборот";

const col7Title = (g: ScreenerGroup): string =>
  g === "equities" ? "ADV день" : g === "indices" ? "MaxDD 1Y" : "Спред";

/** Ключ сортировки колонки 6/7: null — не сортируется. */
const col6Key = computed<ScreenerSortKey | null>(() =>
  isBond.value ? "volume" : null,
);
const col7Key = computed<ScreenerSortKey | null>(() =>
  props.group === "equities" ? "volume" : isBond.value ? "spread" : null,
);

const fmtCoupon = (v: number | null | undefined): string =>
  v === null || v === undefined ? "—" : v.toFixed(2);

const fmtSignedPct = (v: number | null | undefined): string =>
  v === null || v === undefined ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;

const fmtVol = (v: number | null): string => {
  if (v === null) return "—";
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)} млрд`;
  if (v >= 1_000_000) return `${Math.round(v / 1_000_000)} млн`;
  return formatNumber(v);
};
</script>

<template>
  <table class="data-table scr-table scr-compact">
    <thead>
      <tr>
        <th @click="emit('sort', 'score')" class="scr-sortable" title="Грейд и балл: ховер — расшифровка, клик по чипу — расчёт">Грейд{{ arrow("score") }}</th>
        <th>Инструмент</th>
        <th class="scr-cat">Категория</th>
        <th v-if="isBond" @click="emit('sort', 'maturity')" class="scr-sortable">Погаш.{{ arrow("maturity") }}</th>
        <template v-if="isBond">
          <th class="num scr-sortable" @click="emit('sort', 'coupon')" title="Размер купона, ₽ на одну выплату">Купон ₽{{ arrow("coupon") }}</th>
          <th class="num" title="Количество выплат в год">Вып./год</th>
          <th class="num scr-sortable" @click="emit('sort', 'period')" :title="`Суммарная нетто-доходность к погашению с реинвестом купонов под КС ЦБ; налог: ${taxLabel}`">Дох. период{{ arrow("period") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'simple')" title="Доходность за период ÷ срок в годах, без сложного процента; завышает на длинных сроках">Год. прост.{{ arrow("simple") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'effective')" title="Годизация по сложному проценту: (итог/вложено)^(365/дней)−1; корректно для сравнения с YTM">Год. эфф.{{ arrow("effective") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'duration')" title="Чувствительность цены к ставкам (лет): изменение цены ≈ −дюрация × Δставки; цвет — ранжирование в текущем списке">Дюрация, г.{{ arrow("duration") }}</th>
        </template>
        <th class="num scr-sortable" @click="emit('sort', 'yield')" :title="isBond ? 'Брутто-доходность к погашению от MOEX, без налога и реинвеста' : undefined">{{ yieldColTitle(props.group) }}{{ arrow("yield") }}</th>
        <th v-if="isBond" class="num scr-sortable" @click="emit('sort', 'lot')">{{ col5Title(props.group) }}{{ arrow("lot") }}</th>
        <th v-else class="num">{{ col5Title(props.group) }}</th>
        <th class="num" :class="{ 'scr-sortable': col6Key !== null }" @click="col6Key !== null && emit('sort', col6Key)">{{ col6Title(props.group) }}{{ col6Key !== null ? arrow(col6Key) : "" }}</th>
        <th class="num" :class="{ 'scr-sortable': col7Key !== null }" @click="col7Key !== null && emit('sort', col7Key)">{{ col7Title(props.group) }}{{ col7Key !== null ? arrow(col7Key) : "" }}</th>
        <th class="scr-add-col" title="Добавить в конструктор портфеля">+</th>
      </tr>
    </thead>
    <tbody>
      <tr v-if="props.items.length === 0">
        <td :colspan="columnCount" class="data-empty">Нет инструментов, прошедших жёсткое сито в выбранной категории.</td>
      </tr>
      <tr v-for="item in props.items" :key="item.secid" :class="{ 'scr-row-reject': !item.passedGates }">
        <td>
          <button type="button" class="scr-grade scr-grade-btn" :class="`scr-grade-${item.grade.toLowerCase()}`"
            :title="gradeTitle(item)" @click="emit('inspect', item)">
            {{ GRADE_CHIP[item.grade] }}
          </button>
        </td>
        <td>
          <div class="scr-name">{{ item.shortName }}</div>
          <div class="scr-secid mono">{{ item.secid }}</div>
        </td>
        <td class="scr-cat">{{ item.subCategoryRu }}</td>
        <td v-if="isBond" class="tabular-nums">{{ fmtMaturity(item.maturityDate) }}</td>
        <template v-if="isBond">
          <td class="num tabular-nums">{{ fmtCoupon(item.couponValueRub) }}</td>
          <td class="num tabular-nums">{{ item.couponPerYear !== null && item.couponPerYear !== undefined ? item.couponPerYear : "—" }}</td>
          <td class="num tabular-nums" :title="isReplacement ? 'не считается: купоны в валюте' : `Суммарная нетто-доходность к погашению с реинвестом купонов под КС ЦБ; налог: ${taxLabel}`">{{ fmtPct(netScenarios?.get(item.secid)?.periodYieldPercent) }}</td>
          <td class="num tabular-nums" :title="isReplacement ? 'не считается: купоны в валюте' : 'Доходность за период ÷ срок в годах, без сложного процента; завышает на длинных сроках'">{{ fmtPct(netScenarios?.get(item.secid)?.simpleAnnualPercent) }}</td>
          <td class="num tabular-nums" :title="isReplacement ? 'не считается: купоны в валюте' : 'Годизация по сложному проценту: (итог/вложено)^(365/дней)−1; корректно для сравнения с YTM'">{{ fmtPct(netScenarios?.get(item.secid)?.effectiveAnnualPercent) }}</td>
          <td class="num tabular-nums" :class="durationClass(item.durationYears)" title="Чувствительность цены к ставкам (лет): изменение цены ≈ −дюрация × Δставки; цвет — ранжирование в текущем списке">{{ item.durationYears !== null ? item.durationYears.toFixed(1) : "—" }}</td>
        </template>
        <td class="num tabular-nums" :title="isBond ? 'Брутто-доходность к погашению от MOEX, без налога и реинвеста' : undefined">
          <template v-if="props.group === 'equities'">{{ fmtSignedPct(item.rs6mPercent) }}</template>
          <template v-else>{{ item.yieldOrTerPercent !== null ? item.yieldOrTerPercent.toFixed(2) : "—" }}</template>
        </td>
        <td class="num tabular-nums">
          <template v-if="props.group === 'equities'">
            {{ item.maxDrawdown1yPercent !== null && item.maxDrawdown1yPercent !== undefined ? `${item.maxDrawdown1yPercent.toFixed(1)}` : "—" }}
          </template>
          <template v-else-if="props.group === 'indices'">
            {{ item.sma200Ratio !== null && item.sma200Ratio !== undefined ? `×${item.sma200Ratio.toFixed(2)}` : "—" }}
          </template>
          <template v-else>{{ item.lotCostRub !== null ? formatNumber(item.lotCostRub) : "—" }}</template>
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
            {{ item.maxDrawdown1yPercent !== null && item.maxDrawdown1yPercent !== undefined ? `${item.maxDrawdown1yPercent.toFixed(1)}` : "—" }}
          </template>
          <template v-else>{{ item.spreadBps !== null ? item.spreadBps : "—" }}</template>
        </td>
        <td class="scr-add-col">
          <button v-if="props.group !== 'indices' && item.passedGates" type="button"
            class="btn btn-sm scr-add-btn" :class="inSandbox(item.secid) ? 'scr-add-btn-in' : 'btn-secondary'"
            :title="inSandbox(item.secid) ? `Уже в конструкторе — клик уберёт ${item.secid}` : `Добавить ${item.secid} в конструктор`"
            @click="inSandbox(item.secid) ? emit('removeSandbox', item) : emit('addSandbox', item)">
            {{ inSandbox(item.secid) ? "✓" : "+" }}
          </button>
        </td>
      </tr>
    </tbody>
  </table>
</template>
