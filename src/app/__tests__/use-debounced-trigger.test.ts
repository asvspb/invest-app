import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { useDebouncedTrigger } from "../components/useDebouncedTrigger";

afterEach(() => {
  vi.useRealTimers();
});

describe("TD-32: useDebouncedTrigger — debounce и cleanup эффект-скоупа", () => {
  it("мутация ref вызывает колбэк через 150 мс (debounce схлопывает серию)", async () => {
    vi.useFakeTimers();
    const value = ref("0");
    const callback = vi.fn();
    const scope = effectScope();
    scope.run(() => useDebouncedTrigger(value, callback, 150));
    value.value = "1";
    await nextTick();
    vi.advanceTimersByTime(100);
    value.value = "2";
    await nextTick();
    vi.advanceTimersByTime(149);
    expect(callback).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
    scope.stop();
  });

  it("после scope.stop() запланированный таймер отменён, последующие мутации не триггерят", async () => {
    vi.useFakeTimers();
    const value = ref("0");
    const callback = vi.fn();
    const scope = effectScope();
    scope.run(() => useDebouncedTrigger([value], callback, 150));
    value.value = "1";
    await nextTick();
    vi.advanceTimersByTime(100);
    scope.stop();
    vi.advanceTimersByTime(500);
    expect(callback).not.toHaveBeenCalled();
    value.value = "2";
    await nextTick();
    vi.advanceTimersByTime(500);
    expect(callback).not.toHaveBeenCalled();
  });
});
