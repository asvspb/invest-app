import { describe, expect, it } from "vitest";
import { loadCached } from "../screener-iss";
import {
  mergeBondBoardsBySecid,
  parseBondsFromIss,
  parseGoldSpotFromIss,
} from "../screener-parse";

function makeIssRaw(
  secRows: Record<string, unknown>[],
  mdRows: Record<string, unknown>[],
) {
  const secCols = Array.from(new Set(secRows.flatMap((r) => Object.keys(r))));
  const mdCols = Array.from(new Set(mdRows.flatMap((r) => Object.keys(r))));
  return {
    securities: { columns: secCols, data: secRows.map((r) => secCols.map((c) => r[c] ?? null)) },
    marketdata: { columns: mdCols, data: mdRows.map((r) => mdCols.map((c) => r[c] ?? null)) },
  };
}

describe("screener-parse и screener-iss", () => {
  it("pickVolumeRub не падает в 0 при VALTODAY_RUR = 0 и ненулевом VALTODAY", () => {
    const raw = makeIssRaw(
      [{ SECID: "SU26242", SHORTNAME: "ОФЗ 26242", FACEUNIT: "SUR", FACEVALUE: 1000, LISTLEVEL: 1, MATDATE: "2029-08-29" }],
      [{ SECID: "SU26242", LAST: 88.5, YIELD: 15.8, VALTODAY_RUR: 0, VALTODAY: 120_000_000, BID: 88.4, OFFER: 88.6 }],
    );
    const parsed = parseBondsFromIss(raw, "TQOB");
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.dailyVolumeRub).toBe(120_000_000);
    expect(parsed[0]!.marketClosed).toBeUndefined();
  });

  it("помечает marketClosed при пустой доске (VALTODAY = 0 и BID/OFFER = null)", () => {
    const raw = makeIssRaw(
      [{ SECID: "SU26242", SHORTNAME: "ОФЗ 26242", FACEUNIT: "SUR", FACEVALUE: 1000, LISTLEVEL: 1 }],
      [{ SECID: "SU26242", LAST: 88.5, YIELD: 15.8, VALTODAY_RUR: 0, VALTODAY: 0, BID: null, OFFER: null }],
    );
    const parsed = parseBondsFromIss(raw, "TQOB");
    expect(parsed[0]!.marketClosed).toBe(true);
  });

  it("дедуплицирует одинаковый SECID между TQCB и TQOY с пересчётом валютного оборота", () => {
    const tqcb = parseBondsFromIss(
      makeIssRaw(
        [{ SECID: "GAZ30", SHORTNAME: "ГазКЗ-30", FACEUNIT: "USD", FACEVALUE: 100 }],
        [{ SECID: "GAZ30", LAST: 98, YIELD: 7.5, VALTODAY: 10_000_000 }],
      ),
      "TQCB",
    );
    const tqoy = parseBondsFromIss(
      makeIssRaw(
        [{ SECID: "GAZ30", SHORTNAME: "ГазКЗ-30", FACEUNIT: "USD", FACEVALUE: 100 }],
        [{ SECID: "GAZ30", LAST: 98, YIELD: 7.6, VALTODAY: 250_000 }],
      ),
      "TQOY",
      { USD: 100 },
    );
    expect(tqoy[0]!.dailyVolumeRub).toBe(25_000_000);
    const merged = mergeBondBoardsBySecid(tqcb, tqoy);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.boardId).toBe("TQOY");
    expect(merged[0]!.dailyVolumeRub).toBe(25_000_000);
  });

  it("parseGoldSpotFromIss берёт MARKETPRICE приоритетнее устаревшего LAST", () => {
    const raw = makeIssRaw(
      [{ SECID: "GLDRUB_TOM", LOTSIZE: 1, PREVPRICE: 8400 }],
      [{ SECID: "GLDRUB_TOM", MARKETPRICE: 8550, LAST: 8200, VALTODAY: 300_000_000 }],
    );
    const spot = parseGoldSpotFromIss(raw, 8450);
    expect(spot?.priceRubPerGram).toBe(8550);
  });

  it("loadCached дедуплицирует in-flight запросы и возвращает stale при сбое после TTL", async () => {
    let calls = 0;
    const key = `test:dedup:${Date.now()}`;
    const p1 = loadCached(key, async () => {
      calls += 1;
      return { ok: true };
    }, false);
    const p2 = loadCached(key, async () => {
      calls += 1;
      return { ok: false };
    }, false);
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(calls).toBe(1);
    expect(r1.stale).toBe(false);
    expect(r2.data).toEqual({ ok: true });

    const staleRes = await loadCached(key, async () => {
      throw new Error("ISS down");
    }, true);
    expect(staleRes.stale).toBe(true);
    expect(staleRes.data).toEqual({ ok: true });
  });

  it("loadCached: maxEntries вытесняет самые старые ключи, свежие остаются", async () => {
    const base = `test:cap:${Date.now()}:${Math.random()}`;
    let calls = 0;
    const loader = (value: number) => async () => { calls += 1; return value; };
    await loadCached(`${base}:1`, loader(1), false, 60_000, 2);
    await loadCached(`${base}:2`, loader(2), false, 60_000, 2);
    await loadCached(`${base}:3`, loader(3), false, 60_000, 2);
    const hit3 = await loadCached(`${base}:3`, loader(33), false, 60_000, 2);
    expect(hit3.data).toBe(3);
    expect(calls).toBe(3);
    // Ключ :1 вытеснен — загрузка вызывается заново.
    const reload1 = await loadCached(`${base}:1`, loader(11), false, 60_000, 2);
    expect(reload1.data).toBe(11);
    expect(calls).toBe(4);
  });
});
