/**
 * @fileoverview Состояние конструктора «Сценарии ИИС-3»: конфиг сценариев,
 * составы, localStorage и ленивая загрузка бумаг/курсов.
 */

import { computed, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import { evaluateIis3Comparison } from "@shared/advisor-iis3-compare";
import type { Iis3Leg, Iis3Portfolio, Iis3ScenarioConfig } from "@shared/advisor-iis3-types";
import { clearIis3State, cloneIis3Defaults, loadIis3State, saveIis3State } from "./advisor-iis3-storage";
import {
  IIS3_API_TIMEOUT_MS, bondToInstrument, buildGoldLeg, buildGoldSpotLeg,
  buildReplacementLeg, fetchBondCandidates, fetchBondDetails, fetchCbrSpots,
  IIS3_FLOATER_TEXT, loadLadderPreset, searchBondCandidates,
  type Iis3BondCandidate, type Iis3CurrencySpots,
} from "./advisor-iis3-data";

const MAX_PORTFOLIOS = 6;
const MAX_LEGS = 12;
const MAX_RUB = 1e12;

interface ProfileApiResponse {
  profile?: { capitalRub?: number; iisRub?: number; horizonYears?: number };
}

const numOr = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const todayIso = (): string => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
const clamp0 = (value: unknown, max: number): number => numOr(value, 0, 0, max);
const portfolioWith = (p: Iis3Portfolio, legs: Iis3Leg[]): Iis3Portfolio => ({ ...p, legs });

export function useAdvisorIis3() {
  const initial = loadIis3State();
  const config = ref<Iis3ScenarioConfig>(initial.config);
  const portfolios = ref<Iis3Portfolio[]>(initial.portfolios);
  const activePortfolioId = ref(initial.portfolios[0]?.id ?? "");
  const loaded = ref(false);
  const loading = ref(false);
  const errorText = ref("");
  const candidates = ref<Iis3BondCandidate[]>([]);
  const searchItems = ref<Iis3BondCandidate[]>([]);
  const searchLoading = ref(false);
  const busySecid = ref("");

  const comparison = computed(() => evaluateIis3Comparison(portfolios.value, config.value, todayIso()));
  const activeEvaluation = computed(() =>
    comparison.value.evaluations.find((ev) => ev.portfolioId === activePortfolioId.value)
    ?? comparison.value.evaluations[0] ?? null);
  const activeEligibility = computed(() => activeEvaluation.value?.eligibility ?? null);
  /** Пояснение модели купона, если в активном составе есть ОФЗ-ПК (в т.ч. немоделируемые флоатеры). */
  const floaterNoteRu = computed(() => {
    const legs = portfolios.value.find((p) => p.id === activePortfolioId.value)?.legs ?? [];
    const notes: string[] = [];
    if (legs.some((leg) => leg.couponModel === "floating")) notes.push(IIS3_FLOATER_TEXT.note);
    if (legs.some((leg) => leg.couponModel === "floating_unsupported")) notes.push(IIS3_FLOATER_TEXT.unsupported);
    return notes.length > 0 ? notes.join(" ") : null;
  });
  const spots = computed<Iis3CurrencySpots>(() => ({
    USD: config.value.macro.fxSpotUsdRub,
    CNY: config.value.macro.fxSpotCnyRub,
    EUR: config.value.macro.fxSpotEurRub,
  }));

  watch([config, portfolios], () => saveIis3State(config.value, portfolios.value), { deep: true });

  const findPortfolio = (id: string): Iis3Portfolio | undefined => portfolios.value.find((p) => p.id === id);

  function setCapital(value: number): void {
    const capital = clamp0(value, MAX_RUB);
    const prev = config.value.capitalRub;
    config.value = { ...config.value, capitalRub: capital };
    if (prev <= 0 || capital <= 0) return;
    const scale = capital / prev;
    portfolios.value = portfolios.value.map((p) =>
      portfolioWith(p, p.legs.map((leg) => ({ ...leg, amountRub: leg.amountRub * scale }))));
  }

  function addLegWithCapital(portfolio: Iis3Portfolio, leg: Iis3Leg): void {
    const count = portfolio.legs.length;
    if (count >= MAX_LEGS) return;
    const capital = Math.max(0, config.value.capitalRub);
    if (count > 0) {
      const factor = count / (count + 1);
      portfolio.legs = portfolio.legs.map((item) => ({ ...item, amountRub: item.amountRub * factor }));
    }
    leg.amountRub = capital / (count + 1);
    portfolio.legs = [...portfolio.legs, leg];
  }

  function applySpots(fetched: Partial<Iis3CurrencySpots>): void {
    const macro = config.value.macro;
    config.value = {
      ...config.value,
      macro: {
        ...macro,
        fxSpotUsdRub: fetched.USD ?? macro.fxSpotUsdRub,
        fxSpotCnyRub: fetched.CNY ?? macro.fxSpotCnyRub,
        fxSpotEurRub: fetched.EUR ?? macro.fxSpotEurRub,
      },
    };
  }

  async function loadData(force = false): Promise<void> {
    if (loading.value || (loaded.value && !force)) return;
    loading.value = true;
    errorText.value = "";
    try {
      candidates.value = await fetchBondCandidates(config.value.horizonYears);
    } catch (err) {
      errorText.value = `Бумаги не загружены: ${(err as Error).message}`;
    }
    try {
      applySpots(await fetchCbrSpots());
    } catch (err) {
      errorText.value = `Курсы ЦБ не загружены: ${(err as Error).message}`;
    }
    loaded.value = true;
    loading.value = false;
  }

  async function searchBonds(query: string): Promise<void> {
    const q = query.trim();
    if (q.length < 2) {
      searchItems.value = [];
      return;
    }
    searchLoading.value = true;
    try {
      searchItems.value = await searchBondCandidates(q);
    } catch (err) {
      errorText.value = `Поиск не удался: ${(err as Error).message}`;
    } finally {
      searchLoading.value = false;
    }
  }

  async function addBond(portfolioId: string, secid: string): Promise<void> {
    const portfolio = findPortfolio(portfolioId);
    if (!portfolio) return;
    if (portfolio.legs.some((leg) => leg.id === secid)) {
      errorText.value = `${secid} уже в составе`;
      return;
    }
    busySecid.value = secid;
    errorText.value = "";
    try {
      const bond = await fetchBondDetails(secid);
      addLegWithCapital(portfolio, { ...bondToInstrument(bond, spots.value), amountRub: 0 });
      searchItems.value = [];
    } catch (err) {
      errorText.value = `Не удалось добавить ${secid}: ${(err as Error).message}`;
    } finally {
      busySecid.value = "";
    }
  }

  function addGold(portfolioId: string, secid: string): void {
    const portfolio = findPortfolio(portfolioId);
    if (!portfolio) return;
    const leg = secid === "GLDRUB_TOM" ? buildGoldSpotLeg() : buildGoldLeg(secid);
    if (!leg) return;
    if (portfolio.legs.some((item) => item.id === leg.id)) {
      errorText.value = `${leg.id} уже в составе`;
      return;
    }
    addLegWithCapital(portfolio, leg);
  }

  function replaceLeg(portfolioId: string, legId: string): void {
    const portfolio = findPortfolio(portfolioId);
    if (!portfolio) return;
    const idx = portfolio.legs.findIndex((leg) => leg.id === legId);
    const target = portfolio.legs[idx];
    if (!target) return;
    const next = buildReplacementLeg(target);
    if (!next) return;
    const existingIdx = portfolio.legs.findIndex((leg) => leg.id === next.id);
    if (existingIdx >= 0 && existingIdx !== idx) {
      portfolio.legs = portfolio.legs
        .map((leg, i) => (i === existingIdx ? { ...leg, amountRub: leg.amountRub + target.amountRub } : leg))
        .filter((_, i) => i !== idx);
      return;
    }
    portfolio.legs = portfolio.legs.map((leg, i) => (i === idx ? next : leg));
    errorText.value = "";
  }

  async function applyLadderPreset(): Promise<void> {
    if (portfolios.value.length >= MAX_PORTFOLIOS) {
      errorText.value = `Не больше ${MAX_PORTFOLIOS} составов`;
      return;
    }
    if (busySecid.value !== "") return;
    busySecid.value = "preset";
    errorText.value = "";
    try {
      const preset = await loadLadderPreset(
        candidates.value, config.value.capitalRub, config.value.horizonYears, spots.value, todayIso(),
      );
      if (!preset) {
        errorText.value = "Недостаточно ОФЗ разных сроков для лестницы";
        return;
      }
      const id = `preset_${Date.now().toString(36)}`;
      portfolios.value = [...portfolios.value, { ...preset, id }];
      activePortfolioId.value = id;
    } finally {
      busySecid.value = "";
    }
  }

  async function takeFromProfile(): Promise<void> {
    try {
      const resp = await apiRequestJson<ProfileApiResponse>("/api/profile", { timeoutMs: IIS3_API_TIMEOUT_MS });
      const profile = resp.profile;
      if (!profile) return;
      const capital = typeof profile.iisRub === "number" && profile.iisRub > 0 ? profile.iisRub : profile.capitalRub ?? 0;
      if (capital > 0) setCapital(capital);
      if (typeof profile.horizonYears === "number") {
        config.value = { ...config.value, horizonYears: Math.round(numOr(profile.horizonYears, config.value.horizonYears, 1, 20)) };
      }
    } catch (err) {
      errorText.value = `Профиль недоступен: ${(err as Error).message}`;
    }
  }

  function addPortfolio(): void {
    if (portfolios.value.length >= MAX_PORTFOLIOS) {
      errorText.value = `Не больше ${MAX_PORTFOLIOS} составов`;
      return;
    }
    const id = `p_${Date.now().toString(36)}`;
    portfolios.value = [...portfolios.value, { id, name: `Состав ${portfolios.value.length + 1}`, legs: [] }];
    activePortfolioId.value = id;
  }

  function removePortfolio(id: string): void {
    if (portfolios.value.length <= 2) { errorText.value = "Нужно минимум 2 состава для сравнения"; return; }
    portfolios.value = portfolios.value.filter((p) => p.id !== id);
    if (activePortfolioId.value === id) activePortfolioId.value = portfolios.value[0]?.id ?? "";
  }

  function renamePortfolio(id: string, name: string): void {
    const portfolio = findPortfolio(id);
    if (portfolio) portfolio.name = name.trim().slice(0, 80) || "Состав";
  }

  function removeLeg(portfolioId: string, legId: string): void {
    const portfolio = findPortfolio(portfolioId);
    if (portfolio) portfolio.legs = portfolio.legs.filter((leg) => leg.id !== legId);
  }

  function setLegAmount(portfolioId: string, legId: string, amountRub: number): void {
    const leg = findPortfolio(portfolioId)?.legs.find((item) => item.id === legId);
    if (leg) leg.amountRub = clamp0(amountRub, MAX_RUB);
  }

  function equalizePortfolio(portfolioId: string): void {
    const portfolio = findPortfolio(portfolioId);
    if (!portfolio || portfolio.legs.length === 0) return;
    const share = config.value.capitalRub / portfolio.legs.length;
    portfolio.legs = portfolio.legs.map((leg) => ({ ...leg, amountRub: share }));
  }

  function resetAll(): void {
    const fresh = cloneIis3Defaults();
    config.value = fresh.config;
    portfolios.value = fresh.portfolios;
    activePortfolioId.value = fresh.portfolios[0]?.id ?? "";
    errorText.value = "";
    searchItems.value = [];
    clearIis3State();
  }

  return {
    config, portfolios, activePortfolioId, loaded, loading, errorText,
    candidates, searchItems, searchLoading, busySecid,
    comparison, activeEvaluation, activeEligibility, floaterNoteRu, spots,
    loadData, searchBonds, addBond, addGold, replaceLeg, applyLadderPreset,
    takeFromProfile, setCapital, addPortfolio, removePortfolio,
    renamePortfolio, removeLeg, setLegAmount, equalizePortfolio, resetAll,
  };
}
