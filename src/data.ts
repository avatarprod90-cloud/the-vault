import { Asset, Candle, MarketCategory } from "./types";
import { getFormattedJHBSimpleTime } from "./utils/timezone";

export const INITIAL_ASSETS: Asset[] = [
  // Forex
  { symbol: "EURUSD", name: "Euro / US Dollar", category: "Forex", price: 1.0854, changePercent: -0.12, baseVolatility: 0.0015 },
  { symbol: "GBPUSD", name: "British Pound / US Dollar", category: "Forex", price: 1.2642, changePercent: 0.35, baseVolatility: 0.0020 },
  { symbol: "USDJPY", name: "US Dollar / Japanese Yen", category: "Forex", price: 156.45, changePercent: -0.42, baseVolatility: 0.1800 },
  { symbol: "AUDUSD", name: "Australian Dollar / US Dollar", category: "Forex", price: 0.6618, changePercent: 0.08, baseVolatility: 0.0025 },
  { symbol: "USDCAD", name: "US Dollar / Canadian Dollar", category: "Forex", price: 1.3685, changePercent: -0.05, baseVolatility: 0.0018 },
  { symbol: "USDCHF", name: "US Dollar / Swiss Franc", category: "Forex", price: 0.9082, changePercent: -0.18, baseVolatility: 0.0017 },
  { symbol: "NZDUSD", name: "New Zealand Dollar / USD", category: "Forex", price: 0.6124, changePercent: 0.22, baseVolatility: 0.0022 },
  { symbol: "GBPJPY", name: "British Pound / Japanese Yen", category: "Forex", price: 197.75, changePercent: -0.15, baseVolatility: 0.2100 },
  { symbol: "EURJPY", name: "Euro / Japanese Yen", category: "Forex", price: 169.82, changePercent: -0.28, baseVolatility: 0.1500 },

  // Crypto
  { symbol: "BTCUSD", name: "Bitcoin / USD", category: "Crypto", price: 68420.50, changePercent: 3.42, baseVolatility: 850 },
  { symbol: "ETHUSD", name: "Ethereum / USD", category: "Crypto", price: 3482.10, changePercent: 2.15, baseVolatility: 55 },
  { symbol: "BNBUSD", name: "BNB / USD", category: "Crypto", price: 592.30, changePercent: -1.05, baseVolatility: 8.5 },
  { symbol: "SOLUSD", name: "Solana / USD", category: "Crypto", price: 168.45, changePercent: 6.82, baseVolatility: 4.2 },
  { symbol: "XRPUSD", name: "Ripple / USD", category: "Crypto", price: 0.5284, changePercent: 0.95, baseVolatility: 0.0090 },
  { symbol: "ADAUSD", name: "Cardano / USD", category: "Crypto", price: 0.4682, changePercent: -1.45, baseVolatility: 0.0085 },
  { symbol: "DOTUSD", name: "Polkadot / USD", category: "Crypto", price: 6.88, changePercent: 1.42, baseVolatility: 0.15 },
  { symbol: "MATICUSD", name: "Polygon / USD", category: "Crypto", price: 0.6845, changePercent: -2.12, baseVolatility: 0.015 },

  // Stocks
  { symbol: "AAPL", name: "Apple Inc.", category: "Stocks", price: 189.95, changePercent: 0.24, baseVolatility: 2.1 },
  { symbol: "TSLA", name: "Tesla, Inc.", category: "Stocks", price: 178.60, changePercent: -2.31, baseVolatility: 3.8 },
  { symbol: "NVDA", name: "NVIDIA Corporation", category: "Stocks", price: 915.60, changePercent: 4.85, baseVolatility: 15.5 },
  { symbol: "AMZN", name: "Amazon.com, Inc.", category: "Stocks", price: 181.25, changePercent: 0.85, baseVolatility: 2.4 },
  { symbol: "GOOGL", name: "Alphabet Inc.", category: "Stocks", price: 175.80, changePercent: 1.12, baseVolatility: 1.8 },
  { symbol: "META", name: "Meta Platforms, Inc.", category: "Stocks", price: 472.40, changePercent: -0.42, baseVolatility: 6.5 },
  { symbol: "MSFT", name: "Microsoft Corporation", category: "Stocks", price: 421.90, changePercent: 0.58, baseVolatility: 3.4 },

  // Futures
  { symbol: "US30", name: "Dow Jones 30 Index", category: "Futures", price: 39120.00, changePercent: 0.45, baseVolatility: 110 },
  { symbol: "NAS100", name: "Nasdaq 100 Index", category: "Futures", price: 18842.50, changePercent: 0.68, baseVolatility: 95 },
  { symbol: "SPX500", name: "S&P 500 Index", category: "Futures", price: 5312.75, changePercent: 0.42, baseVolatility: 18 },
  { symbol: "UK100", name: "FTSE 100 Index", category: "Futures", price: 8260.40, changePercent: -0.15, baseVolatility: 22 },
  { symbol: "GER40", name: "DAX 40 Index", category: "Futures", price: 18640.20, changePercent: 0.28, baseVolatility: 45 },
  { symbol: "XAUUSD", name: "Gold Spot / USD", category: "Futures", price: 2342.10, changePercent: 0.85, baseVolatility: 12.5 },
  { symbol: "XAGUSD", name: "Silver Spot / USD", category: "Futures", price: 30.12, changePercent: 1.95, baseVolatility: 0.15 },
  { symbol: "PLATINUM", name: "Platinum Spot / USD", category: "Futures", price: 980.45, changePercent: -0.55, baseVolatility: 3.8 },
  { symbol: "USOIL", name: "WTI Crude Oil Futures", category: "Futures", price: 78.45, changePercent: -1.24, baseVolatility: 0.65 },
  { symbol: "UKOIL", name: "Brent Crude Oil Futures", category: "Futures", price: 82.15, changePercent: -1.05, baseVolatility: 0.70 }
];

