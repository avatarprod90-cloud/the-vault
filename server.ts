import crypto from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import Anthropic from "@anthropic-ai/sdk";
import dotenv from "dotenv";
import {
  BrokerAccountInfo,
  BrokerProvider,
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteBrokerSession,
  getBrokerSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveBrokerSession,
  serializeSessionForClient,
} from "./server/oauthHelpers.ts";
import {
  authorizeDerivToken,
  executeCTraderTrade,
  executeDerivTrade,
  fetchCTraderAccounts,
  getCTraderCredentials,
  getDerivOAuthAppId,
  parseDerivOAuthAccounts,
} from "./server/brokerService.ts";

dotenv.config();

const app = express();
const PORT = 3000;

// CRITICAL: Nginx terminates TLS and forwards X-Forwarded-Proto: https.
app.set("trust proxy", 1);
app.use(express.json());
app.use(cookieParser());

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/",
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/auth",
};

// Utility to validate if API keys are real keys rather than default placeholder values
const isRealApiKey = (key: string | undefined): boolean => {
  if (!key) return false;
  const k = key.trim();
  if (k === "" || k.startsWith("MY_") || k.includes("placeholder") || k.includes("<") || k.includes(">") || k.length < 10) {
    return false;
  }
  return true;
};

// Utility to determine if a caught error stems from a rate limit, quota exhaustion or RESOURCE_EXHAUSTED status (HTTP 429)
const isQuotaError = (error: any): boolean => {
  if (!error) return false;
  const errMsg = (error.message || "").toLowerCase();
  const errText = (error.text || "").toLowerCase();
  const errJson = JSON.stringify(error).toLowerCase();
  return (
    errMsg.includes("429") ||
    errMsg.includes("quota") ||
    errMsg.includes("rate-limits") ||
    errMsg.includes("resource_exhausted") ||
    errText.includes("429") ||
    errJson.includes("429") ||
    errJson.includes("quota") ||
    errJson.includes("resource_exhausted")
  );
};

// Initialize Anthropic Claude Client safely
let anthropic: Anthropic | null = null;
const anthropicKey = process.env.ANTHROPIC_API_KEY;

if (isRealApiKey(anthropicKey)) {
  try {
    anthropic = new Anthropic({
      apiKey: anthropicKey,
    });
    console.log("Claude (Anthropic) SDK successfully initialized.");
  } catch (error) {
    console.error("Failed to initialize Anthropic client:", error);
  }
} else {
  console.log("ANTHROPIC_API_KEY is not defined, or is a placeholder. Bypassing Claude network initialization.");
}

// Initialize Gemini safely
let ai: GoogleGenAI | null = null;
const apiKey = process.env.GEMINI_API_KEY;

if (isRealApiKey(apiKey)) {
  try {
    ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    console.log("Gemini client successfully initialized from server environment.");
  } catch (error) {
    console.error("Failed to initialize Gemini client:", error);
  }
} else {
  console.warn("GEMINI_API_KEY is not defined, or is a placeholder. Dynamic search features will use simulation fallbacks.");
}

// Memory Cache for Twelve Data time_series proxy queries. Limits requests to at most once per 45 seconds to avoid API 429 rate limit issues.
interface TwelveDataCacheItem {
  timestamp: number;
  data: any;
}
const twelvedataCache = new Map<string, TwelveDataCacheItem>();
const CACHE_TTL_MS = 45000; // 45 seconds

// Circuit Breaker for Twelve Data API Key suspensions (e.g., when 429 daily exhaustion is detected)
const apiKeySuspensions = new Map<string, number>();
const SUSPENSION_COOLDOWN_MS = 1000 * 60 * 30; // Cooldown of 30 minutes to protect logs & endpoints from spamming

// Generate high-grade simulated series fallback for initial cold starts or network outages
function generateSimulationResponse(symbol: string, interval: string, size: string, customAnchor?: number) {
  const upper = symbol.toUpperCase();
  const isBtc = upper.includes("BTC");
  const isEth = upper.includes("ETH");
  const isSol = upper.includes("SOL");
  const isEur = upper.includes("EUR/USD");
  const isGbp = upper.includes("GBP/USD");
  const isJpy = upper.includes("USD/JPY");
  const isXag = upper.includes("XAG");
  const isCrypto = isBtc || isEth || isSol;
  const is4Dec = isEur || isGbp;

  const basePrice =
    customAnchor && customAnchor > 0
      ? customAnchor
      : isBtc
      ? 96420.0
      : isEth
      ? 3340.0
      : isSol
      ? 188.5
      : isEur
      ? 1.0845
      : isGbp
      ? 1.2680
      : isJpy
      ? 153.40
      : isXag
      ? 30.85
      : 2392.5;
  const stepVolatility = is4Dec ? 0.0005 : isJpy ? 0.06 : isXag ? 0.04 : isCrypto ? basePrice * 0.0009 : 1.2;
  const dec = is4Dec ? 4 : 2;
  const count = Math.min(Math.max(parseInt(size) || 10, 2), 50);
  const values = [];
  const now = Date.now();

  for (let i = 0; i < count; i++) {
    const timeOffset = new Date(now - i * 60000);
    const yyyy = timeOffset.getFullYear();
    const mm = String(timeOffset.getMonth() + 1).padStart(2, "0");
    const dd = String(timeOffset.getDate()).padStart(2, "0");
    const hh = String(timeOffset.getHours()).padStart(2, "0");
    const min = String(timeOffset.getMinutes()).padStart(2, "0");
    const ss = String(timeOffset.getSeconds()).padStart(2, "0");
    const datetime = `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;

    const multiplier = 1 + Math.sin(i * 0.4) * 0.0005 + Math.cos(i * 0.25) * 0.0003;
    const open = basePrice * multiplier;
    const close = basePrice * (multiplier + Math.sin(i * 0.8) * 0.0006);
    const high = Math.max(open, close) + (Math.random() * stepVolatility + stepVolatility * 0.25);
    const low = Math.min(open, close) - (Math.random() * stepVolatility + stepVolatility * 0.25);

    values.push({
      datetime,
      open: open.toFixed(dec),
      high: high.toFixed(dec),
      low: low.toFixed(dec),
      close: close.toFixed(dec),
      volume: "100",
    });
  }

  return {
    meta: {
      symbol: symbol,
      interval: interval,
      currency: "USD",
      exchange_timezone: "UTC",
      exchange: isCrypto ? "CRYPTO" : "FOREX",
      type: isCrypto ? "Digital Currency" : "Physical",
    },
    values: values,
    status: "ok",
  };
}

async function fetchPublicSpotAnchor(symbol: string): Promise<number | undefined> {
  const upper = symbol.toUpperCase();
  const pair = upper.includes("BTC")
    ? "BTC-USD"
    : upper.includes("ETH")
    ? "ETH-USD"
    : upper.includes("SOL")
    ? "SOL-USD"
    : null;
  if (!pair) return undefined;
  try {
    const res = await fetch(`https://api.coinbase.com/v2/prices/${pair}/spot`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return undefined;
    const json = await res.json();
    const amt = parseFloat(json?.data?.amount);
    return !isNaN(amt) && amt > 0 ? amt : undefined;
  } catch {
    return undefined;
  }
}

