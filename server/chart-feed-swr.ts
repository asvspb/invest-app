/**
 * @fileoverview Stale-while-revalidate coordination for the chart feed:
 * a per-ticker in-flight registry, serialized synchronous fetches and
 * bounded background revalidations. Extracted from chart-feed (300-line cap,
 * spec-chart-stale-while-revalidate §2.1).
 */

/**
 * Outcome of a coordinated fetch. Entries never reject: background failures
 * are logged and reported as ok:false, so awaiting callers are safe.
 */
export type FetchOutcome = { ok: true; value: unknown } | { ok: false; error: unknown };

/** Реестр запусков по одному тикеру: ключ строго ticker (без force/provider). */
interface SwrEntry {
  promise: Promise<FetchOutcome>;
  /** "auto", когда запрос не закрепил провайдера. */
  provider: string;
  /** Нижняя граница окна выборки — более глубокий запуск покрывает более узкий. */
  fromDate: string;
  isBackground: boolean;
}

type Fetcher = () => Promise<unknown>;

/** Анти-шторм: фоновый ревалидейт тикера не чаще раза в минуту (лимиты 429). */
export const BG_MIN_RETRY_MS = 60_000;
/** Глобальный потолок параллельных фоновых задач. */
export const MAX_BG_REVALIDATIONS = 3;

const inFlightByTicker = new Map<string, SwrEntry>();
const lastBgAttemptAt = new Map<string, number>();
let activeBgCount = 0;

/** Идёт ли по тикеру фон или синхронный fetch (для ветки backoff-кеша). */
export function isRevalidating(ticker: string): boolean {
  return inFlightByTicker.has(ticker);
}

export function resetSwrStateForTest(): void {
  inFlightByTicker.clear();
  lastBgAttemptAt.clear();
  activeBgCount = 0;
}

function release(ticker: string, entry: SwrEntry): void {
  if (inFlightByTicker.get(ticker) === entry) inFlightByTicker.delete(ticker);
  if (entry.isBackground) activeBgCount = Math.max(0, activeBgCount - 1);
}

function startEntry(
  ticker: string,
  provider: string,
  fromDate: string,
  isBackground: boolean,
  fetcher: () => Promise<FetchOutcome>,
): SwrEntry {
  const entry: SwrEntry = {
    promise: Promise.resolve({ ok: false as const, error: null }),
    provider,
    fromDate,
    isBackground,
  };
  entry.promise = fetcher().finally(() => release(ticker, entry));
  inFlightByTicker.set(ticker, entry);
  return entry;
}

/**
 * Serialized synchronous fetch (refresh=true or empty store): joins an
 * equivalent in-flight entry, otherwise waits for a different provider or a
 * deeper range to finish writing to SQLite before starting its own fetch.
 */
export async function runSerializedFetch(
  ticker: string,
  reqProvider: string | undefined,
  reqFrom: string,
  fetcher: Fetcher,
): Promise<FetchOutcome> {
  for (;;) {
    const existing = inFlightByTicker.get(ticker);
    if (!existing) break;
    const sameProvider = reqProvider === undefined || existing.provider === reqProvider;
    if (sameProvider && existing.fromDate <= reqFrom) return await existing.promise;
    // Другой провайдер или более глубокий диапазон — ждём завершения записи.
    await existing.promise;
  }
  const entry = startEntry(ticker, reqProvider ?? "auto", reqFrom, false, async () => {
    try {
      return { ok: true as const, value: await fetcher() };
    } catch (error) {
      return { ok: false as const, error };
    }
  });
  return await entry.promise;
}

/**
 * Background SWR revalidation: starts the fetcher unless the ticker is already
 * in flight, the per-ticker cooldown has not elapsed, or the global limit of
 * concurrent background tasks is reached.
 */
export function tryStartBackgroundRevalidate(
  ticker: string,
  reqProvider: string | undefined,
  reqFrom: string,
  now: number,
  fetcher: Fetcher,
): boolean {
  if (inFlightByTicker.has(ticker)) return true;
  const lastAttempt = lastBgAttemptAt.get(ticker) ?? 0;
  if (now - lastAttempt < BG_MIN_RETRY_MS) return false;
  if (activeBgCount >= MAX_BG_REVALIDATIONS) return false;
  lastBgAttemptAt.set(ticker, now);
  activeBgCount += 1;
  const entry = startEntry(ticker, reqProvider ?? "auto", reqFrom, true, async () => {
    try {
      return { ok: true as const, value: await fetcher() };
    } catch (error) {
      console.warn(`Chart feed ${ticker}: background revalidate failed: ${(error as Error).message}`);
      return { ok: false as const, error };
    }
  });
  void entry.promise; // ошибки перехвачены выше — 0 UnhandledPromiseRejection
  return true;
}
