<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { apiRequestJson } from "../api-client";
import {
  evaluateBondCreditStress, type BondCreditStress, type CreditStressInput, type ZcycPoint,
} from "@shared/credit-stress";
import type { MoneyMarketPayload } from "@shared/implied-money-rate";
import type { BondIssDetails } from "@shared/types";
import BondCreditStressPanel from "./BondCreditStressPanel.vue";

const API_URL = "/api/money-market/implied";
const API_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 10 * 60_000;
const RUB_FACE_UNITS: ReadonlySet<string> = new Set(["RUB", "SUR"]);

/** RAM-кеш снимка КБД: один запрос на процесс страницы. */
let cachedPayload: MoneyMarketPayload | null = null;
let cachedAt = 0;
let inFlight: Promise<MoneyMarketPayload> | null = null;

async function fetchZcyc(): Promise<MoneyMarketPayload> {
  if (cachedPayload !== null && Date.now() - cachedAt < CACHE_TTL_MS) return cachedPayload;
  if (inFlight !== null) return inFlight;
  // AbortController/таймаут внутри apiFetchRaw (ApiRequestOptions не принимает signal).
  inFlight = apiRequestJson<MoneyMarketPayload>(API_URL, { timeoutMs: API_TIMEOUT_MS })
    .then((payload) => { cachedPayload = payload; cachedAt = Date.now(); return payload; })
    .finally(() => { inFlight = null; });
  return inFlight;
}

const props = defineProps<{ bond: BondIssDetails }>();
const stress = ref<BondCreditStress | null>(null);
const loadError = ref("");
let abortGeneration = 0;

/** ОФЗ по префиксу SU; валютные по номиналу; остальное — рублёвый корпорат. */
const kindOf = (bond: BondIssDetails): CreditStressInput["kind"] =>
  bond.secid.startsWith("SU") ? "ofz" : RUB_FACE_UNITS.has(bond.faceUnit) ? "corp" : "fx";

async function loadStress(): Promise<void> {
  const generation = ++abortGeneration;
  try {
    const payload = await fetchZcyc();
    if (generation !== abortGeneration) return;
    const points: ZcycPoint[] = payload.items
      .filter((row) => row.ytmPercent !== null)
      .map((row) => ({ tenorYears: row.tenorYears, ytmPercent: row.ytmPercent! }));
    const bond = props.bond;
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Moscow" });
    stress.value = evaluateBondCreditStress({
      secid: bond.secid, kind: kindOf(bond), faceUnit: bond.faceUnit, bondType: bond.bondType,
      yieldPercent: bond.yieldPercent, pricePercent: bond.pricePercent, durationYears: null,
      maturityDate: bond.matDate, offerDate: bond.offerDate, hasAmortization: bond.hasAmortization,
      // В калькуляторе нет фактов ликвидности ISS — флаги ликвидности не заводим.
      dailyVolumeRub: 0, spreadBps: null, lastTradeDate: null, marketClosed: true,
    }, points, today, payload.asOf);
    loadError.value = "";
  } catch (err) {
    if (generation !== abortGeneration) return;
    stress.value = null;
    loadError.value = `Кривая КБД недоступна: ${(err as Error).message}`;
  }
}
watch(() => props.bond.secid, () => void loadStress(), { immediate: true });
onUnmounted(() => { abortGeneration += 1; });

const visible = computed(() => stress.value !== null || loadError.value !== "");
</script>

<template>
  <div v-if="visible" class="card credit-stress-card">
    <p v-if="loadError" class="form-error" role="alert">{{ loadError }}</p>
    <BondCreditStressPanel v-else-if="stress !== null" :stress="stress" />
  </div>
</template>