// REST API for Twelve Data Time Series proxying to prevent browser CORS and Failed to Fetch errors
app.get("/api/twelvedata", async (req, res) => {
  const { symbol, interval, outputsize } = req.query;
  if (!symbol) {
    return res.status(400).json({ error: "Missing symbol param" });
  }

  const requestedSymbol = symbol as string;
  const requestedInterval = (interval as string) || "1min";
  const requestedSize = (outputsize as string) || "10";

  let apikey = (process.env.TWELVEDATA_API_KEY || "").trim();
  // Strip surrounding quotes if any
  if (apikey.startsWith('"') && apikey.endsWith('"')) {
    apikey = apikey.slice(1, -1).trim();
  }
  if (apikey.startsWith("'") && apikey.endsWith("'")) {
    apikey = apikey.slice(1, -1).trim();
  }
  // Serve cached simulation fallback anchored to public spot rates when no valid Twelve Data API key is configured
  if (!apikey || apikey.length !== 32 || apikey.toLowerCase() === "undefined" || apikey.toLowerCase() === "null" || apikey.toUpperCase().startsWith("MY_") || apikey.toLowerCase().includes("placeholder")) {
    const simCacheKey = `${requestedSymbol}_${requestedInterval}_${requestedSize}_sim`;
    const nowSim = Date.now();
    const cachedSim = twelvedataCache.get(simCacheKey);
    if (cachedSim && nowSim - cachedSim.timestamp < CACHE_TTL_MS) {
      return res.json(cachedSim.data);
    }
    const anchor = await fetchPublicSpotAnchor(requestedSymbol);
    const simulatedFallback = generateSimulationResponse(requestedSymbol, requestedInterval, requestedSize, anchor);
    twelvedataCache.set(simCacheKey, { timestamp: nowSim, data: simulatedFallback });
    return res.json(simulatedFallback);
  }

  const cacheKey = `${requestedSymbol}_${requestedInterval}_${requestedSize}_${apikey.slice(0, 6)}`;
  const now = Date.now();
  const cachedItem = twelvedataCache.get(cacheKey);

  // Check if API key is in active suspension (rate-limited / daily credit limit exhausted)
  const suspendedUntil = apiKeySuspensions.get(apikey);
  if (suspendedUntil && now < suspendedUntil) {
    if (cachedItem) {
      // Quietly return the cached item (extend timestamp slightly to avoid stampede)
      cachedItem.timestamp = now;
      return res.json(cachedItem.data);
    }
    const anchor = await fetchPublicSpotAnchor(requestedSymbol);
    const simulatedFallback = generateSimulationResponse(requestedSymbol, requestedInterval, requestedSize, anchor);
    twelvedataCache.set(cacheKey, { timestamp: now, data: simulatedFallback });
    return res.json(simulatedFallback);
  }

  // 1. Fresh Cache Hit Entry
  if (cachedItem && (now - cachedItem.timestamp < CACHE_TTL_MS)) {
    console.log(`[Proxy] Fresh Hit: Returning cached time_series data for: ${cacheKey}`);
    return res.json(cachedItem.data);
  }

  // 2. Refresh cache or cold start fetch
  try {
    const targetUrl = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(requestedSymbol)}&interval=${encodeURIComponent(requestedInterval)}&outputsize=${encodeURIComponent(requestedSize)}&apikey=${apikey}`;
    
    const response = await fetch(targetUrl);
    
    if (!response.ok) {
      if (response.status === 429) {
        apiKeySuspensions.set(apikey, now + SUSPENSION_COOLDOWN_MS);
        console.warn(`[Proxy] Twelve Data HTTP 429 status detected. Suspending remote fetches for key "${apikey.substring(0, 6)}..." for 30 minutes.`);
      }
      throw new Error(`TwelveData HTTP status ${response.status}`);
    }

    const data = await response.json();
    
    // Check if the Twelve Data API actually returned an error status block (e.g. rate limit 429)
    if (data && data.status === "error") {
      const isRateLimit = data.code === 429 || (data.message && (
        data.message.toLowerCase().includes("limit") || 
        data.message.toLowerCase().includes("credits") || 
        data.message.toLowerCase().includes("rate limit")
      ));
      if (isRateLimit) {
        apiKeySuspensions.set(apikey, now + SUSPENSION_COOLDOWN_MS);
        console.warn(`[Proxy] Twelve Data API rate/credit limit detected: ${data.message}. Suspending remote fetches for key "${apikey.substring(0, 6)}..." for 30 minutes.`);
      } else {
        console.warn(`[Proxy] Twelve Data remote API returned error block, code: ${data.code}, message: ${data.message}`);
      }
      throw new Error(data.message || "Twelve Data API internal error status");
    }

    if (!data.values || !Array.isArray(data.values) || data.values.length === 0) {
      throw new Error("Twelve Data returned empty or malformed dataset");
    }

    // Success: Cache and return
    twelvedataCache.set(cacheKey, {
      timestamp: now,
      data: data
    });
    console.log(`[Proxy] Success: Cache updated for: ${cacheKey}`);
    return res.json(data);

  } catch (error: any) {
    console.warn(`[Proxy] Warning: Remote fetch failed or rate limited: ${error.message || error}`);
    
    // Check if we have stale cache to fall back upon
    if (cachedItem) {
      console.log(`[Proxy] Outage/Limit Fallback: Serving protected stale cache data for key: ${cacheKey}`);
      // Extend cache lifetime to prevent hammering the endpoint on subsequent requests
      cachedItem.timestamp = now; 
      return res.json(cachedItem.data);
    }

    // If cold start (no cache exists yet), serve a structured simulated fallback array so client never crashes
    console.log(`[Proxy] Cold Start Protection: Serving generated high-fidelity simulation baseline for key: ${cacheKey}`);
    const anchor = await fetchPublicSpotAnchor(requestedSymbol);
    const simulatedFallback = generateSimulationResponse(requestedSymbol, requestedInterval, requestedSize, anchor);
    
    // Cache the simulated fallback for TTL duration to cushion current API limits
    twelvedataCache.set(cacheKey, {
      timestamp: now,
      data: simulatedFallback
    });
    
    return res.json(simulatedFallback);
  }
});

// REST API for generating structured AI Trading Signals
app.post("/api/signal", async (req, res) => {
  const { symbol, category, currentPrice } = req.body;
  if (!symbol || !currentPrice) {
    return res.status(400).json({ error: "Missing symbol or currentPrice" });
  }

  const cp = parseFloat(currentPrice);

  // Scenario 1: Gemini Client with active subscription
  if (ai) {
    try {
      const prompt = `You are "GEMINI 3.5 FLASH" - the elite quantitative trading system developer and market analyst for THE VAULT.
Using live Google Search grounding, look up the active real-time trading price and today's market performance for ${symbol} in the ${category} market.
Perform a strict, professional quantitative analysis. Write a structured JSON response. 
Ensure the 'entryPrice' is based on the actual live real-time price found (or extremely close to it, or fallback to ${cp} if not found).
All take profit (tp1, tp2, tp3) and stop loss values must be logically derived from this live entryPrice according to traditional risk management (Bullish = higher TP, lower SL; Bearish = lower TP, higher SL).
Keep your price numbers strictly matching the scale of the live asset price (e.g. 4 decimals for Forex like EUR/USD, 2 decimals for Crypto/Stocks, etc).

Output JSON structure containing:
1. bias: Either "Bullish", "Bearish", or "Neutral" based on real-time market sentiment and technical analysis.
2. entryPrice: Set to the actual real-time market price found via Google Search. If search didn't yield a numeric price, fallback exactly to ${cp}.
3. tp1, tp2, tp3: Take profit levels that are logically higher than entry if bullish, lower if bearish. Make sure they represent a clean green progression ladder.
4. stopLoss: Logical protection level on the opposite side of risk.
5. confidence: An integer percentage value (70 to 95).
6. riskRewardRatio: Standard ratio (e.g. "1:2.4" or "1:3.1").
7. analysis: Single brief, powerful sentence outlining the technical catalyst and including details you found on live news (e.g. recent earnings report, FOMC state, or token upgrade). Begin or end the narrative with a tag like '(REAL-TIME DATA LINKED) ...'.
8. indicators: { rsi: integer (30-80), macd: short text status, ema: short text status }
9. predictionPath: An array of exactly 8 number multipliers (starting at 1.0) simulating sequential future price steps representing the expected direction over the next sequence.`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              bias: { type: Type.STRING, description: "Must be 'Bullish', 'Bearish', or 'Neutral'" },
              entryPrice: { type: Type.NUMBER },
              tp1: { type: Type.NUMBER },
              tp2: { type: Type.NUMBER },
              tp3: { type: Type.NUMBER },
              stopLoss: { type: Type.NUMBER },
              confidence: { type: Type.INTEGER },
              riskRewardRatio: { type: Type.STRING },
              analysis: { type: Type.STRING },
              indicators: {
                type: Type.OBJECT,
                properties: {
                  rsi: { type: Type.INTEGER },
                  macd: { type: Type.STRING },
                  ema: { type: Type.STRING },
                },
                required: ["rsi", "macd", "ema"]
              },
              predictionPath: {
                type: Type.ARRAY,
                items: { type: Type.NUMBER }
              }
            },
            required: ["bias", "entryPrice", "tp1", "tp2", "tp3", "stopLoss", "confidence", "riskRewardRatio", "analysis", "indicators", "predictionPath"]
          },
        },
      });

      const signalData = JSON.parse(response.text || "{}");
      return res.json({
        ...signalData,
        symbol,
        timestamp: new Date().toISOString()
      });

    } catch (error: any) {
      if (isQuotaError(error)) {
        console.warn("[QUOTA ACTIVE] Gemini API quota limit reached during signal generation. Falling back to secondary/simulation handles.");
      } else {
        console.error("Gemini signal generation API failed:", error);
      }
    }
  }

  // Scenario 2: Anthropic Claude (Secondary/Fallback Integration)
  if (anthropic) {
    try {
      const prompt = `You are CLAUDE 3.5 SONNET, an elite quantitative trading strategy developer and hedge fund market analyst for "THE VAULT".
Analyze the asset ${symbol} in the ${category} market, currently priced at ${cp}.
Provide a strict, professional quantitative analysis. Provide a clean JSON object containing EXACTLY:
{
  "bias": "Bullish", "Bearish", or "Neutral",
  "entryPrice": <number close to ${cp}>,
  "tp1": <number take profit 1>,
  "tp2": <number take profit 2>,
  "tp3": <number take profit 3>,
  "stopLoss": <number protective stop loss>,
  "confidence": <integer percentage 70-95>,
  "riskRewardRatio": "e.g. 1:2.4",
  "analysis": "Single brief, powerful sentence explaining the prime order block or structural catalyst detected. Conclude with a note stating: 'Position engineered via Claude 3.5 Sonnet SDK successfully linked.'",
  "indicators": {
    "rsi": <integer 30-80>,
    "macd": <string status>,
    "ema": <string status>
  },
  "predictionPath": [<array of exactly 8 number multipliers starting at 1.0 representing expected step progression>]
}

Make sure the numeric levels are logical relative to ${cp}. If the asset category is Stocks or Forex vs Crypto, keep point fluctuations size-appropriate (Forex handles 4 decimals, Crypto/Stocks handle 2 decimals). Ensure everything is valid JSON, do not include any other markdown text outside the JSON.`;

      const response = await anthropic.messages.create({
        model: "claude-3-5-sonnet-20241022",
        max_tokens: 1000,
        messages: [{ role: "user", content: prompt }]
      });

      let contentText = "";
      if (response.content && response.content.length > 0) {
        const block = response.content[0];
        if (block.type === "text") {
          contentText = block.text;
        }
      }

      const jsonStart = contentText.indexOf("{");
      const jsonEnd = contentText.lastIndexOf("}");
      if (jsonStart === -1 || jsonEnd === -1) {
        throw new Error("Unable to locate JSON boundaries in Claude response.");
      }
      
      const cleanJson = contentText.substring(jsonStart, jsonEnd + 1);
      const signalData = JSON.parse(cleanJson);

      return res.json({
        ...signalData,
        symbol,
        timestamp: new Date().toISOString()
      });

    } catch (error: any) {
      console.error("Anthropic signal API call failed, falling back to simulation:", error);
      // Fall through to simulated mode or other fallbacks if desired
    }
  }

  // Scenario 3: Elegant Fallback simulation (Offline Claude emulator)
  const isBullish = Math.random() > 0.45;
  const bias = isBullish ? "Bullish" as const : "Bearish" as const;
  const mult = bias === "Bullish" ? 1 : -1;
  const entryPrice = parseFloat((cp).toFixed(4));
  const tp1 = parseFloat((cp + cp * 0.015 * mult).toFixed(4));
  const tp2 = parseFloat((cp + cp * 0.03 * mult).toFixed(4));
  const tp3 = parseFloat((cp + cp * 0.05 * mult).toFixed(4));
  const stopLoss = parseFloat((cp - cp * 0.012 * mult).toFixed(4));
  const rsi = Math.floor(Math.random() * 30) + (isBullish ? 40 : 20);
  const macdSign = isBullish ? "Bullish Cross Above 0" : "Bearish Divergence Near Key Level";
  const emaSign = isBullish ? "Price above EMA 50/200" : "EMA 50 crossover bearer below EMA 200";
  
  const predictionPath = [1.0];
  let running = 1.0;
  for (let i = 0; i < 7; i++) {
    running += (Math.random() * 0.008 - 0.002) * mult;
    predictionPath.push(parseFloat(running.toFixed(5)));
  }

  return res.json({
    symbol,
    timestamp: new Date().toISOString(),
    bias,
    entryPrice,
    tp1,
    tp2,
    tp3,
    stopLoss,
    confidence: Math.floor(Math.random() * 20) + 75,
    riskRewardRatio: isBullish ? "1:2.3" : "1:2.0",
    analysis: `[CLAUDE 3.5 SIMULATOR] Dynamic macro distribution scans detect a classic liquidity sweep pattern for ${symbol} around global benchmarks. Momentum profiles strongly correlate with immediate tactical direction.`,
    indicators: { rsi, macd: macdSign, ema: emaSign },
    predictionPath
  });
});

// REST API to fetch real live market rates from Google Search grounding
app.post("/api/market-price", async (req, res) => {
  const { symbol, category, fallbackPrice } = req.body;
  if (!symbol) {
    return res.status(400).json({ error: "Missing symbol in request" });
  }

  const fbPrice = fallbackPrice ? parseFloat(fallbackPrice) : 100;

  if (!ai) {
    // Return mock variation in offline mode
    const change = (Math.sin(Date.now() / 10000) * 0.003); // deterministic soft fluctuation
    const newPrice = fbPrice * (1 + change);
    return res.json({
      price: parseFloat(newPrice.toFixed(4)),
      changePercent: parseFloat((change * 100).toFixed(2)),
      isReal: false
    });
  }

  try {
    const prompt = `Look up the actual live real-time market price of the financial ticker or pair "${symbol}" (Category: ${category || 'General'}).
Retrieve the actual rate now using Google Search grounding.
Provide a clean JSON response containing:
1. price: Number (the actual real-time price found, e.g., 68420.5 or 1.0854). If search grounding yields nothing or is unavailable, return ${fbPrice}.
2. changePercent: Number (today's daily change percent, e.g., -1.25 or 0.84). If not found, return 0.0.

Ensure that the number format remains precise (e.g. 4 decimals for Forex, 2 for Stocks/Crypto).`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            price: { type: Type.NUMBER },
            changePercent: { type: Type.NUMBER }
          },
          required: ["price", "changePercent"]
        }
      }
    });

    const data = JSON.parse(response.text || "{}");
    return res.json({
      price: typeof data.price === 'number' ? data.price : fbPrice,
      changePercent: typeof data.changePercent === 'number' ? data.changePercent : 0,
      isReal: true
    });
  } catch (error: any) {
    if (isQuotaError(error)) {
      console.warn("[QUOTA ACTIVE] Gemini API quota limit reached. Falling back to local/cached simulation safely.");
      return res.json({
        price: fbPrice,
        changePercent: 0,
        isReal: false,
        isQuotaExceeded: true,
        error: "Quota limits on search grounding active"
      });
    }

    console.warn("Failed to fetch real-time price via search grounding (ordinary fallback):", error.message || error);
    return res.json({
      price: fbPrice,
      changePercent: 0,
      isReal: false,
      error: error.message || "Unknown error"
    });
  }
});

// REST API for Research Mode with Google Search Grounding to get macro drivers
app.post("/api/research", async (req, res) => {
  const { symbol, messages } = req.body;
  if (!symbol || !messages || !Array.isArray(messages)) {
    return res.status(400).json({ error: "Missing symbol or messages array" });
  }

  // Get the latest message text
  const latestMessage = messages[messages.length - 1]?.text || `Why is ${symbol} moving right now? Detail macro drivers and market structure.`;

  if (!ai) {
    // Intelligent offline mode simulation
    return res.json({
      text: `##### Offline Research Mode for **${symbol}**\n\nThe AI system is operating in simulated institutional research framework. Here is current market structure breakdown:\n\n* **Why Price is Moving:** High liquidity sweep above prior daily highs combined with subtle contraction of yield differentials.\n* **Macro Drivers:** Central bank comments yesterday signal defensive stance against hawkish revisions. This triggers high institutional order block distribution.\n* **Market Structure:** Formulating solid bearish distribution phase. Immediate support remains intact.\n\n*Please add a valid GEMINI_API_KEY in Settings > Secrets to unlock live Google Search grounded market research.*`,
      sources: [
        { title: "Institutional Liquidity Blocks & Volume Profiles", uri: "https://example.com/vault-research" },
        { title: "Macroeconomic Interest Differentials Overview", uri: "https://example.com/macro-analysis" }
      ]
    });
  }

  try {
    // Generate grounded web content
    const prompt = `You are 'The Vault AI Research Assistant' — an institutional-grade financial analyst for hedge funds.
The user is querying about the asset: ${symbol}. 
Conversation history: ${JSON.stringify(messages.slice(-4))}
Latest user query: ${latestMessage}

Perform a rigorous check using Google Search grounding on recent events, news, or macros affecting ${symbol}.
Your response must strictly:
1. Pinpoint WHY the price is moving right now or recently.
2. Detail key macroeconomic drivers (interest rates, central banks, inflation, or industry news).
3. Elaborate on the underlying technical market structure (order blocks, support/resistance, RSI/liquidity sweeps).
4. ALWAYS conclude with a clear, definitive DIRECTIONAL BIAS (e.g., Bullish, Bearish, or range-bound Neutral) alongside short reasoning.

Format the response beautifully in clean, structured Markdown, with appropriate headers, bold text, and lists. Do not use unformatted jargon.`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

    const replyText = response.text || "No response text was generated.";
    
    // Extract Grounding Chunks
    const searchSources: any[] = [];
    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (chunks && Array.isArray(chunks)) {
      chunks.forEach((chunk: any) => {
        if (chunk.web) {
          searchSources.push({
            title: chunk.web.title || "Grounded Web Source",
            uri: chunk.web.uri
          });
        }
      });
    }

    return res.json({
      text: replyText,
      sources: searchSources
    });

  } catch (error: any) {
    if (isQuotaError(error)) {
      console.warn("[QUOTA ACTIVE] Gemini AI Research API hit rate/quota limits. Serving intelligent local simulation research response.");
      return res.json({
        text: `##### ⚠️ Terminal Rate Limit Active (Quota Cooldown)\n\nThe high-frequency Gemini AI analytical engine is currently in a quota cooldown state. To maintain system uptime, **THE VAULT** has successfully loaded simulated institutional indicators for **${symbol}**:\n\n* **Current Drivers:** General consolidation and low-frequency accumulation pattern around key support pivots.\n* **Macro Catalyst:** General monetary policy consensus from global central bank reports alongside stable risk premiums.\n* **Technical Outlook:** Consolidating volume nodes and tightening trading ranges forming bases near major moving averages. Historical support remains resilient.\n\n*Please retry in a brief moment or configure an upgraded dedicated API Key in Settings > Secrets to unlock live Google Search grounded macro analysis.*`,
        sources: [
          { title: "Quota Limit and Rate Control System", uri: "https://ai.google.dev/gemini-api/docs/rate-limits" }
        ],
        isQuotaExceeded: true
      });
    }

    console.error("Gemini AI Research API failed:", error);
    res.status(500).json({ error: error.message || "Failed to process research request." });
  }
});

