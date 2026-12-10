/**
 * @fileoverview Versioned quarterly equity quality & debt-tier registry (IMOEX universe).
 * shortcut: TD-45 — MOEX ISS не отдаёт МСФО NetDebt/EBITDA; используем квартальный паспорт
 * долговой нагрузки и корпоративного риска эмитентов → docs/tech-debt.md
 */

export type EquityDebtTier = "LOW" | "MODERATE" | "WATCH" | "AVOID";

export interface EquityPassport {
  secid: string;
  sectorRu: string;
  debtTier: EquityDebtTier;
  stateCore: boolean;
}

export const EQUITY_REGISTRY_AS_OF = "2026-12-10";

export const EQUITY_PASSPORTS: Record<string, EquityPassport> = {
  SBER: { secid: "SBER", sectorRu: "Финансы", debtTier: "LOW", stateCore: true },
  SBERP: { secid: "SBERP", sectorRu: "Финансы", debtTier: "LOW", stateCore: true },
  LKOH: { secid: "LKOH", sectorRu: "Нефть и газ", debtTier: "LOW", stateCore: false },
  NVTK: { secid: "NVTK", sectorRu: "Нефть и газ", debtTier: "LOW", stateCore: false },
  ROSN: { secid: "ROSN", sectorRu: "Нефть и газ", debtTier: "MODERATE", stateCore: true },
  TATN: { secid: "TATN", sectorRu: "Нефть и газ", debtTier: "LOW", stateCore: false },
  TATNP: { secid: "TATNP", sectorRu: "Нефть и газ", debtTier: "LOW", stateCore: false },
  SNGS: { secid: "SNGS", sectorRu: "Нефть и газ", debtTier: "LOW", stateCore: false },
  SNGSP: { secid: "SNGSP", sectorRu: "Нефть и газ", debtTier: "LOW", stateCore: false },
  GAZP: { secid: "GAZP", sectorRu: "Нефть и газ", debtTier: "WATCH", stateCore: true },
  PHOR: { secid: "PHOR", sectorRu: "Химия", debtTier: "LOW", stateCore: false },
  PLZL: { secid: "PLZL", sectorRu: "Металлы и добыча", debtTier: "LOW", stateCore: false },
  GMKN: { secid: "GMKN", sectorRu: "Металлы и добыча", debtTier: "MODERATE", stateCore: false },
  CHMF: { secid: "CHMF", sectorRu: "Металлы и добыча", debtTier: "LOW", stateCore: false },
  NLMK: { secid: "NLMK", sectorRu: "Металлы и добыча", debtTier: "LOW", stateCore: false },
  MAGN: { secid: "MAGN", sectorRu: "Металлы и добыча", debtTier: "LOW", stateCore: false },
  ALRS: { secid: "ALRS", sectorRu: "Металлы и добыча", debtTier: "MODERATE", stateCore: true },
  RUAL: { secid: "RUAL", sectorRu: "Металлы и добыча", debtTier: "WATCH", stateCore: false },
  MTLR: { secid: "MTLR", sectorRu: "Металлы и добыча", debtTier: "AVOID", stateCore: false },
  YDEX: { secid: "YDEX", sectorRu: "IT", debtTier: "LOW", stateCore: false },
  HEAD: { secid: "HEAD", sectorRu: "IT", debtTier: "LOW", stateCore: false },
  POSI: { secid: "POSI", sectorRu: "IT", debtTier: "MODERATE", stateCore: false },
  T: { secid: "T", sectorRu: "Финансы", debtTier: "LOW", stateCore: false },
  MOEX: { secid: "MOEX", sectorRu: "Финансы", debtTier: "LOW", stateCore: true },
  BSPB: { secid: "BSPB", sectorRu: "Финансы", debtTier: "LOW", stateCore: false },
  VTBR: { secid: "VTBR", sectorRu: "Финансы", debtTier: "WATCH", stateCore: true },
  MTSS: { secid: "MTSS", sectorRu: "Телеком", debtTier: "WATCH", stateCore: false },
  RTKM: { secid: "RTKM", sectorRu: "Телеком", debtTier: "WATCH", stateCore: true },
  IRAO: { secid: "IRAO", sectorRu: "Электроэнергетика", debtTier: "LOW", stateCore: true },
  X5: { secid: "X5", sectorRu: "Потребсектор", debtTier: "LOW", stateCore: false },
  MGNT: { secid: "MGNT", sectorRu: "Потребсектор", debtTier: "MODERATE", stateCore: false },
  FLOT: { secid: "FLOT", sectorRu: "Транспорт", debtTier: "LOW", stateCore: true },
  AFLT: { secid: "AFLT", sectorRu: "Транспорт", debtTier: "WATCH", stateCore: true },
  PIKK: { secid: "PIKK", sectorRu: "Строительство", debtTier: "WATCH", stateCore: false },
  SMLT: { secid: "SMLT", sectorRu: "Строительство", debtTier: "AVOID", stateCore: false },
};
