/**
 * @fileoverview Константы кросс-секции C3: корзина 25 TQBR-бумаг (срез 2026-12-14),
 * два обязательных режима прогона и пороги включения.
 */

export type CrossSectionSector =
  | "Финансы"
  | "Нефть и газ"
  | "Металлы и добыча"
  | "Химия"
  | "Ритейл и потребсектор"
  | "Электроэнергетика"
  | "Телеком и транспорт";

export interface UniverseEntry {
  secid: string;
  sector: CrossSectionSector;
}

/** Фиксированная воспроизводимая корзина 25 TQBR-бумаг (без подгонки под доходность). */
export const MOEX_CROSS_SECTION_UNIVERSE: readonly UniverseEntry[] = [
  { secid: "SBER", sector: "Финансы" },
  { secid: "VTBR", sector: "Финансы" },
  { secid: "BSPB", sector: "Финансы" },
  { secid: "MOEX", sector: "Финансы" },
  { secid: "LKOH", sector: "Нефть и газ" },
  { secid: "GAZP", sector: "Нефть и газ" },
  { secid: "ROSN", sector: "Нефть и газ" },
  { secid: "NVTK", sector: "Нефть и газ" },
  { secid: "TATN", sector: "Нефть и газ" },
  { secid: "SNGS", sector: "Нефть и газ" },
  { secid: "GMKN", sector: "Металлы и добыча" },
  { secid: "NLMK", sector: "Металлы и добыча" },
  { secid: "CHMF", sector: "Металлы и добыча" },
  { secid: "MAGN", sector: "Металлы и добыча" },
  { secid: "PLZL", sector: "Металлы и добыча" },
  { secid: "ALRS", sector: "Металлы и добыча" },
  { secid: "PHOR", sector: "Химия" },
  { secid: "AKRN", sector: "Химия" },
  { secid: "MGNT", sector: "Ритейл и потребсектор" },
  { secid: "LENT", sector: "Ритейл и потребсектор" },
  { secid: "IRAO", sector: "Электроэнергетика" },
  { secid: "HYDR", sector: "Электроэнергетика" },
  { secid: "MTSS", sector: "Телеком и транспорт" },
  { secid: "RTKM", sector: "Телеком и транспорт" },
  { secid: "AFLT", sector: "Телеком и транспорт" },
];

export const MIN_CROSS_SECTION_BARS = 1000;
export const MIN_OOS_TRADES = 10;

export interface CrossSectionOptions {
  useTotalReturn?: boolean;
  divTaxPct?: number;
  cashYieldMode?: "fixed" | "ruonia";
  cashYieldPct?: number;
  /** Macro Regime Filter (M4): блок новых лонг-входов в acute_stress. Дефолт false. */
  useMacroRegimeFilter?: boolean;
}

export interface CrossSectionMode {
  id: string;
  label: string;
  options: Required<CrossSectionOptions>;
}

/** Два обязательных режима прогона: реалистичный (TR Net + RUONIA) и чистый (Gross + Fixed 0 %). */
export const CROSS_SECTION_MODES: readonly CrossSectionMode[] = [
  {
    id: "tr_net_ruonia",
    label: "TR Net 13% + RUONIA",
    options: { useTotalReturn: true, divTaxPct: 13, cashYieldMode: "ruonia", cashYieldPct: 0, useMacroRegimeFilter: false },
  },
  {
    id: "tr_gross_fixed0",
    label: "TR Gross 0% + Fixed 0%",
    options: { useTotalReturn: true, divTaxPct: 0, cashYieldMode: "fixed", cashYieldPct: 0, useMacroRegimeFilter: false },
  },
];
