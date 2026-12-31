/**
 * @fileoverview GLI Этап G4: golden-кейсы GL-T27 (docs/ai/spec-gli-stage4.md §5) —
 * мост XAU/USD → XAU/RUB, FX-режимы, квадратура интервала, long-only hurdles.
 * 0 сети, детерминированно.
 */

import { describe, expect, it } from "vitest";
import {
  buildGliRubBridge, computeFxAnnualVol, evaluateChannelHurdles, Z_90, TRADING_DAYS_PER_YEAR,
  type GliChannelHurdleInput, type GliRubBridgeInput,
} from "../gli-rub-bridge";

const CHANNELS_27: GliChannelHurdleInput[] = [
  { id: "exchange", name: "Биржа", breakEvenPct: 0.4 },
  { id: "fund", name: "БПИФ", breakEvenPct: 0.9 },
  { id: "oms", name: "ОМС", breakEvenPct: 2.5 },
  { id: "bars", name: "Слитки", breakEvenPct: 10.0 },
];

function bridgeInput(overrides: Partial<GliRubBridgeInput> = {}): GliRubBridgeInput {
  return {
    gli: {
      asOf: "2026-12-31", lastCloseUsd: 3600,
      horizons: [
        { horizonDays: 1, status: "neutral_abstain", pointLog: null, p10Log: null, p90Log: null },
        { horizonDays: 5, status: "below_baseline", pointLog: -0.02, p10Log: -0.06, p90Log: 0.02 },
        { horizonDays: 20, status: "below_baseline", pointLog: 0.02, p10Log: -0.02, p90Log: 0.06 },
        { horizonDays: 63, status: "below_baseline", pointLog: 0.05, p10Log: -0.03, p90Log: 0.13 },
      ],
    },
    rmli: {
      asOf: "2026-12-31",
      horizons: [
        { horizonDays: 21, market: "cny_rub", status: "above_cash", pointExcessLog: 0.0105 },
        { horizonDays: 63, market: "cny_rub", status: "above_cash", pointExcessLog: 0.02 },
      ],
    },
    usdRubSpot: 90, usdRubAsOf: "2026-12-31",
    cbrGoldRubPerGram: null, fxAnnualVol60d: 0.16,
    ...overrides,
  };
}

// GL-T27: мост XAU/USD → XAU/RUB.
describe("GL-T27: XAU/RUB bridge", () => {
  it("паритет, масштабирование cny_rub 21→20, квадратура интервала", () => {
    const out = buildGliRubBridge(bridgeInput());
    const h20 = out.horizons.find((h) => h.horizonDays === 20)!;
    expect(out.spotXauRubPerGram as number).toBeCloseTo(3600 * 90 / 31.1034768, 2);
    expect(h20.fxMode).toBe("rmli_cny_rub_proxy");
    expect(h20.fxLog).toBeCloseTo(0.0105 * (20 / 21), 6);
    expect(h20.xauRubPointLog).toBeCloseTo(0.02 + 0.0105 * (20 / 21), 6);
    expect(h20.xauRubReturnPct).toBeCloseTo(Math.expm1(h20.xauRubPointLog as number) * 100, 1);
    const usdHalf = (0.06 - (-0.02)) / 2;
    const fxHalf = Z_90 * 0.16 * Math.sqrt(20 / TRADING_DAYS_PER_YEAR);
    const rubHalf = Math.hypot(usdHalf, fxHalf);
    expect(fxHalf).toBeCloseTo(0.057766, 4);
    expect(rubHalf).toBeCloseTo(0.070263, 4);
    expect(rubHalf).toBeGreaterThan(usdHalf);
    const xauRubLog = h20.xauRubPointLog as number;
    expect(h20.p10RubLog).toBeCloseTo(xauRubLog - rubHalf, 6);
    expect(h20.p90RubLog).toBeCloseTo(xauRubLog + rubHalf, 6);
    const rubBase = out.spotRubBase as number;
    expect(h20.projectedRubPerGram).toBeCloseTo(rubBase * Math.exp(xauRubLog), 2);
  });

  it("FX-режимы: короткий горизонт нейтрален; холодный/abstain RMLI нейтрален", () => {
    const out = buildGliRubBridge(bridgeInput());
    expect(out.horizons.find((h) => h.horizonDays === 5)!.fxMode).toBe("short_horizon_neutral");
    const cold = buildGliRubBridge(bridgeInput({ rmli: null }));
    expect(cold.horizons.find((h) => h.horizonDays === 63)!.fxMode).toBe("rmli_cold_neutral");
    const abstain = buildGliRubBridge(bridgeInput({
      rmli: { asOf: "2026-12-31", horizons: [
        { horizonDays: 21, market: "cny_rub", status: "abstain", pointExcessLog: null },
        { horizonDays: 63, market: "cny_rub", status: "abstain", pointExcessLog: null },
      ] },
    }));
    expect(abstain.horizons.find((h) => h.horizonDays === 63)!.fxMode).toBe("rmli_abstain_neutral");
    expect(abstain.rmliFxAvailable).toBe(true);
    const coldOut = buildGliRubBridge(bridgeInput({ rmli: null }));
    expect(coldOut.rmliFxAvailable).toBe(false);
  });

  it("long-only hurdles: положительный ход, снижение, missing", () => {
    const up = evaluateChannelHurdles(3.045, CHANNELS_27);
    expect(up.find((c) => c.id === "exchange")!.status).toBe("covers");
    expect(up.find((c) => c.id === "fund")!.coversLong).toBe(true);
    expect(up.find((c) => c.id === "oms")!.coversLong).toBe(true);
    const bars = up.find((c) => c.id === "bars")!;
    expect(bars.status).toBe("below_hurdle");
    expect(bars.coversLong).toBe(false);
    expect(bars.marginPct).toBeCloseTo(3.045 - 10.0, 6);
    const down = evaluateChannelHurdles(-3.0, CHANNELS_27.filter((c) => c.id === "exchange"));
    expect(down[0]!.status).toBe("downside");
    expect(down[0]!.coversLong).toBe(false);
    expect(down[0]!.coversAbs).toBe(true);
    expect(down[0]!.marginPct).toBeCloseTo(-3.0 - 0.4, 6);
    const missing = evaluateChannelHurdles(null, CHANNELS_27.slice(0, 1));
    expect(missing[0]!.status).toBe("missing");
    expect(missing[0]!.marginPct).toBeNull();
    expect(missing[0]!.coversAbs).toBe(false);
  });

  it("computeFxAnnualVol: окно 60, ddof=1, годовая; null при коротком ряде", () => {
    const spots = Array.from({ length: 100 }, (_, i) => 90 + Math.sin(i / 6) * 2);
    const vol = computeFxAnnualVol(spots, 60);
    expect(vol).not.toBeNull();
    expect(vol!).toBeGreaterThan(0);
    expect(computeFxAnnualVol(spots.slice(0, 10), 60)).toBeNull();
  });
});
