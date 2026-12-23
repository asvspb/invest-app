<script setup lang="ts">
/**
 * Кастомный выпадающий список тикеров «Графика»: вместо нативного <select>,
 * чьё меню браузер обрезает по своей высоте. Меню позиционируется fixed и
 * тянется вниз до нижней границы окна (max-height по остатку вьюпорта).
 */
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { CHART_TICKER_GROUPS } from "./chart-tickers";

const props = defineProps<{ modelValue: string }>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

interface FlatItem { value: string; label: string; index: number }

const open = ref(false);
const wrapEl = ref<HTMLDivElement | null>(null);
const listEl = ref<HTMLDivElement | null>(null);
const activeIndex = ref(-1);
const menuStyle = ref<Record<string, string>>({});

const isCustom = computed(() =>
  !CHART_TICKER_GROUPS.some((group) => group.items.some((item) => item.value === props.modelValue)),
);

const sections = computed(() => {
  let index = 0;
  const groups: Array<{ label: string; items: FlatItem[] }> = CHART_TICKER_GROUPS.map((group) => ({
    label: group.label,
    items: group.items.map((item) => ({ ...item, index: index++ })),
  }));
  if (isCustom.value) {
    groups.push({
      label: "Свой тикер",
      items: [{ value: props.modelValue, label: props.modelValue, index: index++ }],
    });
  }
  return groups;
});

const flat = computed(() => sections.value.flatMap((section) => section.items));
const currentLabel = computed(() =>
  flat.value.find((item) => item.value === props.modelValue)?.label ?? props.modelValue,
);

/** Меню всегда открывается вниз и занимает всё доступное место до низа окна. */
function positionMenu(): void {
  const wrap = wrapEl.value;
  if (wrap === null) return;
  const rect = wrap.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const width = Math.min(Math.max(rect.width, 440), Math.max(200, viewportW - 16));
  const left = Math.max(8, Math.min(rect.left, viewportW - width - 8));
  const top = Math.round(rect.bottom + 4);
  const maxHeight = Math.max(80, window.innerHeight - top - 8);
  menuStyle.value = {
    top: `${top}px`,
    left: `${Math.round(left)}px`,
    width: `${Math.round(width)}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
  };
}

function scrollActive(): void {
  const index = activeIndex.value;
  if (index < 0 || listEl.value === null) return;
  listEl.value.querySelector<HTMLElement>(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
}

function openMenu(): void {
  positionMenu();
  activeIndex.value = Math.max(0, flat.value.findIndex((item) => item.value === props.modelValue));
  open.value = true;
  void nextTick(scrollActive);
}

function closeMenu(): void {
  open.value = false;
  activeIndex.value = -1;
}

function toggle(): void {
  if (open.value) closeMenu();
  else openMenu();
}

function select(value: string): void {
  emit("update:modelValue", value);
  closeMenu();
}

function moveActive(step: number): void {
  const count = flat.value.length;
  if (count === 0) return;
  activeIndex.value = (activeIndex.value + step + count) % count;
  void nextTick(scrollActive);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    if (open.value) {
      event.stopPropagation();
      closeMenu();
    }
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!open.value) openMenu();
    else moveActive(event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key === "Enter" && open.value) {
    event.preventDefault();
    const item = flat.value[activeIndex.value];
    if (item !== undefined) select(item.value);
  }
}

function onOutside(event: PointerEvent): void {
  if (event.target instanceof Node && wrapEl.value?.contains(event.target) === true) return;
  closeMenu();
}

function onScroll(event: Event): void {
  if (event.target instanceof Node && listEl.value?.contains(event.target) === true) return;
  closeMenu();
}

function onResize(): void {
  positionMenu();
}

watch(open, (isOpen) => {
  const toggleListener = isOpen ? "addEventListener" : "removeEventListener";
  document[toggleListener]("pointerdown", onOutside, true);
  document[toggleListener]("scroll", onScroll, true);
  window[toggleListener]("resize", onResize);
});
onUnmounted(() => {
  document.removeEventListener("pointerdown", onOutside, true);
  document.removeEventListener("scroll", onScroll, true);
  window.removeEventListener("resize", onResize);
});
</script>

<template>
  <div ref="wrapEl" class="tv-ticker-wrap" @keydown="onKeydown">
    <button type="button" class="tv-ticker-btn" aria-label="Инструмент" aria-haspopup="listbox"
      :aria-expanded="open" @click="toggle">
      <span class="tv-ticker-btn-label">{{ currentLabel }}</span>
    </button>
    <div v-if="open" ref="listEl" class="tv-ticker-menu" role="listbox" aria-label="Инструменты"
      :style="menuStyle">
      <template v-for="section in sections" :key="section.label">
        <div class="tv-ticker-group" role="presentation">{{ section.label }}</div>
        <button v-for="item in section.items" :key="item.value" type="button" class="tv-ticker-item"
          :class="{ 'tv-ticker-item-active': item.index === activeIndex, 'tv-ticker-item-selected': item.value === props.modelValue }"
          role="option" :aria-selected="item.value === props.modelValue" :data-index="item.index"
          tabindex="-1" @click="select(item.value)">{{ item.label }}</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.tv-ticker-wrap { position: relative; flex: none; }

.tv-ticker-btn {
  display: inline-flex;
  align-items: center;
  min-width: 260px;
  max-width: min(100%, 460px);
  height: 40px;
  padding: 0.55rem 2.25rem 0.55rem 0.85rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%2394a3b8' d='M6 8L1 3h10z'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 12px center;
  color: var(--color-text-primary);
  font: inherit;
  cursor: pointer;
  transition: border-color var(--transition);
}
.tv-ticker-btn:hover { border-color: var(--color-border-hover); }

.tv-ticker-btn-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tv-ticker-menu {
  position: fixed;
  z-index: 500;
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-lg);
}

.tv-ticker-group {
  position: sticky;
  top: -6px;
  z-index: 1;
  padding: 6px 8px 3px;
  background: var(--color-surface-subtle);
  font-size: 0.74rem;
  font-weight: 600;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}

.tv-ticker-item {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 0.86rem;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.tv-ticker-item:hover,
.tv-ticker-item-active { background: var(--color-surface-hover); }
.tv-ticker-item-selected { color: var(--color-primary); font-weight: 600; }
</style>
