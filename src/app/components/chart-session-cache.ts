/**
 * @fileoverview Session LRU cache of chart candles per `ticker|tf` plus the
 * stepped re-GET ladder (spec-chart-stale-while-revalidate §2.3): switching
 * back to a seen instrument renders instantly from memory, no empty frame.
 */

import type { Candle } from "@shared/indicators";
import type { SyntheticStatsPayload } from "@shared/synthetic-series";

/** Верхняя граница сессионного кеша: ключей `ticker|tf`, вытеснение по LRU. */
export const MAX_SESSION_TICKERS = 20;
/** Ступени повторного GET при `revalidating: true`: 2с → 4с → 6с → 10с. */
export const REVALIDATE_DELAYS_MS = [2000, 4000, 6000, 10000] as const;

export interface SessionEntry {
  candles: Candle[];
  /** Свечи RS-пары на момент записи (для IMOEX/RGBI); иначе пустой массив. */
  peer: Candle[];
  /** Флаг stale на момент записи ответа сервера. */
  stale: boolean;
  /** Статистика 5Y для синтетических макро-рацио (SYN:*). */
  synthetic?: SyntheticStatsPayload | null;
}

const cache = new Map<string, SessionEntry>();

function evictOverLimit(): void {
  while (cache.size > MAX_SESSION_TICKERS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) return;
    cache.delete(oldest);
  }
}

/** LRU-чтение: попадание поднимает ключ в хвост вытеснения. */
export function sessionCacheGet(key: string): SessionEntry | null {
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

export function sessionCacheSet(key: string, entry: SessionEntry): void {
  cache.delete(key);
  cache.set(key, entry);
  evictOverLimit();
}

export function sessionCacheClear(): void {
  cache.clear();
}

/**
 * Изменились ли свечи: сравниваем дату и close каждого бара — добавление бара,
 * расширение истории слева и правка последнего бара фоновым обновлением дают true.
 */
export function hasCandlesChanged(prev: Candle[], next: Candle[]): boolean {
  if (prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    const a = prev[i], b = next[i];
    if (!a || !b || a.date !== b.date || a.close !== b.close) return true;
  }
  return false;
}
