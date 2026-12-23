<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { formatNumber } from "@shared/format";
import { activateTab } from "../../ui/tabs";
import type { ScreenerGroup, ScreenerItem } from "@shared/screener-types";
import type { NetScenarioResult, ScreenerTaxMode } from "@shared/bond-net-scenarios";
import type { ScreenerSortKey } from "./useScreener";

const props = defineProps<{
  items: ScreenerItem[];
  group: ScreenerGroup;
  sandboxSecids?: string[];
  selectedSecid?: string | null;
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
const isRubBond = computed(() => props.group === "ofz" || props.group === "corp_bonds");
function openBondCalc(secid: string): void {
  activateTab("bonds");
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("bond:open", { detail: { secid } })));
}
const isCorpBonds = computed(() => props.group === "corp_bonds");
const columnCount = computed(() => (isCorpBonds.value ? 17 : isRubBond.value ? 16 : isBond.value ? 15 : 7));

const SEVERITY_CLASS: Record<string, string> = { high: "scr-gspread-high", elevated: "scr-gspread-elevated", calm: "scr-gspread-calm", na: "" };
/** Tooltip колонки «G-спред»: спред, implied PD и дисклеймер риск-нейтральной оценки. */
const gspreadTitle = (item: ScreenerItem): string => {
  const s = item.creditStress;
  if (!s?.applicable) return "G-спред над КБД неприменим";
  const pd1y = s.impliedAnnualPd !== null ? `${(s.impliedAnnualPd * 100).toFixed(2)} %` : "—";
  const pdCum = s.impliedCumulativePd !== null ? `${(s.impliedCumulativePd * 100).toFixed(2)} %` : "—";
  const flags = s.flags.length > 0 ? `\nФлаги: ${s.flags.map((f) => f.labelRu).join("; ")}` : "";
  return `G-спред ${s.gSpreadBps} б.п. над КБД ЦБ\nImplied PD: 1г ${pd1y} · за ${s.horizonYears?.toFixed(2) ?? "—"} г. ${pdCum}${flags}\nРиск-нейтральная оценка рынка из кредитного спреда: включает премии за ликвидность и риск, не является истинной вероятностью дефолта.`;
};

const TAX_LABEL: Record<ScreenerTaxMode, string> = { standard: "Стандарт (13%)", ldv: "ЛДВ (≥3 л.)", iis3: "ИИС-3 (0%)" };
const taxLabel = computed(() => TAX_LABEL[props.taxMode ?? "standard"]);
const isReplacement = computed(() => props.group === "replacement");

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

/** Ширина колонки «Инструмент» — по самой длинной записи, но не шире нужного. */
const COLUMN_PADDING_PX = 18;
const MIN_COLUMN_PX = 96;
const MAX_COLUMN_PX = 200;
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
const tableEl = ref<HTMLTableElement | null>(null);
const instrumentColumnWidth = ref<string | undefined>(undefined);

/**
 * Ширина колонки «Инструмент» — по самой длинной записи (название или ISIN).
 * Текст меряется Range'ом по отрендеренному узлу: ширина не зависит от обрезки
 * ячейки и учитывает реально загруженный шрифт.
 */
function measureInstrumentColumn(): void {
  const root = tableEl.value;
  if (!root) return;
  let max = 0;
  for (const el of root.querySelectorAll<HTMLElement>(".scr-name, .scr-secid")) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const width = range.getBoundingClientRect().width;
    if (width > max) max = width;
  }
  if (max <= 0) return;
  const width = Math.min(Math.max(Math.ceil(max) + COLUMN_PADDING_PX, MIN_COLUMN_PX), MAX_COLUMN_PX);
  instrumentColumnWidth.value = `${width}px`;
}

onMounted(() => {
  void nextTick(measureInstrumentColumn);
});

watch(() => props.items, () => {
  void nextTick(measureInstrumentColumn);
});
</script>

