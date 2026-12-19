<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { formatNumber } from "@shared/format";
import { formatFloaterFormulaRu } from "@shared/floater-benchmark";
import { activateTab } from "../../ui/tabs";
import type {
  SandboxAccount,
  SandboxDraftRow,
  SandboxRowResult,
  SandboxSearchItem,
  SandboxSecuritySpec,
} from "@shared/sandbox-types";

const props = defineProps<{
  draftRows: SandboxDraftRow[];
  simRows: SandboxRowResult[];
  specs: Record<string, SandboxSecuritySpec>;
  totalWeightPercent: number;
  searchResults: SandboxSearchItem[];
  searching: boolean;
}>();

const emit = defineEmits<{
  search: [query: string];
  add: [secid: string];
  remove: [secid: string];
  weight: [secid: string, value: number];
  account: [secid: string, value: SandboxAccount];
  presetV24: [];
  normalize: [];
  clear: [];
}>();

const searchQuery = ref("");
const showDropdown = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | null = null;

function onSearchInput(): void {
  showDropdown.value = true;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => emit("search", searchQuery.value), 250);
}

function pickSearchItem(item: SandboxSearchItem): void {
  emit("add", item.secid);
  searchQuery.value = "";
  showDropdown.value = false;
}

const UI_TEXT = {
  floaterBadge: "флоатер",
  unsupportedFloaterBadge: "флоатер · не моделируется по КС",
  unsupportedFloaterTitle: "Бенчмарк купона не КС/RUONIA (CPI/OTHER), валютный выпуск или амортизация: "
    + "купоны берутся из ISS как есть без пересчёта по кривой КС; тело на выходе — текущая чистая цена + НКД.",
};
const isFloaterRow = (secid: string): boolean => props.specs[secid]?.couponModel === "floating";
const floaterBadgeText = (secid: string): string => {
  const spec = props.specs[secid];
  return spec?.floaterBenchmark != null && spec.floaterSpreadPp != null
    ? `флоатер (${formatFloaterFormulaRu(spec.floaterBenchmark, spec.floaterSpreadPp)})`
    : UI_TEXT.floaterBadge;
};
const isUnsupportedFloaterRow = (secid: string): boolean =>
  props.specs[secid]?.couponModel === "floating_unsupported";

const BOND_CALC_CLASSES = new Set(["ofz_pd", "ofz_floater", "ofz_in", "corporate_bonds"]);
const canOpenBondCalc = (secid: string): boolean => {
  const spec = props.specs[secid];
  return !!spec && spec.currency === "RUB" && BOND_CALC_CLASSES.has(spec.assetClass);
};
function openBondCalc(secid: string): void {
  activateTab("bonds");
  requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("bond:open", { detail: { secid } })));
}

const simBySecid = computed(() => new Map(props.simRows.map((r) => [r.secid, r])));

const GROUP_ORDER: ReadonlyArray<{ key: string; label: string }> = [
  { key: "money_market", label: "Денежный рынок" },
  { key: "ofz_pd", label: "ОФЗ-ПД" },
  { key: "ofz_floater", label: "ОФЗ-ПК (флоатеры)" },
  { key: "ofz_in", label: "ОФЗ-ИН" },
  { key: "corporate_bonds", label: "Корп. облигации" },
  { key: "replacement_bonds", label: "Замещающие" },
  { key: "gold", label: "Золото" },
  { key: "equities", label: "Акции" },
];

const groupedRows = computed(() => {
  const buckets = new Map<string, SandboxDraftRow[]>();
  for (const row of props.draftRows) {
    const cls = props.specs[row.secid]?.assetClass ?? "other";
    const list = buckets.get(cls);
    if (list) list.push(row);
    else buckets.set(cls, [row]);
  }
  const out: Array<{ key: string; label: string; rows: SandboxDraftRow[]; totalWeight: number }> = [];
  for (const g of GROUP_ORDER) {
    const rows = buckets.get(g.key);
    if (rows && rows.length > 0) {
      out.push({ key: g.key, label: g.label, rows, totalWeight: rows.reduce((s, r) => s + r.weightPercent, 0) });
      buckets.delete(g.key);
    }
  }
  for (const [key, rows] of buckets) {
    out.push({ key, label: "Прочее", rows, totalWeight: rows.reduce((s, r) => s + r.weightPercent, 0) });
  }
  return out;
});
const isBalanced = computed(() => Math.abs(props.totalWeightPercent - 100) < 0.05);
const fmtLotCost = (n: number): string => (n < 100 ? n.toFixed(4).replace(".", ",") : formatNumber(Math.round(n)));

