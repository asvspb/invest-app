/**
 * @fileoverview Cached MOEX ISS bond & bondization resolver for Sandbox.
 */

import { fetchWithTimeout } from "./http";
import { loadCached } from "./screener-iss";
import { cell, iso, num, readIssTable, txt, type IssTable } from "./screener-parse";
import { mergeBondizationPages } from "../src/shared/bond-moex";
import { classifyFloaterCouponModel, parseIssFloaterFormula } from "../src/shared/floater-benchmark";
import { isFloaterBondType, isModelableOfzFloater } from "../src/shared/floater-model";
import type {
  SandboxDatedFlowNative, SandboxInstrumentKind, SandboxSecuritySpec,
} from "../src/shared/sandbox-types";
import type { AssetClassId } from "../src/shared/advisor-types";

const ISS_ROOT = "http://iss.moex.com/iss";
const QUOTE_TTL_MS = 15 * 60_000;
const BONDIZATION_TTL_MS = 60 * 60_000;
const DESCRIPTION_TTL_MS = 24 * 60 * 60_000;
const BONDIZATION_PAGE_SIZE = 100;
const BONDIZATION_MAX_PAGES = 10;
const PREFERRED_BOND_BOARDS = ["TQOB", "TQCB", "TQOY", "TQIR"];

async function fetchIssJson(path: string): Promise<unknown> {
  const resp = await fetchWithTimeout(`${ISS_ROOT}${path}`);
  if (!resp.ok) throw new Error(`MOEX ISS HTTP ${resp.status}`);
  return resp.json();
}

export function pickIssPrice(sec: unknown[], secCols: string[], md: unknown[], mdCols: string[]): number | null {
  const val = num(cell(md, mdCols, "LAST"))
    ?? num(cell(md, mdCols, "MARKETPRICE"))
    ?? num(cell(sec, secCols, "PREVPRICE"))
    ?? num(cell(sec, secCols, "PREVWAPRICE"));
  return val !== null && val > 0 ? val : null;
}

/** Модель купона из строки `securities`: "floating" — моделируемая ОФЗ-ПК (SU29*, 85–95 дн.),
 * "floating_unsupported" — прочие флоатеры (корпораты, старые ОФЗ-ПК), "fixed" — остальное. */
export function pickCouponModel(
  sec: unknown[],
  cols: string[],
): Pick<SandboxSecuritySpec, "couponModel" | "couponPeriodDays" | "nextCouponDate"> {
  const periodDays = num(cell(sec, cols, "COUPONPERIOD"));
  const secid = txt(cell(sec, cols, "SECID")) ?? "";
  const bondType = txt(cell(sec, cols, "BONDTYPE"));
  const couponModel = isModelableOfzFloater(secid, bondType, periodDays)
    ? "floating"
    : isFloaterBondType(bondType)
      ? "floating_unsupported"
      : "fixed";
  return { couponModel, couponPeriodDays: periodDays, nextCouponDate: iso(cell(sec, cols, "NEXTCOUPON")) };
}

export function pickBoardRow(
  secTbl: IssTable,
  mdTbl: IssTable | null,
  preferred: string[],
): { sec: unknown[]; md: unknown[]; boardId: string } | null {
  const mdByBoard = new Map<string, unknown[]>();
  for (const r of mdTbl?.rows ?? []) {
    const b = txt(cell(r, mdTbl!.columns, "BOARDID"));
    if (b) mdByBoard.set(b, r);
  }
  const rank = (b: string): number => {
    const idx = preferred.indexOf(b);
    return idx >= 0 ? idx : preferred.length;
  };
  const ordered = secTbl.rows
    .map((sec) => {
      const boardId = txt(cell(sec, secTbl.columns, "BOARDID")) ?? "";
      return { sec, md: mdByBoard.get(boardId) ?? [], boardId };
    })
    .filter((item) => item.boardId.length > 0)
    .sort((a, b) => rank(a.boardId) - rank(b.boardId));

  const withPrice = ordered.find(
    (c) => pickIssPrice(c.sec, secTbl.columns, c.md, mdTbl?.columns ?? []) !== null,
  );
  return withPrice ?? ordered[0] ?? null;
}

