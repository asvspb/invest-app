/**
 * @fileoverview Calibrated reference parameters and a real historical snapshot for the
 * canonical portfolio engine (Iteration 1). No synthetic series tuned to PASS/FAIL.
 *
 * Snapshot provenance (fetched 2026-12-03 from MOEX ISS over HTTP and cbr.ru):
 *  - 2022: daily total-return indices RGBITR, RUCBITR, MCFTR, RUSFARIND; CBR USD
 *    (USD000UTSTOM is illiquid after 24.02.2022) and CBR gold accounting price.
 *    Window 2021-12-01..2022-10-31, 211 trading days.
 *  - 2008: weekly aggregates (compounded daily) of RGBITR/RUCBITR/MCFTR plus CBR USD
 *    and gold, 2008-05-01..2008-12-31, 36 weeks; no money-market index existed.
 *  - 2014: weekly aggregates, 2014-10-01..2015-03-31, 27 weeks; same proxy set.
 * Returns are stored as integers (fraction × 1e5) in ASSET_ORDER order (6 series;
 * bank_deposits is derived from money_market). Proxy discount {0, 0.20, 0.35} is
 * applied by the stress engine as a one-time replacement-sleeve haircut.
 *
 * The snapshot stays the immutable G3 reference for 2008/2014/2022; live daily data
 * comes from /api/portfolio/history-matrix (TD-22 closed in iteration 2).
 */

import { ASSET_ORDER } from "./advisor-portfolio";
import type { AssetClassId } from "./advisor-types";
import { DEFAULT_MU_INPUTS, buildExpectedReturns } from "./portfolio-mu";

export {
  MARKET_ASSET_ORDER,
  MARKET_INDICES,
  embedMarketSigma,
  extractMarketSigma,
  projectMarketRows,
} from "./portfolio-market";

export interface AssetClassParams {
  /** Expected gross return, fraction per year (§6.1 model, portfolio-mu.ts). */
  muGross: number;
  /** Expected net return after a uniform 13 % tax, fraction per year. */
  muNet: number;
  durationYears: number;
  /** Duration for market-rate budget: deposits are not revalued by rate shocks (0). */
  marketDurationYears: number;
  /** Convexity, years² (rate-shock term 0.5·Conv·Δy²). */
  convexity: number;
  /** Fraction of ruble rate shock transmitted to this class (defaults to 1). */
  rubRateBeta?: number;
  /** Annualized volatility, fraction (historical calibrated). */
  annualVol: number;
}

/** Calibrated per-class parameters (sources: backtest-2006-reference).
 * muGross/muNet come from the §6.1 model (portfolio-mu.ts, DEFAULT_MU_INPUTS: horizon 4 y,
 * π 6 %, G-curve decay 14 % → 8 %); they are no longer spot yields held flat.
 * annualVol for risk assets follows the 2006–2025 historical table in
 * docs/consensus/backtest-2006-reference.md (ОФЗ 6.2, корп 4.4, замещ 18.1,
 * золото 23.1, акции 24.4); ФДМ/вклады — near-cash proxy 0.5 % (history: 1.1 %). */
const DEFAULT_MU = buildExpectedReturns(DEFAULT_MU_INPUTS);

/** Non-return parameters are calibrated constants; μ is injected from the §6.1 model. */
function classParams(
  id: AssetClassId,
  base: Omit<AssetClassParams, "muGross" | "muNet" | "marketDurationYears">,
): AssetClassParams {
  const mu = DEFAULT_MU[id];
  return {
    ...base,
    muGross: mu.muGross,
    muNet: mu.muNet,
    marketDurationYears: id === "bank_deposits" ? 0 : base.durationYears,
  };
}

