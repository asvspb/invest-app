/**
 * @fileoverview Aggregated yearly tax ledger for Model Portfolio Sandbox (BS + IIS-3).
 * Models RF progressive NDFL (2026 13/15% or 2027+ 363-FZ 13-22%), LDV (art. 219.1),
 * spot gold exemption (art. 217 p. 17.1), IIS-3 term ladder & 30M cap, and yearly
 * tax on equity dividends inside IIS-3 (art. 214 / 214.9).
 * // shortcut: TD-47 — годовые налоговые окна привязаны к шагам 365 дн. от asOfDate → docs/tech-debt.md
 */

import { calcIis3TermStatus, IIS3_PROFIT_EXEMPTION_MAX_RUB, LDV_ANNUAL_EXEMPTION_RUB } from "./advisor-tax";
import {
  keyRateAtFraction, keyRateAverageFraction, resolveSandboxKeyRateCurve, type KeyRateCurve,
} from "./key-rate-curve";
import { CORP_TARGET_SPREAD, OFZ_TARGET_SPREAD } from "./portfolio-bond-mu";
import { DEFAULT_MU_INPUTS } from "./portfolio-mu";
import { applyProgressiveTax, applyProgressiveTax2027 } from "./tax";
import type { InstrumentFlowOutput, SandboxCashEvent } from "./sandbox-instrument-flows";
import type {
  SandboxInstrumentKind,
  SandboxMacroConfig,
  SandboxReinvestMode,
  SandboxTaxScaleMode,
  SandboxYearLedgerRow,
} from "./sandbox-types";
import type { Iis3TermStatus } from "./advisor-types";
import type { SandboxReinvestTraceItem } from "./sandbox-report-types";

export interface LedgerSimOutput {
  yearlyLedger: SandboxYearLedgerRow[];
  reinvestGainByRow: number[];
  reinvestTrace?: SandboxReinvestTraceItem[];
  totalTaxRub: number;
  incrementalTerminalTaxRub: number;
  taxSavedByExemptionsRub: number;
  iisTermStatus: Iis3TermStatus;
  reinvestNetEndRub: number;
  netCashOutputs: Array<{ date: string; amountRub: number }>;
  warningsRu: string[];
}

interface YearBuckets {
  couponsBs: number;
  couponsIis: number;
  divsBs: number;
  divsIis: number;
  bufferGainBs: number;
  events: SandboxCashEvent[];
}

function collectBuckets(flows: InstrumentFlowOutput[], totalYears: number): YearBuckets[] {
  const buckets: YearBuckets[] = Array.from({ length: totalYears }, () => ({
    couponsBs: 0, couponsIis: 0, divsBs: 0, divsIis: 0, bufferGainBs: 0, events: [],
  }));
  for (const row of flows) {
    for (const ev of row.events) {
      const b = buckets[ev.yearIndex - 1];
      if (!b) continue;
      b.events.push(ev);
      if (ev.kind === "coupon") {
        if (ev.account === "bs") b.couponsBs += ev.amountRub;
        else b.couponsIis += ev.amountRub;
      } else if (ev.kind === "dividend") {
        if (ev.account === "bs") b.divsBs += ev.amountRub;
        else b.divsIis += ev.amountRub;
      } else if (ev.kind === "buffer_gain" && ev.account === "bs") {
        b.bufferGainBs += ev.amountRub;
      }
    }
  }
  return buckets;
}

function reinvestRateForEvent(
  kind: SandboxInstrumentKind | undefined,
  tYears: number,
  horizonYears: number,
  reinvestMode: SandboxReinvestMode,
  rateCurve: KeyRateCurve,
): number {
  const dt = Math.max(0, horizonYears - tYears);
  if (dt <= 0 || reinvestMode === "none") return 0;
  if (reinvestMode === "target_roll") {
    const rAt = keyRateAtFraction(rateCurve, tYears);
    if (kind === "ofz") return Math.max(0, rAt + OFZ_TARGET_SPREAD);
    if (kind === "corp_bond") {
      return Math.max(0, rAt + CORP_TARGET_SPREAD - DEFAULT_MU_INPUTS.corpPdAnnual * DEFAULT_MU_INPUTS.lgd);
    }
  }
  return keyRateAverageFraction(rateCurve, tYears, horizonYears);
}

