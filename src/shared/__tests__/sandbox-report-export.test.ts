import { describe, expect, it } from "vitest";
import { buildSandboxOperationsReport } from "../sandbox-report";
import {
  exportReportToCsv,
  exportReportToJson,
  exportReportToMarkdown,
} from "../sandbox-report-export";
import type { SandboxOperationsReport } from "../sandbox-report-types";
import type { SandboxMacroConfig, SandboxSecuritySpec, SandboxSimInput } from "../sandbox-types";

const AS_OF = "2026-12-20";

const MACRO: SandboxMacroConfig = {
  preset: "hist_10y",
  spotUsdRub: 90,
  spotGoldRubPerGram: 7500,
  spotKeyRatePercent: 14,
  terminalKeyRatePercent: 8,
  rateHalfLifeYears: 2,
  keyRatePoints: [
    { months: 0, ratePercent: 14 },
    { months: 12, ratePercent: 17 },
    { months: 36, ratePercent: 11 },
    { months: 60, ratePercent: 8 },
  ],
  inflationRubPercent: 5,
};

function makeSpecs(): Record<string, SandboxSecuritySpec> {
  return {
    LQDT: {
      secid: "LQDT", isin: null, shortName: "ВИМ Ликвидность", kind: "fund_mm",
      assetClass: "money_market", boardId: "TQTF", lotSize: 1, currency: "RUB", fxToRub: 1,
      cleanPriceRub: 1.65, accruedIntRub: 0, dirtyLotCostRub: 1.65, faceValueNative: 1.65,
      matDate: null, offerDate: null, ytmPercent: null, couponsNative: [], amortizationsNative: [],
      terPercent: 0.29, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
    SU26254RMFS1: {
      secid: "SU26254RMFS1", isin: "RU000A1078X0", shortName: "ОФЗ 26254", kind: "ofz",
      assetClass: "ofz_pd_ladder", boardId: "TQOB", lotSize: 1, currency: "RUB", fxToRub: 1,
      cleanPriceRub: 880, accruedIntRub: 20, dirtyLotCostRub: 900, faceValueNative: 1000,
      matDate: "2040-10-03", offerDate: null, ytmPercent: 15.2,
      couponsNative: [
        { date: "2027-04-20", value: 64.82 },
        { date: "2027-10-20", value: 64.82 },
      ],
      amortizationsNative: [],
      terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
  };
}

function makeReport(): SandboxOperationsReport {
  const input: SandboxSimInput = {
    asOfDate: AS_OF,
    capitalRub: 10_000_000,
    horizonYears: 5,
    iisOpenYear: 2026,
    reinvestMode: "fdm_curve",
    taxScaleMode: "2026_13_15",
    entryMode: "auto_balanced",
    macro: MACRO,
    rows: [
      { secid: "LQDT", weightPercent: 20, account: "bs" },
      { secid: "SU26254RMFS1", weightPercent: 80, account: "iis3" },
    ],
    specs: makeSpecs(),
  };
  return buildSandboxOperationsReport(input);
}

describe("sandbox-report-export", () => {
  it("exports CSV with UTF-8 BOM, semicolons, CRLF, and decimal comma", () => {
    const report = makeReport();
    const csv = exportReportToCsv(report);

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain(";");
    expect(csv).toContain("\r\n");
    const lines = csv.slice(1).split("\r\n").filter(Boolean);
    expect(lines[0]).toBe(
      "№;Дата;Месяц;Год;Счёт;Тикер;Название;Операция;Описание;Сумма, ₽;Кол-во;Цена, ₽;Ставка, %;НДФЛ, ₽;Доход реинвеста, ₽",
    );
    expect(lines.length).toBe(report.operations.length + 1);
    expect(lines[1]).toMatch(/;\d+,\d{2};/);
  });

  it("filters CSV rows by account scope", () => {
    const report = makeReport();
    const iisCsv = exportReportToCsv(report, "iis3");
    const bsCsv = exportReportToCsv(report, "bs");
    const iisLines = iisCsv.slice(1).split("\r\n").filter(Boolean);
    const bsLines = bsCsv.slice(1).split("\r\n").filter(Boolean);

    expect(iisLines.length).toBeGreaterThan(1);
    expect(bsLines.length).toBeGreaterThan(1);
    expect(iisLines.length).toBeLessThan(report.operations.length + 1);
    expect(bsLines.length).toBeLessThan(report.operations.length + 1);
  });

  it("escapes RFC-4180 quotes/semicolons and guards formula injection without breaking negatives", () => {
    const report = makeReport();
    const injected: SandboxOperationsReport = {
      ...report,
      operations: [
        {
          seq: 1,
          date: AS_OF,
          monthIndex: 0,
          yearIndex: 0,
          account: "iis3",
          secid: "TEST",
          shortName: 'Бумага; "А"',
          kind: "buy",
          labelRu: "=SUM(A1:A2)",
          amountRub: -1234.56,
          quantity: 2,
          priceRub: 617.28,
          ratePercent: null,
          taxRub: 0,
          reinvestGainRub: 0,
          detailsRu: "+100 @foo",
        },
      ],
    };

    const csv = exportReportToCsv(injected);
    const row = csv.slice(1).split("\r\n")[1] ?? "";
    expect(row).toContain('"Бумага; ""А"""');
    expect(row).toContain("'=SUM(A1:A2)");
    expect(row).toContain("'+100 @foo");
    expect(row).toContain(";-1234,56;");
  });

  it("exports Markdown with required sections, escaped pipes, and TD-70 footnote", () => {
    const report = makeReport();
    const withPipe: SandboxOperationsReport = {
      ...report,
      operations: report.operations.map((op, i) =>
        i === 0 ? { ...op, detailsRu: "Примечание | тест" } : op,
      ),
    };

    const md = exportReportToMarkdown(withPipe);
    expect(md).toContain("## Первоначальное распределение");
    expect(md).toContain("## Сверка 1:1");
    expect(md).toContain("## Журнал операций");
    expect(md).toContain("TD-70");
    expect(md).toContain("Примечание \\| тест");
  });

  it("exports valid JSON that round-trips cleanly with exact match preserved", () => {
    const report = makeReport();
    const json = exportReportToJson(report);

    expect(json).not.toContain("NaN");
    expect(json).not.toContain("Infinity");

    const parsed = JSON.parse(json) as SandboxOperationsReport;
    expect(parsed.reconciliation.isExactMatch).toBe(true);
    expect(parsed.operations.length).toBe(report.operations.length);
    expect(parsed.capitalRub).toBe(report.capitalRub);
  });
});
