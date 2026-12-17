// Multi-Pair Twelve Data Signal Engine

export interface XAUUSDSignal {
  signal: "BUY" | "SELL" | "NEUTRAL";
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  timestamp: string;
  sentAt: number;
  basisCandleTime: string;
  latestClose: number;
  prevClose: number;
  tp1Hit?: boolean;
  tp2Hit?: boolean;
  tp3Hit?: boolean;
  isCompleted?: boolean;
  isStoppedOut?: boolean;
  statusMessage?: string;
  supportLine?: number;
  resistanceLine?: number;
  rsiValue?: number;
}

export interface TwelveDataCandle {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
}

export type SupportedSymbol =
  | "XAU/USD"
  | "BTC/USD"
  | "ETH/USD"
  | "EUR/USD"
  | "GBP/USD"
  | "USD/JPY"
  | "SOL/USD"
  | "XAG/USD";

export interface PairMetadata {
  symbol: SupportedSymbol;
  name: string;
  unit: string;
  badge: string;
  badgeColor: string;
  assetType: "gold" | "btc" | "eth" | "fx" | "crypto" | "metal";
  decimals: number;
  fallbackPrice: number;
  category: "Commodity" | "Crypto" | "Forex";
}

export const PAIR_CATALOG: PairMetadata[] = [
  {
    symbol: "XAU/USD",
    name: "Gold Spot / USD",
    unit: "XAU",
    badge: "Au",
    badgeColor: "#00E58A",
    assetType: "gold",
    decimals: 2,
    fallbackPrice: 2392.5,
    category: "Commodity",
  },
  {
    symbol: "BTC/USD",
    name: "Bitcoin / USD",
    unit: "BTC",
    badge: "₿",
    badgeColor: "#F7931A",
    assetType: "btc",
    decimals: 2,
    fallbackPrice: 96420.0,
    category: "Crypto",
  },
  {
    symbol: "ETH/USD",
    name: "Ethereum / USD",
    unit: "ETH",
    badge: "Ξ",
    badgeColor: "#8FA8FF",
    assetType: "eth",
    decimals: 2,
    fallbackPrice: 3340.0,
    category: "Crypto",
  },
  {
    symbol: "EUR/USD",
    name: "Euro / US Dollar",
    unit: "EUR",
    badge: "€",
    badgeColor: "#38BDF8",
    assetType: "fx",
    decimals: 4,
    fallbackPrice: 1.0845,
    category: "Forex",
  },
  {
    symbol: "GBP/USD",
    name: "British Pound / USD",
    unit: "GBP",
    badge: "£",
    badgeColor: "#A78BFA",
    assetType: "fx",
    decimals: 4,
    fallbackPrice: 1.268,
    category: "Forex",
  },
  {
    symbol: "USD/JPY",
    name: "US Dollar / Yen",
    unit: "JPY",
    badge: "¥",
    badgeColor: "#FBBF24",
    assetType: "fx",
    decimals: 2,
    fallbackPrice: 153.4,
    category: "Forex",
  },
  {
    symbol: "SOL/USD",
    name: "Solana / USD",
    unit: "SOL",
    badge: "◎",
    badgeColor: "#2DD4BF",
    assetType: "crypto",
    decimals: 2,
    fallbackPrice: 188.5,
    category: "Crypto",
  },
  {
    symbol: "XAG/USD",
    name: "Silver Spot / USD",
    unit: "XAG",
    badge: "Ag",
    badgeColor: "#CBD5E1",
    assetType: "metal",
    decimals: 2,
    fallbackPrice: 30.85,
    category: "Commodity",
  },
];

export const DEFAULT_WATCHED_SYMBOLS: SupportedSymbol[] = [
  "XAU/USD",
  "BTC/USD",
  "ETH/USD",
];

export function getPairMetadata(symbol: SupportedSymbol): PairMetadata {
  return PAIR_CATALOG.find((p) => p.symbol === symbol) || PAIR_CATALOG[0];
}

export interface PairFeedState {
  symbol: SupportedSymbol;
  livePrice: number;
  candles: TwelveDataCandle[];
  signal: XAUUSDSignal | null;
}

