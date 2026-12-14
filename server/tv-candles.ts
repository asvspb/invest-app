/**
 * @fileoverview TradingView WebSocket daily candle loader (manual refresh / provider=tv).
 */

import type { DailyCandle } from "../src/shared/candles-aggregate";

const TV_SYMBOLS: Record<string, string> = {
  xauusd: "OANDA:XAUUSD",
  xagusd: "OANDA:XAGUSD",
  xptusd: "OANDA:XPTUSD",
  "hg.f": "COMEX:HG1!",
  "cb.f": "TVC:UKOIL",
  "cl.f": "TVC:USOIL",
  "dx.f": "TVC:DXY",
  "btc.v": "BITSTAMP:BTCUSD",
  "USDRUB.CETS": "FX_IDC:USDRUB",
  "USDRUB.CBR": "FX_IDC:USDRUB",
  "CNYRUB.CETS": "FX_IDC:CNYRUB",
  "CNYRUB.CBR": "FX_IDC:CNYRUB",
  "EURRUB.CETS": "FX_IDC:EURRUB",
  "EURRUB.CBR": "FX_IDC:EURRUB",
};

export function resolveTvSymbol(ticker: string): string | null {
  if (TV_SYMBOLS[ticker]) return TV_SYMBOLS[ticker];
  if (ticker.endsWith(".TQBR")) return `MOEX:${ticker.slice(0, -5)}`;
  if (/^[A-Z0-9]{3,10}$/.test(ticker)) return `MOEX:${ticker}`;
  return null;
}

const pack = (m: string, p: unknown[]): string => {
  const s = JSON.stringify({ m, p });
  return `~m~${s.length}~m~${s}`;
};

export function fetchTvDaily(ticker: string, barsCount = 5000): Promise<DailyCandle[]> {
  const tvSym = resolveTvSymbol(ticker);
  if (!tvSym) return Promise.reject(new Error(`tv: unsupported ticker ${ticker}`));
  return new Promise((resolve, reject) => {
    const ws = new WebSocket("wss://data.tradingview.com/socket.io/websocket", {
      headers: { Origin: "https://www.tradingview.com" },
    } as never);
    const cs = `cs_${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => { ws.close(); reject(new Error("tv: timeout")); }, 10_000);
    ws.onopen = () => {
      ws.send(pack("set_auth_token", ["unauthorized_user_token"]));
      ws.send(pack("chart_create_session", [cs, ""]));
      ws.send(pack("resolve_symbol", [cs, "sds_sym_1", `=${JSON.stringify({ symbol: tvSym, adjustment: "splits" })}`]));
      ws.send(pack("create_series", [cs, "sds_1", "s1", "sds_sym_1", "1D", barsCount, ""]));
    };
    ws.onmessage = (ev) => {
      const txt = String(ev.data);
      if (txt.includes("~h~")) { ws.send(txt); return; }
      for (const part of txt.split(/~m~\d+~m~/).filter(Boolean)) {
        try {
          const msg = JSON.parse(part) as { m?: string; p?: unknown[] };
          if (msg.m !== "timescale_update") continue;
          const s = (msg.p?.[1] as { sds_1?: { s?: Array<{ v: number[] }> } } | undefined)?.sds_1?.s;
          if (!Array.isArray(s) || s.length === 0) continue;
          clearTimeout(timer);
          const candles: DailyCandle[] = s.map((bar) => {
            const [ts, o, h, l, c, v] = bar.v;
            const row: DailyCandle = {
              date: new Date(ts! * 1000).toISOString().slice(0, 10),
              open: o!, high: h!, low: l!, close: c!,
            };
            if (typeof v === "number" && Number.isFinite(v) && v > 0) row.volume = v;
            return row;
          });
          ws.close();
          resolve(candles);
        } catch { /* ignore non-json frames */ }
      }
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error("tv: ws error")); };
  });
}
