import WebSocket from "ws";
import { BrokerAccountInfo, BrokerProvider } from "./oauthHelpers.ts";

export function isConfiguredEnvValue(val: string | undefined): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith("MY_") &&
    !trimmed.toLowerCase().includes("placeholder") &&
    !trimmed.includes("<")
  );
}

export function getDerivOAuthAppId(): string | null {
  const raw = process.env["DERIV_APP_ID"];
  return isConfiguredEnvValue(raw) ? raw!.trim() : null;
}

export function getCTraderCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env["CTRADER_CLIENT_ID"];
  const clientSecret = process.env["CTRADER_CLIENT_SECRET"];
  if (!isConfiguredEnvValue(clientId) || !isConfiguredEnvValue(clientSecret)) {
    return null;
  }
  return { clientId: clientId!.trim(), clientSecret: clientSecret!.trim() };
}

export type SupportedBrokerSymbol =
  | "XAU/USD"
  | "BTC/USD"
  | "ETH/USD"
  | "EUR/USD"
  | "GBP/USD"
  | "USD/JPY"
  | "SOL/USD"
  | "XAG/USD";

export interface TradeExecutionInput {
  symbol: SupportedBrokerSymbol;
  direction: "BUY" | "SELL";
  units: number;
  entryPrice: number;
  tp1: number;
  tp2: number;
  tp3: number;
  stopLoss: number;
}

export interface TradeExecutionResult {
  broker: BrokerProvider;
  accountId: string;
  isDemo: boolean;
  orderId: string;
  transactionId?: string;
  brokerSymbol: string;
  side: "BUY" | "SELL";
  filledPrice?: number;
  amountOrVolume: string;
  currency: string;
  balanceAfter?: number;
  summary: string;
}

function mapSymbolToDeriv(symbol: TradeExecutionInput["symbol"]): string {
  switch (symbol) {
    case "BTC/USD":
      return "cryBTCUSD";
    case "ETH/USD":
      return "cryETHUSD";
    case "SOL/USD":
      return "crySOLUSD";
    case "EUR/USD":
      return "frxEURUSD";
    case "GBP/USD":
      return "frxGBPUSD";
    case "USD/JPY":
      return "frxUSDJPY";
    case "XAG/USD":
      return "frxXAGUSD";
    case "XAU/USD":
    default:
      return "frxXAUUSD";
  }
}

function matchSymbolTokens(symbol: TradeExecutionInput["symbol"]): string[] {
  switch (symbol) {
    case "BTC/USD":
      return ["BTCUSD", "BTC/USD", "BITCOIN", "BTC"];
    case "ETH/USD":
      return ["ETHUSD", "ETH/USD", "ETHEREUM", "ETH"];
    case "SOL/USD":
      return ["SOLUSD", "SOL/USD", "SOLANA", "SOL"];
    case "EUR/USD":
      return ["EURUSD", "EUR/USD"];
    case "GBP/USD":
      return ["GBPUSD", "GBP/USD"];
    case "USD/JPY":
      return ["USDJPY", "USD/JPY"];
    case "XAG/USD":
      return ["XAGUSD", "XAG/USD", "SILVER", "XAG"];
    case "XAU/USD":
    default:
      return ["XAUUSD", "XAU/USD", "GOLD", "XAU"];
  }
}

// ---------- DERIV WEBSOCKET ENGINE ----------

async function callDerivRpc<T = any>(
  ws: WebSocket,
  payload: Record<string, unknown>,
  timeoutMs = 12000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const reqId = Math.floor(Math.random() * 1_000_000_000);
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error("Deriv API request timed out."));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.req_id !== reqId) return;
        clearTimeout(timer);
        ws.off("message", onMessage);
        if (msg.error) {
          reject(new Error(msg.error.message || "Deriv API rejected the request."));
        } else {
          resolve(msg as T);
        }
      } catch {
        // ignore non-matching frame
      }
    };

    ws.on("message", onMessage);
    ws.send(JSON.stringify({ ...payload, req_id: reqId }));
  });
}

