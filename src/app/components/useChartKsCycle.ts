/**
 * @fileoverview Ленивый загрузчик «Цикла КС (1→2→3)» v2: 4 дневных ряда (ZCYC, RU01Y,
 * KEYRATE, RGBI) через общий RAM-кеш loadMacroDaily (0 HTTP при выключенном тумблере,
 * 0 дублей с макро-панелями; отказ KEYRATE деградирует якорь без падения), выравнивание
 * на бары тикера/ТФ и живой тик RGBI с временем по бакету ТФ (TD-50, TD-78 #5).
 */

import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import type { Candle } from "@shared/indicators";
import type { ChartTimeframe } from "@shared/candles-aggregate";
import {
  alignKsCycleToCandles, computeKsCycleSeries, evaluateKsCycleLiveBar, isRenderableKsCyclePoint,
  ksCycleTickerOf, resolveKsCycleLiveBarTime,
} from "@shared/ks-cycle-indicator";
import { KS_CYCLE_KEY_RATE_TICKER, type KsCycleInputs, type KsCyclePoint, type KsCycleSeriesResult } from "@shared/ks-cycle-types";
import type { ChartLiveQuote } from "./useChartQuotes";
import { loadMacroDaily } from "./chart-fetch";
import type { ChartIndicatorFlags } from "./useChartIndicators";

const ZCYC_TICKER = "SYN:ZCYC_10Y2Y";
const RGBI_TICKER = "RGBI";
const RU01Y_TICKER = ksCycleTickerOf("ksExpect");

export interface ChartKsCycleApi {
  /** Выровненные на бары тикера точки каскада; null = выключено/не загружено. */
  ksCycleAligned: Ref<Array<KsCyclePoint | null> | null>;
  /** Включено и загружено, но доступно < 2 из 3 рядов (адресный тост). */
  ksCycleUnavailable: Ref<boolean>;
  /** Последняя live-точка с датой live-бара; null = нет живого бара. */
  ksCycleLivePoint: Ref<KsCyclePoint | null>;
  /** Кнопка «Обновить»: force-перезагрузка четырёх рядов. */
  refreshKsCycle(): Promise<void>;
  /**
   * Живой тик RGBI: пересчёт последней точки без мутации закрытой истории (TD-50),
   * дата — по SSOT-бакету ТФ (TD-78 #5); негодная точка → null. Возвращает точку
   * для точечного update нижней панели (0 setData, TD-50).
   */
  handleRgbiLiveTick(quote: ChartLiveQuote, candles: Candle[], tf: ChartTimeframe): KsCyclePoint | null;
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
    const [zcyc, ru01y, keyRate, rgbi] = await Promise.all([
      loadMacroDaily(ZCYC_TICKER, ctl.signal, force),
      loadMacroDaily(RU01Y_TICKER, ctl.signal, force),
      loadMacroDaily(KS_CYCLE_KEY_RATE_TICKER, ctl.signal, force),
      loadMacroDaily(RGBI_TICKER, ctl.signal, force),
    ]);
    if (ctl.signal.aborted) return;
    rawInputs.value = { zcyc, ru01y, keyRate, rgbi };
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

  function handleRgbiLiveTick(quote: ChartLiveQuote, barCandles: Candle[], tfValue: ChartTimeframe): KsCyclePoint | null {
    if (!flags.value.ksCycle || !base.value || !rawInputs.value) return null;
    const live = evaluateKsCycleLiveBar(rawInputs.value, base.value, { date: quote.date, close: quote.close });
    const point = live === base.value ? null : live.latest;
    // Время live-бара по бакету ТФ: внутри текущего бакета — дата последней свечи
    // (замена бара), первый тик новой недели/месяца — ключ нового бакета (новый бар
    // синхронно с ценовой свечой), старый бакет/пустой ряд → точка отбрасывается.
    const time = point === null ? null : resolveKsCycleLiveBarTime(barCandles, tfValue, quote.date);
    const dated = point !== null && time !== null && isRenderableKsCyclePoint(point)
      ? { ...point, date: time }
      : null;
    livePoint.value = dated;
    return dated;
  }

  async function refreshKsCycle(): Promise<void> {
    if (!flags.value.ksCycle) return;
    await load(true);
  }

  return { ksCycleAligned, ksCycleUnavailable, ksCycleLivePoint: livePoint, refreshKsCycle, handleRgbiLiveTick };
}