// LMB drag slider scrubbing (same UX pattern as AdvisorAllocationTable)
const SCRUB_PX_PER_PCT = 3;
const scrubbingSecid = ref<string | null>(null);
let scrubState: { secid: string; startX: number; startWeight: number; last: number } | null = null;

function onScrubMove(event: PointerEvent): void {
  if (!scrubState) return;
  const step = event.shiftKey ? 0.5 : 1;
  const raw = scrubState.startWeight + (event.clientX - scrubState.startX) / SCRUB_PX_PER_PCT;
  const snapped = Math.round(raw / step) * step;
  const next = Math.max(0, Math.min(100, snapped));
  if (next !== scrubState.last) {
    scrubState.last = next;
    emit("weight", scrubState.secid, next);
  }
}

function stopScrub(): void {
  if (!scrubState) return;
  scrubState = null;
  scrubbingSecid.value = null;
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
  window.removeEventListener("pointermove", onScrubMove);
  window.removeEventListener("pointerup", stopScrub);
  window.removeEventListener("pointercancel", stopScrub);
}

function onWeightPointerDown(row: SandboxDraftRow, event: PointerEvent): void {
  if (event.button !== 0) return;
  if ((event.target as HTMLElement | null)?.closest("input, select, button")) return;
  event.preventDefault();
  scrubState = { secid: row.secid, startX: event.clientX, startWeight: row.weightPercent, last: row.weightPercent };
  scrubbingSecid.value = row.secid;
  document.body.style.cursor = "ew-resize";
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", onScrubMove);
  window.addEventListener("pointerup", stopScrub);
  window.addEventListener("pointercancel", stopScrub);
}