export const ASSET_PARAMS: Record<AssetClassId, AssetClassParams> = {
  money_market: classParams("money_market", { durationYears: 0.1, convexity: 0, annualVol: 0.005 }),
  ofz_pd_ladder: classParams("ofz_pd_ladder", { durationYears: 3.1, convexity: 12, annualVol: 0.062 }),
  corporate_bonds: classParams("corporate_bonds", { durationYears: 2.2, convexity: 6, annualVol: 0.044 }),
  replacement_bonds: classParams("replacement_bonds", { durationYears: 3.0, convexity: 10, rubRateBeta: 0.25, annualVol: 0.181 }),
  gold: classParams("gold", { durationYears: 0, convexity: 0, annualVol: 0.231 }),
  index_equities: classParams("index_equities", { durationYears: 0, convexity: 0, annualVol: 0.244 }),
  bank_deposits: classParams("bank_deposits", { durationYears: 0, convexity: 0, annualVol: 0.005 }),
};

/** Correlation matrix in ASSET_ORDER (positive definite, min eigenvalue ≈ 0.13). */
export const CLASS_CORRELATIONS: number[][] = [
  [1, 0.1, 0.1, 0.05, 0.02, 0.02, 0.85],
  [0.1, 1, 0.85, 0.2, -0.05, -0.1, 0.1],
  [0.1, 0.85, 1, 0.25, 0, 0.1, 0.1],
  [0.05, 0.2, 0.25, 1, 0.15, 0.2, 0.05],
  [0.02, -0.05, 0, 0.15, 1, 0.2, 0.02],
  [0.02, -0.1, 0.1, 0.2, 0.2, 1, 0.02],
  [0.85, 0.1, 0.1, 0.05, 0.02, 0.02, 1],
];

/** Policy bounds l_i ≤ w_i ≤ u_i (fractions) used by G1 and the CVaR optimizer. */
export const WEIGHT_BOUNDS: Record<AssetClassId, { low: number; high: number }> = {
  money_market: { low: 0, high: 0.6 },
  ofz_pd_ladder: { low: 0, high: 0.6 },
  corporate_bonds: { low: 0, high: 0.3 },
  replacement_bonds: { low: 0, high: 0.2 },
  gold: { low: 0, high: 0.2 },
  index_equities: { low: 0, high: 0.3 },
  bank_deposits: { low: 0, high: 0.15 },
};

/** Replacement-bond proxy discounts from the methodology §5.1 (worst bound wins). */
export const PROXY_DISCOUNTS: readonly number[] = [0, 0.2, 0.35];

export type EpisodeAggregation = "daily" | "weekly";

export interface HistoricalEpisode {
  id: string;
  labelRu: string;
  startDate: string;
  endDate: string;
  aggregation: EpisodeAggregation;
  observations: number;
  proxyTickersRu: string;
  sourceRu: string;
  snapshotDate: string;
  returns: Record<AssetClassId, number[]>;
}

