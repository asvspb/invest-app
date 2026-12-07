/**
 * @fileoverview Profile hydration for the Advisor tab (spec-privacy-profile-env.md, part 3):
 * loads GET /api/profile with a dirty-guard, syncs on auth:changed. Never persists values
 * to localStorage/sessionStorage and never logs them.
 */
import { onMounted, onUnmounted, type Ref } from "vue";
import { formatNumber } from "@shared/format";
import { apiFetchRaw } from "../api-client";

export const FALLBACK_DEFAULTS = {
  capital: 1_000_000, horizon: 4, stop: 15, keyRate: 14, maxKeyRate: 16, targetYield: 20,
  targetCapital: 2_000_000, withdrawal: 0, cushion: 0, iis: 0,
  preserveMode: "real" as const,
  cushionNote: "",
};

type PreserveMode = "real" | "nominal" | "target";
interface ProfileValues {
  capitalRub: number; externalCushionRub: number; iisRub: number; horizonYears: number; stopPercent: number;
  annualNetWithdrawalRub: number; targetCapitalRub: number; preserveMode: PreserveMode; externalCushionNote: string;
}
interface ProfileApiResponse { profile?: Partial<ProfileValues> }

const AUTH_CHANGED_EVENT = "auth:changed";
const PROFILE_TIMEOUT_MS = 5_000;
const MAX_RUB = 1_000_000_000_000;
const isFiniteRub = (value: unknown, min: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= MAX_RUB;

/** Defensive parse: unknown shape / out-of-range values are dropped, not trusted. */
function sanitize(body: ProfileApiResponse | null): Partial<ProfileValues> | null {
  const raw = body?.profile;
  if (raw === null || typeof raw !== "object") return null;
  const out: Partial<ProfileValues> = {};
  for (const field of ["capitalRub", "externalCushionRub", "iisRub", "annualNetWithdrawalRub", "targetCapitalRub"] as const) {
    if (isFiniteRub(raw[field], 0)) (out as Record<string, number>)[field] = raw[field];
  }
  if (typeof raw.horizonYears === "number" && Number.isInteger(raw.horizonYears) && raw.horizonYears >= 1 && raw.horizonYears <= 20) {
    (out as Record<string, number>).horizonYears = raw.horizonYears;
  }
  if (typeof raw.stopPercent === "number" && Number.isFinite(raw.stopPercent) && raw.stopPercent > 0 && raw.stopPercent <= 100) {
    (out as Record<string, number>).stopPercent = raw.stopPercent;
  }
  if (raw.preserveMode === "real" || raw.preserveMode === "nominal" || raw.preserveMode === "target") out.preserveMode = raw.preserveMode;
  if (typeof raw.externalCushionNote === "string") out.externalCushionNote = raw.externalCushionNote.slice(0, 160);
  return Object.keys(out).length === 0 ? null : out;
}

interface AdvisorProfileRefs {
  capitalRaw: Ref<string>; horizonRaw: Ref<string>; stopRaw: Ref<string>; targetCapitalRaw: Ref<string>;
  withdrawalRaw: Ref<string>; cushionRaw: Ref<string>; iisRaw: Ref<string>;
  preserveMode: Ref<PreserveMode>; cushionNote: Ref<string>;
}

/** [refs key, API field, fallback text] for the string-shaped input fields. */
const STRING_FIELDS = [
  { key: "capitalRaw", field: "capitalRub", fallback: () => formatNumber(FALLBACK_DEFAULTS.capital) },
  { key: "cushionRaw", field: "externalCushionRub", fallback: () => formatNumber(FALLBACK_DEFAULTS.cushion) },
  { key: "iisRaw", field: "iisRub", fallback: () => formatNumber(FALLBACK_DEFAULTS.iis) },
  { key: "horizonRaw", field: "horizonYears", fallback: () => String(FALLBACK_DEFAULTS.horizon) },
  { key: "stopRaw", field: "stopPercent", fallback: () => String(FALLBACK_DEFAULTS.stop) },
  { key: "withdrawalRaw", field: "annualNetWithdrawalRub", fallback: () => formatNumber(FALLBACK_DEFAULTS.withdrawal) },
  { key: "targetCapitalRaw", field: "targetCapitalRub", fallback: () => formatNumber(FALLBACK_DEFAULTS.targetCapital) },
] as const;

export function useAdvisorProfile(refs: AdvisorProfileRefs): void {
  /** Snapshot of the last programmatically applied value per field (dirty-guard). */
  const lastApplied = new Map<string, string>([
    ...STRING_FIELDS.map(({ key }) => [key, (refs[key] as Ref<string>).value] as const),
    ["preserveMode", refs.preserveMode.value],
    ["cushionNote", refs.cushionNote.value],
  ]);
  /** Apply a programmatic value only if the user has not edited the field since. */
  const applyUntouched = (key: string, next: string, refValue: Ref<string>): void => {
    if (refValue.value === lastApplied.get(key)) {
      refValue.value = next;
      lastApplied.set(key, next);
    }
  };
  const setUntouched = (key: "preserveMode" | "cushionNote", next: string): void => {
    const target = refs[key] as Ref<string>;
    if (target.value === lastApplied.get(key)) {
      target.value = next;
      lastApplied.set(key, next);
    }
  };

  async function loadProfile(): Promise<void> {
    const { ok, body } = await apiFetchRaw<ProfileApiResponse>("/api/profile", { timeoutMs: PROFILE_TIMEOUT_MS });
    if (!ok) return; // server down / non-200 → keep current (fallback) values silently
    const clean = sanitize(body);
    if (clean === null) return;
    for (const { key, field } of STRING_FIELDS) {
      const value = clean[field];
      if (value === undefined) continue;
      const text = typeof value === "number" ? (key === "horizonRaw" || key === "stopRaw" ? String(value) : formatNumber(value)) : value;
      applyUntouched(key, text, refs[key] as Ref<string>);
    }
    if (clean.preserveMode !== undefined) setUntouched("preserveMode", clean.preserveMode);
    if (clean.externalCushionNote !== undefined) setUntouched("cushionNote", clean.externalCushionNote);
  }

  function onAuthChanged(event: Event): void {
    const authenticated = (event as CustomEvent<{ authenticated?: boolean }>).detail?.authenticated;
    if (authenticated === true) {
      void loadProfile();
      return;
    }
    if (authenticated !== false) return;
    // Logout: immediately roll untouched fields and the note back to neutral fallbacks.
    for (const { key, fallback } of STRING_FIELDS) applyUntouched(key, fallback(), refs[key] as Ref<string>);
    setUntouched("preserveMode", FALLBACK_DEFAULTS.preserveMode);
    setUntouched("cushionNote", FALLBACK_DEFAULTS.cushionNote);
  }

  onMounted(() => { document.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged); void loadProfile(); });
  onUnmounted(() => { document.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged); });
}
