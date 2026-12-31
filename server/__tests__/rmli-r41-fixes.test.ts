/**
 * @fileoverview Тесты R4.1 (RM-T31..RM-T34): production-маппинг
 * market_history_daily (asset-class + source guard) и бесшовный spliceCashIndexTr,
 * экспоненциально взвешенное 60%-покрытие + жадный гард пересечения,
 * ограниченный откат live-якоря (5 торговых дней) и новогодний лаг
 * maxValidAgeDays = 15. Изолированные :memory: БД, 0 сети.
 */
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyChartSchema } from "../chart-schema";
import { ensureCbrFxHistorySchema } from "../cbr-fx-history";
import { writeDailyCandles } from "../chart-store";
import { applyRmliSchema } from "../rmli-schema";
import { buildRawFactorMap, buildTargetInputs } from "../rmli-dataset";
import { readMarketHistoryMap, spliceCashIndexTr } from "../rmli-series";
import {
  buildMarketForecast, evaluateMarketHorizonModel,
  type EvaluateParams,
} from "../../src/shared/rmli-calibration";
import { fitTimeDecayedRidge, predictRidgeWithDrivers } from "../../src/shared/rmli-ridge";
import type { RmliFeatureColumn } from "../../src/shared/rmli-model-types";

const DAY_MS = 86_400_000;
const FIRST_RUSFAR = "2024-06-10";
function dateAt(offsetFrom2024: number): string {
  return new Date(Date.parse("2024-01-01T00:00:00Z") + offsetFrom2024 * DAY_MS).toISOString().slice(0, 10);
}
function axisRange(fromIso: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(`${fromIso}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10));
}
function insertHistory(
  db: Database.Database, seriesId: string, source: string, dates: readonly string[], close: number,
): void {
  const ins = db.prepare(
    "INSERT OR REPLACE INTO market_history_daily (series_id, trade_date, close, source, fetched_at) VALUES (?, ?, ?, ?, 'x')",
  );
  for (const d of dates) ins.run(seriesId, d, close, source);
}
let db: Database.Database;
const HISTORY_DDL = `CREATE TABLE IF NOT EXISTS market_history_daily (
  series_id TEXT NOT NULL, trade_date TEXT NOT NULL, close REAL NOT NULL,
  source TEXT NOT NULL, fetched_at TEXT NOT NULL, PRIMARY KEY (series_id, trade_date))`;
beforeEach(() => {
  db = new Database(":memory:");
  applyChartSchema(db);
  ensureCbrFxHistorySchema(db);
  applyRmliSchema(db);
  db.exec(HISTORY_DDL);
});
afterEach(() => db.close());
describe("RM-T31: market_history_daily asset-class маппинг + spliceCashIndexTr", () => {
  it("читает 4 production-ряда через алиасы, чужой прокси игнорируется, стык без скачка", () => {
    const axis = axisRange("2024-05-01", 61);
    const preRusfar = axis.filter((d) => d < FIRST_RUSFAR);
    insertHistory(db, "money_market", "moex_iss:RUSFARIND", axis.filter((d) => d >= FIRST_RUSFAR), 1000);
    // Старый прокси под тем же classId на других датах — строгий source-фильтр обязан его не смешать.
    insertHistory(db, "ofz_pd_ladder", "moex_iss:RGBITR_OLD", axis.slice(0, 20), 500);
    insertHistory(db, "ofz_pd_ladder", "moex_iss:RUGBITR3Y", axis.slice(20), 620);
    insertHistory(db, "corporate_bonds", "moex_iss:RUCBTRAA3YNS", axis, 650);
    insertHistory(db, "gold", "cbr:gold", axis, 8000);
    const ruonia = db.prepare("INSERT INTO ruonia_daily (rate_date, rate_pct, fetched_at) VALUES (?, ?, 'x')");
    for (const d of preRusfar) ruonia.run(d, 16);
    const ofz = readMarketHistoryMap(db, "RUGBITR3Y");
    expect(ofz.size).toBe(41); // только source=moex_iss:RUGBITR3Y, без 500-прокси
    expect([...ofz.values()].every((v) => v === 620)).toBe(true);
    const input = buildTargetInputs(db, axis);
    const finite = (arr: ReadonlyArray<number | null>) => arr.filter((v) => v !== null && Number.isFinite(v)).length;
    const firstIdx = axis.indexOf(FIRST_RUSFAR);
    expect(finite(input.cashTr.slice(0, firstIdx))).toBeGreaterThan(0); // RUONIA-часть склейки
    expect(finite(input.cashTr.slice(firstIdx))).toBe(axis.length - firstIdx);
    const jump = Math.abs(Math.log((input.cashTr[firstIdx] as number) / (input.cashTr[firstIdx - 1] as number)));
    expect(jump).toBeLessThan(0.01);
    for (const key of ["ofzTr", "corpTr", "ofz3yTr", "goldRub"] as const) {
      expect(finite(input[key])).toBeGreaterThan(0);
    }
  });
  it("spliceCashIndexTr без RUSFARIND: прежнее поведение до 2018-01-09", () => {
    const axis = ["2018-01-08", "2018-01-09", "2018-01-10"];
    const ruonia = [100, 100.1, 100.2];
    const out = spliceCashIndexTr(axis, [null, null, null], ruonia);
    expect(out).toEqual([100, null, null]);
  });
});
describe("RM-T32: взвешенное 60%-покрытие + жадный гард пересечения", () => {
  const n = 2000;
  function baseCols(): RmliFeatureColumn[] {
    const col = (id: string, finiteFrom: number): RmliFeatureColumn => ({
      id, factorId: "ofz_10y", labelRu: id,
      values: Array.from({ length: n }, (_, s) => (s >= finiteFrom ? Math.sin(s / 13 + id.length) : null)),
    });
    return [col("f1", n - 700), col("f2", n - 700), col("f3", n - 700), col("f4", n - 700), col("f_noise", n - 100)];
  }
  function fitParams(cols: readonly RmliFeatureColumn[], halfLifeDays: number) {
    return {
      featureCols: cols,
      y: Array.from({ length: n }, (_, s) => Math.sin(s / 37) + Math.cos(s / 91)),
      axisDates: Array.from({ length: n }, (_, i) => dateAt(i)),
      trainIndices: Array.from({ length: n }, (_, i) => i),
      horizonDays: 1, anchorIndex: n, alpha: 0.05,
      requiredFiniteAtIndex: n - 1, halfLifeDays,
    };
  }
  it("(a) H=504: 700-дневные факторы проходят (>60% взвеш.), 100-дневный отклонён (~13%)", () => {
    const model = fitTimeDecayedRidge(fitParams(baseCols(), 504));
    expect(model).not.toBeNull();
    expect(model!.activeColIds).toEqual(["f1", "f2", "f3", "f4"]); // noise отклонён покрытием
    expect(model!.trainRows).toBe(700);
    const cols = baseCols();
    const pred = predictRidgeWithDrivers(model!, cols, n - 1);
    expect(pred).not.toBeNull();
    // сигнал восстановлен: предсказание совпадает с линейной комбинацией фич
    const xi = cols.slice(0, 4).map((c) => c.values[n - 1] as number);
    const expected = model!.intercept + model!.betas.reduce((acc, b, j) => acc + b * xi[j]!, 0);
    expect(Math.abs((pred as { point: number }).point - expected)).toBeLessThan(1e-9);
  });
  it("(б) жадный гард: колонка, конечная на 170 барах (покрытие >60% при H=100), сброшена", () => {
    const holey: RmliFeatureColumn = {
      id: "f_holey", factorId: "ofz_10y", labelRu: "holey",
      values: Array.from({ length: n }, (_, s) => (s >= n - 170 ? Math.sin(s / 5) : null)),
    };
    const cols = [...baseCols().slice(0, 4), holey]; // без noise: только 700-дневные + дырявая
    const model = fitTimeDecayedRidge(fitParams(cols, 100));
    expect(model).not.toBeNull(); // без гарда validRows=170 < 180 → null
    expect(model!.activeColIds).toEqual(["f1", "f2", "f3", "f4"]); // holey сброшена гардом
    expect(model!.trainRows).toBe(700);
  });
});
describe("RM-T33: ограниченный откат live-якоря (5 торговых дней)", () => {
  function forecastParams(cols: readonly RmliFeatureColumn[], n: number): EvaluateParams {
    const axisDates = Array.from({ length: n }, (_, i) => dateAt(i));
    const y = axisDates.map((_, s) => Math.sin(s / 29));
    return { featureCols: cols, y, axisDates, horizonDays: 21, market: "imoex_tr" };
  }
  function makeCols(n: number, staleFrom: number[]): RmliFeatureColumn[] {
    return Array.from({ length: 6 }, (_, c) => ({
      id: `c${c}`, factorId: "ofz_10y", labelRu: `c${c}`,
      values: Array.from({ length: n }, (_, s) =>
        staleFrom.includes(c) && s >= n - (c < 4 ? 2 : 4) ? null : Math.sin(s / 11 + c)),
    }));
  }
  it("(а) якорь откатывается на lastIndex-2 и даёт конечный прогноз", () => {
    const n = 600;
    const cols = makeCols(n, [2, 3, 4, 5]); // на 599: 2 фичи, на 598: 2, на 597: 4 (>= порога)
    const params = forecastParams(cols, n);
    const evaluation = evaluateMarketHorizonModel(params);
    const forecast = buildMarketForecast({ ...params, evaluation });
    expect(forecast.pointExcessLog).not.toBeNull();
    expect(Number.isFinite(forecast.pointExcessLog as number)).toBe(true);
  });
  it("(б) 8 баров без 4 фич: abstain insufficient_factors", () => {
    const n = 600;
    const cols: RmliFeatureColumn[] = Array.from({ length: 6 }, (_, c) => ({
      id: `c${c}`, factorId: "ofz_10y", labelRu: `c${c}`,
      values: Array.from({ length: n }, (_, s) => (s >= n - 8 ? null : Math.sin(s / 11 + c))),
    }));
    const params = forecastParams(cols, n);
    const evaluation = evaluateMarketHorizonModel(params);
    const forecast = buildMarketForecast({ ...params, evaluation });
    expect(forecast.status).toBe("abstain");
    expect(forecast.abstainReasons).toContain("insufficient_factors");
  });
});
describe("RM-T34: новогодний лаг maxValidAgeDays = 15", () => {
  /** Свечи на смещениях 0..5 и (6+gap)..(6+gap+5); внутри разрыва свечей нет. */
  function cnyFactorWithGap(gapDays: number): ReadonlyArray<number | null> {
    db.prepare("DELETE FROM chart_candles_daily WHERE ticker = ?").run("CNYRUB.CETS");
    const axisLength = 12 + gapDays;
    const candleOffsets = [...Array.from({ length: 6 }, (_, i) => i),
      ...Array.from({ length: 6 }, (_, i) => i + 6 + gapDays)];
    writeDailyCandles(db, "CNYRUB.CETS", "test_seed", candleOffsets.map((i) => ({
      date: dateAt(i), open: 11.5, high: 11.5, low: 11.5, close: 11.5,
    })));
    const axis = Array.from({ length: axisLength }, (_, i) => dateAt(i));
    const raw = buildRawFactorMap(db, axis);
    return raw.cny_rub_mom;
  }
  it("разрыв 14 календарных дней: значение в разрыве конечно; 20 дней — строго null", () => {
    expect(cnyFactorWithGap(14)[19]).not.toBeNull(); // возраст 14 <= 15
    const afterGap = cnyFactorWithGap(20);
    expect(afterGap[25]).toBeNull(); // возраст 20 > 15
    expect(afterGap[26]).not.toBeNull(); // после возобновления ряда — свежее значение
  });
});