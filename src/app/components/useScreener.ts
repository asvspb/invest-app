import { computed, onMounted, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import type { ScreenerGroup, ScreenerItem, ScreenerResponse } from "@shared/screener-types";

export const SCREENER_GROUPS: ReadonlyArray<{ id: ScreenerGroup; label: string }> = [
  { id: "ofz", label: "ОФЗ" },
  { id: "funds", label: "Фонды (БПИФ)" },
  { id: "replacement", label: "Замещающие" },
  { id: "gold", label: "Золото" },
];

export const FUND_SUBFILTERS = [
  { id: "all", label: "Все" },
  { id: "денежного рынка", label: "Денежный рынок" },
  { id: "золото", label: "Золото" },
  { id: "облигаций", label: "Облигации" },
  { id: "акций", label: "Акции" },
] as const;

const API_TIMEOUT_MS = 12_000;

export function useScreener() {
  const activeGroup = ref<ScreenerGroup>("ofz");
  const horizonYears = ref(4);
  const showRejected = ref(false);
  const fundFilter = ref<string>("all");
  const loading = ref(false);
  const errorText = ref("");
  const data = ref<ScreenerResponse | null>(null);
  const selectedItem = ref<ScreenerItem | null>(null);

  async function load(refresh = false): Promise<void> {
    loading.value = true;
    errorText.value = "";
    try {
      const qs = new URLSearchParams({
        group: activeGroup.value,
        horizon: String(horizonYears.value),
        ...(refresh ? { refresh: "1" } : {}),
      });
      data.value = await apiRequestJson<ScreenerResponse>(`/api/screener?${qs.toString()}`, {
        timeoutMs: API_TIMEOUT_MS,
      });
    } catch (err) {
      errorText.value = (err as Error).message || "Не удалось загрузить данные рейтинга";
    } finally {
      loading.value = false;
    }
  }

  const visibleItems = computed<ScreenerItem[]>(() => {
    const items = data.value?.items ?? [];
    const byReject = showRejected.value ? items : items.filter((item) => item.passedGates);
    if (activeGroup.value !== "funds" || fundFilter.value === "all") return byReject;
    return byReject.filter((item) => item.subCategoryRu.toLowerCase().includes(fundFilter.value));
  });

  function setGroup(group: ScreenerGroup): void {
    activeGroup.value = group;
    selectedItem.value = null;
  }

  function setHorizon(value: number): void {
    horizonYears.value = Math.min(15, Math.max(1, Math.round(value) || 4));
  }

  watch([activeGroup, horizonYears], () => {
    void load(false);
  });

  onMounted(() => {
    void load(false);
  });

  return {
    activeGroup,
    horizonYears,
    showRejected,
    fundFilter,
    loading,
    errorText,
    data,
    visibleItems,
    selectedItem,
    setGroup,
    setHorizon,
    refreshAll: () => load(true),
    openDetails: (item: ScreenerItem) => {
      selectedItem.value = item;
    },
    closeDetails: () => {
      selectedItem.value = null;
    },
  };
}