export interface EngineStatus {
  wsConnected: boolean;
  watchedSymbols: SupportedSymbol[];
  pairs: Record<SupportedSymbol, PairFeedState>;
  livePrice: number;
  lastSignal: XAUUSDSignal | null;
  candles: TwelveDataCandle[];
  btcPrice: number;
  btcSignal: XAUUSDSignal | null;
  btcCandles: TwelveDataCandle[];
  ethPrice: number;
  ethSignal: XAUUSDSignal | null;
  ethCandles: TwelveDataCandle[];
  interval: string;
  error: string | null;
  isLoading: boolean;
  rateLimited: boolean;
  wsPermissionsDenied?: boolean;
}

type StatusCallback = (status: EngineStatus) => void;

const WATCHED_STORAGE_KEY = "vault_watched_pairs_v1";

function loadInitialWatchedSymbols(): SupportedSymbol[] {
  try {
    const raw = localStorage.getItem(WATCHED_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((s): s is SupportedSymbol =>
          PAIR_CATALOG.some((p) => p.symbol === s)
        );
        if (valid.length > 0) return valid;
      }
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_WATCHED_SYMBOLS];
}

class TwelveDataSignalEngine {
  private interval = "1min";
  private wsUrl = "wss://ws.twelvedata.com/v1/quotes/price?apikey=695d421c2d994867a121cfedfb554be8";
  private restUrl = "/api/twelvedata";

  private ws: WebSocket | null = null;
  private reconnectTimeout: number | null = null;
  private stableConnectionTimeout: number | null = null;
  private signalInterval: number | null = null;
  private simulationInterval: number | null = null;

  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private currentReconnectInterval = 5000;
  private wsPermissionsDenied = false;

  private wsConnected = false;
  private watchedSymbols: SupportedSymbol[] = loadInitialWatchedSymbols();
  private pairStates: Map<SupportedSymbol, PairFeedState> = new Map();

  private error: string | null = null;
  private isLoading = false;
  private rateLimited = false;

  private listeners: Map<string, StatusCallback> = new Map();

  constructor() {
    PAIR_CATALOG.forEach((p) => {
      this.pairStates.set(p.symbol, {
        symbol: p.symbol,
        livePrice: 0,
        candles: [],
        signal: null,
      });
    });
    console.log("[SignalEngine] Initialized Multi-Pair Signal Engine");
  }

  public subscribe(id: string, callback: StatusCallback) {
    this.listeners.set(id, callback);
    callback(this.getStatus());
  }

  public unsubscribe(id: string) {
    this.listeners.delete(id);
  }

  private notify() {
    const status = this.getStatus();
    this.listeners.forEach((callback) => callback(status));
  }

  public getWatchedSymbols(): SupportedSymbol[] {
    return [...this.watchedSymbols];
  }

  public async setWatchedSymbols(next: SupportedSymbol[]) {
    const unique = Array.from(
      new Set(next.filter((s) => PAIR_CATALOG.some((p) => p.symbol === s)))
    );
    const prevSet = new Set(this.watchedSymbols);
    const newlyAdded = unique.filter((s) => !prevSet.has(s));

    this.watchedSymbols = unique;
    try {
      localStorage.setItem(WATCHED_STORAGE_KEY, JSON.stringify(unique));
    } catch {
      // ignore storage errors
    }

    // Clear signals for unwatched symbols so re-enabling waits for a fresh signal popup
    PAIR_CATALOG.forEach((p) => {
      if (!unique.includes(p.symbol)) {
        const st = this.pairStates.get(p.symbol);
        if (st) {
          st.signal = null;
        }
      }
    });

    this.notify();

    if (newlyAdded.length > 0) {
      if (this.ws && this.wsConnected) {
        try {
          this.ws.send(
            JSON.stringify({
              action: "subscribe",
              params: { symbols: unique.join(",") },
            })
          );
        } catch {
          // ignore ws send errors
        }
      }
      await this.fetchCandlesForSymbols(newlyAdded);
      this.calculateSignalsForSymbols(newlyAdded, true);
    }
  }

  public async toggleWatchedSymbol(symbol: SupportedSymbol) {
    if (this.watchedSymbols.includes(symbol)) {
      await this.setWatchedSymbols(this.watchedSymbols.filter((s) => s !== symbol));
    } else {
      await this.setWatchedSymbols([...this.watchedSymbols, symbol]);
    }
  }

