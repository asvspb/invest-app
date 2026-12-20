/**
 * @fileoverview Operation ledger builder for Sandbox Operations Report.
 * Builds chronological operations strictly from InstrumentFlowOutput, entrySchedule,
 * and reinvestTrace (ignoring buffer_gain events to prevent double counting).
 */

import { DEFAULT_BUFFER_TER } from "./sandbox-entry-plan";
import { addDaysIso, daysBetweenIso, type InstrumentFlowOutput } from "./sandbox-instrument-flows";
import type {
  SandboxInitialAllocationRow,
  SandboxOperationKind,
  SandboxOperationRow,
  SandboxReinvestTraceItem,
} from "./sandbox-report-types";
import type { CoreSimulationDetailed } from "./sandbox-sim";
import type { SandboxReinvestMode, SandboxSecuritySpec } from "./sandbox-types";

const DAYS_PER_YEAR = 365;

const OP_KIND_ORDER: Record<SandboxOperationKind, number> = {
  deposit: 0,
  buffer_park: 1,
  buy: 2,
  buffer_release: 3,
  coupon: 4,
  dividend: 5,
  amortization: 6,
  redemption: 7,
  reinvest: 8,
  tax_annual: 9,
  sell_exit: 10,
  tax_terminal: 11,
  withdraw: 12,
};

const REINVEST_MODE_LABEL_RU: Record<SandboxReinvestMode, string> = {
  fdm_curve: "ФДМ по кривой КС",
  target_roll: "роллирование целевой бумаги",
  none: "без реинвестирования",
};

function monthIndexOf(asOfDate: string, date: string, totalMonths: number): number {
  const days = daysBetweenIso(asOfDate, date);
  return Math.min(totalMonths, Math.max(0, Math.round((days / DAYS_PER_YEAR) * 12)));
}

function yearIndexOf(asOfDate: string, date: string, totalYears: number): number {
  const days = daysBetweenIso(asOfDate, date);
  if (days <= 0) return 0;
  return Math.min(totalYears, Math.max(1, Math.ceil(days / DAYS_PER_YEAR)));
}

function appendStagedBufferOps(
  ops: Omit<SandboxOperationRow, "seq">[],
  flow: InstrumentFlowOutput,
  spec: SandboxSecuritySpec | undefined,
  asOfDate: string,
  endDate: string,
  totalMonths: number,
  totalYears: number,
): void {
  const schedule = flow.entrySchedule ?? [];
  const lotSize = spec?.lotSize ?? 1;
  const terPct = (DEFAULT_BUFFER_TER * 100).toFixed(2);

  for (const item of schedule) {
    if (item.offsetMonths <= 0) continue;
    ops.push({
      date: asOfDate,
      monthIndex: 0,
      yearIndex: 0,
      account: flow.account,
      secid: flow.secid,
      shortName: flow.shortName,
      kind: "buffer_park",
      labelRu: "Парковка транша в буфер ФДМ",
      amountRub: item.allocatedAtStartRub,
      quantity: null,
      priceRub: null,
      ratePercent: null,
      taxRub: 0,
      reinvestGainRub: 0,
      detailsRu: `Транш #${item.trancheIndex + 1} (${item.offsetMonths} мес.) в буфер ФДМ (КС − ${terPct}%)`,
    });

    const releaseDate = item.executed ? item.entryDate : endDate;
    const mRel = monthIndexOf(asOfDate, releaseDate, totalMonths);
    const yRel = yearIndexOf(asOfDate, releaseDate, totalYears);
    const bufGain = item.bufferGrossRub - item.allocatedAtStartRub;

    ops.push({
      date: releaseDate,
      monthIndex: mRel,
      yearIndex: yRel,
      account: flow.account,
      secid: flow.secid,
      shortName: flow.shortName,
      kind: "buffer_release",
      labelRu: item.executed ? "Выход транша из буфера ФДМ" : "Закрытие неисполненного транша буфера",
      amountRub: item.bufferGrossRub,
      quantity: null,
      priceRub: null,
      ratePercent: item.entryYtmPercent,
      taxRub: 0,
      reinvestGainRub: 0,
      detailsRu: item.executed
        ? `Тело ${Math.round(item.allocatedAtStartRub).toLocaleString("ru-RU")} ₽ + прирост ${Math.round(bufGain).toLocaleString("ru-RU")} ₽`
        : `Дата входа (${item.entryDate}) ≥ конца горизонта; остаток в буфере (тело + прирост ${Math.round(bufGain).toLocaleString("ru-RU")} ₽)`,
    });

    if (item.executed && item.lots > 0) {
      const cost = item.lots * item.dirtyPriceRub * lotSize;
      const leftover = item.bufferGrossRub - cost;
      const ytmStr = item.entryYtmPercent !== null ? `${item.entryYtmPercent.toFixed(2)}%` : "—";
      ops.push({
        date: item.entryDate,
        monthIndex: mRel,
        yearIndex: yRel,
        account: flow.account,
        secid: flow.secid,
        shortName: flow.shortName,
        kind: "buy",
        labelRu: `Покупка транша #${item.trancheIndex + 1}`,
        amountRub: cost,
        quantity: item.quantity,
        priceRub: item.dirtyPriceRub,
        ratePercent: item.entryYtmPercent,
        taxRub: 0,
        reinvestGainRub: 0,
        detailsRu: leftover > 0.01
          ? `Вход по YTM ${ytmStr}; остаток от транша ${leftover.toFixed(2)} ₽ в exitMarketValue`
          : `Вход по YTM ${ytmStr}`,
      });
    }
  }
}