function processAnnualReinvest(
  buckets: YearBuckets[],
  kindByRow: SandboxInstrumentKind[],
  horizonYears: number,
  reinvestMode: SandboxReinvestMode,
  macro: SandboxMacroConfig,
  taxFn: (base: number) => number,
  collectTrace?: boolean,
) {
  const reinvestGainByRow = Array.from({ length: kindByRow.length }, () => 0);
  const reinvestTrace: SandboxReinvestTraceItem[] | undefined = collectTrace ? [] : undefined;
  const netCashOutputs: Array<{ date: string; amountRub: number }> = [];
  const ledger: SandboxYearLedgerRow[] = [];
  let totalCashTax = 0;
  let reinvestBsProfit = 0;
  let reinvestIisProfit = 0;
  let reinvestBalanceAccum = 0;
  let hasIisDividends = false;
  const rateCurve = resolveSandboxKeyRateCurve(macro);

  for (let idx = 0; idx < buckets.length; idx += 1) {
    const b = buckets[idx]!;
    if (b.divsIis > 0) hasIisDividends = true;
    const annualBase = b.couponsBs + b.divsBs + b.divsIis + b.bufferGainBs;
    const annualTax = taxFn(annualBase);
    const ratio = annualBase > 0 ? annualTax / annualBase : 0;
    let yearReinvestEnd = 0;

    for (const ev of b.events) {
      if (ev.kind === "buffer_gain") {
        if (reinvestMode === "none" && ev.account === "bs" && ratio > 0) {
          netCashOutputs.push({ date: ev.date, amountRub: -(ev.amountRub * ratio) });
        }
        continue;
      }
      const taxedAtSource = ev.kind === "dividend" || (ev.kind === "coupon" && ev.account === "bs");
      const netAmt = taxedAtSource ? ev.amountRub * (1 - ratio) : ev.amountRub;
      if (reinvestMode !== "none") {
        const dt = Math.max(0, horizonYears - ev.tYears);
        const fwd = reinvestRateForEvent(kindByRow[ev.rowIndex], ev.tYears, horizonYears, reinvestMode, rateCurve);
        const growth = netAmt * (Math.pow(1 + fwd, dt) - 1);
        reinvestGainByRow[ev.rowIndex] = (reinvestGainByRow[ev.rowIndex] ?? 0) + growth;
        if (ev.account === "bs") reinvestBsProfit += growth;
        else reinvestIisProfit += growth;
        yearReinvestEnd += netAmt + growth;
        reinvestTrace?.push({
          rowIndex: ev.rowIndex, secid: ev.secid, account: ev.account, sourceDate: ev.date,
          yearIndex: ev.yearIndex, tYears: ev.tYears, sourceKind: ev.kind,
          grossAmountRub: ev.amountRub, taxWithheldRub: taxedAtSource ? ev.amountRub * ratio : 0,
          netReinvestedRub: netAmt, rateAnnualFraction: fwd, rateMode: reinvestMode,
          horizonDeltaYears: dt, growthToEndRub: growth, endValueRub: netAmt + growth,
        });
      } else {
        netCashOutputs.push({ date: ev.date, amountRub: netAmt });
      }
    }
    reinvestBalanceAccum += yearReinvestEnd;
    totalCashTax += annualTax;
    ledger.push({
      yearIndex: idx + 1, couponsBsRub: b.couponsBs, couponsIisRub: b.couponsIis,
      dividendsBsRub: b.divsBs, dividendsIisRub: b.divsIis, redemptionsAndSalesGainBsRub: b.bufferGainBs,
      ldvDeductionUsedRub: 0, art217ExemptGainRub: 0, iisExemptGainRub: 0,
      taxableBaseRub: annualBase, taxPaidRub: annualTax, reinvestBalanceEndRub: reinvestBalanceAccum,
    });
  }
  return {
    ledger, reinvestGainByRow, reinvestTrace, netCashOutputs, totalCashTax,
    reinvestBsProfit, reinvestIisProfit, reinvestBalanceAccum, hasIisDividends,
  };
}

function buildWarnings(
  flows: InstrumentFlowOutput[],
  iisStatus: Iis3TermStatus,
  iisTotalProfit: number,
  hasIisDividends: boolean,
): string[] {
  const warnings: string[] = [];
  for (const row of flows) {
    if (row.warningRu && !warnings.includes(row.warningRu)) warnings.push(row.warningRu);
  }
  if (!iisStatus.iisExempt && flows.some((f) => f.account === "iis3" && f.lots > 0)) {
    warnings.push(
      `Досрочное закрытие ИИС-3 в ${iisStatus.closeYear} г. (льгота с ${iisStatus.unlockYear} г., срок ${iisStatus.minYears} л.) — освобождение 0 % НДФЛ аннулировано`,
    );
  }
  if (iisStatus.iisExempt && iisTotalProfit > IIS3_PROFIT_EXEMPTION_MAX_RUB) {
    warnings.push("Прибыль на ИИС-3 превысила лимит 30 млн ₽ — сумма сверх лимита обложена НДФЛ");
  }
  if (hasIisDividends) {
    warnings.push("Дивиденды акций облагаются НДФЛ ежегодно даже на ИИС-3 (вычет по ст. 214.9 их не освобождает)");
  }
  return warnings;
}