/** Encoded return series, fraction × 1e5, in ASSET_ORDER order (minus deposits). */
const ENCODED_RETURNS: Record<string, Record<string, string>> = {
  // 2022: 211 obs, daily
  "2022": {
    money_market: "0,20,20,59,20,20,20,21,63,21,20,20,20,62,23,22,23,22,67,22,23,0,0,0,0,0,272,23,23,23,23,68,23,23,23,23,70,23,23," +
      "23,23,70,23,22,22,22,67,22,22,23,24,73,25,26,26,26,79,26,54,31,1583,52,53,53,53,158,53,53,53,53,157,44,44,44,44," +
      "133,44,44,44,44,133,44,45,45,45,227,37,38,193,39,39,113,38,38,38,38,112,38,37,37,36,88,29,29,29,29,87,29,28,29," +
      "31,120,26,26,26,74,25,24,24,24,73,24,25,25,25,74,24,24,25,25,74,26,26,25,25,76,25,26,26,26,76,23,23,23,23,67,22," +
      "22,22,21,64,21,22,22,22,65,22,22,22,22,65,22,22,22,22,67,22,22,22,22,65,22,22,22,22,64,21,21,22,21,62,20,21,21," +
      "20,61,21,21,21,21,64,22,21,21,21,64,21,21,21,21,61,21,21,21,21,61,20,21,21,21,62",
    ofz_pd_ladder: "0,-330,221,-195,-453,129,114,112,-2,-204,53,246,202,498,10,70,78,58,59,24,-10,131,404,96,103,-499,-513,-550,-264," +
      "-843,-1897,-603,-151,1001,-209,-245,-1220,-168,-134,555,655,183,205,285,-162,175,21,39,60,-165,-1007,-1875,873," +
      "880,-439,-25,-1980,-2245,-13796,3907,-4,1539,4326,2345,204,-1159,-95,-247,-8,3250,2158,-28,524,633,-529,737,1384," +
      "799,1027,-166,-645,355,-71,-172,242,-259,-264,-112,55,-121,-63,233,55,-62,286,271,14,41,1958,1156,-210,-135,28," +
      "894,1143,91,451,84,15,321,169,-485,-5,533,-15,217,138,70,408,396,543,164,-67,-245,-212,-350,-382,56,413,142,-36," +
      "-172,-91,45,56,-65,-18,94,491,1106,353,-73,60,110,188,79,23,-132,32,-61,49,42,-113,-299,-325,270,115,130,52,-139," +
      "-135,-11,-71,184,47,57,66,-100,122,246,386,174,8,-119,-132,164,-164,31,132,24,-1116,-1166,-2061,620,-1148,-2156," +
      "1905,-113,-1173,-679,1000,1168,-12,387,-115,-722,761,361,163,161,407,173,-3,241,272,224,3,-23,-137,-10,-192",
    corporate_bonds: "0,-7,29,-18,35,-122,-16,-109,9,-164,36,109,187,366,186,166,108,253,246,116,217,109,323,189,111,-141,-180,-317," +
      "-140,-367,-644,29,-547,-82,42,-126,-333,-125,-42,92,263,211,-31,113,93,0,75,-22,38,-62,-106,-366,2,189,-40,-218," +
      "-811,-2041,-4800,985,-4056,-437,1902,1325,1139,237,-317,-454,-118,1078,633,31,170,375,379,349,280,258,706,482," +
      "-220,221,665,374,220,-274,-82,166,70,-182,191,23,136,-48,18,-131,129,-16,752,918,147,160,-31,420,447,498,750,359," +
      "468,214,476,-212,-2,144,24,184,-137,-36,129,178,105,6,90,-47,34,94,151,64,162,187,95,127,25,49,8,129,25,-36,150," +
      "529,354,-31,203,154,100,156,33,79,-54,152,70,62,39,21,-58,58,52,25,-35,41,25,0,-97,27,50,37,45,-109,176,180,107," +
      "88,51,125,-31,197,-35,66,98,123,-227,-469,-1714,607,-612,-2771,1200,705,-317,-172,960,566,247,263,146,-191,348," +
      "-2,151,135,217,293,119,148,62,74,119,168,-4,-10,108",
    replacement_bonds: "0,-1226,120,-434,-99,639,-397,-332,8,-265,81,519,-379,220,762,-638,-41,-585,-231,61,359,212,871,0,0,0,0,1129," +
      "-394,-411,55,1607,361,387,701,-558,326,880,1651,383,4,-1431,-446,-439,-837,216,-782,-487,-497,-668,-103,351,2120," +
      "-536,-1512,985,12,1327,4758,8094,10046,-2038,-7927,-2549,-803,23,197,-289,-907,-7678,-1842,5758,591,276,1805," +
      "-1531,-738,-534,-2465,-2701,-1992,-196,-889,230,-797,-1759,-2264,-4578,1731,2159,-4427,-3058,-526,155,34,-1827," +
      "-5636,-1151,-2130,-1175,10213,7016,-4978,-2362,-217,165,635,-1382,-250,-1195,-3053,-1047,-1186,-754,365,-280," +
      "-948,-2607,-2613,148,-64,76,-739,-3421,2647,2390,2452,6219,7518,368,-2972,62,-3997,-547,-471,-729,-2197,-1988," +
      "-1060,2970,1617,680,1520,2658,-28,1839,1208,-3048,129,34,185,-88,108,121,279,456,781,81,-1090,-1314,-1376,1031," +
      "258,169,-379,540,451,7,-214,-3,223,881,-80,537,-622,-545,-21,-644,-487,-182,612,224,-250,1421,-1703,-2893,-175," +
      "304,469,-1772,-3683,4101,2128,1043,1429,1650,1739,2201,113,-414,-687,-2050,-97,-183,-144,-498,-54,277,155,-112," +
      "286",
    gold: "0,-1819,-501,-557,337,548,171,-689,-637,441,-37,-211,507,1475,199,-724,-372,284,-1309,61,359,790,1033,0,0,0,0," +
      "1202,-137,207,385,1599,240,-123,1074,492,193,1100,1507,906,-1605,-2804,-424,445,-1084,313,-188,-673,44,-280,126," +
      "20,3772,-573,-1550,2735,33,1783,4733,12278,9392,-3522,-8689,-2205,-477,504,-7,-242,-201,-8338,-1728,6250,1117," +
      "754,2630,-2203,-738,-534,-2427,-3417,-2286,-306,-3265,738,-1777,-1618,-3237,-4887,3295,272,-4705,-3838,-1907,41," +
      "891,-2599,-3898,-1676,-956,-595,9038,7077,-4795,-2196,-1091,503,635,-1382,-126,-1066,-2877,-1480,-1936,-1434,666," +
      "-129,-131,-2874,-2414,235,-62,-818,-692,-3804,2574,2348,1349,6867,5354,-634,-3323,-496,-3898,-1079,-821,-2104," +
      "-1884,-1247,-1406,2745,1367,2561,465,2727,-377,4183,1202,-1997,545,-1006,1434,-646,718,749,268,548,523,-784," +
      "-1187,-1739,-1468,184,-743,937,-430,994,320,7,-1407,-835,-1039,1965,-171,47,-619,-154,216,110,-1729,-237,-262," +
      "-1226,-250,1390,-1254,-2888,-1865,292,-84,-699,-3528,5167,1923,3856,580,2469,668,1020,-595,-59,-2027,-1978,-97," +
      "41,-1431,-278,432,638,768,339,-135",
    index_equities: "0,-297,-873,-2546,1656,-2571,1052,-1391,-3690,30,67,3594,-681,-842,653,1455,-1111,-51,1024,987,-858,1235,1723," +
      "545,-1509,-1574,-389,1247,1212,-3631,-2116,-1018,-6500,3241,2304,-2172,-5931,725,3036,2927,945,1198,504,-123," +
      "-2049,-5,-7,2330,2458,463,-2985,-1839,3416,1281,-3711,-3354,-10504,1576,-33281,20036,-1610,-914,4340,7580,2076," +
      "1016,-4480,-1929,918,-1619,-1371,-632,-495,-4892,843,-3396,-1074,573,-2561,-1709,-2061,6049,4564,-1676,2580," +
      "-2714,1333,-489,-246,-3739,418,2475,2516,875,-357,-2598,-3009,-358,2030,3114,-227,-299,-1860,800,-1450,-1373," +
      "-1121,415,1188,-1001,-369,185,1276,2190,-665,2142,-1896,624,1307,-542,1068,-344,-1254,-7303,80,-88,997,-214,396," +
      "73,-2439,-1321,-2816,-501,2240,-621,-759,191,-1041,2099,1536,2981,173,-322,1126,-1523,-1963,-626,-345,-2943,1661," +
      "2317,688,-855,667,828,1996,-895,263,39,1501,1435,-525,-84,1004,1209,448,4052,1904,1050,687,-2536,-980,-471,1497," +
      "972,-113,-449,439,-466,-191,-8840,-3834,2823,-4610,-7489,1040,532,-514,454,4325,218,-808,-172,-3755,2572,1695," +
      "112,182,-216,3171,971,-2623,2381,899,990,3232,-473,2078,141,-50",
  },
  // 2008: 36 obs, weekly
  "2008": {
    money_market: "0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0",
    ofz_pd_ladder: "0,260,44,226,555,-148,-49,323,93,-180,-301,-828,-122,-725,-429,-1103,-787,439,-5484,4317,-5008,3980,-251,-2433," +
      "-3717,4104,2261,-439,-1857,1538,454,-246,1488,-3542,156,2862",
    corporate_bonds: "0,288,162,324,211,279,-62,-259,-595,-318,113,125,-131,12,-94,19,-731,-503,-1404,0,-4093,-294,651,-1693,-997," +
      "-2363,-884,-262,-128,-2032,1769,-1553,253,-209,-311,-1655",
    replacement_bonds: "0,395,404,-1142,382,63,-296,-55,-311,-632,258,-902,660,173,696,3004,46,1013,2717,2260,-1371,-2094,3707,1323,788," +
      "2314,440,-689,2820,-357,-544,1955,-95,-1151,3854,1941",
    gold: "0,2580,1274,3168,-4080,512,-1367,2746,1811,1971,-702,2692,-3176,-1527,-2562,-2744,-1425,2367,62,-6287,14761,710," +
      "1054,6791,-7878,-10988,786,742,-658,4004,8565,-3153,6143,5050,-402,7331",
    index_equities: "0,5978,8289,-1760,816,-5851,777,140,-3461,-5397,-2685,67,-8332,501,-8899,7398,-5856,-1868,-8240,-7853,-3411," +
      "-1798,-14317,-24247,-14281,-14346,49338,-5344,-18440,-12491,18260,-7929,10347,-1245,-573,1525",
  },
  // 2014: 27 obs, weekly
  "2014": {
    money_market: "0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0",
    ofz_pd_ladder: "-241,-999,-92,22,-355,-359,-322,198,-919,-3557,-4497,-4223,2199,-633,-723,-489,1489,36,3590,1104,1308,-2589,1613," +
      "270,334,3907,-728",
    corporate_bonds: "-72,24,-189,-262,-476,-320,-151,-94,175,-1417,380,-3752,547,2224,370,-1231,-1426,1111,1604,476,371,66,291,700," +
      "350,952,891",
    replacement_bonds: "416,1094,1915,1841,4575,4128,2076,1261,2052,10554,3985,8778,-11723,7724,-781,15285,873,5092,-173,-3661,-6004," +
      "-2285,1869,-1433,-1852,-5689,3610",
    gold: "789,2176,3036,1800,1645,-1162,3547,4139,2265,11247,5324,7997,-14183,9280,-344,18746,5099,4153,-1093,-6596,-6580," +
      "-2104,178,-4596,-1619,-2010,1726",
    index_equities: "-1095,-1404,1598,-249,7830,593,244,2554,-210,-292,-4547,-156,-1796,-1380,8513,5019,5050,-1442,6540,4713,-2474," +
      "-1881,-1729,-5824,46,-3505,3476",
  },
};

