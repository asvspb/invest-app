import { describe, expect, it } from "vitest";
import {
  parseBondBoard,
  selectLadderCandidates,
  type BondBoardCandidate,
} from "../bond-board";
import { addMonthsIso } from "../bond-dates";

const SEC_COLUMNS = [
  "SECID", "SHORTNAME", "ISIN", "FACEUNIT", "BONDTYPE", "MATDATE", "FACEVALUE",
  "LOTSIZE", "LISTLEVEL", "ACCRUEDINT", "OFFERDATE", "PUTOPTIONDATE",
  "CALLOPTIONDATE", "PREVPRICE", "PREVWAPRICE",
];
const MD_COLUMNS = ["LAST", "MARKETPRICE", "YIELD", "VALTODAY"];

interface Row {
  sec?: Record<string, unknown>;
  md?: Record<string, unknown>;
}

function boardRaw(rows: Row[]): unknown {
  const secData = rows.map((row) => SEC_COLUMNS.map((name) => row.sec?.[name] ?? null));
  const mdData = rows.map((row) => MD_COLUMNS.map((name) => row.md?.[name] ?? null));
  return {
    securities: { columns: SEC_COLUMNS, data: secData },
    marketdata: { columns: MD_COLUMNS, data: mdData },
  };
}

const GOOD = {
  sec: {
    SECID: "SU26238RMFS4", SHORTNAME: "ОФЗ 26238", ISIN: "RU000A1038V6",
    FACEUNIT: "SUR", BONDTYPE: "Облигация с фиксированным (известным) купоном",
    MATDATE: "2027-06-01", FACEVALUE: 1000, LOTSIZE: 1, LISTLEVEL: 1,
    ACCRUEDINT: 10,
  },
  md: { LAST: 99, MARKETPRICE: 98, YIELD: 12.5, VALTODAY: 2_000_000 },
};

const TODAY = "2026-12-02";

describe("parseBondBoard", () => {
  it("оставляет только RUB fixed-known с будущим погашением и доходностью", () => {
    const raw = boardRaw([
      GOOD,
      { sec: { ...GOOD.sec, SECID: "BYN1", FACEUNIT: "BYN" }, md: GOOD.md },
      { sec: { ...GOOD.sec, SECID: "FLT1", BONDTYPE: "Облигация с плавающим купоном" }, md: GOOD.md },
      { sec: { ...GOOD.sec, SECID: "AM1", BONDTYPE: "Амортизируемая облигация" }, md: GOOD.md },
      { sec: { ...GOOD.sec, SECID: "OLD1", MATDATE: "2026-01-01" }, md: GOOD.md },
      { sec: { ...GOOD.sec, SECID: "NOY", MATDATE: "2027-06-01" }, md: { ...GOOD.md, YIELD: 0 } },
    ]);
    const items = parseBondBoard(raw, "TQOB", TODAY, 0, 3);
    expect(items.map((item) => item.secid)).toEqual(["SU26238RMFS4"]);
  });

  it("отсекает оферту в периоде, низкую ликвидность и лишний уровень листинга", () => {
    const raw = boardRaw([
      { sec: { ...GOOD.sec, SECID: "OFFER", OFFERDATE: "2027-01-01" }, md: GOOD.md },
      { sec: { ...GOOD.sec, SECID: "ILLIQ" }, md: { ...GOOD.md, VALTODAY: 500 } },
      { sec: { ...GOOD.sec, SECID: "L3", LISTLEVEL: 3 }, md: GOOD.md },
    ]);
    const items = parseBondBoard(raw, "TQCB", TODAY, 1_000_000, 2);
    expect(items).toEqual([]);
  });

  it("приоритет цены LAST → MARKETPRICE → PREVPRICE и VALTODAY null → 0", () => {
    const raw = boardRaw([
      { sec: GOOD.sec, md: { LAST: 99.5, MARKETPRICE: 98, YIELD: 12, VALTODAY: null } },
      {
        sec: { ...GOOD.sec, SECID: "B", PREVPRICE: 97, PREVWAPRICE: 96 },
        md: { LAST: null, MARKETPRICE: null, YIELD: 11, VALTODAY: 5 },
      },
    ]);
    const items = parseBondBoard(raw, "TQOB", TODAY, 0, 3);
    expect(items[0]?.pricePercent).toBe(99.5);
    expect(items[0]?.valToday).toBe(0);
    expect(items[1]?.pricePercent).toBe(97);
  });

  it("возвращает [] на мусорном ответе", () => {
    expect(parseBondBoard(null, "TQOB", TODAY, 0, 3)).toEqual([]);
  });
});

