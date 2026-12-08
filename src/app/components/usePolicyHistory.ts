import { ref } from "vue";
import { apiFetchRaw } from "../api-client";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import type { AssetClassId } from "@shared/advisor-types";

/** Порог отображения доли и diff: 0.05 п.п. */
const WEIGHT_EPSILON = 0.0005;
const STALE_POLICY_DAYS = 30;

export interface PolicyDiff {
  weightChanges: { id: AssetClassId; label: string; fromPct: number; toPct: number; deltaPct: number }[];
  stopChanged: boolean;
  fromStopPct: number;
  toStopPct: number;
  bufferChanged: boolean;
  fromBufferPct: number;
  toBufferPct: number;
  keyRateChanged: boolean;
  fromKeyRate: number | null;
  toKeyRate: number | null;
  isOlderThanActive: boolean;
  isStale: boolean;
}

export const UI_TEXT = {
  authRequired: "Нет доступа на запись: откройте сессию в шапке и повторите",
  csrfForbidden: "Запрос отклонён защитой CSRF — обновите страницу",
  notFound: "Политика не найдена — обновите список",
  networkError: "Не удалось переключить политику — проверьте соединение",
};

/** Безопасный JSON.parse weights_json: битый JSON → {} (UI не падает). */
export function parseWeights(weightsJson: string): Partial<Record<AssetClassId, number>> {
  try {
    const parsed = JSON.parse(weightsJson) as unknown;
    if (parsed === null || typeof parsed !== "object") return {};
    const out: Partial<Record<AssetClassId, number>> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) out[key as AssetClassId] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Безопасное извлечение overallStatus из gates_json; битый JSON → "—". */
export function parseGateStatus(gatesJson: string): string {
  try {
    const parsed = JSON.parse(gatesJson) as { overallStatus?: unknown };
    return typeof parsed.overallStatus === "string" ? parsed.overallStatus : "—";
  } catch {
    return "—";
  }
}

/** Компактная строка долей: «ФДМ 6% · ОФЗ 40% · …»; пусто → "—". */
export function formatCompactWeights(weightsJson: string): string {
  const weights = parseWeights(weightsJson);
  const parts = ASSET_ORDER.filter((id) => (weights[id] ?? 0) > WEIGHT_EPSILON).map((id) =>
    `${ASSET_CLASSES[id].nameRu} ${Math.round((weights[id] ?? 0) * 100)}%`,
  );
  return parts.length > 0 ? parts.join(" · ") : "—";
}

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

const daysBetween = (from: string, to: string): number => {
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
};

interface DiffRowLike {
  version_label: string;
  as_of_date: string;
  weights_json: string;
  d_stop: number;
  d_buffer: number;
  anchor_key_rate?: number;
}

/** Diff «Текущая → Выбранная» чисто на клиенте из загруженных PolicyRow. */
export function computePolicyDiff(
  current: { version_label: string; as_of_date: string; weights_json: string; d_stop: number; d_buffer: number; anchor_key_rate?: number } | null,
  target: DiffRowLike,
): PolicyDiff {
  const currentWeights = current ? parseWeights(current.weights_json) : {};
  const targetWeights = parseWeights(target.weights_json);
  const weightChanges = ASSET_ORDER.flatMap((id) => {
    const fromPct = (currentWeights[id] ?? 0) * 100;
    const toPct = (targetWeights[id] ?? 0) * 100;
    if (Math.abs(toPct - fromPct) <= WEIGHT_EPSILON * 100) return [];
    return [{
      id,
      label: ASSET_CLASSES[id].nameRu,
      fromPct: Math.round(fromPct),
      toPct: Math.round(toPct),
      deltaPct: Math.round(toPct - fromPct),
    }];
  });

  const r2 = (v: number): number => Math.round(v * 10_000) / 100;
  const fromStopPct = r2(current?.d_stop ?? 0);
  const toStopPct = r2(target.d_stop);
  const fromBufferPct = r2(current?.d_buffer ?? 0);
  const toBufferPct = r2(target.d_buffer);

  return {
    weightChanges,
    stopChanged: fromStopPct !== toStopPct,
    fromStopPct,
    toStopPct,
    bufferChanged: fromBufferPct !== toBufferPct,
    fromBufferPct,
    toBufferPct,
    keyRateChanged: (current?.anchor_key_rate ?? null) !== (target.anchor_key_rate ?? null),
    fromKeyRate: current?.anchor_key_rate ?? null,
    toKeyRate: target.anchor_key_rate ?? null,
    isOlderThanActive: Boolean(current && target.as_of_date < current.as_of_date),
    isStale: daysBetween(target.as_of_date, todayUtc()) > STALE_POLICY_DAYS,
  };
}

/**
 * Переключение активной политики через PATCH .../activate.
 * Ошибки (включая 401) всегда inline в policyError — тост не показывается.
 */
export function usePolicyHistory(onActivated: () => Promise<void>) {
  const activatingId = ref<number | null>(null);
  const policyError = ref("");

  function clearError(): void {
    policyError.value = "";
  }

  async function activatePolicy(policy: { id: number; version_label: string }): Promise<{ ok: boolean; changed: boolean }> {
    if (activatingId.value !== null) return { ok: false, changed: false }; // гард двойного клика
    activatingId.value = policy.id;
    policyError.value = "";
    try {
      const res = await apiFetchRaw<{ policy?: unknown; changed?: boolean }>(
        `/api/portfolio/policies/${policy.id}/activate`,
        { method: "PATCH", timeoutMs: 8_000 },
      );
      if (res.status === 401) {
        policyError.value = UI_TEXT.authRequired;
        return { ok: false, changed: false };
      }
      if (res.status === 403) {
        policyError.value = UI_TEXT.csrfForbidden;
        return { ok: false, changed: false };
      }
      if (res.status === 404) {
        policyError.value = UI_TEXT.notFound;
        return { ok: false, changed: false };
      }
      if (!res.ok) {
        policyError.value = UI_TEXT.networkError;
        return { ok: false, changed: false };
      }
      const changed = res.body?.changed === true;
      // PATCH уже прошёл: сбой обновления данных Портфеля (например, 409 на
      // ребаланс-план) не превращает успешную активацию в ошибку — состояние
      // Портфеля обновит собственный errorText при следующем load().
      try {
        await onActivated();
      } catch {
        /* нефатально: активация зафиксирована */
      }
      return { ok: true, changed };
    } catch {
      policyError.value = UI_TEXT.networkError;
      return { ok: false, changed: false };
    } finally {
      activatingId.value = null;
    }
  }

  return { activatingId, policyError, clearError, activatePolicy };
}