async function openDerivWs(appId: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(appId)}`);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error("Timed out connecting to Deriv WebSocket."));
    }, 10000);

    ws.once("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once("error", (err) => {
      clearTimeout(timer);
      reject(new Error(err?.message || "Failed to connect to Deriv WebSocket."));
    });
  });
}

export function parseDerivOAuthAccounts(query: Record<string, unknown>): BrokerAccountInfo[] {
  const accounts: BrokerAccountInfo[] = [];
  for (let i = 1; i <= 20; i++) {
    const acct = typeof query[`acct${i}`] === "string" ? (query[`acct${i}`] as string) : undefined;
    const token = typeof query[`token${i}`] === "string" ? (query[`token${i}`] as string) : undefined;
    const cur = typeof query[`cur${i}`] === "string" ? (query[`cur${i}`] as string) : "USD";
    if (!acct || !token) break;
    const isDemo = acct.toUpperCase().startsWith("VRT");
    accounts.push({
      id: acct,
      label: `${acct} (${isDemo ? "Demo" : "Real"})`,
      currency: cur.toUpperCase(),
      isDemo,
      token,
      brokerName: "Deriv",
    });
  }
  return accounts;
}

export async function authorizeDerivToken(
  token: string,
  preferredAppId?: string | null
): Promise<{
  activeAccount: BrokerAccountInfo;
  allAccounts: BrokerAccountInfo[];
}> {
  const appId = preferredAppId || getDerivOAuthAppId() || "1089";
  const ws = await openDerivWs(appId);
  try {
    const authRes = await callDerivRpc(ws, { authorize: token });
    const auth = authRes.authorize;
    if (!auth || !auth.loginid) {
      throw new Error("Deriv authorization returned no trading account.");
    }
    const isDemo = Boolean(auth.is_virtual) || String(auth.loginid).toUpperCase().startsWith("VRT");
    const activeAccount: BrokerAccountInfo = {
      id: String(auth.loginid),
      label: `${auth.loginid} (${isDemo ? "Demo" : "Real"})`,
      currency: String(auth.currency || "USD").toUpperCase(),
      isDemo,
      balance: typeof auth.balance === "number" ? auth.balance : undefined,
      brokerName: "Deriv",
      token,
    };

    const rawList = Array.isArray(auth.account_list) ? auth.account_list : [];
    const allAccounts: BrokerAccountInfo[] =
      rawList.length > 0
        ? rawList
            .filter((item: any) => !item.is_disabled)
            .map((item: any) => {
              const id = String(item.loginid);
              const virt = Boolean(item.is_virtual) || id.toUpperCase().startsWith("VRT");
              return {
                id,
                label: `${id} (${virt ? "Demo" : "Real"})`,
                currency: String(item.currency || "USD").toUpperCase(),
                isDemo: virt,
                balance: id === activeAccount.id ? activeAccount.balance : undefined,
                brokerName: "Deriv",
                token: id === activeAccount.id ? token : undefined,
              };
            })
        : [activeAccount];

    return { activeAccount, allAccounts };
  } finally {
    try {
      ws.close();
    } catch {}
  }
}

export async function executeDerivTrade(
  token: string,
  accountId: string,
  isDemo: boolean,
  trade: TradeExecutionInput
): Promise<TradeExecutionResult> {
  const appId = getDerivOAuthAppId() || "1089";
  const derivSymbol = mapSymbolToDeriv(trade.symbol);
  const ws = await openDerivRpcAndAuth(appId, token);

  try {
    const { auth, ws: authedWs } = ws;
    const currency = String(auth.currency || "USD").toUpperCase();
    const stake = Math.max(1, Math.min(50000, Number(trade.units) || 10));

    // Inspect available contracts for this symbol & currency to pick Multiplier or Rise/Fall cleanly
    let chosenContractType: "MULTUP" | "MULTDOWN" | "CALL" | "PUT" =
      trade.direction === "BUY" ? "MULTUP" : "MULTDOWN";
    let chosenMultiplier: number | undefined;

    try {
      const cf = await callDerivRpc(authedWs, {
        contracts_for: derivSymbol,
        currency,
      });
      const available = Array.isArray(cf?.contracts_for?.available) ? cf.contracts_for.available : [];
      const targetMultType = trade.direction === "BUY" ? "MULTUP" : "MULTDOWN";
      const multEntry = available.find((c: any) => c.contract_type === targetMultType);
      if (multEntry && Array.isArray(multEntry.multiplier_range) && multEntry.multiplier_range.length > 0) {
        chosenContractType = targetMultType;
        // Pick a balanced mid/high multiplier (prefer 100 or 50 or highest <= 100)
        const nums: number[] = multEntry.multiplier_range.map(Number).filter((n: number) => !isNaN(n));
        const preferred = [100, 50, 40, 20, 10, 5].find((p) => nums.includes(p));
        chosenMultiplier = preferred ?? nums[Math.min(nums.length - 1, Math.floor(nums.length / 2))];
      } else {
        const callPut = available.find(
          (c: any) => c.contract_type === (trade.direction === "BUY" ? "CALL" : "PUT")
        );
        if (callPut) {
          chosenContractType = trade.direction === "BUY" ? "CALL" : "PUT";
        }
      }
    } catch {
      // Fallback to CALL/PUT if contracts_for lookup is restricted
      chosenContractType = trade.direction === "BUY" ? "CALL" : "PUT";
    }

    const isMultiplier = chosenContractType === "MULTUP" || chosenContractType === "MULTDOWN";

    const buyParameters: Record<string, unknown> = isMultiplier
      ? {
          contract_type: chosenContractType,
          symbol: derivSymbol,
          amount: stake,
          basis: "stake",
          currency,
          multiplier: chosenMultiplier ?? 50,
          limit_order: {
            take_profit: Math.max(
              1,
              Number((Math.abs(trade.tp1 - trade.entryPrice) * trade.units).toFixed(2))
            ),
            stop_loss: Math.max(
              0.5,
              Math.min(
                stake,
                Number((Math.abs(trade.entryPrice - trade.stopLoss) * trade.units).toFixed(2))
              )
            ),
          },
        }
      : {
          contract_type: chosenContractType,
          symbol: derivSymbol,
          amount: stake,
          basis: "stake",
          currency,
          duration: 5,
          duration_unit: "m",
        };

    let buyRes: any;
    try {
      buyRes = await callDerivRpc(authedWs, {
        buy: 1,
        price: stake,
        parameters: buyParameters,
      });
    } catch (err: any) {
      // If limit_order levels violated broker min distance, retry multiplier without limit_order
      if (isMultiplier && err?.message?.toLowerCase().includes("limit")) {
        const { limit_order: _omit, ...withoutLimits } = buyParameters;
        buyRes = await callDerivRpc(authedWs, {
          buy: 1,
          price: stake,
          parameters: withoutLimits,
        });
      } else {
        throw err;
      }
    }

    const buy = buyRes.buy;
    return {
      broker: "deriv",
      accountId: String(auth.loginid || accountId),
      isDemo,
      orderId: String(buy.contract_id),
      transactionId: String(buy.transaction_id),
      brokerSymbol: derivSymbol,
      side: trade.direction,
      amountOrVolume: `${buy.buy_price} ${currency} (${chosenContractType}${
        chosenMultiplier ? ` x${chosenMultiplier}` : ""
      })`,
      currency,
      balanceAfter: typeof buy.balance_after === "number" ? buy.balance_after : undefined,
      summary: `Deriv ${chosenContractType} #${buy.contract_id} placed on ${derivSymbol} ($${buy.buy_price} ${currency})`,
    };
  } finally {
    try {
      ws.ws.close();
    } catch {}
  }
}