  public getStatus(): EngineStatus {
    const pairsObj = {} as Record<SupportedSymbol, PairFeedState>;
    PAIR_CATALOG.forEach((p) => {
      const st = this.pairStates.get(p.symbol)!;
      pairsObj[p.symbol] = { ...st };
    });

    const xau = pairsObj["XAU/USD"];
    const btc = pairsObj["BTC/USD"];
    const eth = pairsObj["ETH/USD"];

    return {
      wsConnected: this.wsConnected,
      watchedSymbols: [...this.watchedSymbols],
      pairs: pairsObj,
      livePrice: xau.livePrice,
      lastSignal: xau.signal,
      candles: xau.candles,
      btcPrice: btc.livePrice,
      btcSignal: btc.signal,
      btcCandles: btc.candles,
      ethPrice: eth.livePrice,
      ethSignal: eth.signal,
      ethCandles: eth.candles,
      interval: this.interval,
      error: this.error,
      isLoading: this.isLoading,
      rateLimited: this.rateLimited,
      wsPermissionsDenied: this.wsPermissionsDenied,
    };
  }

  public async setIntervalTimeframe(nextInterval: string) {
    if (this.interval === nextInterval) return;
    this.interval = nextInterval;
    this.notify();
    await this.fetchCandles();
    this.calculateSignalFromCached(true);
  }

  public connectWS() {
    if (this.wsPermissionsDenied) {
      return;
    }

    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    }

    this.ws = new WebSocket(this.wsUrl);

    this.ws.onopen = () => {
      this.wsConnected = true;
      this.error = null;
      this.notify();

      const symbolsToSub = this.watchedSymbols.length > 0 ? this.watchedSymbols : DEFAULT_WATCHED_SYMBOLS;
      try {
        this.ws?.send(
          JSON.stringify({
            action: "subscribe",
            params: { symbols: symbolsToSub.join(",") },
          })
        );
      } catch {}

      if (this.stableConnectionTimeout) {
        clearTimeout(this.stableConnectionTimeout);
      }
      this.stableConnectionTimeout = window.setTimeout(() => {
        this.reconnectAttempts = 0;
        this.currentReconnectInterval = 5000;
      }, 10000);
    };