function partitionBsTrancheGains(row: InstrumentFlowOutput): { ldvPool: number; other: number } {
  let ldvPool = 0;
  let other = 0;
  for (const tranche of row.trancheCapitalGains ?? []) {
    if (row.ldvEligible && tranche.heldYears >= 3 && tranche.capitalGainRub > 0) {
      const eligible = Math.min(tranche.capitalGainRub, LDV_ANNUAL_EXEMPTION_RUB * Math.floor(tranche.heldYears));
      ldvPool += eligible;
      other += Math.max(0, tranche.capitalGainRub - eligible);
    } else {
      other += tranche.capitalGainRub;
    }
  }
  return { ldvPool, other };
}

export function runTaxLedger(
  flows: InstrumentFlowOutput[],
  asOfDate: string,
  horizonYears: number,
  iisOpenYear: number,
  reinvestMode: SandboxReinvestMode,
  taxScaleMode: SandboxTaxScaleMode,
  macro: SandboxMacroConfig,
  collectTrace?: boolean,
): LedgerSimOutput {
  const totalYears = Math.max(1, Math.ceil(horizonYears));
  const taxFn = taxScaleMode === "2027_363fz" ? applyProgressiveTax2027 : applyProgressiveTax;
  const iisTermStatus = calcIis3TermStatus(iisOpenYear, Number(asOfDate.slice(0, 4)) || 2026, horizonYears);
  const buckets = collectBuckets(flows, totalYears);
  const annual = processAnnualReinvest(
    buckets, flows.map((f) => f.kind), horizonYears, reinvestMode, macro, taxFn, collectTrace,
  );

  let bsSpotGoldExempt = 0;
  let bsLdvPool = 0;
  let bsOther = 0;
  let iisSecGain = 0;
  let iisCoupons = 0;

  for (const row of flows) {
    if (row.account === "iis3") {
      iisSecGain += row.capitalGainRub + (row.bufferGainRub ?? 0);
      if (row.kind !== "equity") iisCoupons += row.couponsAndDivsGrossRub;
    } else if (row.trancheCapitalGains) {
      const part = partitionBsTrancheGains(row);
      bsLdvPool += part.ldvPool;
      bsOther += part.other;
    } else if (row.spotGoldArt217Exempt && row.heldYearsForLdv >= 3 && row.capitalGainRub > 0) {
      bsSpotGoldExempt += row.capitalGainRub;
    } else if (row.ldvEligible && row.heldYearsForLdv >= 3 && row.capitalGainRub > 0) {
      bsLdvPool += row.capitalGainRub;
    } else {
      bsOther += row.capitalGainRub;
    }
  }

  const ldvCap = horizonYears >= 3 ? LDV_ANNUAL_EXEMPTION_RUB * Math.floor(horizonYears) : 0;
  const ldvUsed = Math.min(bsLdvPool, ldvCap);
  const bsTaxable = Math.max(0, (bsLdvPool - ldvUsed) + bsOther + annual.reinvestBsProfit);
  const iisTotalProfit = Math.max(0, iisCoupons + iisSecGain + annual.reinvestIisProfit);
  const iisExempt = iisTermStatus.iisExempt ? Math.min(iisTotalProfit, IIS3_PROFIT_EXEMPTION_MAX_RUB) : 0;
  const iisTaxable = Math.max(0, iisTotalProfit - iisExempt);

  const lastRow = annual.ledger[annual.ledger.length - 1]!;
  const prevBase = lastRow.taxableBaseRub;
  const prevTax = lastRow.taxPaidRub;
  const fullLastBase = prevBase + bsTaxable + iisTaxable;
  const fullLastTax = taxFn(fullLastBase);
  const incrementalTerminalTaxRub = Math.max(0, fullLastTax - prevTax);
  const totalTaxRub = annual.totalCashTax + incrementalTerminalTaxRub;

  const noExemptLastBase = prevBase + Math.max(0, bsSpotGoldExempt + bsLdvPool + bsOther + annual.reinvestBsProfit) + iisTotalProfit;
  const counterfactualTax = annual.totalCashTax + Math.max(0, taxFn(noExemptLastBase) - prevTax);
  const taxSavedByExemptionsRub = Math.max(0, counterfactualTax - totalTaxRub);

  lastRow.redemptionsAndSalesGainBsRub += bsSpotGoldExempt + bsLdvPool + bsOther;
  lastRow.ldvDeductionUsedRub = ldvUsed;
  lastRow.art217ExemptGainRub = bsSpotGoldExempt;
  lastRow.iisExemptGainRub = iisExempt;
  lastRow.taxableBaseRub = fullLastBase;
  lastRow.taxPaidRub = fullLastTax;

  return {
    yearlyLedger: annual.ledger,
    reinvestGainByRow: annual.reinvestGainByRow,
    ...(annual.reinvestTrace ? { reinvestTrace: annual.reinvestTrace } : {}),
    totalTaxRub,
    incrementalTerminalTaxRub,
    taxSavedByExemptionsRub,
    iisTermStatus,
    reinvestNetEndRub: annual.reinvestBalanceAccum,
    netCashOutputs: annual.netCashOutputs,
    warningsRu: buildWarnings(flows, iisTermStatus, iisTotalProfit, annual.hasIisDividends),
  };
}
