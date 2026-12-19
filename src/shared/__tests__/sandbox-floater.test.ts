import { describe, expect, it } from "vitest";
import { addDaysIso, computeInstrumentFlows, type InstrumentFlowOutput } from "../sandbox-instrument-flows";
import { priceLongBondAtEnd } from "../sandbox-bond-exit";
import { floaterCouponsForSpec, floaterExitPriceNative, floaterWarningRu, isModeledFloater } from "../sandbox-floater-flows";
import { floaterAccruedAtExit, floaterExitPricePercent, projectFloaterCoupons, type FloaterSpec } from "../floater-model";
import { keyRateAtFraction, keyRateAverageFraction, type KeyRateCurve } from "../key-rate-curve";
import { forwardAverage } from "../portfolio-bond-mu";
import { simulateSandboxPortfolio } from "../sandbox-sim";
import type { SandboxMacroConfig, SandboxReinvestMode, SandboxSecuritySpec, SandboxSimInput } from "../sandbox-types";

const AS_OF = "2026-12-18";
const HORIZON = 1820 / 365; // погашение = конец горизонта
const CAPITAL = 1_000_000;
const MAT = addDaysIso(AS_OF, 1820);

function macro(terminalKeyRatePercent: number): SandboxMacroConfig {
  return {
    preset: "custom", spotUsdRub: 80, spotGoldRubPerGram: 10_000,
    spotKeyRatePercent: 14, terminalKeyRatePercent, rateHalfLifeYears: 2, inflationRubPercent: 4.4,
  };
}

function floater(overrides: Partial<SandboxSecuritySpec> = {}): SandboxSecuritySpec {
  return {
    secid: "SU29032RMFS8", isin: null, shortName: "ОФЗ 29032", kind: "ofz", assetClass: "ofz_pd_ladder",
    boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1, cleanPriceRub: 1000,
    accruedIntRub: 0, dirtyLotCostRub: 1000, faceValueNative: 1000, matDate: MAT,
    offerDate: null, ytmPercent: null, couponsNative: [], amortizationsNative: [],
    couponModel: "floating", couponPeriodDays: 91, nextCouponDate: null,
    terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
    ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    ...overrides,
  };
}

function input(specs: Record<string, SandboxSecuritySpec>, overrides: Partial<SandboxSimInput> = {}): SandboxSimInput {
  return {
    asOfDate: AS_OF, horizonYears: HORIZON, capitalRub: CAPITAL, iisOpenYear: 2026,
    reinvestMode: "fdm_curve", taxScaleMode: "2026_13_15", macro: macro(14), rows: [], specs, ...overrides,
  };
}

function floaterOnly(specs: Record<string, SandboxSecuritySpec>, overrides: Partial<SandboxSimInput> = {}) {
  return simulateSandboxPortfolio(
    input(specs, { rows: [{ secid: Object.keys(specs)[0] ?? "", weightPercent: 100, account: "iis3" }], ...overrides }),
  );
}

function perRub(spec: SandboxSecuritySpec, overrides: Partial<SandboxSimInput> = {}): number {
  return floaterOnly({ [spec.secid]: spec }, overrides).rows[0]!.grossTotalEndRub / CAPITAL;
}

function fdmPerRub(terminal: number): number {
  const fund: SandboxSecuritySpec = {
    ...floater({ secid: "LQDT", kind: "fund_mm", assetClass: "money_market", boardId: "TQTF",
      faceValueNative: 0, matDate: null, couponModel: "fixed" }),
  };
  return floaterOnly({ LQDT: fund }, { macro: macro(terminal) }).rows[0]!.grossTotalEndRub / CAPITAL;
}