// Generates high-fidelity simulated chart candlesticks based on seed, category & price
export function generateCandles(
  symbol: string,
  timeframe: string,
  basePrice: number,
  volatility: number,
  count: number = 40
): Candle[] {
  // Use a hash of the symbol as a deterministic seed
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) {
    seed += symbol.charCodeAt(i);
  }

  // Adjust generator scale to symbol size
  const rawVolatility = volatility * (timeframe === "5m" ? 0.4 : timeframe === "15m" ? 0.7 : timeframe === "30m" ? 1.0 : 1.5);
  
  const candles: Candle[] = [];
  let currentClose = basePrice - (rawVolatility * count * 0.3); // offsets slightly to give dynamic trend upwards or downwards

  // Simulating time stamps
  const now = new Date();
  const stepMinutes = timeframe === "5m" ? 5 : timeframe === "15m" ? 15 : timeframe === "30m" ? 30 : 60;

  const decimalFormat = basePrice >= 200 || symbol.includes("JPY") ? 2 : 5;

  for (let i = count; i >= 0; i--) {
    const candleTime = new Date(now.getTime() - i * stepMinutes * 60 * 1000);
    const dateStr = getFormattedJHBSimpleTime(candleTime);

    // Deterministic pseudo-random steps
    const stepSeed = Math.sin(seed + i) * 10000;
    const randomFraction = stepSeed - Math.floor(stepSeed); // 0 to 1
    
    // Generate OHLC components safely
    const change = (randomFraction - 0.48) * rawVolatility; // small positive drift
    const open = currentClose;
    let close = open + change;

    // Boundary guards to prevent negative prices
    if (close <= 0) {
      close = open + Math.abs(change);
    }

    const high = Math.max(open, close) + (randomFraction * 0.4) * rawVolatility;
    const low = Math.min(open, close) - ((1.0 - randomFraction) * 0.4) * rawVolatility;
    const volume = Math.floor(1000 + randomFraction * 9000);

    candles.push({
      time: dateStr,
      open: parseFloat(open.toFixed(decimalFormat)),
      high: parseFloat(high.toFixed(decimalFormat)),
      low: parseFloat(low.toFixed(decimalFormat)),
      close: parseFloat(close.toFixed(decimalFormat)),
      volume
    });

    currentClose = close;
  }

  return candles;
}