<template>
  <table ref="tableEl" class="data-table scr-table scr-compact"
    :style="{ '--scr-instrument-col': instrumentColumnWidth }">
    <thead>
      <tr>
        <th @click="emit('sort', 'score')" class="scr-sortable" title="Грейд и балл: ховер — расшифровка, клик по чипу — расчёт">Грейд{{ arrow("score") }}</th>
        <th>Инструмент</th>
        <th v-if="isRubBond" class="scr-add-col" title="Открыть в калькуляторе облигаций"></th>
        <th class="scr-cat">Категория</th>
        <th v-if="isBond" @click="emit('sort', 'maturity')" class="scr-sortable">Погаш.{{ arrow("maturity") }}</th>
        <template v-if="isBond">
          <th class="num scr-sortable" @click="emit('sort', 'duration')" title="Чувствительность цены к ставкам (лет): изменение цены ≈ −дюрация × Δставки">Дюрация, г.{{ arrow("duration") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'coupon')" title="Размер купона, ₽ на одну выплату">Купон ₽{{ arrow("coupon") }}</th>
          <th class="num" title="Количество выплат в год">Вып./год</th>
          <th class="num scr-sortable" @click="emit('sort', 'period')" :title="`Суммарная нетто-доходность к погашению с реинвестом купонов под КС ЦБ; налог: ${taxLabel}`">Дох. период{{ arrow("period") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'simple')" title="Доходность за период ÷ срок в годах, без сложного процента; завышает на длинных сроках">Год. прост.{{ arrow("simple") }}</th>
          <th class="num scr-sortable" @click="emit('sort', 'effective')" title="Годизация по сложному проценту: (итог/вложено)^(365/дней)−1; корректно для сравнения с YTM">Год. эфф.{{ arrow("effective") }}</th>
        </template>
        <th v-if="isCorpBonds" class="num scr-sortable" @click="emit('sort', 'gspread')"
          title="Кредитный спред доходности над КБД ЦБ (б.п.): клик — сортировка по убыванию, ховер — implied PD и дисклеймер">G-спред{{ arrow("gspread") }}</th>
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
      <tr v-for="item in props.items" :key="item.secid"
        :class="{ 'scr-row-reject': !item.passedGates, 'scr-row-selected': item.secid === props.selectedSecid, 'scr-row-in-sandbox': inSandbox(item.secid) }">
        <td>
          <button type="button" class="scr-grade scr-grade-btn" :class="`scr-grade-${item.grade.toLowerCase()}`"
            :title="gradeTitle(item)" @click="emit('inspect', item)">
            {{ GRADE_CHIP[item.grade] }}
          </button>
        </td>
        <td>
          <!-- Название и ISIN могут не поместиться: обрезка с многоточием + полное значение в title. -->
          <div class="scr-name" :title="item.shortName">{{ item.shortName }}</div>
          <div class="scr-secid mono" :title="item.secid">{{ item.secid }}</div>
        </td>
        <td v-if="isRubBond" class="scr-add-col">
          <button type="button" class="btn btn-secondary btn-sm scr-add-btn"
            title="Открыть в калькуляторе облигаций" @click="openBondCalc(item.secid)">↗</button>
        </td>
        <td class="scr-cat">{{ props.group === "corp_bonds" ? item.subCategoryRu.replace(/^Корпорат\s+/i, "") : item.subCategoryRu }}</td>
        <td v-if="isBond" class="tabular-nums">{{ fmtMaturity(item.maturityDate) }}</td>
        <template v-if="isBond">
          <td class="num tabular-nums" title="Чувствительность цены к ставкам (лет): изменение цены ≈ −дюрация × Δставки">{{ item.durationYears !== null ? item.durationYears.toFixed(1) : "—" }}</td>
          <td class="num tabular-nums">{{ fmtCoupon(item.couponValueRub) }}</td>
          <td class="num tabular-nums">{{ item.couponPerYear !== null && item.couponPerYear !== undefined ? item.couponPerYear : "—" }}</td>
          <td class="num tabular-nums" :title="isReplacement ? 'не считается: купоны в валюте' : `Суммарная нетто-доходность к погашению с реинвестом купонов под КС ЦБ; налог: ${taxLabel}`">{{ fmtPct(netScenarios?.get(item.secid)?.periodYieldPercent) }}</td>
          <td class="num tabular-nums" :title="isReplacement ? 'не считается: купоны в валюте' : 'Доходность за период ÷ срок в годах, без сложного процента; завышает на длинных сроках'">{{ fmtPct(netScenarios?.get(item.secid)?.simpleAnnualPercent) }}</td>
          <td class="num tabular-nums" :title="isReplacement ? 'не считается: купоны в валюте' : 'Годизация по сложному проценту: (итог/вложено)^(365/дней)−1; корректно для сравнения с YTM'">{{ fmtPct(netScenarios?.get(item.secid)?.effectiveAnnualPercent) }}</td>
        </template>
        <td v-if="isCorpBonds" class="num tabular-nums" :title="gspreadTitle(item)">
          <span v-if="item.creditStress?.applicable && item.creditStress.gSpreadBps !== null"
            :class="SEVERITY_CLASS[item.creditStress.severity]">{{ item.creditStress.gSpreadBps }}</span>
          <span v-else class="scr-gspread-na" title="Рублёвая КБД к бумаге неприменима">—</span>
        </td>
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