describe("sandbox-floater: ОФЗ-ПК в «Модельном конструкторе»", () => {
  it.each([
    [14, 1.95870, 690.60, 1.92196],
    [8, 1.68933, 533.80, 1.67174],
    [18, 2.15755, 795.14, 2.10478],
  ])("S1–S3. флотёр basis 0,15 при КС 14 → %s: терминал на 1 ₽ и сумма купонов", (terminal, expected, coupons, fdm) => {
    const spec = floater();
    const gross = perRub(spec, { macro: macro(terminal) });
    expect(gross).toBeCloseTo(expected, 4);
    const flows = floaterOnly({ [spec.secid]: spec }, { macro: macro(terminal) });
    // Сумма купонов на 1000 ₽ номинала (1000 шт.): доп. 0,5 ₽ (округление до рублей).
    expect(flows.rows[0]!.couponsAndDivsGrossRub / 1000).toBeCloseTo(coupons, 0);
    expect(fdmPerRub(terminal)).toBeCloseTo(fdm, 4);
    // Предупреждение о конвенции ФДМ (TD-65) обязательно.
    expect(flows.warningsRu.some((w) => w.includes("TD-65") && w.includes("RUONIA"))).toBe(true);
  });

  it("S4. флоатер обгоняет ФДМ проекта: 1,01911 (basis 0,15) и 1,02452 (basis 0)", () => {
    const basis015 = perRub(floater()) / fdmPerRub(14);
    expect(basis015).toBeCloseTo(1.01911, 2);
    // basis 0 в песочнице подаётся тем же потоком как фиксированные купоны (ledger идентичен).
    const basis0 = floater({
      couponModel: "fixed",
      couponsNative: projectedCoupons(0).map((c) => ({ date: c.date, value: c.value })),
    });
    expect(perRub(basis0)).toBeCloseTo(1.96909, 4);
    expect(perRub(basis0) / fdmPerRub(14)).toBeCloseTo(1.02452, 2);
  });

  it("S5. reinvestMode none: купоны кэшем, XIRR ≈ 14,50 %", () => {
    const res = floaterOnly({ F: floater() }, { reinvestMode: "none" });
    expect(res.rows[0]!.reinvestGainGrossRub).toBe(0);
    expect(res.xirrNetPercent).not.toBeNull();
    expect(Math.abs((res.xirrNetPercent ?? 0) - 14.50)).toBeLessThanOrEqual(0.15);
  });

  it("S6. couponModel fixed (или поле отсутствует) — как раньше: купонов нет, exit = цена покупки", () => {
    const fixed = floater({ couponModel: "fixed" });
    const legacy = { ...fixed, couponModel: undefined } as Partial<SandboxSecuritySpec>;
    const resFixed = floaterOnly({ F: fixed });
    const resLegacy = floaterOnly({ F: legacy as SandboxSecuritySpec });
    expect(resFixed.rows[0]!.couponsAndDivsGrossRub).toBe(0);
    expect(resFixed.grossFinalRub).toBe(resLegacy.grossFinalRub);
    expect(resFixed.warningsRu.some((w) => w.includes("ОФЗ-ПК"))).toBe(false);
  });

  it("S7. БС: НДФЛ с купонов флоатера = НДФЛ того же потока как фиксированных купонов", () => {
    const spec = floater();
    const coupons = flowsOutput(spec, "none", "bs").events
      .filter((e) => e.kind === "coupon")
      .map((e) => ({ date: e.date, value: e.amountRub / 1000 }));
    const asFixed = floater({ couponModel: "fixed", couponsNative: coupons });
    const onBs = { reinvestMode: "none" as SandboxReinvestMode, rows: [{ secid: "F", weightPercent: 100, account: "bs" as const }] };
    const floatTax = floaterOnly({ F: spec }, onBs);
    const fixedTax = floaterOnly({ F: asFixed }, onBs);
    expect(floatTax.totalTaxRub).toBeGreaterThan(0);
    expect(floatTax.totalTaxRub).toBe(fixedTax.totalTaxRub);
  });

  it.each([
    // Чистая 938,9/934,3/932,1 + НКД за 84 дн. (синтетика от 2043-12-09 шагом 91 дн.:
    // 2031-09-24 → 2031-12-17) при КС 8/14/18 %.
    [8, 956.97],
    [14, 966.17],
    [18, 973.18],
  ])("S8. экспозиция: P₀ = 92,6, mat 2043-12-09, КС %s → грязная цена выхода на бумагу", (rate, expected) => {
    const spec = floater({ matDate: "2043-12-09", cleanPriceRub: 926, dirtyLotCostRub: 926 });
    const res = simulateSandboxPortfolio(input({ F: spec }, {
      horizonYears: 5,
      macro: { ...macro(rate), spotKeyRatePercent: rate },
      rows: [{ secid: "F", weightPercent: 100, account: "iis3" }],
    }));
    const exit = res.rows[0]!.terminalProceedsGrossRub / res.rows[0]!.quantity;
    expect(Math.abs(exit - expected)).toBeLessThanOrEqual(0.6);
  });

  it("S12. выход через 45 дн. после купона: чистая цена по точечной r(H) + НКД периода", () => {
    const curvePoints = [
      { months: 12, ratePercent: 12 },
      { months: 24, ratePercent: 10 },
      { months: 36, ratePercent: 8 },
    ];
    const curve: KeyRateCurve = { kind: "points", spotPercent: 20, points: curvePoints };
    const m: SandboxMacroConfig = { ...macro(8), spotKeyRatePercent: 20, keyRatePoints: curvePoints };
    const matDate = "2032-06-08";
    const nextCouponDate = "2027-03-09";
    const spec = floater({
      matDate, nextCouponDate, couponPeriodDays: 91, cleanPriceRub: 940, dirtyLotCostRub: 940,
    });
    const endDate = addDaysIso(nextCouponDate, 45);
    const horizonYears = 5;
    const actual = floaterExitPriceNative(spec, AS_OF, endDate, m, horizonYears);
    const model: FloaterSpec = {
      faceValue: 1000, matDate, periodDays: 91, nextCouponDate, knownCouponDates: [],
      accruedKnown: 0, pricePercent: 94, knownCoupons: [],
    };
    const refAvg = (a: number, b: number) => keyRateAverageFraction(curve, a, b);
    // floaterExitPriceNative дисконтирует по r(H) + эффективный сдвиг (RUONIA-базис −0,15 п.п.).
    const yDiscount = Math.max(0, keyRateAtFraction(curve, horizonYears) - 0.0015);
    const clean = (floaterExitPricePercent(
      model, AS_OF, endDate, yDiscount, 0,
    ) / 100) * 1000;
    const accrued = floaterAccruedAtExit(model, AS_OF, endDate, refAvg);
    expect(actual).toBeCloseTo(clean + accrued, 8);
    expect(accrued).toBeGreaterThan(1);
    // Точечная r(H) = 8 % против средней на [0,5] ≈ 9,8 % — кривая задействована точечно.
    const avgClean = (floaterExitPricePercent(
      model, AS_OF, endDate, keyRateAverageFraction(curve, 0, horizonYears), 0,
    ) / 100) * 1000;
    expect(Math.abs(clean - avgClean)).toBeGreaterThan(0.1);
  });

  it("S9. couponDates (даты ISS с null-суммой): couponsNative пуст, календарь — по датам ISS", () => {
    const issDates: string[] = [];
    for (let year = 2027; year <= 2043; year += 1) {
      for (const month of ["03", "06", "09", "12"]) issDates.push(`${year}-${month}-09`);
    }
    const spec = floater({
      matDate: "2043-12-09", couponPeriodDays: 90, nextCouponDate: "2027-03-09", couponDates: issDates,
    });
    const coupons = floaterCouponsForSpec(spec, AS_OF, "2043-12-09", macro(14));
    expect(coupons.map((c) => c.date)).toEqual(issDates);
    // Простой купон по фактическим дням периода: 1000 · (0,14 − 0,0015) · 92/365 = 34,9096 ₽ (период 09.03→09.06).
    expect(coupons[1]!.value).toBeCloseTo(34.9096, 3);
    // Без couponDates (снимок до фикса) — fallback на даты известных купонов: их нет, календарь синтетический.
    const legacy = { ...spec, couponDates: undefined } as Partial<SandboxSecuritySpec>;
    const synthetic = floaterCouponsForSpec(legacy as SandboxSecuritySpec, AS_OF, "2043-12-09", macro(14));
    expect(synthetic.map((c) => c.date)).not.toEqual(issDates);
  });

  it("S10. без couponDates даты берутся из couponsNative (известные суммы — фактом)", () => {
    const next = addDaysIso(AS_OF, 90);
    const spec = floater({
      matDate: MAT, nextCouponDate: next,
      couponsNative: [{ date: next, value: 35 }, { date: MAT, value: 35 }],
    });
    const coupons = floaterCouponsForSpec(spec, AS_OF, MAT, macro(14));
    expect(coupons.find((c) => c.date === next)?.value).toBe(35);
    // couponDates: [] (пустая секция ISS) — fallback на couponsNative, а не пустой календарь.
    const emptyDates = floater({
      matDate: MAT, nextCouponDate: next, couponDates: [],
      couponsNative: [{ date: next, value: 35 }, { date: MAT, value: 35 }],
    });
    expect(floaterCouponsForSpec(emptyDates, AS_OF, MAT, macro(14)).find((c) => c.date === next)?.value).toBe(35);
  });

  it("S11. floating_unsupported: предупреждение «не моделируется», модель купона не применяется", () => {
    const unsupported = floater({ couponModel: "floating_unsupported" });
    expect(isModeledFloater(unsupported)).toBe(false);
    expect(floaterWarningRu(unsupported)).toContain("не моделируется");
    expect(floaterWarningRu(floater())).toContain("простая RUONIA");
    expect(floaterWarningRu(floater({ couponModel: "fixed" }))).toBeNull();
  });

  it("S13. floating_unsupported: тело выхода = чистая цена + НКД (SU29010RMFS4), без переоценки по YTM", () => {    const endDate = "2031-12-19";
    const spec = floater({
      secid: "SU29010RMFS4", cleanPriceRub: 1027.15, faceValueNative: 1000,
      couponPeriodDays: 182, matDate: "2034-12-06", ytmPercent: null,
      couponModel: "floating_unsupported",
      couponsNative: [{ date: "2031-12-10", value: 77.84 }, { date: "2032-06-09", value: 77.84 }],
    });
    // НКД 9 дн. после 2031-12-10: 77,84 · 9/182 = 3,85 ₽.
    expect(priceLongBondAtEnd(spec, 1000, endDate, 5, macro(8))).toBe(1031);
    // Кривая КС (14→8 vs 14→24) на выходе не участвует.
    expect(priceLongBondAtEnd(spec, 1000, endDate, 5, macro(24))).toBe(1031);
    // Без купонов — ровно текущая чистая цена; при амортизации — пропорция остатка номинала.
    expect(priceLongBondAtEnd({ ...spec, couponsNative: [] }, 1000, endDate, 5, macro(8))).toBe(1027.15);
    expect(priceLongBondAtEnd({ ...spec, couponsNative: [] }, 500, endDate, 5, macro(8))).toBe(513.575);
  });

  // Golden-кейс Варианта 1 (ТЗ 20.12.2026): SU29010RMFS4 по формуле ISS RUONIA + 1,60 %.
  const STUBS_29010 = Array.from({ length: 16 }, (_, i) => ({
    date: addDaysIso("2027-06-16", i * 182),
    value: 77.84,
  }));
  const spec29010 = floater({
    secid: "SU29010RMFS4", cleanPriceRub: 1027.15, faceValueNative: 1000,
    couponPeriodDays: 182, matDate: "2034-12-06", ytmPercent: null,
    nextCouponDate: "2027-06-16", couponModel: "floating",
    couponsNative: STUBS_29010, floaterBenchmark: "RUONIA", floaterSpreadPp: 1.6,
  });

  it("S14. SU29010RMFS4 моделируемый: факт 77,84 ₽ на 2027-06-16, далее купоны реагируют на КС", () => {
    const couponsHigh = floaterCouponsForSpec(spec29010, AS_OF, "2034-12-06", macro(24));
    expect(couponsHigh[0]).toEqual({ date: "2027-06-16", value: 77.84 });
    expect(couponsHigh[1]!.value).toBeGreaterThan(77.84); // 24 % + 1,45 % → строго больше заглушки
    const couponsMid = floaterCouponsForSpec(spec29010, AS_OF, "2034-12-06", macro(14));
    expect(couponsMid[1]!.value).toBeLessThan(77.84); // 14 % + 1,45 % → меньше заглушки
    expect(couponsMid[1]!.value).not.toBeCloseTo(couponsHigh[1]!.value, 1);
    // Фейковые заглушки ISS обрезаны: известен только ближайший купон, второй уже расчётный.
    const nearCoupons = floaterCouponsForSpec(spec29010, AS_OF, "2027-12-16", macro(14));
    expect(nearCoupons.map((c) => c.date)).toEqual(["2027-06-16", "2027-12-15"]);
    expect(nearCoupons[0]!.value).toBe(77.84);
    expect(nearCoupons[1]!.value).toBeCloseTo(77.0384, 3);
  });

  it("S15. SU29010RMFS4: точное предупреждение по формуле RUONIA + 1,60 % (КС + 1,45 %)", () => {
    const warning = floaterWarningRu(spec29010);
    expect(warning).toContain("RUONIA + 1,60%");
    expect(warning).toContain("КС + 1,45%");
    expect(warning).toContain("YTM ISS не используется");
    expect(warning).toContain("TD-65");
  });
});

function projectedCoupons(basisPp: number): Array<{ date: string; value: number }> {
  return projectFloaterCoupons(
    { faceValue: 1000, matDate: MAT, periodDays: 91, nextCouponDate: null, knownCouponDates: [],
      accruedKnown: 0, pricePercent: 100 },
    AS_OF, MAT, (a, b) => forwardAverage(0.14, 0.14, 2, a, b), basisPp,
  );
}

function flowsOutput(spec: SandboxSecuritySpec, reinvest: SandboxReinvestMode, account: "iis3" | "bs"): InstrumentFlowOutput {
  return computeInstrumentFlows(0, { secid: spec.secid, weightPercent: 100, account }, spec, CAPITAL,
    AS_OF, MAT, HORIZON, macro(14), reinvest);
}