// REST API for Antibug & Code Correction Intelligence
app.post("/api/antibug", async (req, res) => {
  const { errorLog, codeSnippet, systemContext } = req.body;
  
  if (!errorLog) {
    return res.status(400).json({ error: "Missing errorLog parameter for analysis" });
  }

  const prompt = `You are \"THE VAULT ANTIBUG GENERATIVE COMPILER\" — an elite software diagnostics and repair module built to fix complex software, API authentication, and trading code exceptions.
Analyze following diagnostic report information:
- Error Message / Exception Log: ${errorLog}
- Relevant Code Snippet/Context: ${codeSnippet || "No snippet provided"}
- System Metadata: ${systemContext || "No system metadata"}

Provide a clean, professional, developer-grade analysis in structured JSON with:
1. explanation: Concise plain-English description of what failed and why (e.g. invalid API headers, type signatures, or structure constraints).
2. rootCause: Technical classification of the breakdown (e.g. "INVALID_X_API_KEY", "TYPE_SIGNATURE_MISMATCH").
3. correctedCode: A fully written block of optimized, corrected code, types, or configuration lines resolving this issue. Explain comments inline within the code block.
4. preventativeMeasures: An array of 3-4 professional strategies to ensure absolute compile-time safety and prevent this from ever happening again.

Respond ONLY with valid JSON containing these four exact keys. Do not include any verbose markdown prefixes or notes outside the JSON block.`;

  if (!ai) {
    // Elegant simulation fallout if Gemini API is not fully configured
    return res.json({
      explanation: "A simulated diagnostic scan has examined this error. Often, errors of this nature reflect improper third-party configuration, mismatch of endpoint credentials (e.g. placing client keys on server headers, or missing environment variables), or trailing punctuation/colons in your keys.",
      rootCause: "CREDENTIALS_AND_STATE_MISALIGNMENT_SIMULATED",
      correctedCode: `// Proposed Corrected Implementation (Simulated System Mode)
export function configureTrustedTerminalConfig() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.startsWith("MY_")) {
    throw new Error("CRITICAL: Run settings error - API Key is empty or placeholder!");
  }
  
  return {
    isConfigured: true,
    timezone: "Africa/Johannesburg", // Corrected time configuration matching requested standard
    activeEngine: "Gemini 3.5 Flash",
    timestamp: new Date().toISOString()
  };
}`,
      preventativeMeasures: [
        "Store API keys safely as server-side environment secrets rather than inline strings.",
        "Check that key patterns don't contain stray brackets, spaces, or quotes from files.",
        "Verify standard Node module imports and run types compilation check (tsc) before launching."
      ]
    });
  }

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            explanation: { type: Type.STRING },
            rootCause: { type: Type.STRING },
            correctedCode: { type: Type.STRING },
            preventativeMeasures: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          },
          required: ["explanation", "rootCause", "correctedCode", "preventativeMeasures"]
        }
      }
    });

    const parsed = JSON.parse(response.text || "{}");
    return res.json(parsed);

  } catch (error: any) {
    console.error("Gemini Antibug diagnostics API failed:", error);
    return res.json({
      explanation: `System encountered an external parsing exception: ${error.message || "Unknown error"}.`,
      rootCause: "EXTERNAL_API_EXECUTION_FAILURE",
      correctedCode: `// Fallback Local Diagnostic Check
console.warn("Diagnostics ran in local mode. Error detected: ${error.message}");`,
      preventativeMeasures: [
        "Check system internet connections.",
        "Ensure GEMINI_API_KEY environment variable is configured correctly under Dev Studio settings."
      ]
    });
  }
});