function appendFlowEvents(
  rawOps: Omit<SandboxOperationRow, "seq">[],
  flow: InstrumentFlowOutput,
  spec: SandboxSecuritySpec | undefined,
  asOfDate: string,
  totalMonths: number,
): void {
  for (const ev of flow.events) {
    if (ev.kind === "buffer_gain") continue;
    const mIdx = monthIndexOf(asOfDate, ev.date, totalMonths);
    if (ev.kind === "coupon") {
      const isFloat = spec?.couponModel === "floating";
      const isFloatUnsup = spec?.couponModel === "floating_unsupported";
      rawOps.push({
        date: ev.date, monthIndex: mIdx, yearIndex: ev.yearIndex, account: ev.account,
        secid: ev.secid, shortName: flow.shortName, kind: "coupon", labelRu: "Выплата купона",
        amountRub: ev.amountRub, quantity: null, priceRub: null, ratePercent: null,
        taxRub: 0, reinvestGainRub: 0,
        detailsRu: isFloat ? "Флоатер (модель RUONIA)" : isFloatUnsup ? "Флоатер (известные ISS)" : "Фиксированный купон",
      });
    } else if (ev.kind === "dividend") {
      rawOps.push({
        date: ev.date, monthIndex: mIdx, yearIndex: ev.yearIndex, account: ev.account,
        secid: ev.secid, shortName: flow.shortName, kind: "dividend", labelRu: "Выплата дивиденда",
        amountRub: ev.amountRub, quantity: null, priceRub: null, ratePercent: null,
        taxRub: 0, reinvestGainRub: 0, detailsRu: "НДФЛ удерживается ежегодно (в т.ч. на ИИС-3)",
      });
    } else if (ev.kind === "principal") {
      const isRedemption = spec?.matDate === ev.date;
      rawOps.push({
        date: ev.date, monthIndex: mIdx, yearIndex: ev.yearIndex, account: ev.account,
        secid: ev.secid, shortName: flow.shortName,
        kind: isRedemption ? "redemption" : "amortization",
        labelRu: isRedemption ? "Погашение номинала" : "Амортизация номинала",
        amountRub: ev.amountRub, quantity: null, priceRub: null, ratePercent: null,
        taxRub: 0, reinvestGainRub: 0, detailsRu: "Учтено в terminalProceedsGrossRub",
      });
    }
  }
}