/** Decode a comma-separated integer series into fractional returns. */
export function parseReturnSeries(encoded: string): number[] {
  return encoded.split(",").map((token) => Number(token) / 1e5);
}

function buildReturns(id: string): Record<AssetClassId, number[]> {
  const source = ENCODED_RETURNS[id];
  if (!source) throw new Error(`portfolio-presets: unknown episode ${id}`);
  const returns = {} as Record<AssetClassId, number[]>;
  for (const classId of ASSET_ORDER) {
    const key = classId === "bank_deposits" ? "money_market" : classId;
    returns[classId] = parseReturnSeries(source[key] ?? "");
  }
  return returns;
}

function episode(
  id: string,
  labelRu: string,
  startDate: string,
  endDate: string,
  aggregation: EpisodeAggregation,
  proxyTickersRu: string,
): HistoricalEpisode {
  const returns = buildReturns(id);
  return {
    id,
    labelRu,
    startDate,
    endDate,
    aggregation,
    observations: returns.money_market.length,
    proxyTickersRu,
    sourceRu: "MOEX ISS дневные TR-индексы + cbr.ru (USD, учётная цена золота)",
    snapshotDate: "2026-12-03",
    returns,
  };
}

/** Real crisis episodes used by the historical drawdown contour (G3). */
export const HISTORICAL_EPISODES: HistoricalEpisode[] = [
  episode("2022", "Повтор 2022 года", "2021-12-01", "2022-10-31", "daily",
    "RGBITR, RUCBITR, MCFTR, RUSFARIND, CBR USD вместо USD000UTSTOM, CBR gold"),
  episode("2008", "Кризис 2008 года", "2008-05-01", "2008-12-31", "weekly",
    "RGBITR, RUCBITR, MCFTR, CBR USD, CBR gold; денежный рынок = 0"),
  episode("2014", "Кризис 2014–2015", "2014-10-01", "2015-03-31", "weekly",
    "RGBITR, RUCBITR, MCFTR, CBR USD, CBR gold; денежный рынок = 0"),
];

