/**
 * @fileoverview Универсальный конвейер макро-гистограмм «Графика»: ленивая загрузка
 * каждого включённого ряда из MACRO_PANE_SPECS (отдельный AbortController на флаг),
 * дневная гистограмма value − SMA200 и выравнивание на бары тикера/ТФ. Вынесено из
 * useChartIndicators (разгрузка ТЗ «обобщение макро-панелей»).
 */

import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import type { Candle } from "@shared/indicators";
import { alignMacroHistogram, computeMacroHistogramDaily, type MacroHistPoint } from "@shared/ks-expect-indicator";
import { MACRO_PANE_BY_FLAG, MACRO_PANE_SPECS, type MacroPaneFlag, type MacroPaneKind } from "@shared/macro-hist-specs";
import { loadMacroDaily } from "./chart-fetch";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import type { ChartIndicatorFlags } from "./useChartIndicators";

export interface ChartMacroPanesApi {
  /** Выровненные на бары тикера ряды по флагу (пустой ряд = выключено/нет данных). */
  macroByFlag: Ref<Record<MacroPaneFlag, MacroHistPoint[]>>;
  /** Активные непустые ряды по видам нижних панелей LWC v5. */
  macroPanes: Ref<Partial<Record<MacroPaneKind, MacroHistPoint[]>>>;
  /** Панель включена и загружена, но ряд пуст (сбой сети/нет покрытия). */
  macroUnavailable: Ref<MacroPaneFlag[]>;
  /** Кнопка «Обновить»: force-перезагрузка только включённых панелей. */
  refreshMacroPanes(): Promise<void>;
}

type FlagMap<T> = Record<MacroPaneFlag, T>;

export function useChartMacroPanes(
  flags: Ref<ChartIndicatorFlags>,
  candles: Ref<Candle[]>,
  tf: Ref<ChartTimeframe>,
): ChartMacroPanesApi {
  const daily = ref<FlagMap<Candle[]>>({ ksExpect: [], keyRate: [], zcycSlope: [] });
  const loaded = ref<FlagMap<boolean>>({ ksExpect: false, keyRate: false, zcycSlope: false });
  const controllers = new Map<MacroPaneFlag, AbortController>();

  async function loadOne(flag: MacroPaneFlag, force = false): Promise<void> {
    const spec = MACRO_PANE_BY_FLAG.get(flag);
    if (!spec) return;
    controllers.get(flag)?.abort();
    const ctl = new AbortController();
    controllers.set(flag, ctl);
    const rows = await loadMacroDaily(spec.ticker, ctl.signal, force);
    if (ctl.signal.aborted) return;
    daily.value = { ...daily.value, [flag]: rows };
    loaded.value = { ...loaded.value, [flag]: true };
  }

  // Ленивая загрузка: 0 запросов на старте, пока тумблеры выключены.
  watch(() => MACRO_PANE_SPECS.map((spec) => flags.value[spec.flag]) as boolean[], (states) => {
    MACRO_PANE_SPECS.forEach((spec, i) => {
      if (states[i] && daily.value[spec.flag].length === 0) void loadOne(spec.flag, false);
    });
  }, { immediate: true });

  onUnmounted(() => { for (const ctl of controllers.values()) ctl.abort(); });

  // Инверсия zcycSlope (2Y−10Y): close → −close ДО SMA200 — value/ma200/hist меняют знак согласованно.
  const zcycSlopeInvertible = MACRO_PANE_BY_FLAG.get("zcycSlope")?.invertible === true;
  const zcycInvert = computed(() => zcycSlopeInvertible && flags.value.zcycSlopeInvert);
  const zcycDaily = computed(() => (zcycInvert.value
    ? daily.value.zcycSlope.map((candle) => ({ ...candle, close: -candle.close }))
    : daily.value.zcycSlope));

  // Дневная гистограмма каждого ряда — отдельно: смена тикера/ТФ не пересчитывает чужие
  // (зависимости: daily[flag] и, только для zcycSlope, флаг инверсии).
  const dailyHist: FlagMap<Ref<MacroHistPoint[]>> = {
    ksExpect: computed(() => computeMacroHistogramDaily(daily.value.ksExpect)),
    keyRate: computed(() => computeMacroHistogramDaily(daily.value.keyRate)),
    zcycSlope: computed(() => computeMacroHistogramDaily(zcycDaily.value)),
  };
  const emptyHist = (): FlagMap<MacroHistPoint[]> => ({ ksExpect: [], keyRate: [], zcycSlope: [] });

  const macroByFlag = computed<FlagMap<MacroHistPoint[]>>(() => {
    const out = emptyHist();
    for (const spec of MACRO_PANE_SPECS) {
      out[spec.flag] = flags.value[spec.flag]
        ? alignMacroHistogram(candles.value, dailyHist[spec.flag].value, tf.value) : [];
    }
    return out;
  });
  const macroPanes = computed<Partial<Record<MacroPaneKind, MacroHistPoint[]>>>(() => {
    const out: Partial<Record<MacroPaneKind, MacroHistPoint[]>> = {};
    for (const spec of MACRO_PANE_SPECS) {
      const rows = macroByFlag.value[spec.flag];
      if (rows.length > 0) out[spec.paneKind] = rows;
    }
    return out;
  });
  const macroUnavailable = computed<MacroPaneFlag[]>(() =>
    MACRO_PANE_SPECS
      .filter((spec) => flags.value[spec.flag] && loaded.value[spec.flag] && daily.value[spec.flag].length === 0)
      .map((spec) => spec.flag));

  async function refreshMacroPanes(): Promise<void> {
    await Promise.all(MACRO_PANE_SPECS
      .filter((spec) => flags.value[spec.flag])
      .map((spec) => loadOne(spec.flag, true)));
  }

  return { macroByFlag, macroPanes, macroUnavailable, refreshMacroPanes };
}
