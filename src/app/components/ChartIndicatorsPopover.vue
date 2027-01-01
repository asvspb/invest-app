<script setup lang="ts">
import { computed, ref } from "vue";
import { INDICATOR_GUIDE, type IndicatorGuideCard } from "@shared/chart-indicator-guide-text";
import type { ChartIndicatorFlags } from "./useChartIndicators";
import { KS_CYCLE_INTERPRETATION, MANSFIELD_INTERPRETATION, RSI_INTERPRETATION, VOLUME_INTERPRETATION, type ValueInterpretation } from "@shared/indicator-interpretation";
import { MACRO_PANE_SPECS } from "@shared/macro-hist-specs";
import { KS_CYCLE_UI_TEXT } from "@shared/ks-cycle-text";
import type { MaKey, MaStyle } from "./ChartToolbar";
import { RVWAP_WINDOW_PRESETS, type RvwapWindowPreset } from "@shared/chart-rvwap";
import { CHART_VP_UI_TEXT, DEFAULT_CHART_VP, type ChartVolumeProfileSettings } from "@shared/chart-settings-vp";
import type { VpMode } from "@shared/volume-profile-types";
import { useChartSettings } from "./useChartSettings";

const props = defineProps<{
  flags: ChartIndicatorFlags;
  maStyles: Record<MaKey, MaStyle>;
}>();

const emit = defineEmits<{
  patch: [patch: Partial<ChartIndicatorFlags>];
  maStyle: [key: MaKey, patch: Partial<MaStyle>];
  close: [];
}>();

interface Row {
  flag: keyof ChartIndicatorFlags;
  label: string;
  color: string;
  axis: string;
  guide?: IndicatorGuideCard;
  /** true = нижняя панель или слой (без пикеров цвета/толщины). */
  plain: boolean;
}

/** Группа «levels» — локальный UI-ключ поповера (не 5-осевой SignalAxis). */
const AXIS_TITLES: Array<[string, string]> = [
  ["levels", "Уровни"],
  ["trend", "Тренд"],
  ["volume", "Объём и деньги"],
  ["momentum", "Импульс"],
  ["volatility", "Волатильность"],
  ["rs", "Сила к рынку"],
  ["macro", "Макро (ДКП)"],
];
const guideById = new Map(INDICATOR_GUIDE.map((card) => [card.id, card]));

/** Макро-строки поповера генерируются из SSOT-реестра MACRO_PANE_SPECS. */
const MACRO_ROWS: Row[] = MACRO_PANE_SPECS.map((spec) => ({
  flag: spec.flag, label: spec.popoverLabel, color: spec.dotColorToken, axis: "macro", plain: true,
  guide: guideById.get(spec.flag),
}));

const ROWS: Row[] = [
  { flag: "ema20", label: "EMA 20", color: "--color-primary", axis: "trend", plain: false, guide: guideById.get("ema20") },
  { flag: "sma50", label: "SMA 50", color: "--color-fetch", axis: "trend", plain: false, guide: guideById.get("sma50") },
  { flag: "sma200", label: "SMA 200", color: "--color-warning", axis: "trend", plain: false, guide: guideById.get("sma200") },
  { flag: "volume", label: "Volume (RVOL)", color: "--color-success", axis: "volume", plain: true, guide: guideById.get("volume") },
  { flag: "rvwap", label: "Pro Rolling VWAP", color: "--color-primary", axis: "volume", plain: true, guide: guideById.get("rvwap") },
  { flag: "obv", label: "Pro Clean OBV", color: "--color-secondary", axis: "volume", plain: true, guide: guideById.get("obv") },
  { flag: "rsi", label: "RSI 14 + EMA 9", color: "--color-primary", axis: "momentum", plain: true, guide: guideById.get("rsi") },
  { flag: "atr", label: "ATR % + перцентиль", color: "--color-fetch", axis: "volatility", plain: true, guide: guideById.get("atr") },
  { flag: "rs", label: "Mansfield RS (%)", color: "--color-fetch", axis: "rs", plain: true, guide: guideById.get("rs") },
  { flag: "supertrend", label: "Pro Supertrend", color: "--color-success", axis: "trend", plain: true, guide: guideById.get("supertrend") },
  { flag: "donchian", label: "Pro Donchian 55/20", color: "--color-fetch", axis: "trend", plain: true, guide: guideById.get("donchian") },
  { flag: "bb", label: "Pro BB + Squeeze", color: "--color-primary", axis: "volatility", plain: true, guide: guideById.get("bb") },
  { flag: "autoFib", label: "Фибоначчи", color: "--color-primary", axis: "levels", plain: true, guide: guideById.get("autoFib") },
  ...MACRO_ROWS,
  { flag: "ksCycle", label: KS_CYCLE_UI_TEXT.popoverLabel, color: "--color-primary", axis: "macro", plain: true, guide: guideById.get("ksCycle") },
];