// ---------- BROKER OAUTH & LIVE TRADE EXECUTION ROUTES ----------

app.get("/api/broker/status", (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getBrokerSession(sid);
  const derivOAuthConfigured = Boolean(getDerivOAuthAppId());
  const ctraderOAuthConfigured = Boolean(getCTraderCredentials());

  res.json({
    ...serializeSessionForClient(session),
    config: {
      derivOAuthConfigured,
      ctraderOAuthConfigured,
      callbacks: {
        deriv: getRedirectUri("/auth/deriv/callback"),
        ctrader: getRedirectUri("/auth/ctrader/callback"),
      },
    },
  });
});

app.get("/api/broker/auth/url", (req, res) => {
  const provider = req.query["provider"] === "ctrader" ? "ctrader" : req.query["provider"] === "deriv" ? "deriv" : null;
  if (!provider) {
    res.status(400).json({ error: "Invalid broker provider. Expected 'deriv' or 'ctrader'." });
    return;
  }

  if (provider === "deriv") {
    const appId = getDerivOAuthAppId();
    if (!appId) {
      res.status(400).json({
        error: "DERIV_APP_ID is not configured in Settings > Secrets. You can link immediately with a Deriv API Token below, or add DERIV_APP_ID.",
      });
      return;
    }

    const { state, nonce } = createOAuthState("deriv");
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      app_id: appId,
      l: "EN",
      brand: "deriv",
      state,
    });
    res.json({ url: `https://oauth.deriv.com/oauth2/authorize?${params.toString()}` });
    return;
  }

  const ctraderCreds = getCTraderCredentials();
  if (!ctraderCreds) {
    res.status(400).json({
      error: "CTRADER_CLIENT_ID and CTRADER_CLIENT_SECRET are not configured in Settings > Secrets.",
    });
    return;
  }

  const { state, nonce } = createOAuthState("ctrader");
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: ctraderCreds.clientId,
    redirect_uri: getRedirectUri("/auth/ctrader/callback"),
    scope: "trading",
    product: "web",
    state,
  });
  res.json({ url: `https://connect.spotware.com/apps/auth?${params.toString()}` });
});

