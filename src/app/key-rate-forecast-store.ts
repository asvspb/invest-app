/**
 * @fileoverview Общий реактивный стор прогноза КС ЦБ (ТЗ Этап 2): связывает
 * Песочницу и Калькулятор облигаций через localStorage "invest.keyRateForecast.v1".
 * Хранит только пресет и 3 точки; живая КС ЦБ не персистится.
 */

import { ref } from "vue";
import {
  DEFAULT_KEY_RATE_POINTS, KEY_RATE_POINT_COUNT, normalizeKeyRatePoints,
  type KeyRateForecastPoint, type KeyRatePresetId,
} from "@shared/key-rate-curve";

export const KEY_RATE_FORECAST_STORAGE_KEY = "invest.keyRateForecast.v1";

export interface KeyRateForecastState {
  preset: KeyRatePresetId;
  points: KeyRateForecastPoint[];
}

export function defaultKeyRateForecastState(): KeyRateForecastState {
  return { preset: "base", points: DEFAULT_KEY_RATE_POINTS.map((p) => ({ ...p })) };
}

function isPresetId(value: unknown): value is KeyRatePresetId {
  return value === "base" || value === "flat" || value === "tight"
    || value === "fast_cut" || value === "custom";
}

function sanitize(parsed: unknown): KeyRateForecastState | null {
  if (!parsed || typeof parsed !== "object") return null;
  const raw = parsed as Partial<KeyRateForecastState>;
  if (!isPresetId(raw.preset) || !Array.isArray(raw.points)) return null;
  const norm = normalizeKeyRatePoints(raw.points);
  if (norm.length !== KEY_RATE_POINT_COUNT) return null;
  return { preset: raw.preset, points: norm };
}

function loadState(): KeyRateForecastState {
  try {
    if (typeof localStorage === "undefined") return defaultKeyRateForecastState();
    const raw = localStorage.getItem(KEY_RATE_FORECAST_STORAGE_KEY);
    if (!raw) return defaultKeyRateForecastState();
    return sanitize(JSON.parse(raw)) ?? defaultKeyRateForecastState();
  } catch {
    return defaultKeyRateForecastState();
  }
}

const state = ref<KeyRateForecastState>(loadState());

function persist(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(KEY_RATE_FORECAST_STORAGE_KEY, JSON.stringify(state.value));
    }
  } catch { /* ignore quota */ }
}

/** Первичное заполнение из черновика Песочницы, если ключ ещё не создавался. */
export function seedKeyRateForecastIfEmpty(fallback: KeyRateForecastState): void {
  if (typeof localStorage !== "undefined" && localStorage.getItem(KEY_RATE_FORECAST_STORAGE_KEY) !== null) return;
  state.value = { preset: fallback.preset, points: normalizeKeyRatePoints(fallback.points) };
  persist();
}

/** Единая точка записи (песочница и облигации пишут через неё). */
export function setKeyRateForecast(next: Partial<KeyRateForecastState>): void {
  const norm = next.points !== undefined ? normalizeKeyRatePoints(next.points) : state.value.points;
  state.value = {
    preset: isPresetId(next.preset) ? next.preset : state.value.preset,
    points: norm.length === KEY_RATE_POINT_COUNT ? norm : state.value.points,
  };
  persist();
}

export function useKeyRateForecastStore() {
  return state;
}