function parseBondizationSection(raw: unknown, section: string, dateCol: string, fxToRub: number): SandboxDatedFlowNative[] {
  const tbl = readIssTable(raw, section);
  if (!tbl) return [];
  const out: SandboxDatedFlowNative[] = [];
  for (const r of tbl.rows) {
    const date = iso(cell(r, tbl.columns, dateCol));
    const valNative = num(cell(r, tbl.columns, "value"));
    const valRub = num(cell(r, tbl.columns, "value_rub"));
    const value = valNative !== null && valNative > 0
      ? valNative
      : valRub !== null && valRub > 0 ? valRub / Math.max(1, fxToRub) : null;
    if (date && value !== null) out.push({ date, value });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Все даты купонов /bondization, включая строки с неизвестной суммой (у ОФЗ-ПК value = null). */
function parseBondizationDates(raw: unknown, section: string, dateCol: string): string[] {
  const tbl = readIssTable(raw, section);
  if (!tbl) return [];
  const dates: string[] = [];
  for (const r of tbl.rows) {
    const date = iso(cell(r, tbl.columns, dateCol));
    if (date) dates.push(date);
  }
  return [...new Set(dates)].sort();
}

async function loadBondizationFlows(secid: string, fxToRub: number, refresh: boolean): Promise<{
  coupons: SandboxDatedFlowNative[];
  couponDates: string[];
  amortizations: SandboxDatedFlowNative[];
  stale: boolean;
}> {
  const loaded = await loadCached(`sbx:bondz:${secid}`, async () => {
    const pages: unknown[] = [];
    for (let page = 0; page < BONDIZATION_MAX_PAGES; page += 1) {
      const start = page * BONDIZATION_PAGE_SIZE;
      const raw = await fetchIssJson(
        `/securities/${encodeURIComponent(secid)}/bondization.json`
        + `?iss.meta=off&iss.only=coupons,amortizations&limit=${BONDIZATION_PAGE_SIZE}&start=${start}`,
      );
      pages.push(raw);
      const cLen = readIssTable(raw, "coupons")?.rows.length ?? 0;
      const aLen = readIssTable(raw, "amortizations")?.rows.length ?? 0;
      if (cLen < BONDIZATION_PAGE_SIZE && aLen < BONDIZATION_PAGE_SIZE) break;
    }
    return mergeBondizationPages(pages);
  }, refresh, BONDIZATION_TTL_MS);

  return {
    coupons: parseBondizationSection(loaded.data, "coupons", "coupondate", fxToRub),
    couponDates: parseBondizationDates(loaded.data, "coupons", "coupondate"),
    amortizations: parseBondizationSection(loaded.data, "amortizations", "amortdate", fxToRub),
    stale: loaded.stale,
  };
}

/** Формула флоатера из description ISS (суточный кеш); при сбое сети — null (fallback по ОФЗ-ПК). */
async function loadFloaterFormula(secid: string, refresh: boolean): Promise<ReturnType<typeof parseIssFloaterFormula>> {
  try {
    const { data } = await loadCached(`sbx:desc:${encodeURIComponent(secid)}`, () => fetchIssJson(
      `/securities/${encodeURIComponent(secid)}.json?iss.meta=off&iss.only=description`,
    ), refresh, DESCRIPTION_TTL_MS);
    return parseIssFloaterFormula(data);
  } catch (err) {
    console.warn(`Floater description failed (${secid}):`, (err as Error).message);
    return null;
  }
}

export async function resolveSandboxBond(
  secid: string,
  fxRates: Record<string, number>,
  spotGoldRubPerGram: number,
  refresh: boolean,
): Promise<{ spec: SandboxSecuritySpec | null; stale: boolean }> {
  const loaded = await loadCached(`sbx:bnd:${secid}`, () => fetchIssJson(
    `/engines/stock/markets/bonds/securities/${encodeURIComponent(secid)}.json?iss.meta=off&iss.only=securities,marketdata`,
  ), refresh, QUOTE_TTL_MS);
  const secTbl = readIssTable(loaded.data, "securities");
  const mdTbl = readIssTable(loaded.data, "marketdata");
  if (!secTbl) return { spec: null, stale: loaded.stale };
  const picked = pickBoardRow(secTbl, mdTbl, PREFERRED_BOND_BOARDS);
  if (!picked) return { spec: null, stale: loaded.stale };

  const pricePct = pickIssPrice(picked.sec, secTbl.columns, picked.md, mdTbl?.columns ?? []);
  const faceVal = num(cell(picked.sec, secTbl.columns, "FACEVALUE")) ?? 1000;
  if (pricePct === null || pricePct <= 0 || faceVal <= 0) return { spec: null, stale: loaded.stale };

  const rawUnit = txt(cell(picked.sec, secTbl.columns, "FACEUNIT")) ?? "SUR";
  const currency = (
    rawUnit === "USD" || rawUnit === "EUR" || rawUnit === "CNY" || rawUnit === "GLD" ? rawUnit : "RUB"
  ) as SandboxSecuritySpec["currency"];
  const fxToRub = currency === "RUB"
    ? 1
    : currency === "GLD"
      ? spotGoldRubPerGram
      : (fxRates[currency] ?? (currency === "CNY" ? 11.5 : 80));

  const cleanPriceRub = (pricePct / 100) * faceVal * fxToRub;
  const rawAccrued = num(cell(picked.sec, secTbl.columns, "ACCRUEDINT")) ?? 0;
  const currencyId = txt(cell(picked.sec, secTbl.columns, "CURRENCYID")) ?? "SUR";
  const accruedIntRub = currencyId === "SUR" || currencyId === "RUB" ? rawAccrued : rawAccrued * fxToRub;
  const lotSize = Math.max(1, num(cell(picked.sec, secTbl.columns, "LOTSIZE")) ?? 1);
  const ytm = num(cell(picked.md, mdTbl?.columns ?? [], "YIELD"))
    ?? num(cell(picked.md, mdTbl?.columns ?? [], "YIELDATPREVWAPRICE"))
    ?? num(cell(picked.sec, secTbl.columns, "YIELDATPREVWAPRICE"));
  const kind: SandboxInstrumentKind = secid.startsWith("SU2")
    ? "ofz"
    : currency === "USD" || currency === "EUR" || currency === "CNY"
      ? "replacement_bond"
      : "corp_bond";
  const assetClass: AssetClassId = kind === "ofz"
    ? "ofz_pd_ladder"
    : kind === "replacement_bond"
      ? "replacement_bonds"
      : currency === "GLD" ? "gold" : "corporate_bonds";
  const offerDate = ["OFFERDATE", "PUTOPTIONDATE", "CALLOPTIONDATE"]
    .map((k) => iso(cell(picked.sec, secTbl.columns, k)))
    .filter((d): d is string => d !== null)
    .sort()[0] ?? null;
  const flows = await loadBondizationFlows(secid, fxToRub, refresh);
  const floaterFields = pickCouponModel(picked.sec, secTbl.columns);
  const bondType = txt(cell(picked.sec, secTbl.columns, "BONDTYPE"));
  const matDate = iso(cell(picked.sec, secTbl.columns, "MATDATE"));
  const hasAmortization = flows.amortizations.length > 1
    || flows.amortizations.some((a) => matDate !== null && a.date < matDate);
  let formula: ReturnType<typeof parseIssFloaterFormula> = null;
  if (isFloaterBondType(bondType)) {
    formula = await loadFloaterFormula(secid, refresh)
      ?? (isModelableOfzFloater(secid, bondType, floaterFields.couponPeriodDays ?? null)
        ? { benchmark: "RUONIA" as const, spreadPp: 0 }
        : null);
  }
  const couponModel = classifyFloaterCouponModel({ bondType, currency, hasAmortization, formula });

  return {
    stale: loaded.stale || flows.stale,
    spec: {
      secid,
      isin: txt(cell(picked.sec, secTbl.columns, "ISIN")),
      shortName: txt(cell(picked.sec, secTbl.columns, "SHORTNAME")) ?? secid,
      kind, assetClass, boardId: picked.boardId, lotSize, currency, fxToRub,
      cleanPriceRub, accruedIntRub, dirtyLotCostRub: lotSize * (cleanPriceRub + accruedIntRub),
      faceValueNative: faceVal,
      matDate,
      offerDate,
      // YTM ISS для флоатера считается «как фиксированный купон» — ненадёжен, не отдаём.
      ytmPercent: floaterFields.couponModel !== "fixed" || !(ytm !== null && ytm > 0) ? null : ytm,
      couponModel,
      couponPeriodDays: floaterFields.couponPeriodDays,
      nextCouponDate: floaterFields.nextCouponDate,
      floaterBenchmark: formula?.benchmark ?? null,
      floaterSpreadPp: formula?.spreadPp ?? null,
      couponsNative: flows.coupons,
      couponDates: flows.couponDates,
      amortizationsNative: flows.amortizations,
      terPercent: 0, dividendYieldPercent: 0, expectedTotalReturnPercent: null,
      ldvEligible: true, spotGoldArt217Exempt: false, iis3BrokerWarningRu: null,
    },
  };
}