/** Episode whose daily series feeds the block bootstrap (Contour 2). */
export const BOOTSTRAP_EPISODE_ID = "2022";

export interface ShockScenario {
  id: string;
  titleRu: string;
  /** Rate shock in basis points; bond losses are analytic via duration/convexity. */
  rateShockBp: number;
  /**
   * Additional fixed per-class loss, fractional. Positive = loss, **negative = hedge
   * profit** in the scenario (e.g. FX-linked classes during devaluation).
   */
  fixedLoss: Partial<Record<AssetClassId, number>>;
}

/** Seven calibrated synthetic scenarios (methodology §5.3, no softer than the 99 % tail). */
export const SHOCK_SCENARIOS: ShockScenario[] = [
  { id: "rate_plus_300", titleRu: "Ставка +300 б.п.", rateShockBp: 300, fixedLoss: {} },
  { id: "equity_minus_50", titleRu: "Акции −50 %", rateShockBp: 0, fixedLoss: { index_equities: 0.5 } },
  { id: "credit_spread_400", titleRu: "Кредитный спред +400 б.п.", rateShockBp: 0, fixedLoss: { corporate_bonds: 0.07 } },
  { id: "infra_sanctions", titleRu: "Инфраструктурный шок", rateShockBp: 0, fixedLoss: { replacement_bonds: 0.3, index_equities: 0.25 } },
  { id: "correlation_crisis", titleRu: "Корреляционный кризис", rateShockBp: 0, fixedLoss: { index_equities: 0.35, ofz_pd_ladder: 0.1, corporate_bonds: 0.08, replacement_bonds: 0.25, gold: 0.05 } },
  // Девальвация задана в единой РЕАЛЬНОЙ базе: рублёвые классы теряют покупательную
  // способность (+6/+5 %), валютный хедж (ЗО, золото) даёт реальную прибыль −10 %.
  { id: "inflation_devaluation", titleRu: "Инфляционно-девальвационный", rateShockBp: 0, fixedLoss: { money_market: 0.06, bank_deposits: 0.06, ofz_pd_ladder: 0.06, corporate_bonds: 0.05, replacement_bonds: -0.1, gold: -0.1 } },
  { id: "reinvestment_minus_400", titleRu: "Риск реинвестирования −400 б.п.", rateShockBp: 0, fixedLoss: { money_market: 0.04, bank_deposits: 0.04, ofz_pd_ladder: 0.02 } },
];

/** Per-class vectors aligned to ASSET_ORDER for the optimizer and gates. */
export function paramVector(field: Exclude<keyof AssetClassParams, "rubRateBeta">): number[] {
  return ASSET_ORDER.map((id) => ASSET_PARAMS[id][field]);
}

/** Market-duration vector (bank_deposits = 0): rate budget excludes deposits. */
export function marketDurationVector(): number[] {
  return ASSET_ORDER.map((id) => ASSET_PARAMS[id].marketDurationYears);
}

export function boundsVectors(): { low: number[]; high: number[] } {
  return {
    low: ASSET_ORDER.map((id) => WEIGHT_BOUNDS[id].low),
    high: ASSET_ORDER.map((id) => WEIGHT_BOUNDS[id].high),
  };
}
