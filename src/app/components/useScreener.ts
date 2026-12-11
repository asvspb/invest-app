import { computed, onMounted, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import type { ScreenerCounts, ScreenerGroup, ScreenerItem, ScreenerResponse, ScreenerStrategyMode } from "@shared/screener-types";

export const SCREENER_GROUPS: ReadonlyArray<{ id: ScreenerGroup; label: string }> = [
  { id: "ofz", label: "ОФЗ" },
  { id: "corp_bonds", label: "Корп. бонды" },
  { id: "replacement", label: "Замещающие" },
  { id: "funds", label: "Фонды (БПИФ)" },
  { id: "gold", label: "Золото" },
  { id: "equities", label: "Акции" },
  { id: "indices", label: "Индексы" },
];

export const FUND_SUBFILTERS = [
  { id: "all", label: "Все" },
  { id: "денежного рынка", label: "Денежный рынок" },
  { id: "золото", label: "Золото" },
  { id: "облигаций", label: "Облигации" },
  { id: "акций", label: "Акции" },
] as const;

const API_TIMEOUT_MS = 25_000;
const STRATEGY_MODE_STORAGE_KEY = "screener-strategy-mode";
const STRATEGY_MODES: ReadonlySet<string> = new Set(["active", "htm"]);

export const BOND_SCREENER_GROUPS: ReadonlySet<ScreenerGroup> = new Set(["ofz", "corp_bonds", "replacement"]);

function loadStrategyMode(): ScreenerStrategyMode {
  try {
    const raw = localStorage.getItem(STRATEGY_MODE_STORAGE_KEY);
    return raw !== null && STRATEGY_MODES.has(raw) ? (raw as ScreenerStrategyMode) : "active";
  } catch {
    return "active";
  }
}

async function fetchScreenerData(
  group: ScreenerGroup,
  horizon: number,
  refresh: boolean,
  mode: ScreenerStrategyMode,
): Promise<ScreenerResponse> {
  const qs = new URLSearchParams({
    group,
    horizon: String(horizon),
    mode,
    ...(refresh ? { refresh: "1" } : {}),
  });
  return apiRequestJson<ScreenerResponse>(`/api/screener?${qs.toString()}`, {
    timeoutMs: API_TIMEOUT_MS,
  });
}

function countGrades(items: ScreenerItem[]): ScreenerCounts {
  return {
    total: items.length,
    gradeA: items.filter((x) => x.grade === "A").length,
    gradeB: items.filter((x) => x.grade === "B").length,
    gradeC: items.filter((x) => x.grade === "C").length,
    rejected: items.filter((x) => x.grade === "REJECT").length,
  };
}

export type ScreenerSortKey =
  | "default" | "score" | "yield" | "maturity" | "lot" | "volume" | "spread"
  | "coupon" | "rate";

/** Ключи, для которых первый клик сортирует по убыванию. */
const SORT_DESC_FIRST = new Set<ScreenerSortKey>(["score", "yield", "volume", "spread", "lot", "coupon", "rate"]);

function sortValue(item: ScreenerItem, key: ScreenerSortKey): number | string | null {
  switch (key) {
    case "score": return item.score;
    case "yield":
      return item.rs6mPercent ?? item.yieldOrTerPercent;
    case "maturity": return item.maturityDate;
    case "lot": return item.lotCostRub;
    case "volume": return item.dailyVolumeRub;
    case "spread": return item.spreadBps;
    case "coupon": return item.couponValueRub ?? null;
    case "rate": return item.couponRatePercent ?? null;
    default: return null;
  }
}

export function useScreener() {
  const activeGroup = ref<ScreenerGroup>("ofz");
  const strategyMode = ref<ScreenerStrategyMode>(loadStrategyMode());
  const sortKey = ref<ScreenerSortKey>("default");
  const sortDir = ref<1 | -1>(1);
  const horizonYears = ref(4);
  const showRejected = ref(false);
  const fundFilter = ref<string>("all");
  const loading = ref(false);
  const errorText = ref("");
  const data = ref<ScreenerResponse | null>(null);
  const selectedItem = ref<ScreenerItem | null>(null);
  let reqSeq = 0;

  async function load(refresh = false): Promise<void> {
    const seq = ++reqSeq;
    loading.value = true;
    errorText.value = "";
    try {
      const resp = await fetchScreenerData(activeGroup.value, horizonYears.value, refresh, strategyMode.value);
      if (seq !== reqSeq) return;
      data.value = resp;
    } catch (err) {
      if (seq !== reqSeq) return;
      errorText.value = (err as Error).message || "Не удалось загрузить данные рейтинга";
    } finally {
      if (seq === reqSeq) loading.value = false;
    }
  }

  const scopedItems = computed<ScreenerItem[]>(() => {
    const items = data.value?.items ?? [];
    if (activeGroup.value !== "funds" || fundFilter.value === "all") return items;
    return items.filter((item) => item.subCategoryRu.toLowerCase().includes(fundFilter.value));
  });

  const summaryCounts = computed<ScreenerCounts>(() => countGrades(scopedItems.value));
  const visibleItems = computed<ScreenerItem[]>(() => {
    const items = showRejected.value
      ? scopedItems.value
      : scopedItems.value.filter((item) => item.passedGates);
    const key = sortKey.value;
    if (key === "default") return items;
    const dir = sortDir.value;
    return [...items].sort((a, b) => {
      const va = sortValue(a, key);
      const vb = sortValue(b, key);
      if (va === null && vb === null) return 0;
      if (va === null) return 1; // пустые значения — всегда в конце
      if (vb === null) return -1;
      const cmp = typeof va === "string" ? va.localeCompare(vb as string) : (va as number) - (vb as number);
      return cmp * dir;
    });
  });

  function setSort(key: ScreenerSortKey): void {
    if (sortKey.value === key) {
      sortDir.value = (sortDir.value * -1) as 1 | -1;
      return;
    }
    sortKey.value = key;
    sortDir.value = SORT_DESC_FIRST.has(key) ? -1 : 1;
  }

  watch(activeGroup, () => void load(false));
  watch(strategyMode, (mode) => {
    try {
      localStorage.setItem(STRATEGY_MODE_STORAGE_KEY, mode);
    } catch {
      // localStorage недоступен (приватный режим) — режим просто не сохранится
    }
    if (BOND_SCREENER_GROUPS.has(activeGroup.value)) void load(false);
  });
  watch(horizonYears, () => {
    if (activeGroup.value === "ofz" || activeGroup.value === "gold") void load(false);
  });
  onMounted(() => void load(false));

  return {
    activeGroup,
    sortKey,
    sortDir,
    setSort,
    strategyMode,
    setStrategyMode: (mode: ScreenerStrategyMode) => { strategyMode.value = mode; },
    horizonYears,
    showRejected,
    fundFilter,
    loading,
    errorText,
    data,
    summaryCounts,
    visibleItems,
    selectedItem,
    setGroup: (group: ScreenerGroup) => { activeGroup.value = group; selectedItem.value = null; },
    setHorizon: (value: number) => { horizonYears.value = Math.min(15, Math.max(1, Math.round(value) || 4)); },
    refreshAll: () => load(true),
    openDetails: (item: ScreenerItem) => { selectedItem.value = item; },
    closeDetails: () => { selectedItem.value = null; },
  };
}
