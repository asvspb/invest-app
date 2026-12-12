/**
 * @fileoverview Фоновое углубление истории КБД ЦБ.
 *
 * Первичная загрузка берёт 3 года (6 чанков по 180 дней ≈ 9 с) — столько
 * укладывается в клиентский таймаут. Остальные годы догружаются здесь: ЦБ
 * отдаёт длинные диапазоны медленно (5+ лет одним запросом — таймаут), а
 * пользователю незачем ждать. Цель — 6 лет; каждый проход добавляет до
 * `maxChunks` чанков по 180 дней.
 */

import type Database from "better-sqlite3";
import {
  CBR_ZCYC_CHUNK_DAYS,
  CBR_ZCYC_HISTORY_DAYS,
  fetchCbrZcycRange,
  writeCbrZcycBatch,
} from "./chart-cbr";
import { readFirstTradeDate } from "./chart-store";

const MS_PER_DAY = 86_400_000;
/** Тикеры пяти сроков КБД — по ним ищем самую раннюю сохранённую дату. */
const ZCYC_TICKERS = ["RU01Y", "RU02Y", "RU03Y", "RU05Y", "RU10Y"];

/** Начало целевого окна истории (6+ лет назад). */
export function zcycTargetStart(now: Date = new Date()): string {
  return new Date(now.getTime() - CBR_ZCYC_HISTORY_DAYS * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Самая ранняя дата среди пяти сроков КБД — по ней решаем, что догружать. */
function earliestZcycDate(db: Database.Database): string | null {
  const dates = ZCYC_TICKERS
    .map((ticker) => readFirstTradeDate(db, ticker))
    .filter((date): date is string => date !== null);
  if (dates.length === 0) return null;
  return dates.sort()[0] ?? null;
}

/**
 * Один шаг углубления: догружает недостающие чанки КБД (не более `maxChunks`
 * за вызов, чтобы не задерживать проход планировщика).
 * Возвращает число догруженных чанков.
 */
export async function deepenZcycHistory(
  db: Database.Database,
  maxChunks = 4,
  now: Date = new Date(),
): Promise<number> {
  const target = zcycTargetStart(now);
  let loaded = 0;
  for (let i = 0; i < maxChunks; i += 1) {
    const earliest = earliestZcycDate(db);
    if (!earliest || earliest <= target) break;
    // Чанк целиком до самой ранней сохранённой даты (её не дублируем).
    const chunkEnd = Date.parse(`${earliest}T00:00:00Z`) - MS_PER_DAY;
    const chunkStart = chunkEnd - CBR_ZCYC_CHUNK_DAYS * MS_PER_DAY;
    // Нижняя граница — целевая глубина: последний чанк короче 180 дней,
    // и без зажимания он никогда не был бы догружен.
    const from = new Date(Math.max(chunkStart, Date.parse(`${target}T00:00:00Z`))).toISOString().slice(0, 10);
    const till = new Date(chunkEnd).toISOString().slice(0, 10);
    if (from > till) break;
    const part = await fetchCbrZcycRange(from, till);
    const written = writeCbrZcycBatch(db, part, from <= target);
    // ЦБ не отдал ничего нового — дальше тот же запрос повторялся бы вхолостую.
    if (written === 0) break;
    loaded += 1;
  }
  return loaded;
}
