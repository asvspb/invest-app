import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import type { ChartDrawing } from "@shared/chart-geometry";

const patchDrawingMock = vi.fn();
vi.mock("../components/chart-drawing-helpers", () => ({
  ERROR_TEXT: { load: "load_error", save: "save_error" },
  patchDrawing: (...args: unknown[]) => patchDrawingMock(...args),
}));

import { useDrawingStyleActions } from "../components/chart-drawing-style-actions";

interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; }

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function drawing(id: string, styleJson: string | null): ChartDrawing {
  return {
    id, ticker: "SBER.TQBR", tool_type: "channel", points: [
      { time: "2026-01-01", price: 100 }, { time: "2026-02-01", price: 110 }, { time: "2026-03-01", price: 120 },
    ], style_json: styleJson, scale_mode: "linear", created_at: "2026-01-01", updated_at: "2026-01-01",
  };
}

function setup(styleJson: string | null = null) {
  const drawings = ref<ChartDrawing[]>([drawing("d1", styleJson)]);
  const selectedId = ref<string | null>("d1");
  const error = ref("");
  return { drawings, selectedId, error, actions: useDrawingStyleActions(drawings, selectedId, error) };
}

beforeEach(() => {
  patchDrawingMock.mockReset();
});

describe("TD-32: setSelectedOpacity — гонка ответов и откат при ошибке", () => {
  it("out-of-order: старый ответ не перетирает новый", async () => {
    const { drawings, error, actions } = setup();
    const first = deferred<{ ok: boolean; status: number; body: ChartDrawing | null }>();
    const second = deferred<{ ok: boolean; status: number; body: ChartDrawing | null }>();
    patchDrawingMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const p1 = actions.setSelectedOpacity(0.2);
    const p2 = actions.setSelectedOpacity(0.4);
    first.resolve({ ok: true, status: 200, body: drawing("d1", '{"fillOpacity":0.2}') });
    await p1;
    expect(drawings.value[0]!.style_json).toBe('{"fillOpacity":0.4}');
    second.resolve({ ok: true, status: 200, body: drawing("d1", '{"fillOpacity":0.4}') });
    await p2;
    expect(drawings.value[0]!.style_json).toBe('{"fillOpacity":0.4}');
    expect(error.value).toBe("");
  });

  it("ошибка PATCH откатывает style_json и ставит error", async () => {
    const { drawings, error, actions } = setup('{"fillOpacity":0.12}');
    patchDrawingMock.mockResolvedValueOnce({ ok: false, status: 503, body: null });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await actions.setSelectedOpacity(0.3);
    expect(drawings.value[0]!.style_json).toBe('{"fillOpacity":0.12}');
    expect(error.value).toBe("save_error");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
