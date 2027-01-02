<script setup lang="ts">
import { computed, ref } from "vue";
import { formatDecimal } from "@shared/format";
import type { SectorSnapshot } from "@shared/types";
import { SECTOR_LABELS_RU } from "@shared/sector-rules";
import { buildSectorSynthesis, formatMarginLabel, formatRsTooltip, getThresholdZone, MARGIN_LABEL_TOOLTIP, type ThresholdZone } from "@shared/sector-interpretation";
import { useSectorTrafficLight } from "./useSectorTrafficLight";
import { useLegislationDrawer } from "./useLegislationDrawer";
import { UI_TEXT, STAGE_LABELS_RU, isHttpUrl, truncateTitle } from "./legislation-drawer-format";
import type { LegislativeHorizonItem } from "@shared/legislation-types";
import LegislationDrawer from "./LegislationDrawer.vue";
import { formatBalance, formatSupertrend, proVerdictLabel } from "./sector-pro-format";
import SectorActionDrawer from "./SectorActionDrawer.vue";
import SectorSignalBars from "./SectorSignalBars.vue";
import SectorSignalGuideDrawer from "./SectorSignalGuideDrawer.vue";
import { openChartTicker } from "./chart-initial-ticker";
import SkeletonBlock from "./ui/SkeletonBlock.vue";
import { showToast } from "../../ui/toast";

const legislation = useLegislationDrawer({ afterSave: () => refreshAfterLegislation() });

const {
  week, sectors, sortedSectors, loading, error, counts,
  legislationStale, reload,
  sortBy, sortDir, toggleSort,
  mSector, mTrend, mStreak, mError, mBusy, saveMargin,
  eSector, eNote, eError, eBusy, createEvent,
  armedSector, armDismiss,
  copyState, copyForAdvisor,
} = useSectorTrafficLight();

const drawerMode = ref<"margin" | "event" | null>(null);
const openDrawer = (mode: "margin" | "event"): void => { drawerMode.value = mode; };

const sectorName = (key: string): string => SECTOR_LABELS_RU[key as keyof typeof SECTOR_LABELS_RU] ?? key;

/** Чип вердикта — ссылка на график: единый openChartTicker задаёт тикер и переключает вкладку. */
const openChart = (ticker: string): void => {
  openChartTicker(ticker);
};

/** «Причина» раскрывается по клику на название сектора — свёрнута по умолчанию. */
const expandedSector = ref<string | null>(null);
const toggleReason = (sector: string): void => {
  expandedSector.value = expandedSector.value === sector ? null : sector;
};

const guideSector = ref<string | null>(null);
const guideItem = computed<SectorSnapshot | null>(
  () => sectors.value.find((s) => s.sector === guideSector.value) ?? null,
);
const openGuideFrom = (kind: "openMargin" | "openEvent", sector: string): void => {
  guideSector.value = null;
  if (kind === "openMargin") { mSector.value = sector; drawerMode.value = "margin"; }
  else { eSector.value = sector; drawerMode.value = "event"; }
};

const LEG_UI = UI_TEXT;

/** P1-4: проброс reload светофора после сохранения в дровере законодательных записей. */
const refreshAfterLegislation = (): Promise<void> => reload();

/** Свежесть ручного контура — текст собирается в .ts (TS 7 blind spot). */
const legislationBadge = (): string =>
  `${LEG_UI.staleBadge} (${legislation.lastUpdatedDays.value ?? "—"} дн. назад)`;

const horizonOf = (item: SectorSnapshot): LegislativeHorizonItem[] => item.legislativeHorizon ?? [];

/** Готовый текст чипа горизонта: стадия · дата · обрезанный заголовок. */
const horizonChipText = (h: LegislativeHorizonItem): string =>
  `${STAGE_LABELS_RU[h.stage]} · ${h.effective_date ?? LEG_UI.noEffectiveDate} · ${truncateTitle(h.title)}`;

const rsText = (item: SectorSnapshot): string => {
  const rs = item.row?.rs_6m;
  if (rs === null || rs === undefined) return "—";
  return (rs > 0 ? "+" : "") + formatDecimal(rs) + " %";
};

const rsTooltip = (item: SectorSnapshot): string => formatRsTooltip(item.row?.rs_6m ?? null, item.coverageDays);

const marginText = (item: SectorSnapshot): string =>
  formatMarginLabel(item.row?.margin_trend ?? null, item.row?.margin_streak ?? null);

