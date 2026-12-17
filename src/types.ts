export type MarketCategory = 'Forex' | 'Crypto' | 'Stocks' | 'Futures';

export interface Asset {
  symbol: string;
  name: string;
  category: MarketCategory;
  price: number;
  changePercent: number;
  baseVolatility: number;
}

export interface Candle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TradingSignal {
  symbol: string;
  timestamp: string;
  bias: 'Bullish' | 'Bearish' | 'Neutral';
  entryPrice: number;
  tp1: number;
  tp2: number;
  tp3: number;
  stopLoss: number;
  confidence: number; // 0-100
  riskRewardRatio: string;
  analysis: string;
  indicators: {
    rsi: number;
    macd: string;
    ema: string;
  };
  predictionPath: number[]; // relative price multipliers for future path
}

export interface JournalTrade {
  id: string;
  symbol: string;
  category: MarketCategory;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  exitPrice: number;
  size: number;
  date: string;
  pnlPercent: number;
  notes: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  sources?: GroundingSource[];
}