app.get(["/auth/deriv/callback", "/auth/deriv/callback/"], async (req, res) => {
  const error = typeof req.query["error"] === "string" ? req.query["error"] : undefined;
  const state = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !consumeOAuthState(state, stateNonce, "deriv")) {
    res
      .status(400)
      .type("html")
      .send(renderOAuthCallbackHtml(false, "deriv", error || "Invalid OAuth state"));
    return;
  }

  try {
    const accounts = parseDerivOAuthAccounts(req.query as Record<string, unknown>);
    if (accounts.length === 0) {
      throw new Error("No Deriv accounts or tokens were returned in callback.");
    }

    // Prefer Demo account first if present, otherwise first account
    const defaultAccount = accounts.find((a) => a.isDemo) || accounts[0];
    if (!defaultAccount.token) {
      throw new Error("Missing token for Deriv account.");
    }

    // Validate & enrich balance for active account via Deriv WS
    try {
      const authInfo = await authorizeDerivToken(defaultAccount.token, getDerivOAuthAppId());
      defaultAccount.balance = authInfo.activeAccount.balance;
    } catch {
      // Proceed with OAuth token even if balance fetch had transient timeout
    }

    const sessionId = crypto.randomBytes(32).toString("hex");
    saveBrokerSession(sessionId, {
      provider: "deriv",
      accessToken: defaultAccount.token,
      accounts,
      activeAccountId: defaultAccount.id,
      authMode: "oauth",
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type("html").send(renderOAuthCallbackHtml(true, "deriv"));
  } catch (err: any) {
    console.error("Deriv OAuth callback error:", err);
    res
      .status(500)
      .type("html")
      .send(renderOAuthCallbackHtml(false, "deriv", err?.message || "Deriv authentication failed"));
  }
});

app.get(["/auth/ctrader/callback", "/auth/ctrader/callback/"], async (req, res) => {
  const error = typeof req.query["error"] === "string" ? req.query["error"] : undefined;
  const code = typeof req.query["code"] === "string" ? req.query["code"] : undefined;
  const state = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce, "ctrader")) {
    res
      .status(400)
      .type("html")
      .send(renderOAuthCallbackHtml(false, "ctrader", error || "Invalid OAuth state"));
    return;
  }

  try {
    const creds = getCTraderCredentials();
    if (!creds) {
      throw new Error("CTRADER_CLIENT_ID / CTRADER_CLIENT_SECRET are not configured.");
    }

    const tokenUrl = new URL("https://openapi.ctrader.com/apps/token");
    tokenUrl.searchParams.set("grant_type", "authorization_code");
    tokenUrl.searchParams.set("code", code);
    tokenUrl.searchParams.set("redirect_uri", getRedirectUri("/auth/ctrader/callback"));
    tokenUrl.searchParams.set("client_id", creds.clientId);
    tokenUrl.searchParams.set("client_secret", creds.clientSecret);

    const tokenResp = await fetch(tokenUrl.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const tokenData = (await tokenResp.json()) as {
      accessToken?: string;
      access_token?: string;
      refreshToken?: string;
      refresh_token?: string;
      errorCode?: string;
      description?: string;
    };

    const accessToken = tokenData.accessToken || tokenData.access_token;
    const refreshToken = tokenData.refreshToken || tokenData.refresh_token;
    if (!tokenResp.ok || !accessToken) {
      throw new Error(tokenData.description || tokenData.errorCode || "cTrader token exchange failed");
    }

    const accounts = await fetchCTraderAccounts(accessToken);
    const defaultAccount = accounts.find((a) => a.isDemo) || accounts[0];

    const sessionId = crypto.randomBytes(32).toString("hex");
    saveBrokerSession(sessionId, {
      provider: "ctrader",
      accessToken,
      refreshToken,
      accounts,
      activeAccountId: defaultAccount.id,
      authMode: "oauth",
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type("html").send(renderOAuthCallbackHtml(true, "ctrader"));
  } catch (err: any) {
    console.error("cTrader OAuth callback error:", err);
    res
      .status(500)
      .type("html")
      .send(renderOAuthCallbackHtml(false, "ctrader", err?.message || "cTrader authentication failed"));
  }
});

// Direct Deriv API Token connect (stored securely server-side in HttpOnly session cookie)
app.post("/api/broker/deriv/token", async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }

  const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  if (!rawToken || rawToken.length < 8 || rawToken.length > 128) {
    res.status(400).json({ error: "Please enter a valid Deriv API token." });
    return;
  }

  try {
    const { activeAccount, allAccounts } = await authorizeDerivToken(rawToken);
    const sessionId = crypto.randomBytes(32).toString("hex");
    const sessionPayload = {
      provider: "deriv" as BrokerProvider,
      accessToken: rawToken,
      accounts: allAccounts,
      activeAccountId: activeAccount.id,
      authMode: "token" as const,
    };
    saveBrokerSession(sessionId, sessionPayload);

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const saved = getBrokerSession(sessionId);
    res.json(serializeSessionForClient(saved));
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "Failed to authorize Deriv API token." });
  }
});

app.post("/api/broker/select-account", (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getBrokerSession(sid);
  if (!session || !sid) {
    res.status(401).json({ error: "No active broker session." });
    return;
  }

  const accountId = typeof req.body?.accountId === "string" ? req.body.accountId.trim() : "";
  const matched = session.accounts.find((a) => a.id === accountId);
  if (!matched) {
    res.status(404).json({ error: "Requested trading account was not found in session." });
    return;
  }

  if (session.provider === "deriv" && !matched.token) {
    res.status(400).json({
      error: "Deriv API tokens are scoped to a single account. Generate a token for that account or connect via Deriv OAuth.",
    });
    return;
  }

  session.activeAccountId = matched.id;
  if (session.provider === "deriv" && matched.token) {
    session.accessToken = matched.token;
  }
  saveBrokerSession(sid, session);
  res.json(serializeSessionForClient(session));
});