const thresholdZoneOf = (item: SectorSnapshot): ThresholdZone | null => getThresholdZone(item.proSignal ?? null);

const synthesisOf = (item: SectorSnapshot): string => buildSectorSynthesis({
  rs6m: item.row?.rs_6m ?? null,
  proSignal: item.proSignal ?? null,
  marginTrend: item.row?.margin_trend ?? null,
  marginStreak: item.row?.margin_streak ?? null,
  regulatoryFlag: Boolean(item.row?.regulatory_flag),
});

const sortArrow = (key: "status" | "rs" | "balance"): string =>
  sortBy === key ? (sortDir === "asc" ? " ▲" : " ▼") : "";

async function submitMargin(): Promise<void> {
  await saveMargin();
  if (!mError.value) {
    drawerMode.value = null;
    showToast("Маржа обновлена", "success");
  }
}

async function submitEvent(): Promise<void> {
  await createEvent();
  if (!eError.value) {
    drawerMode.value = null;
    showToast("Событие добавлено", "success");
  }
}

async function copyForAdvisorWithToast(): Promise<void> {
  await copyForAdvisor();
  if (copyState.value === "ok") showToast("Светофор скопирован в буфер", "info");
}
</script>

<template>
  <section class="data-section">
    <div class="data-section-head">
      <div>
        <h3>Светофор секторов</h3>
        <p class="data-meta">
          неделя {{ week || "—" }} · красных {{ counts.red }} · жёлтых {{ counts.yellow }} ·
          зелёных {{ counts.green }} · предварительных {{ counts.provisional }}
        </p>
      </div>
      <div class="data-actions">
        <button v-if="sectors.length" type="button" class="btn btn-secondary btn-sm"
          @click="copyForAdvisorWithToast">
          {{ copyState === "ok" ? "Скопировано ✓"
            : copyState === "fail" ? "Не удалось скопировать"
            : "Скопировать для советника" }}
        </button>
        <span v-if="legislationStale" class="traffic-tag traffic-tag-warn"
          :title="legislationBadge()">{{ LEG_UI.staleBadge }}</span>
        <button type="button" class="btn btn-secondary btn-sm"
          @click="legislation.show()">{{ LEG_UI.trafficButton }}</button>
        <button type="button" class="btn btn-secondary btn-sm" @click="openDrawer('margin')">Обновить маржу</button>
        <button type="button" class="btn btn-primary btn-sm" @click="openDrawer('event')">+ Событие</button>
      </div>
    </div>

    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <SkeletonBlock v-else-if="loading" variant="table" :rows="6" />
    <div v-else class="table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>Сектор</th><th>Тикер</th>
            <th class="num"><button type="button" class="th-sort-btn" @click="toggleSort('rs')">RS 6м{{ sortArrow("rs") }}</button></th>
            <th>Маржа</th><th>Флаг</th>
            <th><button type="button" class="th-sort-btn" @click="toggleSort('status')">Статус{{ sortArrow("status") }}</button></th>
            <th>Pro-сигнал</th>
            <th class="num"><button type="button" class="th-sort-btn" @click="toggleSort('balance')">Баланс{{ sortArrow("balance") }}</button></th>
            <th>Supertrend</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <template v-for="item in sortedSectors" :key="item.sector">
            <tr>
            <td>
              <button type="button" class="traffic-sector-toggle"
                :aria-expanded="expandedSector === item.sector"
                :title="expandedSector === item.sector ? 'Скрыть причину' : 'Показать причину'"
                @click="toggleReason(item.sector)">
                {{ sectorName(item.sector) }}
                <span class="data-empty">{{ item.inPortfolio ? "· портфель" : "· кандидат" }}</span>
                <span class="traffic-reason-caret">{{ expandedSector === item.sector ? "▾" : "▸" }}</span>
              </button>
            </td>
            <td class="mono">{{ item.ticker }}</td>
            <td class="num" :class="item.row?.rs_6m == null ? '' : item.row.rs_6m > 0 ? 'num-pos' : 'num-neg'"
              :title="rsTooltip(item)">
              {{ rsText(item) }}</td>
            <td :title="MARGIN_LABEL_TOOLTIP">{{ marginText(item) }}</td>
            <td :title="item.row?.regulatory_note ?? ''">{{ item.row?.regulatory_flag ? "есть" : "—" }}</td>
            <td>
              <SectorSignalBars :color="item.signal.color" :provisional="item.signal.provisional"
                interactive size="sm" :sector-name="sectorName(item.sector)"
                @activate="guideSector = item.sector" />
            </td>
            <td class="traffic-pro">
              <template v-if="item.proSignal">
                <a class="traffic-pro-verdict" :class="`traffic-${item.proSignal.verdict}`"
                  href="#chart" :title="`Открыть график ${item.ticker}`"
                  @click="openChart(item.ticker)">
                  {{ proVerdictLabel(item.proSignal) }}</a>
                <span v-if="item.proSignal.squeeze.active" class="traffic-tag"
                  :title="`Сжатие BB/Keltner (bwRank P${item.proSignal.squeeze.bwRank ?? '—'}) — вероятен сильный выход`">Пружина</span>
                <span v-if="item.proSignal.exhaustion.active" class="traffic-tag traffic-tag-warn"
                  :title="`Выдыхание-лайт (без объёма, цена + RSI): ${item.proSignal.exhaustion.reasons.join('; ')}`">Выдыхание</span>
                <span v-if="thresholdZoneOf(item)" class="traffic-tag traffic-tag-warn"
                  :title="thresholdZoneOf(item)?.tooltip">{{ thresholdZoneOf(item)?.badge }}</span>
              </template>
              <span v-else class="data-empty">—</span>
            </td>
            <td class="num" :class="item.proSignal && item.proSignal.balancePct > 0 ? 'num-pos'
              : item.proSignal && item.proSignal.balancePct < 0 ? 'num-neg' : ''"
              :title="item.proSignal ? `Взвешенный баланс по ${item.proSignal.availableAxes} из 5 осей (объём недоступен на индексах). ${item.proSignal.topInsights.join(' | ')}` : ''">
              {{ item.proSignal ? formatBalance(item.proSignal.balancePct) : "—" }}
            </td>
            <td class="num" :class="item.proSignal?.supertrend?.dir === 1 ? 'num-pos'
              : item.proSignal?.supertrend?.dir === -1 ? 'num-neg' : ''"
              :title="item.proSignal?.supertrend ? 'Режим Pro Supertrend и дистанция до уровня отмены идеи' : ''">
              {{ item.proSignal?.supertrend ? formatSupertrend(item.proSignal.supertrend) : "—" }}
            </td>
            <td>
              <button v-if="item.row?.event_id" type="button" class="btn btn-secondary btn-sm"
                @click="armDismiss(item.sector)">
                {{ armedSector === item.sector ? "Точно снять?" : "Снять событие" }}
              </button>
            </td>
            </tr>
            <tr v-if="expandedSector === item.sector" class="traffic-reason-row">
              <td colspan="9">
                <p class="traffic-synthesis">{{ synthesisOf(item) }}</p>
                {{ item.signal.reasons.join("; ") || "— базовый слой: причин нет" }}
                <div v-if="horizonOf(item).length" class="traffic-leg-horizon">
                  <template v-for="h in horizonOf(item)" :key="h.id">
                    <a v-if="isHttpUrl(h.source_url)" class="traffic-tag traffic-tag-warn"
                      :href="h.source_url" target="_blank" rel="noopener noreferrer"
                      :title="h.title">{{ horizonChipText(h) }}</a>
                    <span v-else class="traffic-tag traffic-tag-warn"
                      :title="h.title">{{ horizonChipText(h) }}</span>
                  </template>
                </div>
              </td>
            </tr>
          </template>
        </tbody>
      </table>
    </div>

    <SectorSignalGuideDrawer :open="guideSector !== null" :item="guideItem" @close="guideSector = null"
      @open-margin="(sector) => openGuideFrom('openMargin', sector)"
      @open-event="(sector) => openGuideFrom('openEvent', sector)" />

    <LegislationDrawer :state="legislation" />

    <SectorActionDrawer :mode="drawerMode" :m-error="mError" :m-busy="mBusy" :e-error="eError" :e-busy="eBusy"
      v-model:m-sector="mSector" v-model:m-trend="mTrend" v-model:m-streak="mStreak"
      v-model:e-sector="eSector" v-model:e-note="eNote"
      @close="drawerMode = null" @submit-margin="submitMargin" @submit-event="submitEvent" />
  </section>
</template>
