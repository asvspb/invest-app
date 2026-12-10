import { computed, onMounted, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import type { ScreenerCounts, ScreenerGroup, ScreenerItem, ScreenerResponse } from "@shared/screener-types";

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

async function fetchScreenerData(
  group: ScreenerGroup,
  horizon: number,
  refresh: boolean,
): Promise<ScreenerResponse> {
  const qs = new URLSearchParams({
    group,
    horizon: String(horizon),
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

export function useScreener() {
  const activeGroup = ref<ScreenerGroup>("ofz");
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
      const resp = await fetchScreenerData(activeGroup.value, horizonYears.value, refresh);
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
  const visibleItems = computed<ScreenerItem[]>(() =>
    showRejected.value ? scopedItems.value : scopedItems.value.filter((item) => item.passedGates),
  );

  watch(activeGroup, () => void load(false));
  watch(horizonYears, () => {
    if (activeGroup.value === "ofz" || activeGroup.value === "gold") void load(false);
  });
  onMounted(() => void load(false));

  return {
    activeGroup,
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
