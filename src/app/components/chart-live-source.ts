/**
 * @fileoverview Источник последней живой котировки графика (общий для тулбара).
 * Нужен, чтобы пользователь видел, откуда пришёл последний бар — в том числе
 * что это прокси (PAXG вместо спота, BR-фьючерс вместо спота Brent).
 */

import { ref } from "vue";

/** Ключ источника живой котировки (см. SOURCE_LABELS в ChartToolbar). */
export const liveQuoteSource = ref("");

/** Запомнить источник живой котировки (пустая строка — живых данных пока нет). */
export function setLiveQuoteSource(source: string): void {
  liveQuoteSource.value = source;
}