app.post("/api/broker/trade", async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getBrokerSession(sid);
  if (!session || !sid) {
    res.status(401).json({ error: "No broker account linked. Link Deriv or cTrader first." });
    return;
  }

  const allowedSymbols = [
    "XAU/USD",
    "BTC/USD",
    "ETH/USD",
    "EUR/USD",
    "GBP/USD",
    "USD/JPY",
    "SOL/USD",
    "XAG/USD",
  ] as const;
  const symbol = req.body?.symbol;
  const direction = req.body?.direction;
  const units = Number(req.body?.units);
  const entryPrice = Number(req.body?.entryPrice);
  const tp1 = Number(req.body?.tp1);
  const tp2 = Number(req.body?.tp2);
  const tp3 = Number(req.body?.tp3);
  const stopLoss = Number(req.body?.stopLoss);

  if (!allowedSymbols.includes(symbol)) {
    res.status(400).json({ error: "Unsupported trading symbol." });
    return;
  }
  if (direction !== "BUY" && direction !== "SELL") {
    res.status(400).json({ error: "Direction must be BUY or SELL." });
    return;
  }
  if (!Number.isFinite(units) || units <= 0 || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    res.status(400).json({ error: "Invalid units or entry price." });
    return;
  }

  const activeAccount: BrokerAccountInfo | undefined =
    session.accounts.find((a) => a.id === session.activeAccountId) || session.accounts[0];
  if (!activeAccount) {
    res.status(400).json({ error: "Active broker account not found." });
    return;
  }

  const tradePayload = {
    symbol,
    direction,
    units,
    entryPrice,
    tp1: Number.isFinite(tp1) && tp1 > 0 ? tp1 : entryPrice,
    tp2: Number.isFinite(tp2) && tp2 > 0 ? tp2 : entryPrice,
    tp3: Number.isFinite(tp3) && tp3 > 0 ? tp3 : entryPrice,
    stopLoss: Number.isFinite(stopLoss) && stopLoss > 0 ? stopLoss : entryPrice,
  };

  try {
    const execution =
      session.provider === "deriv"
        ? await executeDerivTrade(
            activeAccount.token || session.accessToken,
            activeAccount.id,
            activeAccount.isDemo,
            tradePayload
          )
        : await executeCTraderTrade(session.accessToken, activeAccount, tradePayload);

    if (typeof execution.balanceAfter === "number") {
      activeAccount.balance = execution.balanceAfter;
      saveBrokerSession(sid, session);
    }

    res.json({
      ok: true,
      execution,
      session: serializeSessionForClient(session),
    });
  } catch (err: any) {
    console.error(`[Broker Trade Error] (${session.provider}):`, err);
    res.status(400).json({
      error: err?.message || "Broker rejected the order.",
    });
  }
});