export function buildReportOperations(
  detailed: CoreSimulationDetailed,
  allocations: SandboxInitialAllocationRow[],
  reinvestTrace: SandboxReinvestTraceItem[],
): SandboxOperationRow[] {
  const { input, flows, ledgerOut, rawNetFinalRub } = detailed;
  const { asOfDate, endDate, horizonYears } = detailed.result;
  const safeCapital = detailed.result.capitalRub;
  const totalYears = Math.max(1, Math.ceil(horizonYears));
  const totalMonths = Math.max(1, Math.ceil(horizonYears * 12));
  const rawOps: Omit<SandboxOperationRow, "seq">[] = [];

  if (safeCapital > 0) {
    rawOps.push({
      date: asOfDate, monthIndex: 0, yearIndex: 0, account: "portfolio",
      secid: null, shortName: null, kind: "deposit", labelRu: "Внесение капитала",
      amountRub: safeCapital, quantity: null, priceRub: null, ratePercent: null,
      taxRub: 0, reinvestGainRub: 0, detailsRu: `Старт симуляции (${input.entryMode ?? "lump_sum"})`,
    });
  }

  for (let i = 0; i < flows.length; i += 1) {
    const flow = flows[i]!;
    const alloc = allocations[i]!;
    const spec = input.specs[flow.secid];
    if (alloc.initialLots > 0) {
      rawOps.push({
        date: asOfDate, monthIndex: 0, yearIndex: 0, account: flow.account,
        secid: flow.secid, shortName: flow.shortName, kind: "buy", labelRu: "Начальная покупка",
        amountRub: alloc.investedAtStartRub, quantity: alloc.initialQuantity,
        priceRub: alloc.dirtyPriceRub, ratePercent: null, taxRub: 0, reinvestGainRub: 0,
        detailsRu: `${alloc.initialLots} лот(ов)`,
      });
    }
    if (alloc.isStaged) {
      appendStagedBufferOps(rawOps, flow, spec, asOfDate, endDate, totalMonths, totalYears);
    }
    appendFlowEvents(rawOps, flow, spec, asOfDate, totalMonths);
  }

  for (const tr of reinvestTrace) {
    if (input.reinvestMode === "none" || tr.netReinvestedRub <= 0) continue;
    const flow = flows[tr.rowIndex];
    rawOps.push({
      date: tr.sourceDate, monthIndex: monthIndexOf(asOfDate, tr.sourceDate, totalMonths),
      yearIndex: tr.yearIndex, account: tr.account, secid: tr.secid, shortName: flow?.shortName ?? tr.secid,
      kind: "reinvest", labelRu: "Реинвестирование выплаты", amountRub: tr.netReinvestedRub,
      quantity: null, priceRub: null, ratePercent: Number((tr.rateAnnualFraction * 100).toFixed(2)),
      taxRub: tr.taxWithheldRub, reinvestGainRub: tr.growthToEndRub,
      detailsRu: `${REINVEST_MODE_LABEL_RU[tr.rateMode]}, срок ${tr.horizonDeltaYears.toFixed(2)} л.`,
    });
  }

  const lastIdx = ledgerOut.yearlyLedger.length - 1;
  ledgerOut.yearlyLedger.forEach((yr, idx) => {
    const annualTax = idx === lastIdx ? yr.taxPaidRub - ledgerOut.incrementalTerminalTaxRub : yr.taxPaidRub;
    if (annualTax <= 0.01) return;
    const d = addDaysIso(asOfDate, Math.min(yr.yearIndex * DAYS_PER_YEAR, horizonYears * DAYS_PER_YEAR));
    rawOps.push({
      date: d, monthIndex: monthIndexOf(asOfDate, d, totalMonths), yearIndex: yr.yearIndex,
      account: "portfolio", secid: null, shortName: null, kind: "tax_annual",
      labelRu: `Годовой НДФЛ (год ${yr.yearIndex})`, amountRub: -annualTax,
      quantity: null, priceRub: null, ratePercent: null, taxRub: annualTax, reinvestGainRub: 0,
      detailsRu: `База года ${yr.yearIndex}: ${Math.round(yr.taxableBaseRub).toLocaleString("ru-RU")} ₽`,
    });
  });

  for (const flow of flows) {
    if (flow.exitMarketValueRub <= 0) continue;
    rawOps.push({
      date: endDate, monthIndex: totalMonths, yearIndex: totalYears, account: flow.account,
      secid: flow.secid, shortName: flow.shortName, kind: "sell_exit", labelRu: "Закрытие позиции",
      amountRub: flow.exitMarketValueRub, quantity: flow.quantity, priceRub: null, ratePercent: null,
      taxRub: 0, reinvestGainRub: 0, detailsRu: "Модельная оценка выхода (без двойного счёта погашений)",
    });
  }

  const lastRow = ledgerOut.yearlyLedger[lastIdx];
  const hasExemptions = lastRow && (
    lastRow.ldvDeductionUsedRub > 0 || lastRow.art217ExemptGainRub > 0 || lastRow.iisExemptGainRub > 0
  );
  if (ledgerOut.incrementalTerminalTaxRub > 0.01 || hasExemptions) {
    const exemptParts: string[] = [];
    if (lastRow && lastRow.iisExemptGainRub > 0) exemptParts.push(`ИИС-3: ${Math.round(lastRow.iisExemptGainRub).toLocaleString("ru-RU")} ₽`);
    if (lastRow && lastRow.ldvDeductionUsedRub > 0) exemptParts.push(`ЛДВ: ${Math.round(lastRow.ldvDeductionUsedRub).toLocaleString("ru-RU")} ₽`);
    if (lastRow && lastRow.art217ExemptGainRub > 0) exemptParts.push(`ст. 217 п. 17.1: ${Math.round(lastRow.art217ExemptGainRub).toLocaleString("ru-RU")} ₽`);
    rawOps.push({
      date: endDate, monthIndex: totalMonths, yearIndex: totalYears, account: "portfolio",
      secid: null, shortName: null, kind: "tax_terminal", labelRu: "Терминальный НДФЛ и льготы",
      amountRub: -ledgerOut.incrementalTerminalTaxRub, quantity: null, priceRub: null, ratePercent: null,
      taxRub: ledgerOut.incrementalTerminalTaxRub, reinvestGainRub: 0,
      detailsRu: exemptParts.length > 0 ? `Льготы — ${exemptParts.join(", ")}` : "Без льгот",
    });
  }

  rawOps.push({
    date: endDate, monthIndex: totalMonths, yearIndex: totalYears, account: "portfolio",
    secid: null, shortName: null, kind: "withdraw", labelRu: "Итоговый вывод средств",
    amountRub: rawNetFinalRub, quantity: null, priceRub: null, ratePercent: null,
    taxRub: 0, reinvestGainRub: 0, detailsRu: "После уплаты всех налогов",
  });

  rawOps.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    const kDiff = OP_KIND_ORDER[a.kind] - OP_KIND_ORDER[b.kind];
    if (kDiff !== 0) return kDiff;
    return (a.secid ?? "").localeCompare(b.secid ?? "");
  });
  return rawOps.map((op, idx) => ({ ...op, seq: idx + 1 }));
}
