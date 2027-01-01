/**
 * @fileoverview Ленивый загрузчик «Цикла КС (1→2→3)»: 3 дневных ряда через общий
 * RAM-кеш loadMacroDaily (0 HTTP при выключенном тумблере, 0 дублей с макро-панелями),
 * выравнивание на бары тикера/ТФ и живой тик RGBI через evaluateKsCycleLiveBar (TD-50).
 */

import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import type { Candle } from "@shared/indicators";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import { KS_EXPECT_TICKER } from "@shared/ks-expect-indicator";
import { alignKsCycleToCandles, computeKsCycleSeries, evaluateKsCycleLiveBar } from "@shared/ks-cycle-indicator";
import type { KsCycleInputs, KsCyclePoint, KsCycleSeriesResult } from "@shared/ks-cycle-types";
import type { ChartLiveQuote } from "./useChartQuotes";
import { loadMacroDaily } from "./chart-fetch";
import { ksCycleLivePointForBar } from "./chart-view-model";
import type { ChartIndicatorFlags } from "./useChartIndicators";

const ZCYC_TICKER = "SYN:ZCYC_10Y2Y";
const RGBI_TICKER = "RGBI";

export interface ChartKsCycleApi {
  /** Выровненные на бары тикера точки каскада; null = выключено/не загружено. */
  ksCycleAligned: Ref<Array<KsCyclePoint | null> | null>;
  /** Включено и загружено, но доступно < 2 из 3 рядов (адресный тост). */
  ksCycleUnavailable: Ref<boolean>;
  /** Последняя live-точка (после onRgbiLiveTick); null = нет живого бара. */
  ksCycleLivePoint: Ref<KsCyclePoint | null>;
  /** Кнопка «Обновить»: force-перезагрузка трёх рядов. */
  refreshKsCycle(): Promise<void>;
  /** Живой тик RGBI: пересчёт последней точки без мутации закрытой истории. */
  onRgbiLiveTick(quote: ChartLiveQuote): void;
}

export function useChartKsCycle(
  flags: Ref<ChartIndicatorFlags>,
  candles: Ref<Candle[]>,
  tf: Ref<ChartTimeframe>,
): ChartKsCycleApi {
  const base = ref<KsCycleSeriesResult | null>(null);
  const rawInputs = ref<KsCycleInputs | null>(null);
  const loaded = ref(false);
  const livePoint = ref<KsCyclePoint | null>(null);
  const controllers: AbortController[] = [];

  async function load(force: boolean): Promise<void> {
    for (const ctl of controllers) ctl.abort();
    controllers.length = 0;
    const ctl = new AbortController();
    controllers.push(ctl);
    const [zcyc, ksExpect, rgbi] = await Promise.all([
      loadMacroDaily(ZCYC_TICKER, ctl.signal, force),
      loadMacroDaily(KS_EXPECT_TICKER, ctl.signal, force),
      loadMacroDaily(RGBI_TICKER, ctl.signal, force),
    ]);
    if (ctl.signal.aborted) return;
    rawInputs.value = { zcyc, ksExpect, rgbi };
    base.value = computeKsCycleSeries(rawInputs.value);
    livePoint.value = null;
    loaded.value = true;
  }

  // Ленивая загрузка: 0 запросов, пока тумблер выключен.
  watch(() => flags.value.ksCycle, (on) => {
    if (on && !loaded.value) void load(false);
  }, { immediate: true });

  onUnmounted(() => { for (const ctl of controllers) ctl.abort(); });

  const ksCycleAligned = computed<Array<KsCyclePoint | null> | null>(() => {
    if (!flags.value.ksCycle || !base.value) return null;
    return alignKsCycleToCandles(candles.value, base.value.points, tf.value);
  });

  const ksCycleUnavailable = computed(() => {
    const result = base.value;
    return Boolean(flags.value.ksCycle && loaded.value && result && result.missingTickers.length >= 2);
  });

  function onRgbiLiveTick(quote: ChartLiveQuote): void {
    if (!flags.value.ksCycle || !base.value || !rawInputs.value) return;
    const live = evaluateKsCycleLiveBar(rawInputs.value, base.value, { date: quote.date, close: quote.close });
    if (live === base.value) {
      livePoint.value = null;
      return;
    }
    // Только точка последнего бара: закрытая история и ksCycleAligned не меняются —
    // рендер нижней панели не пересеттит серию на живом тике (TD-50). Дата выравнивается
    // на последнюю свечу активного ТФ (D/W/M/Y), иначе на W/M/Y вставал лишний бар.
    livePoint.value = ksCycleLivePointForBar(live.latest, candles.value.at(-1)?.date ?? "");
  }

  async function refreshKsCycle(): Promise<void> {
    if (!flags.value.ksCycle) return;
    await load(true);
  }

  return { ksCycleAligned, ksCycleUnavailable, ksCycleLivePoint: livePoint, refreshKsCycle, onRgbiLiveTick };
}