const grouped = computed(() => AXIS_TITLES.map(([axis, label]) => ({ axis, label, rows: ROWS.filter((row) => row.axis === axis) })));
const openGuide = ref<string | null>(null);
const { settings: chartSettings, updateSection } = useChartSettings();
const vp = computed<ChartVolumeProfileSettings>(() => chartSettings.value.volumeProfile ?? DEFAULT_CHART_VP);
function patchVp(part: Partial<ChartVolumeProfileSettings>): void { updateSection("volumeProfile", part); }
const volumeMode = computed(() => chartSettings.value.display?.volume.mode ?? "volume");
function setVolumeMode(mode: "volume" | "rvol"): void {
  const volume = chartSettings.value.display?.volume ?? { upColor: null, downColor: null, mode: "volume" };
  updateSection("display", { volume: { ...volume, mode } });
}

function toggleGuide(id: string): void {
  openGuide.value = openGuide.value === id ? null : id;
}

function toggle(row: Row): void {
  emit("patch", { [row.flag]: !props.flags[row.flag] } as Partial<ChartIndicatorFlags>);
}

function varColor(token: string): string {
  return `var(${token})`;
}

/** Справочные таблицы значений (спека: «таблица интерпретаций» для RSI и Mansfield). */
const INTERPRETATION_BY_FLAG: Record<string, ValueInterpretation[]> = {
  rsi: RSI_INTERPRETATION,
  rs: MANSFIELD_INTERPRETATION,
  volume: VOLUME_INTERPRETATION,
  ksCycle: KS_CYCLE_INTERPRETATION,
  ...Object.fromEntries(MACRO_PANE_SPECS.map((spec) => [spec.flag, spec.interpretation])),
};

const lowerPanes = computed(() => (props.flags.obv ? 1 : 0) + (props.flags.rsi ? 1 : 0) + (props.flags.rs ? 1 : 0)
  + (props.flags.ksCycle ? 1 : 0) + MACRO_PANE_SPECS.filter((spec) => props.flags[spec.flag]).length);
const tooManyPanes = computed(() => lowerPanes.value >= 3);
const RVWAP_WINDOWS = RVWAP_WINDOW_PRESETS;
const overlayLoad = computed(() => (props.flags.bb ? 1 : 0) + (props.flags.donchian ? 1 : 0) + (props.flags.rvwap ? 1 : 0));
const overlayOverloaded = computed(() => overlayLoad.value >= 2);
</script>