async function openDerivWsAndAuthorize(appId: string, token: string) {
  const ws = await openDerivWs(appId);
  try {
    const authRes = await callDerivRpc(ws, { authorize: token });
    if (!authRes?.authorize) {
      throw new Error("Deriv token authorization failed.");
    }
    return { ws, auth: authRes.authorize };
  } catch (err) {
    try {
      ws.close();
    } catch {}
    throw err;
  }
}
const openDerivRpcAndAuth = openDerivWsAndAuthorize;

// ---------- CTRADER OPEN API JSON WEBSOCKET ENGINE ----------

interface CTraderFrame {
  clientMsgId?: string;
  payloadType: number;
  payload?: any;
}

async function openCTraderWs(isLive: boolean): Promise<WebSocket> {
  const url = isLive ? "wss://live.ctraderapi.com:5036" : "wss://demo.ctraderapi.com:5036";
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      reject(new Error(`Timed out connecting to cTrader Open API (${isLive ? "Live" : "Demo"}).`));
    }, 10000);

    ws.once("open", () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once("error", (err) => {
      clearTimeout(timer);
      reject(new Error(err?.message || "Failed to connect to cTrader WebSocket."));
    });
  });
}

async function callCTraderRpc(
  ws: WebSocket,
  payloadType: number,
  payload: Record<string, unknown>,
  expectedResponseTypes: number[],
  timeoutMs = 12000
): Promise<CTraderFrame> {
  return new Promise((resolve, reject) => {
    const clientMsgId = `vault_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    const timer = setTimeout(() => {
      ws.off("message", onMessage);
      reject(new Error(`cTrader request (${payloadType}) timed out.`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      try {
        const frame = JSON.parse(raw.toString()) as CTraderFrame;
        // Match clientMsgId if present; also catch global error frames for this clientMsgId
        if (frame.clientMsgId && frame.clientMsgId !== clientMsgId) return;
        if (frame.payloadType === 50 || frame.payloadType === 2132 || frame.payloadType === 2142) {
          clearTimeout(timer);
          ws.off("message", onMessage);
          const errDesc =
            frame.payload?.description || frame.payload?.errorCode || "cTrader rejected request";
          reject(new Error(String(errDesc)));
          return;
        }
        if (expectedResponseTypes.includes(frame.payloadType)) {
          clearTimeout(timer);
          ws.off("message", onMessage);
          resolve(frame);
        }
      } catch {
        // ignore unparseable frame
      }
    };

    ws.on("message", onMessage);
    ws.send(JSON.stringify({ clientMsgId, payloadType, payload }));
  });
}

export async function fetchCTraderAccounts(accessToken: string): Promise<BrokerAccountInfo[]> {
  const creds = getCTraderCredentials();
  if (!creds) {
    throw new Error("CTRADER_CLIENT_ID / CTRADER_CLIENT_SECRET are not configured.");
  }

  const ws = await openCTraderWs(false);
  try {
    // 2100 -> 2101 Application Auth
    await callCTraderRpc(
      ws,
      2100,
      { clientId: creds.clientId, clientSecret: creds.clientSecret },
      [2101]
    );

    // 2149 -> 2150 Get Account List by Access Token
    const accListFrame = await callCTraderRpc(
      ws,
      2149,
      { accessToken },
      [2150]
    );

    const rawAccounts = Array.isArray(accListFrame.payload?.ctidTraderAccount)
      ? accListFrame.payload.ctidTraderAccount
      : [];

    if (rawAccounts.length === 0) {
      throw new Error("No cTrader trading accounts found for this profile.");
    }

    const mapped: BrokerAccountInfo[] = rawAccounts.map((acc: any) => {
      const id = String(acc.ctidTraderAccountId);
      const isDemo = !Boolean(acc.isLive);
      const login = acc.traderLogin ? `#${acc.traderLogin}` : id;
      const brokerTitle = acc.brokerTitleSnapshot || "cTrader";
      return {
        id,
        label: `${brokerTitle} ${login} (${isDemo ? "Demo" : "Live"})`,
        currency: "USD",
        isDemo,
        brokerName: brokerTitle,
      };
    });

    // Best-effort balance enrichment for first account via 2102 + 2121
    const first = mapped[0];
    if (first && first.isDemo) {
      try {
        await callCTraderRpc(
          ws,
          2102,
          { ctidTraderAccountId: Number(first.id), accessToken },
          [2103],
          5000
        );
        const traderRes = await callCTraderRpc(
          ws,
          2121,
          { ctidTraderAccountId: Number(first.id) },
          [2122],
          5000
        );
        const trader = traderRes.payload?.trader;
        if (trader && typeof trader.balance === "number") {
          const digits = typeof trader.moneyDigits === "number" ? trader.moneyDigits : 2;
          first.balance = trader.balance / Math.pow(10, digits);
        }
      } catch {
        // Non-fatal if trader details fail
      }
    }

    return mapped;
  } finally {
    try {
      ws.close();
    } catch {}
  }
}

