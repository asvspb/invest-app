/**
 * @fileoverview Debounced watch-триггер для композаблов калькуляторов (TD-32):
 * таймер живёт в effectScope компонента и отменяется при его размонтировании.
 */

import { onScopeDispose, watch, type WatchSource } from "vue";

export function useDebouncedTrigger(
  sources: WatchSource | WatchSource[],
  callback: () => void,
  delayMs = 150,
): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; callback(); }, delayMs);
  };
  if (Array.isArray(sources)) watch(sources, schedule);
  else watch(sources as WatchSource, schedule);
  onScopeDispose(() => {
    if (timer !== null) { clearTimeout(timer); timer = null; }
  });
}