app.post("/api/broker/logout", (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteBrokerSession(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// ---------- LIVE MARKET NEWS FEED (RSS + GEMINI GROUNDING) ----------

interface MarketNewsItem {
  id: string;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
  category: "Gold & FX" | "Crypto" | "Macro";
  summary: string;
}

const newsCache: { timestamp: number; items: MarketNewsItem[] } = {
  timestamp: 0,
  items: [],
};

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRssFeedItems(
  xml: string,
  sourceName: string,
  defaultCategory: MarketNewsItem["category"]
): MarketNewsItem[] {
  const items: MarketNewsItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  for (let i = 0; i < Math.min(itemMatches.length, 10); i++) {
    const block = itemMatches[i];
    const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "";
    const linkRaw = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] || "";
    const pubRaw = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || "";
    const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || "";

    const title = decodeXmlEntities(titleRaw);
    const link = decodeXmlEntities(linkRaw);
    const summary = decodeXmlEntities(descRaw).slice(0, 180);
    if (!title || !link.startsWith("http")) continue;

    const lower = `${title} ${summary}`.toLowerCase();
    const category: MarketNewsItem["category"] =
      lower.includes("bitcoin") || lower.includes("btc") || lower.includes("eth") || lower.includes("crypto") || lower.includes("solana")
        ? "Crypto"
        : lower.includes("gold") || lower.includes("xau") || lower.includes("silver") || lower.includes("dollar") || lower.includes("eur") || lower.includes("forex") || lower.includes("yen")
        ? "Gold & FX"
        : defaultCategory;

    items.push({
      id: `${sourceName}-${i}-${Buffer.from(link).toString("base64").slice(0, 10)}`,
      title,
      link,
      source: sourceName,
      publishedAt: pubRaw ? new Date(pubRaw).toISOString() : new Date().toISOString(),
      category,
      summary: summary || "Live market headline.",
    });
  }
  return items;
}

app.get("/api/news", async (req, res) => {
  const forceRefresh = req.query["refresh"] === "1";
  const now = Date.now();
  if (!forceRefresh && newsCache.items.length > 0 && now - newsCache.timestamp < 120_000) {
    res.json({ items: newsCache.items });
    return;
  }

  const feeds: { url: string; source: string; cat: MarketNewsItem["category"] }[] = [
    {
      url: "https://feeds.finance.yahoo.com/rss/2.0/headline?s=GC=F,BTC-USD,EURUSD=X&region=US&lang=en-US",
      source: "Yahoo Finance",
      cat: "Gold & FX",
    },
    {
      url: "https://www.coindesk.com/arc/outboundfeeds/rss/",
      source: "CoinDesk",
      cat: "Crypto",
    },
    {
      url: "https://www.fxstreet.com/rss/news",
      source: "FXStreet",
      cat: "Gold & FX",
    },
  ];

  const collected: MarketNewsItem[] = [];
  const results = await Promise.allSettled(
    feeds.map(async (f) => {
      const resp = await fetch(f.url, {
        headers: { "User-Agent": "TheVaultTerminal/1.0" },
        signal: AbortSignal.timeout(4500),
      });
      if (!resp.ok) return [];
      const xml = await resp.text();
      return parseRssFeedItems(xml, f.source, f.cat);
    })
  );

  for (const r of results) {
    if (r.status === "fulfilled") {
      collected.push(...r.value);
    }
  }

  collected.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  if (collected.length > 0) {
    newsCache.items = collected.slice(0, 24);
    newsCache.timestamp = now;
  }

  res.json({ items: newsCache.items });
});

// ---------- USD ECONOMIC CALENDAR FEED (FOREXFACTORY OFFICIAL FEED + LIVE ACTUALS) ----------

export type CalendarRange = "yesterday" | "today" | "tomorrow" | "this_week" | "next_week";

interface EconomicCalendarEvent {
  id: string;
  title: string;
  currency: "USD";
  dateUtc: string;
  dateKey: string; // YYYY-MM-DD in Africa/Johannesburg
  dayLabel: string; // e.g. Thu, 17 Dec
  timeJhb: string; // e.g. 15:30 or All Day
  isAllDay: boolean;
  isTentative: boolean;
  impact: 0 | 1 | 2 | 3; // 0=None, 1=Low, 2=Medium, 3=High
  actual: string | null;
  consensus: string | null;
  previous: string | null;
  revised: string | null;
  actualStatus: "better" | "worse" | "neutral" | "pending";
  url: string;
}

const JHB_TIMEZONE = "Africa/Johannesburg";
const FXSTREET_CACHE_TTL_MS = 60_000;
const FF_XML_CACHE_TTL_MS = 10 * 60_000; // FairEconomy CDN limits bursts (~2 req / 5 min)
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STOP_WORDS = new Set(["us", "u", "s", "m", "q", "y", "the", "of", "and", "in", "for", "on", "to"]);

const fxStreetCache: {
  timestamp: number;
  windowKey: string;
  events: EconomicCalendarEvent[];
} = {
  timestamp: 0,
  windowKey: "",
  events: [],
};

const forexFactoryCache: {
  timestamp: number;
  blockedUntil: number;
  events: EconomicCalendarEvent[];
} = {
  timestamp: 0,
  blockedUntil: 0,
  events: [],
};

function toJhbDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: JHB_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function getDateKeyWeekday(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function buildForexFactoryDayUrl(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const mon = (MONTH_ABBR[(m || 1) - 1] || "jan").toLowerCase();
  return `https://www.forexfactory.com/calendar?day=${mon}${d}.${y}`;
}

function countDecimals(val: number): number {
  if (!Number.isFinite(val) || Math.floor(val) === val) return 0;
  const str = String(val);
  if (str.includes("e-")) return parseInt(str.split("e-")[1], 10) || 0;
  return str.split(".")[1]?.length || 0;
}

function formatCalendarValue(
  raw: number | null | undefined,
  decimals: number,
  unit: string | null | undefined,
  potency: string | null | undefined
): string | null {
  if (raw === null || raw === undefined || !Number.isFinite(Number(raw))) return null;
  const num = Number(raw);
  const isNeg = num < 0;
  const absFormatted = Math.abs(num).toFixed(decimals);
  const pot = potency && potency !== "ZERO" && ["K", "M", "B", "T"].includes(potency) ? potency : "";
  const prefix = unit === "$" ? "$" : "";
  const suffix = unit && unit !== "$" ? unit : "";
  return `${isNeg ? "-" : ""}${prefix}${absFormatted}${pot}${suffix}`;
}

function appendPeriodSuffix(name: string, periodType: string | null | undefined, periodDateUtc: string | null | undefined): string {
  const clean = name.trim();
  if (!periodDateUtc) return clean;
  const dt = new Date(periodDateUtc);
  if (Number.isNaN(dt.getTime())) return clean;
  if (periodType === "MONTH") {
    const abbr = MONTH_ABBR[dt.getUTCMonth()];
    if (abbr && !clean.includes(`(${abbr})`)) return `${clean} (${abbr})`;
  } else if (periodType === "QUARTER") {
    const q = `Q${Math.floor(dt.getUTCMonth() / 3) + 1}`;
    if (!clean.includes(`(${q})`)) return `${clean} (${q})`;
  }
  return clean;
}

function mapVolatilityToImpact(volatility: unknown): 0 | 1 | 2 | 3 {
  const v = String(volatility || "").toUpperCase();
  if (v === "HIGH") return 3;
  if (v === "MEDIUM") return 2;
  if (v === "LOW") return 1;
  return 0;
}

function formatEventMeta(eventDate: Date, isAllDay: boolean, isTentative: boolean) {
  const dateKey = toJhbDateKey(eventDate);
  const dayLabel = new Intl.DateTimeFormat("en-GB", {
    timeZone: JHB_TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(eventDate);
  const timeJhb = isAllDay
    ? "All Day"
    : isTentative
    ? "Tent."
    : new Intl.DateTimeFormat("en-GB", {
        timeZone: JHB_TIMEZONE,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(eventDate);
  return { dateKey, dayLabel, timeJhb };
}

function tokenizeEventTitle(title: string): Set<string> {
  const cleaned = title
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const tokens = cleaned
    .split(/\s+/)
    .filter((tok) => tok.length > 1 && !STOP_WORDS.has(tok));
  return new Set(tokens);
}

function findMatchingLiveEvent(
  target: EconomicCalendarEvent,
  candidates: EconomicCalendarEvent[]
): EconomicCalendarEvent | null {
  const targetMs = new Date(target.dateUtc).getTime();
  const targetTokens = tokenizeEventTitle(target.title);
  if (targetTokens.size === 0 || Number.isNaN(targetMs)) return null;

  let best: EconomicCalendarEvent | null = null;
  let bestScore = 0;

  for (const cand of candidates) {
    const candMs = new Date(cand.dateUtc).getTime();
    if (Number.isNaN(candMs) || Math.abs(candMs - targetMs) > 5 * 60_000) continue;
    const candTokens = tokenizeEventTitle(cand.title);
    if (candTokens.size === 0) continue;
    let shared = 0;
    for (const tok of targetTokens) {
      if (candTokens.has(tok)) shared++;
    }
    if (shared === 0) continue;
    const score = (2 * shared) / (targetTokens.size + candTokens.size);
    if (score >= 0.45 && score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

function parseForexFactoryXmlUtc(dateStr: string, timeStr: string): {
  date: Date | null;
  isAllDay: boolean;
  isTentative: boolean;
} {
  const dm = dateStr.trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!dm) return { date: null, isAllDay: false, isTentative: false };
  const month = Number(dm[1]) - 1;
  const day = Number(dm[2]);
  const year = Number(dm[3]);
  const lower = timeStr.trim().toLowerCase();
  if (!lower || lower === "all day" || lower.startsWith("day ")) {
    return { date: new Date(Date.UTC(year, month, day, 0, 0, 0)), isAllDay: true, isTentative: false };
  }
  if (lower === "tentative") {
    return { date: new Date(Date.UTC(year, month, day, 12, 0, 0)), isAllDay: false, isTentative: true };
  }
  const tm = lower.match(/^(\d{1,2}):(\d{2})(am|pm)$/);
  if (!tm) {
    return { date: new Date(Date.UTC(year, month, day, 12, 0, 0)), isAllDay: false, isTentative: true };
  }
  let hour = Number(tm[1]);
  const minute = Number(tm[2]);
  if (tm[3] === "am") {
    if (hour === 12) hour = 0;
  } else if (hour !== 12) {
    hour += 12;
  }
  return { date: new Date(Date.UTC(year, month, day, hour, minute, 0)), isAllDay: false, isTentative: false };
}

async function fetchForexFactoryUsdXml(nowMs: number): Promise<EconomicCalendarEvent[] | null> {
  if (nowMs < forexFactoryCache.blockedUntil) {
    return forexFactoryCache.events.length > 0 ? forexFactoryCache.events : null;
  }

  const resp = await fetch("https://nfs.faireconomy.media/ff_calendar_thisweek.xml", {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; TheVaultTerminal/1.0)", Accept: "application/xml,text/xml" },
    signal: AbortSignal.timeout(5500),
  });

  if (resp.status === 429) {
    const retryAfter = parseInt(resp.headers.get("retry-after") || "300", 10);
    forexFactoryCache.blockedUntil = nowMs + Math.max(60, Number.isFinite(retryAfter) ? retryAfter : 300) * 1000;
    console.warn(`[Calendar] ForexFactory XML rate-limited (429). Backing off for ${retryAfter || 300}s.`);
    return forexFactoryCache.events.length > 0 ? forexFactoryCache.events : null;
  }

  if (!resp.ok) {
    throw new Error(`ForexFactory XML HTTP ${resp.status}`);
  }

  const xml = await resp.text();
  const blocks = xml.match(/<event\b[^>]*>[\s\S]*?<\/event>/gi) || [];
  const events: EconomicCalendarEvent[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const readTag = (tag: string) =>
      decodeXmlEntities(block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"))?.[1] || "");

    const country = readTag("country").toUpperCase();
    if (country !== "USD") continue;

    const title = readTag("title");
    if (!title) continue;

    const dateStr = readTag("date");
    const timeStr = readTag("time");
    const parsed = parseForexFactoryXmlUtc(dateStr, timeStr);
    if (!parsed.date || Number.isNaN(parsed.date.getTime())) continue;

    const impactStr = readTag("impact").toLowerCase();
    const isAllDay = parsed.isAllDay || impactStr === "holiday";
    const impact: 0 | 1 | 2 | 3 =
      impactStr === "high" ? 3 : impactStr === "medium" ? 2 : impactStr === "low" ? 1 : 0;

    const forecast = readTag("forecast") || null;
    const previous = readTag("previous") || null;
    const rawUrl = readTag("url");
    const { dateKey, dayLabel, timeJhb } = formatEventMeta(parsed.date, isAllDay, parsed.isTentative);
    const url = rawUrl.startsWith("https://www.forexfactory.com/")
      ? rawUrl
      : buildForexFactoryDayUrl(dateKey);

    events.push({
      id: `ff-usd-${i}-${parsed.date.getTime()}-${title.slice(0, 16)}`,
      title,
      currency: "USD",
      dateUtc: parsed.date.toISOString(),
      dateKey,
      dayLabel,
      timeJhb,
      isAllDay,
      isTentative: parsed.isTentative,
      impact,
      actual: null,
      consensus: forecast,
      previous,
      revised: null,
      actualStatus: "pending",
      url,
    });
  }

  events.sort((a, b) => {
    const diff = new Date(a.dateUtc).getTime() - new Date(b.dateUtc).getTime();
    if (diff !== 0) return diff;
    if (b.impact !== a.impact) return b.impact - a.impact;
    return a.title.localeCompare(b.title);
  });

  forexFactoryCache.events = events;
  forexFactoryCache.timestamp = nowMs;
  forexFactoryCache.blockedUntil = 0;
  return events;
}

async function fetchFxStreetUsdCalendar(startKey: string, endKey: string): Promise<EconomicCalendarEvent[]> {
  const url = `https://calendar-api.fxstreet.com/en/api/v1/eventDates/${startKey}T00:00:00Z/${endKey}T23:59:59Z?countries=US`;
  const resp = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; TheVaultTerminal/1.0)",
      Accept: "application/json",
      Origin: "https://www.fxstreet.com",
      Referer: "https://www.fxstreet.com/",
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!resp.ok) {
    throw new Error(`FXStreet calendar HTTP ${resp.status}`);
  }
  const raw = (await resp.json()) as any[];
  if (!Array.isArray(raw)) {
    throw new Error("FXStreet calendar returned invalid payload");
  }

  const events: EconomicCalendarEvent[] = [];
  for (const item of raw) {
    if (String(item?.currencyCode || "").toUpperCase() !== "USD") continue;
    if (String(item?.countryCode || "").toUpperCase() !== "US") continue;
    const eventDate = new Date(item.dateUtc);
    if (Number.isNaN(eventDate.getTime())) continue;

    const nums = [item.actual, item.consensus, item.previous, item.revised].filter(
      (n): n is number => typeof n === "number" && Number.isFinite(n)
    );
    const maxDec = Math.min(3, nums.reduce((acc, n) => Math.max(acc, countDecimals(n)), 0));
    const unit = typeof item.unit === "string" ? item.unit : null;
    const potency = typeof item.potency === "string" ? item.potency : null;

    const actual = formatCalendarValue(item.actual, maxDec, unit, potency);
    const consensus = formatCalendarValue(item.consensus, maxDec, unit, potency);
    const previous = formatCalendarValue(item.previous, maxDec, unit, potency);
    const revised = formatCalendarValue(item.revised, maxDec, unit, potency);

    let actualStatus: EconomicCalendarEvent["actualStatus"] = "pending";
    if (actual !== null) {
      if (item.isBetterThanExpected === true) actualStatus = "better";
      else if (item.isBetterThanExpected === false) actualStatus = "worse";
      else actualStatus = "neutral";
    }

    const isAllDay = Boolean(item.isAllDay);
    const isTentative = Boolean(item.isTentative);
    const { dateKey, dayLabel, timeJhb } = formatEventMeta(eventDate, isAllDay, isTentative);

    events.push({
      id: String(item.id || `${item.eventId}-${item.dateUtc}`),
      title: appendPeriodSuffix(String(item.name || "USD Economic Event"), item.periodType, item.periodDateUtc),
      currency: "USD",
      dateUtc: eventDate.toISOString(),
      dateKey,
      dayLabel,
      timeJhb,
      isAllDay,
      isTentative,
      impact: mapVolatilityToImpact(item.volatility),
      actual,
      consensus,
      previous,
      revised,
      actualStatus,
      url: buildForexFactoryDayUrl(dateKey),
    });
  }

  events.sort((a, b) => {
    const diff = new Date(a.dateUtc).getTime() - new Date(b.dateUtc).getTime();
    if (diff !== 0) return diff;
    if (b.impact !== a.impact) return b.impact - a.impact;
    return a.title.localeCompare(b.title);
  });
  return events;
}

app.get("/api/economic-calendar", async (req, res) => {
  const rawRange = typeof req.query["range"] === "string" ? req.query["range"] : "today";
  const validRanges: CalendarRange[] = ["yesterday", "today", "tomorrow", "this_week", "next_week"];
  const range: CalendarRange = validRanges.includes(rawRange as CalendarRange)
    ? (rawRange as CalendarRange)
    : "today";
  const forceRefresh = req.query["refresh"] === "1";

  const now = new Date();
  const nowMs = now.getTime();
  const todayKey = toJhbDateKey(now);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const tomorrowKey = shiftDateKey(todayKey, 1);
  const mondayOffset = (getDateKeyWeekday(todayKey) + 6) % 7;
  const thisWeekStart = shiftDateKey(todayKey, -mondayOffset);
  const thisWeekEnd = shiftDateKey(thisWeekStart, 6);
  const nextWeekStart = shiftDateKey(thisWeekStart, 7);
  const nextWeekEnd = shiftDateKey(nextWeekStart, 6);

  const earliestNeeded = yesterdayKey < thisWeekStart ? yesterdayKey : thisWeekStart;
  const fetchStart = shiftDateKey(earliestNeeded, -1);
  const fetchEnd = shiftDateKey(nextWeekEnd, 1);
  const windowKey = `${fetchStart}_${fetchEnd}`;

  let rangeStart = todayKey;
  let rangeEnd = todayKey;
  if (range === "yesterday") {
    rangeStart = yesterdayKey;
    rangeEnd = yesterdayKey;
  } else if (range === "tomorrow") {
    rangeStart = tomorrowKey;
    rangeEnd = tomorrowKey;
  } else if (range === "this_week") {
    rangeStart = thisWeekStart;
    rangeEnd = thisWeekEnd;
  } else if (range === "next_week") {
    rangeStart = nextWeekStart;
    rangeEnd = nextWeekEnd;
  }

  // Refresh ForexFactory XML (primary for this week, 10-min TTL to respect CDN rate limit)
  const ffFresh =
    forexFactoryCache.events.length > 0 && nowMs - forexFactoryCache.timestamp < FF_XML_CACHE_TTL_MS;
  let ffEvents: EconomicCalendarEvent[] | null = ffFresh ? forexFactoryCache.events : null;

  // Refresh FXStreet feed (provides live Actual values, Next Week, and fallback during FF 429)
  const fxFresh =
    !forceRefresh &&
    fxStreetCache.windowKey === windowKey &&
    fxStreetCache.events.length > 0 &&
    nowMs - fxStreetCache.timestamp < FXSTREET_CACHE_TTL_MS;
  let fxEvents: EconomicCalendarEvent[] = fxFresh ? fxStreetCache.events : [];

  const fetches: Promise<void>[] = [];

  if (!ffFresh && range !== "next_week") {
    fetches.push(
      fetchForexFactoryUsdXml(nowMs)
        .then((list) => {
          ffEvents = list;
        })
        .catch((err: any) => {
          console.warn("[Calendar] ForexFactory XML fetch failed:", err?.message || err);
        })
    );
  }

  if (!fxFresh) {
    fetches.push(
      fetchFxStreetUsdCalendar(fetchStart, fetchEnd)
        .then((list) => {
          fxStreetCache.events = list;
          fxStreetCache.windowKey = windowKey;
          fxStreetCache.timestamp = nowMs;
          fxEvents = list;
        })
        .catch((err: any) => {
          console.warn("[Calendar] Live actuals feed failed:", err?.message || err);
        })
    );
  }

  if (fetches.length > 0) {
    await Promise.all(fetches);
  }

  const ffInRange =
    ffEvents && ffEvents.length > 0
      ? ffEvents.filter((ev) => ev.currency === "USD" && ev.dateKey >= rangeStart && ev.dateKey <= rangeEnd)
      : [];

  const fxInRange = fxEvents.filter(
    (ev) => ev.currency === "USD" && ev.dateKey >= rangeStart && ev.dateKey <= rangeEnd
  );

  // Use ForexFactory feed whenever it covers the requested window (this week), enriched with live Actuals
  let events: EconomicCalendarEvent[] = [];
  let source: "forexfactory" | "extended" = "extended";
  const ffCoversRange =
    ffEvents !== null &&
    ffEvents.length > 0 &&
    range !== "next_week" &&
    rangeStart >= shiftDateKey(thisWeekStart, -1) &&
    rangeEnd <= thisWeekEnd;

  if (ffCoversRange && (ffInRange.length > 0 || fxInRange.length === 0)) {
    source = "forexfactory";
    events = ffInRange.map((ev) => {
      const match = findMatchingLiveEvent(ev, fxInRange);
      if (!match) return ev;
      return {
        ...ev,
        actual: match.actual,
        actualStatus: match.actualStatus,
        consensus: ev.consensus ?? match.consensus,
        previous: ev.previous ?? match.previous,
        revised: match.revised,
      };
    });
  } else {
    source = "extended";
    events = fxInRange;
  }

  if (events.length === 0 && ffEvents === null && fxStreetCache.events.length === 0) {
    res.status(502).json({ error: "Unable to load USD economic calendar right now.", events: [] });
    return;
  }

  res.json({
    range,
    todayKey,
    timezone: JHB_TIMEZONE,
    source,
    updatedAt: new Date(Math.max(forexFactoryCache.timestamp, fxStreetCache.timestamp) || nowMs).toISOString(),
    events,
  });
});

// Setup development or production server mode
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    // Development Mode using Vite middleware
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("Vite dev middleware mounted successfully in server.");
  } else {
    // Production Mode serving compiled static assets
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
    console.log("Production static server route registered.");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`The Vault dev/prod container server is active on http://0.0.0.0:${PORT}`);
  });
}

startServer();