onUnmounted(() => {
  stopScrub();
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <section class="sbx-basket-card">
    <div class="sbx-basket-toolbar">
      <div class="sbx-search-wrap">
        <input v-model="searchQuery" type="search" class="form-control sbx-search-input"
          placeholder="Добавить бумагу по тикеру или названию (LQDT, SU26242, SBER, GLDRUB_TOM)…"
          @input="onSearchInput" @focus="showDropdown = true"
          @keydown.escape="showDropdown = false" @blur="showDropdown = false">
        <div v-if="showDropdown && searchQuery.trim().length >= 2" class="sbx-search-dd">
          <div v-if="props.searching" class="sbx-dd-empty">Поиск на MOEX ISS…</div>
          <div v-else-if="props.searchResults.length === 0" class="sbx-dd-empty">Ничего не найдено</div>
          <button v-for="item in props.searchResults" :key="item.secid" type="button"
            class="sbx-dd-item" @mousedown.prevent="pickSearchItem(item)">
            <span class="mono">{{ item.secid }}</span>
            <span class="sbx-dd-name">{{ item.shortName }}</span>
            <span class="sbx-dd-grp">{{ item.groupRu }}</span>
          </button>
        </div>
      </div>

      <div class="sbx-toolbar-actions">
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('presetV24')">Эталон v2.4</button>
        <button v-if="!isBalanced && props.draftRows.length > 0" type="button"
          class="btn btn-primary btn-sm" @click="emit('normalize')">
          Нормализовать к 100 %
        </button>
        <button v-if="props.draftRows.length > 0" type="button"
          class="btn btn-secondary btn-sm" @click="emit('clear')">Очистить</button>
      </div>
    </div>

    <div class="sbx-sum-strip" :class="{ balanced: isBalanced }">
      <span>Сумма целевых долей: <strong class="tabular-nums">{{ props.totalWeightPercent.toFixed(1) }} %</strong></span>
      <span v-if="!isBalanced" class="sbx-sum-warn">
        Отклонение от 100 %: {{ (props.totalWeightPercent - 100).toFixed(1) }} п.п. (свободный кэш учитывается под 0 %)
      </span>
      <span v-else class="sbx-muted">Зажмите ЛКМ на полосе доли и тяните влево/вправо</span>
    </div>

    <div class="table-scroll">
      <table class="data-table sbx-table">
        <thead>
          <tr>
            <th>Инструмент</th>
            <th>Счёт</th>
            <th class="sbx-col-weight">Доля (ЛКМ-слайдер)</th>
            <th class="num">Лот, ₽</th>
            <th class="num">Лоты / шт.</th>
            <th class="num">Вложено, ₽</th>
            <th class="num">Купоны/дивы, ₽</th>
            <th class="num">Итог брутто, ₽</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="props.draftRows.length === 0">
            <td colspan="9" class="data-empty">Корзина пуста — добавьте бумаги через поиск, «Эталон v2.4» или из вкладки «Рейтинг».</td>
          </tr>
          <template v-for="group in groupedRows" :key="group.key">
            <tr class="sbx-group-row">
              <td colspan="9">{{ group.label }} · <strong>{{ group.totalWeight.toFixed(1) }} %</strong></td>
            </tr>
            <tr v-for="row in group.rows" :key="row.secid">
            <td>
              <div class="sbx-sec-name">{{ props.specs[row.secid]?.shortName ?? row.secid }}</div>
              <div class="sbx-sec-meta mono">
                {{ row.secid }}
                <template v-if="props.specs[row.secid]?.ytmPercent"> · YTM {{ props.specs[row.secid]!.ytmPercent!.toFixed(1) }}%</template>
                <template v-else-if="props.specs[row.secid]?.terPercent"> · TER {{ props.specs[row.secid]!.terPercent.toFixed(2) }}%</template>
                <template v-if="isFloaterRow(row.secid)"> · {{ floaterBadgeText(row.secid) }}</template>
                <span v-else-if="isUnsupportedFloaterRow(row.secid)" class="sbx-warn-badge"
                  :title="UI_TEXT.unsupportedFloaterTitle"> · {{ UI_TEXT.unsupportedFloaterBadge }}</span>
              </div>
            </td>
            <td>
              <select class="form-control form-select sbx-acc-select" :value="row.account"
                @change="emit('account', row.secid, ($event.target as HTMLSelectElement).value as SandboxAccount)">
                <option value="iis3">ИИС-3</option>
                <option value="bs">БС</option>
              </select>
            </td>
            <td class="sbx-scrub-cell" :class="{ 'is-scrubbing': scrubbingSecid === row.secid }"
              @pointerdown="onWeightPointerDown(row, $event)">
              <div class="sbx-scrub-track">
                <div class="sbx-scrub-fill" :style="{ width: `${Math.min(100, row.weightPercent)}%` }"></div>
              </div>
              <div class="sbx-scrub-controls">
                <input type="number" class="form-control sbx-weight-input tabular-nums" min="0" max="100" step="0.5"
                  :value="row.weightPercent"
                  @change="emit('weight', row.secid, Number(($event.target as HTMLInputElement).value) || 0)">
                <span class="sbx-pct-sign">%</span>
                <span v-if="simBySecid.get(row.secid)" class="sbx-actual-pct tabular-nums">
                  факт {{ simBySecid.get(row.secid)!.actualWeightPercent }}%
                </span>
              </div>
            </td>
            <td class="num tabular-nums">
              {{ props.specs[row.secid] ? fmtLotCost(props.specs[row.secid]!.dirtyLotCostRub) : "…" }}
            </td>
            <td class="num tabular-nums">
              <template v-if="simBySecid.get(row.secid)">
                {{ simBySecid.get(row.secid)!.lots }} / {{ simBySecid.get(row.secid)!.quantity }}
              </template>
              <template v-else>—</template>
            </td>
            <td class="num tabular-nums">
              {{ simBySecid.get(row.secid) ? formatNumber(simBySecid.get(row.secid)!.investedRub) : "—" }}
            </td>
            <td class="num tabular-nums">
              {{ simBySecid.get(row.secid) ? formatNumber(simBySecid.get(row.secid)!.couponsAndDivsGrossRub) : "—" }}
            </td>
            <td class="num tabular-nums">
              <strong v-if="simBySecid.get(row.secid)">{{ formatNumber(simBySecid.get(row.secid)!.grossTotalEndRub) }}</strong>
              <template v-else>—</template>
            </td>
            <td class="num">
              <button v-if="canOpenBondCalc(row.secid)" type="button" class="btn btn-secondary btn-sm"
                title="Открыть в калькуляторе облигаций" @click="openBondCalc(row.secid)">↗</button>
              <button type="button" class="btn btn-secondary btn-sm" title="Удалить из корзины"
                @click="emit('remove', row.secid)">✕</button>
            </td>
          </tr>
          </template>
        </tbody>
      </table>
    </div>
  </section>
</template>
