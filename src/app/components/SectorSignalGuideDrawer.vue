<script setup lang="ts">
import { computed } from "vue";
import type { SectorSnapshot } from "@shared/types";
import { SECTOR_SIGNAL_LEGEND, buildSectorSignalGuide } from "@shared/sector-signal-guide";
import { sectorProWatchNext, sectorTrafficWatchNext } from "@shared/sector-interpretation";
import AppDrawer from "./ui/AppDrawer.vue";
import SectorSignalBars from "./SectorSignalBars.vue";

const props = defineProps<{ open: boolean; item: SectorSnapshot | null }>();

const emit = defineEmits<{
  close: [];
  openMargin: [sector: string];
  openEvent: [sector: string];
}>();

const guide = computed(() => (props.item ? buildSectorSignalGuide(props.item) : null));

const trafficWatchNext = computed((): string => sectorTrafficWatchNext(props.item));

const proWatchNext = computed((): string => sectorProWatchNext(props.item?.proSignal ?? null));


const quick = (kind: "openMargin" | "openEvent"): void => {
  if (!guide.value) return;
  emit(kind, guide.value.sector);
};
</script>

<template>
  <AppDrawer :open="open && !!guide" :title="guide?.sectorName ?? ''"
    :subtitle="guide ? `${guide.ticker} · ${guide.roleLabel} · ${guide.title}` : ''" @close="emit('close')">
    <template v-if="guide">
      <div class="sector-guide-head">
        <SectorSignalBars :color="guide.color" size="lg" />
        <strong>{{ guide.title }}</strong>
        <span v-if="guide.provisional" class="sector-guide-prov">предв.</span>
      </div>
      <p class="data-meta">{{ guide.summary }}</p>

      <h4>Почему сейчас такой уровень</h4>
      <ul class="sector-guide-list">
        <li v-for="r in guide.reasons" :key="r">{{ r }}</li>
        <li v-for="f in guide.facts" :key="f">{{ f }}</li>
      </ul>
      <p class="data-meta">Что смотреть дальше: {{ trafficWatchNext }}</p>

      <p v-if="guide.provisionalNote" class="sector-guide-warn" role="alert">{{ guide.provisionalNote }}</p>
      <p v-if="guide.reminder" class="sector-guide-warn" role="alert">{{ guide.reminder }}</p>

      <h4>Что делать сейчас</h4>
      <ul class="sector-guide-list">
        <li v-for="a in guide.actions" :key="a">{{ a }}</li>
      </ul>

      <div class="sector-guide-actions">
        <button type="button" class="btn btn-secondary btn-sm" @click="quick('openMargin')">Обновить маржу</button>
        <button type="button" class="btn btn-primary btn-sm" @click="quick('openEvent')">+ Событие</button>
      </div>

      <h4>Легенда уровней</h4>
      <p class="data-meta">Pro-слой: {{ proWatchNext }}</p>
      <ul class="sector-guide-legend">
        <li v-for="entry in SECTOR_SIGNAL_LEGEND" :key="entry.color">
          <SectorSignalBars :color="entry.color" size="sm" />
          <span><strong>{{ entry.title }}</strong> — {{ entry.condition }} · {{ entry.shortAction }}</span>
        </li>
      </ul>
    </template>
  </AppDrawer>
</template>