<template>
  <div class="tv-popover" role="group" aria-label="Индикаторы">
    <div v-for="group in grouped" :key="group.axis">
      <div class="tv-popover-axis">{{ group.label }}</div>
      <div v-for="row in group.rows" :key="row.flag" class="tv-popover-item">
        <label class="tv-popover-label">
          <input type="checkbox" :checked="flags[row.flag]" @change="toggle(row)" />
          <span class="tv-dot" :style="{ background: varColor(row.color) }" aria-hidden="true"></span>
          {{ row.label }}
        </label>
        <template v-if="!row.plain">
          <input type="color" class="tv-ma-color" :value="maStyles[row.flag as MaKey].color"
            :aria-label="`Цвет ${row.label}`"
            @input="emit('maStyle', row.flag as MaKey, { color: ($event.target as HTMLInputElement).value })" />
          <select class="tv-ma-width" :value="maStyles[row.flag as MaKey].lineWidth"
            :aria-label="`Толщина ${row.label}`"
            @change="emit('maStyle', row.flag as MaKey, { lineWidth: Number(($event.target as HTMLSelectElement).value) as 1 | 2 | 3 | 4 })">
            <option v-for="w in [1, 2, 3, 4]" :key="w" :value="w">{{ w }}px</option>
          </select>
        </template>
        <button v-if="row.guide" type="button" class="tv-ind-help" :aria-expanded="openGuide === row.flag"
          :aria-label="`Справка: ${row.label}`" @click="toggleGuide(row.flag)">?</button>
        <div v-if="openGuide === row.flag && row.guide" class="tv-ind-guide">
          <strong>{{ row.guide.summary }}</strong>
          <span>Как читать: {{ row.guide.howToRead }}</span>
          <span>С чем сочетать: {{ row.guide.pairsWith }}</span>
          <table v-if="INTERPRETATION_BY_FLAG[row.flag]" class="tv-ind-interp">
            <tbody>
              <tr v-for="band in INTERPRETATION_BY_FLAG[row.flag]" :key="band.rangeLabel">
                <td class="tv-ind-interp-range">{{ band.rangeLabel }}</td>
                <td>{{ band.readingUptrend }}</td>
              </tr>
            </tbody>
          </table>
          <span v-if="row.flag === 'rsi'" class="tv-ind-interp-note">
            Зоны зависят от режима тренда: в росте здоровый диапазон 40–80, в падении 20–60
            (см. SMA 200 — чья сторона, тот режим и активен).
          </span>
          <span v-if="row.flag === 'rs'" class="tv-ind-interp-note">
            Пересечение нуля снизу вверх — смена фазы на опережение рынка.
          </span>
        </div>
        <label v-if="row.flag === 'rvwap' && flags.rvwap" class="tv-popover-sub tv-popover-label">
          Окно
          <select class="tv-ma-width" :value="flags.rvwapWindow" aria-label="Окно Pro Rolling VWAP"
            @change="emit('patch', { rvwapWindow: Number(($event.target as HTMLSelectElement).value) as RvwapWindowPreset })">
            <option v-for="w in RVWAP_WINDOWS" :key="w" :value="w">{{ w }}б</option>
          </select>
        </label>
        <label v-if="row.flag === 'zcycSlope' && flags.zcycSlope" class="tv-popover-sub tv-popover-label">
          <input type="checkbox" :checked="flags.zcycSlopeInvert" aria-label="Инверсия (2Y−10Y)"
            @change="emit('patch', { zcycSlopeInvert: !flags.zcycSlopeInvert })" />
          Инверсия (2Y−10Y)
        </label>
        <template v-if="row.flag === 'obv' && flags.obv">
          <label class="tv-popover-sub tv-popover-label">
            <input type="checkbox" :checked="flags.obvFlowPct" @change="emit('patch', { obvFlowPct: !flags.obvFlowPct })" />
            Поток % (−100..+100)
          </label>
          <label class="tv-popover-sub tv-popover-label">
            <input type="checkbox" :checked="!flags.obvClassic" @change="emit('patch', { obvClassic: !flags.obvClassic })" />
            Гибрид CLV (гасит тени и гэпы)
          </label>
          <label class="tv-popover-sub tv-popover-label">
            <input type="checkbox" :checked="flags.obvVolCap" @change="emit('patch', { obvVolCap: !flags.obvVolCap })" />
            Фильтр спайков ×3
          </label>
          <label class="tv-popover-sub tv-popover-label">
            <input type="checkbox" :checked="flags.obvInvert" @change="emit('patch', { obvInvert: !flags.obvInvert })" />
            Инвертировать Bull/Bear
          </label>
        </template>
        <div v-if="row.flag === 'volume' && flags.volume" class="tv-popover-sub tv-vp-modes" role="group" aria-label="Вид объёма">
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': volumeMode === 'volume' }"
            data-testid="volume-mode-volume" @click="setVolumeMode('volume')">Объём</button>
          <button type="button" class="data-seg-btn" :class="{ 'data-seg-active': volumeMode === 'rvol' }"
            data-testid="volume-mode-rvol" title="Кратность объёма к устойчивой базе (1× / 1.8×)"
            @click="setVolumeMode('rvol')">RVOL</button>
        </div>
      </div>
    </div>
    <div class="tv-popover-axis">Профиль объёма</div>
    <div class="tv-popover-item">
      <label class="tv-popover-label">
        <input type="checkbox" :checked="vp.enabled" data-testid="vp-popover-toggle"
          @change="patchVp({ enabled: !vp.enabled })" />
        <span class="tv-dot" style="background: var(--color-primary)" aria-hidden="true"></span>
        Volume Profile
      </label>
      <button type="button" class="tv-ind-help" :aria-expanded="openGuide === 'vp'"
        aria-label="Справка: Volume Profile" @click="toggleGuide('vp')">?</button>
      <div v-if="openGuide === 'vp'" class="tv-ind-guide">
        <strong>Профиль объёма: где торговался объём</strong>
        <span>POC — цена максимального объёма, Value Area — зона ~70% объёма. VPVR — по видимому окну, FRVP — по выбранным датам, SVP — по сессиям.</span>
        <span>{{ CHART_VP_UI_TEXT.DISCLAIMER }}</span>
      </div>
    </div>
    <label v-if="vp.enabled" class="tv-popover-sub tv-popover-label">
      Режим
      <select class="tv-ma-width" :value="vp.mode" aria-label="Режим Volume Profile" data-testid="vp-popover-mode"
        @change="patchVp({ mode: ($event.target as HTMLSelectElement).value as VpMode })">
        <option value="vpvr">VPVR</option>
        <option value="frvp">FRVP</option>
        <option value="svp">SVP</option>
      </select>
    </label>
    <label class="tv-popover-sub tv-popover-label">
      <input type="checkbox" :checked="flags.rsMode === 'mansfield'" @change="emit('patch', { rsMode: flags.rsMode === 'mansfield' ? 'classic' : 'mansfield' })" />
      RS: Mansfield % (иначе классика + SMA 50)
    </label>
    <div v-if="overlayOverloaded" class="tv-ind-warn">Включено {{ overlayLoad }} тяжёлых оверлея — график свечей может быть перегружен.</div>
    <div v-if="tooManyPanes" class="tv-ind-warn">Открыто {{ lowerPanes }} нижние панели — на узком экране им тесно.</div>
  </div>
</template>
