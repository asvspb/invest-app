<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { formatNumber } from "@shared/format";
import { ASSET_CLASSES } from "@shared/advisor-portfolio";
import type { MuByClass } from "@shared/portfolio-mu";
import type { Allocation, AssetClassId } from "@shared/advisor-types";

const props = defineProps<{ allocation: Allocation; capitalRub: number; mu: MuByClass }>();
const emit = defineEmits<{ share: [id: AssetClassId, value: number] }>();

const ids = Object.keys(ASSET_CLASSES) as AssetClassId[];
const rub = (v: number): string => formatNumber(v) + " ₽";
const pct = (v: number): string => (v * 100).toFixed(2);
const tag = (id: AssetClassId): string => (props.mu[id].provenance === "fact" ? "факт" : "модель");
const onChange = (id: AssetClassId, event: Event): void => {
  const value = Number((event.target as HTMLInputElement).value);
  emit("share", id, Number.isNaN(value) ? 0 : value);
};

/** Полоса целостности суммы долей: Σ≠100% видна сразу, не только внизу аудита §17. */
const totalPercent = computed(() =>
  ids.reduce((acc, id) => acc + (props.allocation[id] ?? 0), 0),
);
const isBalanced = computed(() => Math.abs(totalPercent.value - 100) < 0.01);
const totalRub = computed(() => Math.round((props.capitalRub * totalPercent.value) / 100));
const fillWidth = computed(() =>
  `${Math.min(100, Math.max(0, totalPercent.value))}%`,
);
const deltaText = computed(() =>
  isBalanced.value
    ? ""
    : `нужно 100 % · ${totalPercent.value > 100 ? "+" : ""}${(totalPercent.value - 100).toFixed(0)} п.п.`,
);

const SCRUB_PX_PER_PCT = 3;
const scrubbingId = ref<AssetClassId | null>(null);
let scrubState: { id: AssetClassId; startX: number; startShare: number; last: number } | null = null;

function onScrubMove(event: PointerEvent): void {
  if (!scrubState) return;
  const raw = scrubState.startShare + (event.clientX - scrubState.startX) / SCRUB_PX_PER_PCT;
  const next = Math.max(0, Math.min(100, Math.round(raw)));
  if (next !== scrubState.last) {
    scrubState.last = next;
    emit("share", scrubState.id, next);
  }
}

function suppressContextMenu(event: MouseEvent): void {
  event.preventDefault();
}

function stopScrub(): void {
  if (!scrubState) return;
  scrubState = null;
  scrubbingId.value = null;
  document.body.style.cursor = "";
  document.body.style.userSelect = "";
  window.removeEventListener("pointermove", onScrubMove);
  window.removeEventListener("pointerup", stopScrub);
  window.removeEventListener("pointercancel", stopScrub);
  window.setTimeout(() => window.removeEventListener("contextmenu", suppressContextMenu, true), 0);
}

function onRowPointerDown(id: AssetClassId, event: PointerEvent): void {
  if (event.button !== 2) return;
  if ((event.target as HTMLElement | null)?.closest("input")) return;
  event.preventDefault();
  const current = props.allocation[id] ?? 0;
  scrubState = { id, startX: event.clientX, startShare: current, last: current };
  scrubbingId.value = id;
  document.body.style.cursor = "ew-resize";
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", onScrubMove);
  window.addEventListener("pointerup", stopScrub);
  window.addEventListener("pointercancel", stopScrub);
  window.addEventListener("contextmenu", suppressContextMenu, true);
}

function onRowContextMenu(event: MouseEvent): void {
  if ((event.target as HTMLElement | null)?.closest("input")) return;
  event.preventDefault();
}

onUnmounted(stopScrub);
</script>

<template>
  <div class="adv-alloc-sum" :class="{ balanced: isBalanced }">
    <div class="adv-sum-row">
      <span>Сумма долей: <strong>{{ totalPercent }} %</strong>
        <span v-if="deltaText" class="adv-sum-delta">{{ deltaText }}</span>
      </span>
      <span class="adv-sum-rub">{{ rub(totalRub) }}</span>
    </div>
    <div class="adv-sum-track">
      <div class="adv-sum-fill" :style="{ width: fillWidth }"></div>
    </div>
  </div>
  <div class="adv-share-list">
      <div v-for="id in ids" :key="id" class="adv-share-row"
        :class="{ 'adv-share-zero': (props.allocation[id] ?? 0) <= 0, 'adv-share-scrubbing': scrubbingId === id }"
        title="Зажмите правую кнопку мыши и тяните влево/вправо для изменения доли"
        @pointerdown="onRowPointerDown(id, $event)"
        @contextmenu="onRowContextMenu">
        <span class="adv-share-dot" :title="`${ASSET_CLASSES[id].roleRu} [${ASSET_CLASSES[id].sourceTag}]`"></span>
        <div class="adv-share-name">
          {{ ASSET_CLASSES[id].nameRu }}
          <small class="adv-share-mu" :title="props.mu[id].formulaRu">
            {{ tag(id) }} {{ pct(props.mu[id].muNet) }} %
          </small>
        </div>
        <input type="number" class="share-input" min="0" max="100" step="1"
          :aria-label="`Доля % — ${ASSET_CLASSES[id].nameRu}`"
          :value="props.allocation[id] ?? 0" @change="onChange(id, $event)">
        <span class="adv-share-rub tabular-nums">{{ rub((props.capitalRub * (props.allocation[id] ?? 0)) / 100) }}</span>
      </div>
  </div>
</template>