    this.ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.event === "heartbeat") return;

        if (data.event === "status" && data.status === "error") {
          const code = data.code;
          const message = data.message || "Access error";
          if (
            code === 400 ||
            code === 401 ||
            code === 403 ||
            message.toLowerCase().includes("permission") ||
            message.toLowerCase().includes("upgrade")
          ) {
            this.wsPermissionsDenied = true;
            this.error = "WS Restricted (Plan Restricted)";
            this.stopWebSocketOnly();
            this.notify();
            return;
          }
        }

        const incomingPrice = data.price !== undefined ? parseFloat(data.price) : NaN;
        if (!isNaN(incomingPrice) && incomingPrice > 0) {
          const upperSym = typeof data.symbol === "string" ? data.symbol.toUpperCase() : "";
          const matchedMeta =
            PAIR_CATALOG.find((p) => p.symbol.toUpperCase() === upperSym) ||
            PAIR_CATALOG.find((p) => upperSym.includes(p.unit));

          if (matchedMeta) {
            const st = this.pairStates.get(matchedMeta.symbol)!;
            if (incomingPrice !== st.livePrice) {
              st.livePrice = incomingPrice;
              this.checkActiveSignalTargetHits();
              this.notify();
            }
          }
        }
      } catch {}
    };

    this.ws.onclose = () => {
      this.wsConnected = false;
      if (this.stableConnectionTimeout) {
        clearTimeout(this.stableConnectionTimeout);
        this.stableConnectionTimeout = null;
      }
      this.notify();

      if (this.wsPermissionsDenied) return;

      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        this.reconnectAttempts++;
        if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = window.setTimeout(() => {
          this.connectWS();
        }, this.currentReconnectInterval);
        this.currentReconnectInterval = Math.min(this.currentReconnectInterval * 2, 60000);
      } else {
        this.error = "WS Feed Offline (Simulated Tick Active)";
        this.notify();
      }
    };

    this.ws.onerror = () => {
      this.error = "WebSocket gateway connection error.";
      if (this.stableConnectionTimeout) {
        clearTimeout(this.stableConnectionTimeout);
        this.stableConnectionTimeout = null;
      }
      this.notify();
    };
  }

  private stopWebSocketOnly() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.stableConnectionTimeout) {
      clearTimeout(this.stableConnectionTimeout);
      this.stableConnectionTimeout = null;
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.wsConnected = false;
  }

  private async fetchSymbolCandles(targetSymbol: string): Promise<TwelveDataCandle[] | null> {
    const url = `${this.restUrl}?symbol=${encodeURIComponent(targetSymbol)}&interval=${encodeURIComponent(this.interval)}&outputsize=30`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    if (data.status === "error") {
      if (data.code === 429) {
        this.rateLimited = true;
        this.error = "REST API limit reached (429 rate limit sleep mode activated).";
      } else {
        this.error = data.message || "Twelve Data API error.";
      }
      return null;
    }

    if (data.values && Array.isArray(data.values) && data.values.length >= 2) {
      return data.values;
    }
    return null;
  }

  private async fetchCandlesForSymbols(symbols: SupportedSymbol[]): Promise<boolean> {
    if (symbols.length === 0) return true;
    const results = await Promise.allSettled(
      symbols.map(async (sym) => ({
        sym,
        candles: await this.fetchSymbolCandles(sym),
      }))
    );

    let anySuccess = false;
    for (const res of results) {
      if (res.status === "fulfilled" && res.value.candles) {
        anySuccess = true;
        const { sym, candles } = res.value;
        const st = this.pairStates.get(sym)!;
        st.candles = candles;
        const freshClose = parseFloat(candles[0].close);
        if (!isNaN(freshClose) && (!this.wsConnected || st.livePrice <= 0)) {
          st.livePrice = freshClose;
        }
      } else if (res.status === "fulfilled") {
        const meta = getPairMetadata(res.value.sym);
        const st = this.pairStates.get(meta.symbol)!;
        if (st.candles.length < 2) {
          st.candles = this.buildFallbackCandles(meta);
          if (st.livePrice <= 0) {
            st.livePrice = parseFloat(st.candles[0].close);
          }
        }
      }
    }

    if (anySuccess) {
      this.rateLimited = false;
      this.error = null;
      this.checkActiveSignalTargetHits();
    }
    return anySuccess;
  }

  public async fetchCandles(): Promise<boolean> {
    if (this.isLoading) {
      return false;
    }
    this.isLoading = true;
    this.notify();

    try {
      const targetSymbols =
        this.watchedSymbols.length > 0 ? this.watchedSymbols : DEFAULT_WATCHED_SYMBOLS;
      const anyOk = await this.fetchCandlesForSymbols(targetSymbols);
      this.isLoading = false;
      this.notify();
      return anyOk;
    } catch (e: any) {
      this.error = e?.message || "Failed to query historical interval data.";
      this.isLoading = false;
      this.notify();
      return false;
    }
  }

  private computeIndicatorsForCandles(
    candlesList: TwelveDataCandle[],
    fallbackSupport: number,
    fallbackResistance: number,
    decimals: number
  ) {
    if (candlesList.length < 5) {
      return { rsi: 50, support: fallbackSupport, resistance: fallbackResistance };
    }

    const candles = [...candlesList].reverse();
    const closes = candles.map((c) => parseFloat(c.close));
    const highs = candles.map((c) => parseFloat(c.high));
    const lows = candles.map((c) => parseFloat(c.low));

    const windowSize = Math.min(20, candles.length);
    const support = parseFloat(Math.min(...lows.slice(-windowSize)).toFixed(decimals));
    const resistance = parseFloat(Math.max(...highs.slice(-windowSize)).toFixed(decimals));

    let rsi = 50;
    const lookback = closes.length >= 15 ? 14 : closes.length - 1;
    let gains = 0;
    let losses = 0;
    for (let i = closes.length - lookback; i < closes.length; i++) {
      const change = closes[i] - closes[i - 1];
      if (change > 0) gains += change;
      else losses -= change;
    }

    const avgGain = gains / Math.max(1, lookback);
    const avgLoss = losses / Math.max(1, lookback);
    if (avgLoss === 0) {
      rsi = 100;
    } else {
      const rs = avgGain / avgLoss;
      rsi = parseFloat((100 - 100 / (1 + rs)).toFixed(1));
    }

    if (isNaN(rsi)) rsi = 50;
    return { rsi, support, resistance };
  }

  public calculateIndicators() {
    const xau = this.pairStates.get("XAU/USD")!;
    return this.computeIndicatorsForCandles(xau.candles, 2380, 2410, 2);
  }

  private evaluateTargetHits(sig: XAUUSDSignal | null, pv: number): boolean {
    if (!sig || sig.isCompleted || sig.isStoppedOut || sig.signal === "NEUTRAL" || pv <= 0) {
      return false;
    }

    let updated = false;
    if (sig.signal === "BUY") {
      if (!sig.tp1Hit && pv >= sig.tp1) {
        sig.tp1Hit = true;
        sig.statusMessage = "🎯 TP1 TARGET HIT";
        updated = true;
      }
      if (!sig.tp2Hit && pv >= sig.tp2) {
        sig.tp2Hit = true;
        sig.statusMessage = "🚀 TP2 TARGET HIT";
        updated = true;
      }
      if (!sig.tp3Hit && pv >= sig.tp3) {
        sig.tp3Hit = true;
        sig.isCompleted = true;
        sig.statusMessage = "🎉 ALL TARGETS SECURED";
        updated = true;
      }
      if (pv <= sig.stopLoss) {
        sig.isStoppedOut = true;
        sig.statusMessage = "❌ SL1 BREACHED (STOPPED)";
        updated = true;
      }
    } else if (sig.signal === "SELL") {
      if (!sig.tp1Hit && pv <= sig.tp1) {
        sig.tp1Hit = true;
        sig.statusMessage = "🎯 TP1 TARGET HIT";
        updated = true;
      }
      if (!sig.tp2Hit && pv <= sig.tp2) {
        sig.tp2Hit = true;
        sig.statusMessage = "🚀 TP2 TARGET HIT";
        updated = true;
      }
      if (!sig.tp3Hit && pv <= sig.tp3) {
        sig.tp3Hit = true;
        sig.isCompleted = true;
        sig.statusMessage = "🎉 ALL TARGETS SECURED";
        updated = true;
      }
      if (pv >= sig.stopLoss) {
        sig.isStoppedOut = true;
        sig.statusMessage = "❌ SL1 BREACHED (STOPPED)";
        updated = true;
      }
    }

    return updated;
  }

  public checkActiveSignalTargetHits() {
    let anyUpdated = false;
    this.watchedSymbols.forEach((sym) => {
      const st = this.pairStates.get(sym);
      if (st && this.evaluateTargetHits(st.signal, st.livePrice)) {
        anyUpdated = true;
      }
    });
    if (anyUpdated) {
      this.notify();
    }
  }

  private buildSignalForAsset(
    meta: PairMetadata,
    candles: TwelveDataCandle[],
    currentPrice: number,
    prevSignal: XAUUSDSignal | null,
    forceNew: boolean
  ): XAUUSDSignal | null {
    if (candles.length < 2) {
      return prevSignal;
    }

    if (
      !forceNew &&
      prevSignal &&
      !prevSignal.isCompleted &&
      !prevSignal.isStoppedOut &&
      prevSignal.signal !== "NEUTRAL"
    ) {
      return prevSignal;
    }

    const dec = meta.decimals;
    const fallbackSupport = parseFloat((meta.fallbackPrice * 0.992).toFixed(dec));
    const fallbackResistance = parseFloat((meta.fallbackPrice * 1.008).toFixed(dec));

    const { rsi, support, resistance } = this.computeIndicatorsForCandles(
      candles,
      fallbackSupport,
      fallbackResistance,
      dec
    );

    const latestCandle = candles[0];
    const latestClose = parseFloat(latestCandle.close);
    const prevClose = parseFloat(candles[1].close);
    if (isNaN(latestClose)) return prevSignal;

    const entryPrice = currentPrice > 0 ? currentPrice : latestClose;
    const nearSupportThreshold = (resistance - support) * 0.25;
    const nearSupport = Math.abs(entryPrice - support) < nearSupportThreshold;
    const nearResistance = Math.abs(entryPrice - resistance) < nearSupportThreshold;

    let direction: "BUY" | "SELL" | "NEUTRAL" = "NEUTRAL";
    if (rsi < 40 || (nearSupport && latestClose > prevClose)) {
      direction = "BUY";
    } else if (rsi > 60 || (nearResistance && latestClose < prevClose)) {
      direction = "SELL";
    } else {
      direction = latestClose >= prevClose ? "BUY" : "SELL";
    }

    // Preserve exact $2.50/$5.00/$7.50 targets for XAU/USD; scale cleanly for other symbols
    const isXau = meta.symbol === "XAU/USD";
    const tp1Offset = isXau
      ? 2.5
      : parseFloat((entryPrice * (meta.category === "Forex" ? 0.0012 : 0.002)).toFixed(dec));
    const tp2Offset = isXau ? 5.0 : parseFloat((tp1Offset * 2).toFixed(dec));
    const tp3Offset = isXau ? 7.5 : parseFloat((tp1Offset * 3).toFixed(dec));
    const slMinDist = isXau
      ? 2.0
      : parseFloat((entryPrice * (meta.category === "Forex" ? 0.001 : 0.0016)).toFixed(dec));
    const slPad = isXau
      ? 0.4
      : parseFloat((entryPrice * 0.0004).toFixed(dec));

    let stopLoss = 0;
    let tp1 = 0;
    let tp2 = 0;
    let tp3 = 0;

    if (direction === "BUY") {
      stopLoss = parseFloat(Math.min(entryPrice - slMinDist, support - slPad).toFixed(dec));
      tp1 = parseFloat((entryPrice + tp1Offset).toFixed(dec));
      tp2 = parseFloat((entryPrice + tp2Offset).toFixed(dec));
      tp3 = parseFloat(Math.max(entryPrice + tp3Offset, resistance).toFixed(dec));
    } else {
      stopLoss = parseFloat(Math.max(entryPrice + slMinDist, resistance + slPad).toFixed(dec));
      tp1 = parseFloat((entryPrice - tp1Offset).toFixed(dec));
      tp2 = parseFloat((entryPrice - tp2Offset).toFixed(dec));
      tp3 = parseFloat(Math.min(entryPrice - tp3Offset, support).toFixed(dec));
    }

    const nowMs = Date.now();
    const dateStr = new Date(nowMs).toLocaleTimeString("en-US", { hour12: false });

    return {
      signal: direction,
      entryPrice: parseFloat(entryPrice.toFixed(dec)),
      stopLoss,
      tp1,
      tp2,
      tp3,
      timestamp: dateStr,
      sentAt: nowMs,
      basisCandleTime: latestCandle.datetime,
      latestClose: parseFloat(latestClose.toFixed(dec)),
      prevClose: parseFloat(prevClose.toFixed(dec)),
      tp1Hit: false,
      tp2Hit: false,
      tp3Hit: false,
      isCompleted: false,
      isStoppedOut: false,
      statusMessage: "ACTIVE POSITION ACCELERATING",
      supportLine: support,
      resistanceLine: resistance,
      rsiValue: rsi,
    };
  }

  private calculateSignalsForSymbols(symbols: SupportedSymbol[], forceNew: boolean) {
    symbols.forEach((sym) => {
      const meta = getPairMetadata(sym);
      const st = this.pairStates.get(sym)!;
      st.signal = this.buildSignalForAsset(meta, st.candles, st.livePrice, st.signal, forceNew);
    });
    this.checkActiveSignalTargetHits();
    this.notify();
  }

  public calculateSignalFromCached(forceNew: boolean = false) {
    this.calculateSignalsForSymbols(this.watchedSymbols, forceNew);
  }

  private stepSimulatedPrice(
    candles: TwelveDataCandle[],
    currentPrice: number,
    meta: PairMetadata
  ): number {
    if (candles.length === 0) return currentPrice;
    const latestClose = parseFloat(candles[0].close);
    if (isNaN(latestClose)) return currentPrice;
    const seed = currentPrice <= 0 ? latestClose : currentPrice;
    const walkScale =
      meta.symbol === "BTC/USD"
        ? 18.0
        : meta.symbol === "ETH/USD"
        ? 0.75
        : meta.symbol === "SOL/USD"
        ? 0.12
        : meta.decimals === 4
        ? 0.00018
        : meta.symbol === "USD/JPY"
        ? 0.025
        : 0.12;
    const walk = (Math.random() - 0.5) * walkScale;
    const maxDeviation = latestClose * 0.0015;
    return parseFloat(
      Math.max(latestClose - maxDeviation, Math.min(latestClose + maxDeviation, seed + walk)).toFixed(
        meta.decimals
      )
    );
  }

  private startSimulationTicks() {
    if (this.simulationInterval) {
      clearInterval(this.simulationInterval);
    }

    this.simulationInterval = window.setInterval(() => {
      if (!this.wsConnected) {
        let changed = false;
        this.watchedSymbols.forEach((sym) => {
          const meta = getPairMetadata(sym);
          const st = this.pairStates.get(sym)!;
          const next = this.stepSimulatedPrice(st.candles, st.livePrice, meta);
          if (next !== st.livePrice && next > 0) {
            st.livePrice = next;
            changed = true;
          }
        });
        if (changed) {
          this.checkActiveSignalTargetHits();
          this.notify();
        }
      }
    }, 2500);
  }

  public startEngine() {
    this.stopEngine();
    this.startSimulationTicks();
    this.connectWS();

    this.fetchCandles().then(() => {
      this.watchedSymbols.forEach((sym) => {
        const meta = getPairMetadata(sym);
        const st = this.pairStates.get(sym)!;
        if (st.candles.length < 2) {
          st.candles = this.buildFallbackCandles(meta);
          if (st.livePrice <= 0) {
            st.livePrice = parseFloat(st.candles[0].close);
          }
        }
      });
      this.calculateSignalFromCached();
    });

    let ticks = 0;
    this.signalInterval = window.setInterval(async () => {
      ticks++;
      if (ticks % 12 === 0) {
        await this.fetchCandles();
      }
      this.calculateSignalFromCached();
    }, 5000);
  }

  public stopEngine() {
    if (this.signalInterval) {
      clearInterval(this.signalInterval);
      this.signalInterval = null;
    }
    if (this.simulationInterval) {
      clearInterval(this.simulationInterval);
      this.simulationInterval = null;
    }
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.stopWebSocketOnly();
  }

  private buildFallbackCandles(meta: PairMetadata): TwelveDataCandle[] {
    const base = meta.fallbackPrice;
    const stepRange = meta.decimals === 4 ? 0.0005 : meta.symbol === "BTC/USD" ? 95 : meta.symbol === "ETH/USD" ? 3.5 : 1.5;
    const values: TwelveDataCandle[] = [];
    const now = Date.now();
    for (let i = 0; i < 30; i++) {
      const timeOffset = new Date(now - i * 60000);
      const yyyy = timeOffset.getFullYear();
      const mm = String(timeOffset.getMonth() + 1).padStart(2, "0");
      const dd = String(timeOffset.getDate()).padStart(2, "0");
      const hh = String(timeOffset.getHours()).padStart(2, "0");
      const min = String(timeOffset.getMinutes()).padStart(2, "0");
      const ss = String(timeOffset.getSeconds()).padStart(2, "0");
      const datetime = `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;

      const multiplier = 1 + Math.sin(i * 0.45) * 0.0006 + Math.cos(i * 0.3) * 0.0004;
      const open = base * multiplier;
      const close = base * (multiplier + Math.sin(i * 0.9) * 0.0005);
      const high = Math.max(open, close) + (Math.random() * stepRange + stepRange * 0.2);
      const low = Math.min(open, close) - (Math.random() * stepRange + stepRange * 0.2);
      values.push({
        datetime,
        open: open.toFixed(meta.decimals),
        high: high.toFixed(meta.decimals),
        low: low.toFixed(meta.decimals),
        close: close.toFixed(meta.decimals),
        volume: "100",
      });
    }
    return values;
  }
}

export const signalEngine = new TwelveDataSignalEngine();