function candidate(overrides: Partial<BondBoardCandidate>): BondBoardCandidate {
  return {
    secid: "X",
    isin: null,
    shortName: "X",
    boardId: "TQOB",
    matDate: "2027-01-01",
    faceValue: 1000,
    pricePercent: 100,
    accruedInt: 0,
    lotSize: 1,
    listLevel: 1,
    yieldPercent: 12,
    valToday: 1_000_000,
    offerDate: null,
    ...overrides,
  };
}

describe("selectLadderCandidates", () => {
  it("выбирает ближайшую к цели бумагу и не повторяет ISIN", () => {
    const selection = selectLadderCandidates({
      candidates: [
        candidate({ secid: "A", isin: "ISIN-A", matDate: "2027-01-15", yieldPercent: 10 }),
        candidate({ secid: "B", isin: "ISIN-B", matDate: "2027-01-01", yieldPercent: 11 }),
        candidate({ secid: "C", isin: "ISIN-B", matDate: "2027-01-02", yieldPercent: 15 }),
        candidate({ secid: "D", isin: "ISIN-D", matDate: "2028-01-10", yieldPercent: 12 }),
      ],
      startDate: "2026-01-01",
      rungCount: 2,
      stepMonths: 12,
      toleranceDays: 90,
    });
    expect(selection.selected.map((rung) => rung.candidate.secid)).toEqual(["B", "D"]);
    expect(selection.unfilled).toEqual([]);
  });

  it("при равной близости выбирает более доходную", () => {
    const selection = selectLadderCandidates({
      candidates: [
        candidate({ secid: "LOW", yieldPercent: 9 }),
        candidate({ secid: "HIGH", yieldPercent: 14 }),
      ],
      startDate: "2026-01-01",
      rungCount: 1,
      stepMonths: 12,
      toleranceDays: 30,
    });
    expect(selection.selected[0]?.candidate.secid).toBe("HIGH");
  });

  it("оставляет ступень незаполненной, если нет бумаг в окне", () => {
    const selection = selectLadderCandidates({
      candidates: [candidate({ matDate: "2029-01-01" })],
      startDate: "2026-01-01",
      rungCount: 1,
      stepMonths: 12,
      toleranceDays: 30,
    });
    expect(selection.selected).toHaveLength(0);
    expect(selection.unfilled).toHaveLength(1);
  });

  it("учитывает excludeSecids", () => {
    const selection = selectLadderCandidates({
      candidates: [candidate({ secid: "A" }), candidate({ secid: "B", yieldPercent: 11 })],
      startDate: "2026-01-01",
      rungCount: 1,
      stepMonths: 12,
      toleranceDays: 30,
      excludeSecids: ["A"],
    });
    expect(selection.selected[0]?.candidate.secid).toBe("B");
  });

  it("использует явные targetDates, сортирует и дедуплицирует их", () => {
    const selection = selectLadderCandidates({
      candidates: [
        candidate({ secid: "A", matDate: "2027-01-01" }),
        candidate({ secid: "B", matDate: "2028-01-01" }),
      ],
      startDate: "2026-01-01",
      rungCount: 99,
      stepMonths: 12,
      toleranceDays: 30,
      targetDates: ["2028-01-01", "2027-01-01", "2027-01-01"],
    });
    expect(selection.selected.map((rung) => rung.targetDate)).toEqual([
      "2027-01-01",
      "2028-01-01",
    ]);
    expect(selection.selected.map((rung) => rung.candidate.secid)).toEqual(["A", "B"]);
  });

  it("sortBy=yield выбирает доходную, даже если она дальше по сроку", () => {
    const selection = selectLadderCandidates({
      candidates: [
        candidate({ secid: "NEAR", matDate: "2027-01-06", yieldPercent: 14 }),
        candidate({ secid: "FAR", matDate: "2027-02-10", yieldPercent: 17 }),
      ],
      startDate: "2026-01-01",
      rungCount: 1,
      stepMonths: 12,
      toleranceDays: 90,
      sortBy: "yield",
    });
    expect(selection.selected[0]?.candidate.secid).toBe("FAR");
  });
});

describe("addMonthsIso", () => {
  it("зажимает день к последнему дню месяца", () => {
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsIso("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsIso("2026-01-31", 12)).toBe("2027-01-31");
  });
});