export async function executeCTraderTrade(
  accessToken: string,
  account: BrokerAccountInfo,
  trade: TradeExecutionInput
): Promise<TradeExecutionResult> {
  const creds = getCTraderCredentials();
  if (!creds) {
    throw new Error("CTRADER_CLIENT_ID / CTRADER_CLIENT_SECRET are not configured.");
  }

  const isLive = !account.isDemo;
  const ctid = Number(account.id);
  const ws = await openCTraderWs(isLive);

  try {
    // 1. Application Auth (2100 -> 2101)
    await callCTraderRpc(
      ws,
      2100,
      { clientId: creds.clientId, clientSecret: creds.clientSecret },
      [2101]
    );

    // 2. Account Auth (2102 -> 2103)
    await callCTraderRpc(ws, 2102, { ctidTraderAccountId: ctid, accessToken }, [2103]);

    // 3. Symbol Lookup (2114 -> 2115)
    const symbolsFrame = await callCTraderRpc(
      ws,
      2114,
      { ctidTraderAccountId: ctid, includeArchivedSymbols: false },
      [2115]
    );
    const symbolsList: any[] = Array.isArray(symbolsFrame.payload?.symbol)
      ? symbolsFrame.payload.symbol
      : [];

    const tokens = matchSymbolTokens(trade.symbol);
    const matched = symbolsList.find((s) => {
      const upper = String(s.symbolName || "").toUpperCase();
      return tokens.some((tok) => upper === tok || upper.includes(tok));
    });

    if (!matched || !matched.symbolId) {
      throw new Error(`Symbol ${trade.symbol} is not available on cTrader account ${account.id}.`);
    }

    // 4. Inspect Symbol specs (2116 -> 2117) for exact minVolume/stepVolume
    let volume = Math.max(100, Math.round(trade.units * 100));
    try {
      const specFrame = await callCTraderRpc(
        ws,
        2116,
        { ctidTraderAccountId: ctid, symbolId: [matched.symbolId] },
        [2117],
        6000
      );
      const spec = specFrame.payload?.symbol?.[0];
      if (spec) {
        const minVol = Number(spec.minVolume) || 100;
        const stepVol = Number(spec.stepVolume) || 100;
        const maxVol = Number(spec.maxVolume) || 100_000_000;
        // Convert trade.units reasonably while respecting minVolume & stepVolume
        const desired = Math.max(minVol, Math.round(trade.units * stepVol));
        const snapped = Math.round(desired / stepVol) * stepVol;
        volume = Math.min(maxVol, Math.max(minVol, snapped));
      }
    } catch {
      // keep fallback volume
    }

    // Relative SL/TP in cTrader Open API use 1/100000ths of price distance
    const relTp = Math.max(10, Math.round(Math.abs(trade.tp1 - trade.entryPrice) * 100000));
    const relSl = Math.max(10, Math.round(Math.abs(trade.entryPrice - trade.stopLoss) * 100000));

    // 5. Place Market Order (2106 -> 2126 ExecutionEvent)
    const execFrame = await callCTraderRpc(
      ws,
      2106,
      {
        ctidTraderAccountId: ctid,
        symbolId: matched.symbolId,
        orderType: 1, // MARKET
        tradeSide: trade.direction === "BUY" ? 1 : 2, // 1=BUY, 2=SELL
        volume,
        relativeStopLoss: relSl,
        relativeTakeProfit: relTp,
        comment: `The Vault ${trade.symbol}`,
      },
      [2126],
      15000
    );

    const execPayload = execFrame.payload || {};
    const orderId = String(execPayload.order?.orderId || execPayload.position?.positionId || Date.now());
    const filledPrice = execPayload.order?.executionPrice ?? execPayload.position?.price;

    return {
      broker: "ctrader",
      accountId: account.id,
      isDemo: account.isDemo,
      orderId,
      transactionId: execPayload.deal?.dealId ? String(execPayload.deal.dealId) : undefined,
      brokerSymbol: String(matched.symbolName || trade.symbol),
      side: trade.direction,
      filledPrice: typeof filledPrice === "number" ? filledPrice : undefined,
      amountOrVolume: `${(volume / 100).toFixed(2)} units (vol ${volume})`,
      currency: account.currency || "USD",
      summary: `cTrader Market ${trade.direction} #${orderId} filled on ${matched.symbolName}`,
    };
  } finally {
    try {
      ws.close();
    } catch {}
  }
}
