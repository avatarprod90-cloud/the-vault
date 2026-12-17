import React, { useState, useEffect, useMemo, useRef } from "react";
import { JournalTrade } from "./types";
import { getFormattedJHBDateTime, getFormattedJHBDateString } from "./utils/timezone";
import {
  auth,
  db,
  googleProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
  handleFirestoreError,
  OperationType,
} from "./firebase";
import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
} from "firebase/firestore";
import {
  signalEngine,
  EngineStatus,
  SupportedSymbol,
  getPairMetadata,
} from "./signals";
import LiveCandleChart from "./components/LiveCandleChart";
import SignalDashboard from "./components/SignalDashboard";
import BrokerLinkModal, { BrokerStatusResponse } from "./components/BrokerLinkModal";
import PairSelectorModal from "./components/PairSelectorModal";
import {
  Zap,
  RefreshCw,
  Plus,
  Minus,
  TrendingUp,
  Target,
  Shield,
  Trash2,
  Award,
  X,
  Activity,
  Wifi,
  BookOpen,
  LayoutDashboard,
  Newspaper,
  SlidersHorizontal,
  ExternalLink,
} from "lucide-react";

type DrawerTab = "signals" | "trades" | "news" | "console" | "telemetry" | null;
type MainView = "chart" | "dashboard";

interface MarketNewsItem {
  id: string;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
  category: "Gold & FX" | "Crypto" | "Macro";
  summary: string;
}

const INTERVAL_OPTIONS = [
  { api: "1min", label: "1 min", short: "1m" },
  { api: "5min", label: "5 min", short: "5m" },
  { api: "15min", label: "15 min", short: "15m" },
  { api: "30min", label: "30 min", short: "30m" },
  { api: "1h", label: "1 hour", short: "1h" },
];

export default function App() {
  // Authentication states
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  // Twelve Data Engine states
  const [engineState, setEngineState] = useState<EngineStatus>(signalEngine.getStatus());
  const [consoleLogs, setConsoleLogs] = useState<
    { id: string; time: string; msg: string; type: "info" | "success" | "warn" | "error" | "price" }[]
  >([]);

  // Olymp Trade / Deriv style layout state
  const [mainView, setMainView] = useState<MainView>("chart");
  const [selectedSymbol, setSelectedSymbol] = useState<SupportedSymbol>("XAU/USD");
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab>("signals");
  const [tradeSize, setTradeSize] = useState<number>(10);
  const [isDurationPopoverOpen, setIsDurationPopoverOpen] = useState(false);
  const [popoverTab, setPopoverTab] = useState<"intervals" | "signal">("intervals");

  // Firebase Trade Ledger records (Load from LocalStorage or sync from firestore)
  const [journalTrades, setJournalTrades] = useState<JournalTrade[]>(() => {
    const raw = localStorage.getItem("vault_gold_ledger");
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch (e) {
        return [];
      }
    }
    return [];
  });

  // Clock display info
  const [currentTime, setCurrentTime] = useState("");
  const logsEndRef = useRef<HTMLDivElement>(null);

  // Deriv / cTrader Broker Execution Session
  const [brokerStatus, setBrokerStatus] = useState<BrokerStatusResponse>({
    connected: false,
    provider: null,
    activeAccountId: null,
    authMode: null,
    accounts: [],
  });
  const [isBrokerModalOpen, setIsBrokerModalOpen] = useState(false);
  const [isPairPickerOpen, setIsPairPickerOpen] = useState(false);
  const [isExecutingOrder, setIsExecutingOrder] = useState(false);
  const [newsItems, setNewsItems] = useState<MarketNewsItem[]>([]);
  const [isNewsLoading, setIsNewsLoading] = useState(false);
  const [newsCategoryFilter, setNewsCategoryFilter] = useState<"ALL" | "Gold & FX" | "Crypto">("ALL");
  const [executionToast, setExecutionToast] = useState<{
    type: "success" | "error" | "info";
    title: string;
    detail: string;
  } | null>(null);

  const fetchMarketNews = async (forceRefresh = false) => {
    setIsNewsLoading(true);
    try {
      const res = await fetch(`/api/news${forceRefresh ? "?refresh=1" : ""}`);
      if (res.ok) {
        const data = (await res.json()) as { items?: MarketNewsItem[] };
        if (Array.isArray(data.items)) {
          setNewsItems(data.items);
        }
      }
    } catch {
      // Non-fatal
    } finally {
      setIsNewsLoading(false);
    }
  };

  const showToast = (
    type: "success" | "error" | "info",
    title: string,
    detail: string
  ) => {
    setExecutionToast({ type, title, detail });
    window.setTimeout(() => {
      setExecutionToast((prev) => (prev?.title === title && prev?.detail === detail ? null : prev));
    }, 6500);
  };

  useEffect(() => {
    fetch("/api/broker/status", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: BrokerStatusResponse | null) => {
        if (data) setBrokerStatus(data);
      })
      .catch(() => {
        // Non-fatal on initial load
      });
  }, []);

  // Subscribe to authentication state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      setIsAuthLoading(false);
      if (user) {
        try {
          const profileRef = doc(db, "users", user.uid, "public", "profile");
          await setDoc(profileRef, {
            uid: user.uid,
            displayName: user.displayName || "Anonymous Trader",
            photoURL: user.photoURL || "",
          });
        } catch (err) {
          console.error("Failed to sync user profile in firestore:", err);
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // Sync trades in real-time from Firestore if signed in, fallback/cache locally
  useEffect(() => {
    if (isAuthLoading) return;
    if (!currentUser) {
      const raw = localStorage.getItem("vault_gold_ledger");
      if (raw) {
        try {
          setJournalTrades(JSON.parse(raw));
        } catch (e) {
          setJournalTrades([]);
        }
      } else {
        setJournalTrades([]);
      }
      return;
    }

    const pathStr = `users/${currentUser.uid}/trades`;
    const tradesQuery = query(collection(db, pathStr));
    const unsubscribe = onSnapshot(
      tradesQuery,
      (snapshot) => {
        const list: JournalTrade[] = [];
        snapshot.forEach((docSnap) => {
          list.push(docSnap.data() as JournalTrade);
        });
        list.sort((a, b) => b.id.localeCompare(a.id));
        setJournalTrades(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, pathStr);
      }
    );

    return () => unsubscribe();
  }, [currentUser, isAuthLoading]);

  // Sync LocalStorage whenever trade collection changes (Fallback)
  useEffect(() => {
    localStorage.setItem("vault_gold_ledger", JSON.stringify(journalTrades));
  }, [journalTrades]);

  // Real-time Clock display
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(getFormattedJHBDateTime());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Helper to add custom formatted logs to our background terminal logger
  const logToConsole = (
    msg: string,
    type: "info" | "success" | "warn" | "error" | "price" = "info"
  ) => {
    const timestamp = new Date().toLocaleTimeString("en-US", { hour12: false });
    setConsoleLogs((prev) => [
      ...prev.slice(-49),
      { id: Date.now() + "-" + Math.random(), time: timestamp, msg, type },
    ]);
  };

  // Start Twelve Data Signal Engine & Subscribe to Events
  useEffect(() => {
    logToConsole("Initializing Twelve Data XAU/USD Spot Gold Engine...", "info");
    signalEngine.startEngine();

    let prevWsConnected = false;
    let prevError: string | null = null;
    let lastLoggedPrice = 0;
    const seenSignals: Record<string, number> = {};
    let bootCompleted = false;
    window.setTimeout(() => {
      bootCompleted = true;
    }, 3500);

    signalEngine.subscribe("app-main-view", (status) => {
      setEngineState(status);

      if (status.wsConnected && !prevWsConnected) {
        logToConsole("Twelve Data WebSocket session successfully connected.", "success");
      } else if (!status.wsConnected && prevWsConnected) {
        logToConsole("Twelve Data WebSocket session disconnected.", "warn");
      }
      prevWsConnected = status.wsConnected;

      if (status.livePrice > 0 && status.livePrice !== lastLoggedPrice) {
        const diff = lastLoggedPrice > 0 ? status.livePrice - lastLoggedPrice : 0;
        const arrow = diff >= 0 ? "▲" : "▼";
        const sign = diff >= 0 ? "+" : "";
        lastLoggedPrice = status.livePrice;

        let updateMsg = `Rate Tick: XAU/USD -> $${status.livePrice.toFixed(2)}`;
        if (diff !== 0) {
          updateMsg += ` ${arrow} (${sign}${diff.toFixed(2)} pts)`;
        }
        logToConsole(updateMsg, "price");
      }

      status.watchedSymbols.forEach((sym) => {
        const sig = status.pairs[sym]?.signal;
        if (sig && sig.signal !== "NEUTRAL" && seenSignals[sym] !== sig.sentAt) {
          const isAdditionalAfterBoot = bootCompleted && seenSignals[sym] === undefined;
          seenSignals[sym] = sig.sentAt;
          logToConsole(
            `QUANT ENGINE SIGNAL [${sym}]: ${sig.signal} Entry $${sig.entryPrice} | SL1 $${sig.stopLoss} | TP1 $${sig.tp1}`,
            "success"
          );
          if (isAdditionalAfterBoot) {
            showToast(
              "info",
              `${sym} Signal Popped Up`,
              `${sig.signal} @ $${sig.entryPrice} added to Signals Dashboard.`
            );
          }
        }
      });

      if (status.error && status.error !== prevError) {
        logToConsole(`Twelve Data Notification: ${status.error}`, "error");
      }
      prevError = status.error;
    });

    return () => {
      signalEngine.unsubscribe("app-main-view");
      signalEngine.stopEngine();
    };
  }, []);

  // Scroll console logs to bottom when drawer is open
  useEffect(() => {
    if (activeDrawer === "console" && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [consoleLogs, activeDrawer]);

  // Manual Trigger for Force Recalculating Time Series
  const handleForceRefresh = async () => {
    logToConsole("Manual signal recalculation requested. Querying REST API...", "info");
    const success = await signalEngine.fetchCandles();
    if (success) {
      signalEngine.calculateSignalFromCached(true);
      logToConsole(
        "REST candle refresh completed. Re-applied quantitative comparison and forced a fresh trade signal.",
        "success"
      );
    } else {
      logToConsole("REST candle refresh failed. Signal engine maintaining live estimation.", "warn");
    }
  };

  // Handle Google Login popup cleanly
  const handleSignIn = async () => {
    logToConsole("Initiating Google Account federation handshake via popup...", "info");
    try {
      await signInWithPopup(auth, googleProvider);
      logToConsole("Federated Auth handshake established successfully.", "success");
    } catch (err: any) {
      if (err?.code === "auth/popup-blocked") {
        logToConsole(
          "Handshake Blocked: Browser popup blocker blocked the SSO window. Please allow popups or open app in a new tab.",
          "warn"
        );
      } else if (err?.code === "auth/cancelled-popup-request") {
        logToConsole("Handshake Cancelled: The active link request was closed or superseded.", "warn");
      } else {
        logToConsole(`Federation Handshake warning: ${err?.message || err}`, "warn");
      }
    }
  };

  const activeMeta = useMemo(() => getPairMetadata(selectedSymbol), [selectedSymbol]);

  const activeFeed = engineState.pairs[selectedSymbol];
  const activeCandles = activeFeed?.candles ?? [];
  const activeSignal = activeFeed?.signal ?? null;
  const activeRawLivePrice = activeFeed?.livePrice ?? 0;

  // Log trade position AND execute on linked Deriv / cTrader broker account
  const handleLogTrade = async (overrideDirection?: "BUY" | "SELL") => {
    if (isExecutingOrder) return;
    const signal = activeSignal;
    const live =
      activeRawLivePrice > 0
        ? activeRawLivePrice
        : signal?.entryPrice || activeMeta.fallbackPrice;
    const entry = overrideDirection
      ? parseFloat(live.toFixed(2))
      : signal?.entryPrice || parseFloat(live.toFixed(2));
    const direction: "BUY" | "SELL" =
      overrideDirection || (signal && signal.signal !== "NEUTRAL" ? signal.signal : "BUY");

    const tp1 = signal?.tp1 ?? parseFloat((entry * (direction === "BUY" ? 1.005 : 0.995)).toFixed(2));
    const tp2 = signal?.tp2 ?? parseFloat((entry * (direction === "BUY" ? 1.01 : 0.99)).toFixed(2));
    const tp3 = signal?.tp3 ?? parseFloat((entry * (direction === "BUY" ? 1.015 : 0.985)).toFixed(2));
    const stopLoss = signal?.stopLoss ?? parseFloat((entry * (direction === "BUY" ? 0.995 : 1.005)).toFixed(2));

    let brokerNotePrefix = "";
    if (brokerStatus.connected) {
      setIsExecutingOrder(true);
      logToConsole(
        `Submitting ${direction} order (${tradeSize} ${activeMeta.unit} ${selectedSymbol}) to ${
          brokerStatus.provider === "ctrader" ? "cTrader" : "Deriv"
        } [${brokerStatus.activeAccountId}]...`,
        "info"
      );
      try {
        const resp = await fetch("/api/broker/trade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            symbol: selectedSymbol,
            direction,
            units: tradeSize,
            entryPrice: entry,
            tp1,
            tp2,
            tp3,
            stopLoss,
          }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          throw new Error(data?.error || "Broker execution rejected.");
        }
        if (data.session) {
          setBrokerStatus((prev) => ({ ...data.session, config: prev.config }));
        }
        const exec = data.execution;
        brokerNotePrefix = `[${exec.broker.toUpperCase()} #${exec.orderId}] `;
        logToConsole(exec.summary, "success");
        showToast("success", "Trade Placed & Logged", exec.summary);
      } catch (err: any) {
        const errMsg = err?.message || "Failed to execute broker order.";
        logToConsole(`Broker Execution Error: ${errMsg}`, "error");
        showToast("error", "Broker Order Failed", errMsg);
        setIsExecutingOrder(false);
        return;
      } finally {
        setIsExecutingOrder(false);
      }
    } else {
      showToast(
        "info",
        "Signal Logged Locally",
        "Link Deriv or cTrader via Link Account to place real orders automatically."
      );
    }

    const newTradeId = `vault-trade-${Date.now()}`;
    const newTrade: JournalTrade = {
      id: newTradeId,
      symbol: selectedSymbol,
      category: selectedSymbol === "XAU/USD" ? "Futures" : "Crypto",
      direction,
      entryPrice: entry,
      exitPrice: parseFloat(live.toFixed(2)),
      size: tradeSize,
      date: getFormattedJHBDateString(),
      pnlPercent: 0,
      notes: signal
        ? `${brokerNotePrefix}Vault ${direction} execution | SL: $${signal.stopLoss} | TP1: $${signal.tp1} | TP3: $${signal.tp3} (${engineState.interval}).`
        : `${brokerNotePrefix}Vault ${direction} execution at $${entry}.`,
    };

    if (currentUser) {
      try {
        await setDoc(doc(db, "users", currentUser.uid, "trades", newTradeId), {
          ...newTrade,
          ownerId: currentUser.uid,
        });
        logToConsole(`Synced ${direction} position to cloud ledger: ${newTradeId}`, "success");
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `users/${currentUser.uid}/trades/${newTradeId}`);
      }
    } else {
      setJournalTrades((prev) => [newTrade, ...prev]);
      logToConsole(`Logged ${direction} position (${tradeSize} ${activeMeta.unit} @ $${entry}) to local ledger.`, "success");
    }
  };

  // Remove a position log from journal
  const handleDeleteTrade = async (id: string) => {
    if (currentUser) {
      try {
        await deleteDoc(doc(db, "users", currentUser.uid, "trades", id));
        logToConsole(`Purged position ID ${id} from cloud ledger archives.`, "warn");
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `users/${currentUser.uid}/trades/${id}`);
      }
    } else {
      setJournalTrades((prev) => prev.filter((t) => t.id !== id));
      logToConsole(`Purged position ID ${id} locally.`, "warn");
    }
  };

  // Calculate dynamic current return P&L on all ledger positions
  const ledgerPnlStats = useMemo(() => {
    let totalPnlPoints = 0;
    let winCount = 0;

    journalTrades.forEach((t) => {
      const refPrice = engineState.livePrice > 0 ? engineState.livePrice : t.entryPrice;
      const pointDiff = t.direction === "BUY" ? refPrice - t.entryPrice : t.entryPrice - refPrice;
      totalPnlPoints += pointDiff;
      if (pointDiff > 0) winCount++;
    });

    const rate = journalTrades.length > 0 ? Math.round((winCount / journalTrades.length) * 100) : 100;
    const factorNum = 1.5 + (rate / 100) * 1.5;

    return {
      points: parseFloat(totalPnlPoints.toFixed(2)),
      winRate: Math.max(0, Math.min(100, rate)),
      factor: `1:${factorNum.toFixed(1)}`,
    };
  }, [journalTrades, engineState.livePrice]);

  // Handle active progress bars of targets
  const targetProgress = useMemo(() => {
    if (!activeSignal || !activeRawLivePrice) {
      return { tp1Progress: 0, tp2Progress: 0, tp3Progress: 0, slProgress: 0 };
    }
    const sig = activeSignal;
    const pv = activeRawLivePrice;

    const isBuy = sig.signal === "BUY";
    const totalSlRange = isBuy ? sig.entryPrice - sig.stopLoss : sig.stopLoss - sig.entryPrice;

    const calcPercent = (target: number, isStop: boolean) => {
      if (isStop) {
        const currentDiff = isBuy ? sig.entryPrice - pv : pv - sig.entryPrice;
        return Math.max(0, Math.min(100, Math.round((currentDiff / Math.max(0.01, totalSlRange)) * 100)));
      } else {
        const currentDiff = isBuy ? pv - sig.entryPrice : sig.entryPrice - pv;
        const distanceToTarget = isBuy ? target - sig.entryPrice : sig.entryPrice - target;
        if (currentDiff <= 0) return 0;
        return Math.max(0, Math.min(100, Math.round((currentDiff / Math.max(0.01, distanceToTarget)) * 100)));
      }
    };

    return {
      tp1Progress: calcPercent(sig.tp1, false),
      tp2Progress: calcPercent(sig.tp2, false),
      tp3Progress: calcPercent(sig.tp3, false),
      slProgress: calcPercent(sig.stopLoss, true),
    };
  }, [activeSignal, activeRawLivePrice]);

  const currentIntervalObj =
    INTERVAL_OPTIONS.find((opt) => opt.api === engineState.interval) || INTERVAL_OPTIONS[0];

  const stepInterval = (delta: number) => {
    const idx = INTERVAL_OPTIONS.findIndex((o) => o.api === engineState.interval);
    const nextIdx = Math.max(0, Math.min(INTERVAL_OPTIONS.length - 1, (idx === -1 ? 0 : idx) + delta));
    signalEngine.setIntervalTimeframe(INTERVAL_OPTIONS[nextIdx].api);
  };

  const toggleDrawer = (tab: Exclude<DrawerTab, null>) => {
    setActiveDrawer((prev) => (prev === tab ? null : tab));
  };

  const currentLivePrice =
    activeRawLivePrice > 0
      ? activeRawLivePrice
      : activeSignal?.entryPrice || activeMeta.fallbackPrice;

  // Derived Market Insight metrics & unit-scaled price levels
  const marketInsight = useMemo(() => {
    const sig = activeSignal;
    const rsi = sig?.rsiValue ?? 50;
    const dir = sig?.signal ?? "NEUTRAL";

    // Compute deterministic confidence (50% - 94%) from RSI extremity + target progression
    let confidence = 54;
    if (dir === "BUY") {
      const rsiEdge = Math.max(0, 56 - rsi) * 1.1;
      const tpBonus = sig?.tp1Hit ? 7 : 0;
      confidence = Math.round(Math.min(94, Math.max(62, 68 + rsiEdge + tpBonus)));
    } else if (dir === "SELL") {
      const rsiEdge = Math.max(0, rsi - 44) * 1.1;
      const tpBonus = sig?.tp1Hit ? 7 : 0;
      confidence = Math.round(Math.min(94, Math.max(62, 68 + rsiEdge + tpBonus)));
    } else {
      confidence = Math.round(Math.min(64, Math.max(46, 55 - Math.abs(rsi - 50) * 0.4)));
    }

    const biasLabel = dir === "BUY" ? "BULLISH" : dir === "SELL" ? "BEARISH" : "NEUTRAL";
    const confidenceLabel =
      confidence >= 75 ? "High Confidence" : confidence >= 60 ? "Moderate Confidence" : "Developing Bias";
    const accentColor =
      dir === "BUY" ? "#00E58A" : dir === "SELL" ? "#F05D63" : "#899591";

    // Short-term bias from recent candle momentum vs live spot
    const recentCandles = activeCandles.slice(0, 4);
    let shortTermBias: "Bullish" | "Bearish" | "Neutral" =
      dir === "BUY" ? "Bullish" : dir === "SELL" ? "Bearish" : "Neutral";
    if (recentCandles.length >= 2) {
      const newestClose = currentLivePrice;
      const olderClose = parseFloat(recentCandles[recentCandles.length - 1].close);
      if (!isNaN(olderClose)) {
        if (newestClose > olderClose + 0.15) shortTermBias = "Bullish";
        else if (newestClose < olderClose - 0.15) shortTermBias = "Bearish";
      }
    }

    const midTermBias: "Bullish" | "Bearish" | "Neutral" =
      dir === "BUY" ? "Bullish" : dir === "SELL" ? "Bearish" : "Neutral";

    // Unit-scaled Entry Price, TP1/TP2/TP3 profits, and SL1 loss from entry (react immediately when Units changes)
    const unitEntryPrice = sig ? sig.entryPrice : currentLivePrice;
    const scaledEntryPrice = unitEntryPrice * tradeSize;
    const tp1Profit = sig ? Math.abs(sig.tp1 - unitEntryPrice) * tradeSize : 0;
    const tp2Profit = sig ? Math.abs(sig.tp2 - unitEntryPrice) * tradeSize : 0;
    const tp3Profit = sig ? Math.abs(sig.tp3 - unitEntryPrice) * tradeSize : 0;
    const sl1Loss = sig ? Math.abs(unitEntryPrice - sig.stopLoss) * tradeSize : 0;

    return {
      biasLabel,
      confidence,
      confidenceLabel,
      accentColor,
      shortTermBias,
      midTermBias,
      scaledEntryPrice,
      tp1Profit,
      tp2Profit,
      tp3Profit,
      sl1Loss,
    };
  }, [activeSignal, activeCandles, currentLivePrice, tradeSize]);

  const renderMarketInsightCard = (surfaceBg = "bg-[#111516]") => {
    const arcRadius = 26;
    const gaugeArcLen = (240 / 360) * (2 * Math.PI * arcRadius);
    const filledLen = (marketInsight.confidence / 100) * gaugeArcLen;
    const formatUsd = (val: number) =>
      `$${val.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

    return (
      <div className={`${surfaceBg} border border-[#202827] rounded-xl p-4 space-y-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.28)]`}>
        {/* Card Header */}
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#F5F7F6] tracking-tight">Market Insight</span>
          <span className="text-[11px] font-mono tabular-nums text-[#899591]">
            {tradeSize} {activeMeta.unit}
          </span>
        </div>

        {/* Bias + Confidence Gauge */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] text-[#899591]">Market Bias</div>
            <div
              className="text-lg font-extrabold tracking-tight leading-tight mt-0.5"
              style={{ color: marketInsight.accentColor }}
            >
              {marketInsight.biasLabel}
            </div>
            <div
              className="text-[11px] font-medium mt-0.5"
              style={{ color: marketInsight.accentColor }}
            >
              {marketInsight.confidenceLabel}
            </div>
          </div>

          {/* Radial Gauge */}
          <div className="flex flex-col items-center shrink-0">
            <div className="relative w-[68px] h-[54px] flex items-center justify-center">
              <svg viewBox="0 0 68 58" className="w-full h-full overflow-visible">
                <circle
                  cx="34"
                  cy="34"
                  r={arcRadius}
                  fill="none"
                  stroke="#202827"
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  strokeDasharray={`${gaugeArcLen} ${2 * Math.PI * arcRadius}`}
                  transform="rotate(150 34 34)"
                />
                <circle
                  cx="34"
                  cy="34"
                  r={arcRadius}
                  fill="none"
                  stroke={marketInsight.accentColor}
                  strokeWidth="5.5"
                  strokeLinecap="round"
                  strokeDasharray={`${filledLen} ${2 * Math.PI * arcRadius}`}
                  transform="rotate(150 34 34)"
                  className="transition-all duration-300"
                  style={{ filter: `drop-shadow(0 0 6px ${marketInsight.accentColor}55)` }}
                />
              </svg>
              <span className="absolute top-[20px] text-xs font-bold font-mono tabular-nums text-[#F5F7F6]">
                {marketInsight.confidence}%
              </span>
            </div>
            <span className="text-[10px] text-[#899591] -mt-1">Confidence</span>
          </div>
        </div>

        {/* Short Term / Mid Term Bias */}
        <div className="space-y-2 pt-2.5 border-t border-[#202827] text-[11px]">
          <div className="flex items-start gap-2">
            <span
              className="mt-0.5 text-[9px] leading-none"
              style={{
                color:
                  marketInsight.shortTermBias === "Bullish"
                    ? "#00E58A"
                    : marketInsight.shortTermBias === "Bearish"
                    ? "#F05D63"
                    : "#899591",
              }}
            >
              ▶
            </span>
            <div className="leading-tight">
              <div className="text-[#F5F7F6] font-medium">Short Term (1m-15m)</div>
              <div
                className="font-semibold mt-0.5"
                style={{
                  color:
                    marketInsight.shortTermBias === "Bullish"
                      ? "#00E58A"
                      : marketInsight.shortTermBias === "Bearish"
                      ? "#F05D63"
                      : "#899591",
                }}
              >
                {marketInsight.shortTermBias}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2">
            <span
              className="mt-0.5 text-[9px] leading-none"
              style={{
                color:
                  marketInsight.midTermBias === "Bullish"
                    ? "#00E58A"
                    : marketInsight.midTermBias === "Bearish"
                    ? "#F05D63"
                    : "#899591",
              }}
            >
              ▶
            </span>
            <div className="leading-tight">
              <div className="text-[#F5F7F6] font-medium">Mid Term (30m-1h)</div>
              <div
                className="font-semibold mt-0.5"
                style={{
                  color:
                    marketInsight.midTermBias === "Bullish"
                      ? "#00E58A"
                      : marketInsight.midTermBias === "Bearish"
                      ? "#F05D63"
                      : "#899591",
                }}
              >
                {marketInsight.midTermBias}
              </div>
            </div>
          </div>
        </div>

        {/* Entry Price */}
        <div className="pt-3 border-t border-[#202827] flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-[#899591] tracking-tight">
            Entry Price
          </span>
          <span className="text-lg font-bold font-sans tabular-nums tracking-tight text-[#F5F7F6]">
            {formatUsd(marketInsight.scaledEntryPrice)}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="h-screen bg-[#090B0C] text-[#F5F7F6] font-sans flex overflow-hidden antialiased selection:bg-[#00E58A]/20 selection:text-[#F5F7F6]">
      {/* 1. Far-Left Vertical Icon Rail */}
      <aside className="w-[72px] bg-[#0D1011] border-r border-[#202827] flex flex-col items-center justify-between py-4 shrink-0 z-40">
        <div className="flex flex-col items-center gap-6 w-full">
          {/* Black & White Geometric Vault Shape Logo (click to return to Dashboard) */}
          <button
            onClick={() => {
              setMainView("dashboard");
              setActiveDrawer(null);
            }}
            className="w-10 h-10 bg-[#090B0C] border border-[#00E58A]/70 rounded-xl flex items-center justify-center cursor-pointer shadow-[0_0_16px_rgba(0,229,138,0.22)] hover:border-[#00E58A] hover:shadow-[0_0_20px_rgba(0,229,138,0.34)] transition-all"
            title="The Vault · Back to Dashboard"
          >
            <svg
              className="w-5 h-5 text-white"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect width="18" height="18" x="3" y="3" rx="2" />
              <circle cx="12" cy="12" r="4.5" />
              <circle cx="12" cy="12" r="1.4" fill="currentColor" />
              <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21" />
            </svg>
          </button>

          {/* Vertical Icon Stack (Dashboard above Signals) */}
          <nav className="flex flex-col items-center gap-2 w-full">
            <button
              onClick={() => {
                setMainView("dashboard");
                setActiveDrawer(null);
              }}
              className={`relative w-full py-2.5 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                mainView === "dashboard"
                  ? "text-[#00E58A] bg-[#00E58A]/8"
                  : "text-[#899591] hover:text-[#F5F7F6] hover:bg-[#111516]"
              }`}
            >
              {mainView === "dashboard" && (
                <span className="absolute right-0 top-1.5 bottom-1.5 w-[2px] rounded-l bg-[#00E58A] shadow-[0_0_10px_rgba(0,229,138,0.85)]" />
              )}
              <LayoutDashboard className="w-4.5 h-4.5" />
              <span className="text-[10px] font-medium leading-none">Dashboard</span>
            </button>

            <button
              onClick={() => {
                if (mainView !== "chart") {
                  setMainView("chart");
                  setActiveDrawer("signals");
                } else {
                  toggleDrawer("signals");
                }
              }}
              className={`relative w-full py-2.5 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                mainView === "chart"
                  ? "text-[#00E58A] bg-[#00E58A]/8"
                  : "text-[#899591] hover:text-[#F5F7F6] hover:bg-[#111516]"
              }`}
            >
              {mainView === "chart" && (
                <span className="absolute right-0 top-1.5 bottom-1.5 w-[2px] rounded-l bg-[#00E58A] shadow-[0_0_10px_rgba(0,229,138,0.85)]" />
              )}
              <TrendingUp className="w-4.5 h-4.5" />
              <span className="text-[10px] font-medium leading-none">Signals</span>
            </button>

            <button
              onClick={() => {
                const opening = activeDrawer !== "news";
                toggleDrawer("news");
                if (opening && newsItems.length === 0) {
                  fetchMarketNews();
                }
              }}
              className={`relative w-full py-2.5 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                activeDrawer === "news"
                  ? "text-[#00E58A] bg-[#00E58A]/8"
                  : "text-[#899591] hover:text-[#F5F7F6] hover:bg-[#111516]"
              }`}
            >
              {activeDrawer === "news" && (
                <span className="absolute right-0 top-1.5 bottom-1.5 w-[2px] rounded-l bg-[#00E58A] shadow-[0_0_10px_rgba(0,229,138,0.85)]" />
              )}
              <Newspaper className="w-4.5 h-4.5" />
              <span className="text-[10px] font-medium leading-none">News</span>
            </button>
          </nav>
        </div>

        {/* Bottom Status Indicator on Rail (click to open/close background Vault Node Console) */}
        <button
          onClick={() => toggleDrawer("console")}
          className="flex flex-col items-center gap-1.5 text-[10px] font-medium text-[#899591] hover:text-[#F5F7F6] cursor-pointer transition-colors"
          title={engineState.wsConnected ? "WebSocket Feed Active · Toggle Console" : "REST Estimation Active · Toggle Console"}
        >
          <div
            className={`w-2.5 h-2.5 rounded-full ${
              engineState.wsConnected
                ? "bg-[#00E58A] shadow-[0_0_10px_rgba(0,229,138,0.8)] animate-pulse"
                : "bg-[#F05D63] shadow-[0_0_8px_rgba(240,93,99,0.55)]"
            }`}
          />
          <span>{engineState.wsConnected ? "Live" : "WS"}</span>
        </button>
      </aside>

      {/* 2. Sleek Sliding Drawer Panel */}
      {activeDrawer && (
        <section className="w-[300px] sm:w-[320px] bg-[#0D1011] border-r border-[#202827] flex flex-col shrink-0 z-30 absolute lg:static left-[72px] top-0 bottom-0 shadow-2xl lg:shadow-none">
          {/* Drawer Header */}
          <div className="h-14 px-5 border-b border-[#202827] flex items-center justify-between shrink-0">
            <h2 className="text-base font-semibold text-[#F5F7F6] tracking-tight">
              {activeDrawer === "signals" && "Active Signal"}
              {activeDrawer === "trades" && "Trade Ledger"}
              {activeDrawer === "news" && "Market News"}
              {activeDrawer === "console" && "Vault Node Console"}
              {activeDrawer === "telemetry" && "System & Help"}
            </h2>
            <button
              onClick={() => setActiveDrawer(null)}
              className="w-8 h-8 rounded-lg hover:bg-[#111516] text-[#899591] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer transition-colors"
              aria-label="Close panel"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
            {/* SIGNALS DRAWER */}
            {activeDrawer === "signals" && (
              <>
                {activeSignal ? (
                  <div className="space-y-3.5">
                    {renderMarketInsightCard("bg-[#111516]")}

                    {/* TP1 / TP2 / TP3 / Stop Loss Progression */}
                    <div className="bg-[#111516] border border-[#202827] rounded-xl p-4 space-y-3 font-mono tabular-nums text-xs shadow-[0_8px_24px_rgba(0,0,0,0.28)]">
                      <div className="flex items-center justify-between text-[11px] font-sans font-semibold text-[#F5F7F6]">
                        <span>Target Progression</span>
                        <span className="text-[#899591] font-normal">Persistent</span>
                      </div>

                      {[
                        {
                          label: "TP1",
                          price: activeSignal.tp1,
                          hit: activeSignal.tp1Hit,
                          progress: targetProgress.tp1Progress,
                          barColor: "bg-[#00E58A]",
                          textColor: "text-[#00E58A]",
                        },
                        {
                          label: "TP2",
                          price: activeSignal.tp2,
                          hit: activeSignal.tp2Hit,
                          progress: targetProgress.tp2Progress,
                          barColor: "bg-[#00E58A]",
                          textColor: "text-[#00E58A]",
                        },
                        {
                          label: "TP3",
                          price: activeSignal.tp3,
                          hit: activeSignal.tp3Hit,
                          progress: targetProgress.tp3Progress,
                          barColor: "bg-[#00E58A]",
                          textColor: "text-[#00E58A]",
                        },
                      ].map((tp) => (
                        <div key={tp.label} className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[#899591]">{tp.label}</span>
                            <div className="flex items-center gap-2">
                              <span className={`font-bold ${tp.textColor}`}>${tp.price}</span>
                              <span className="text-[10px] text-[#899591]">
                                {tp.hit ? "HIT ✓" : `${tp.progress}%`}
                              </span>
                            </div>
                          </div>
                          <div className="w-full h-1.5 bg-[#090B0C] rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${tp.barColor} shadow-[0_0_8px_rgba(0,229,138,0.45)]`}
                              style={{ width: `${tp.hit ? 100 : tp.progress}%` }}
                            />
                          </div>
                        </div>
                      ))}

                      <div className="space-y-1 pt-2 border-t border-[#202827]">
                        <div className="flex items-center justify-between">
                          <span className="text-[#F05D63] font-semibold">SL1</span>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[#F05D63]">
                              ${activeSignal.stopLoss}
                            </span>
                            <span className="text-[10px] text-[#899591]">
                              {activeSignal.isStoppedOut ? "BREACHED" : "ACTIVE"}
                            </span>
                          </div>
                        </div>
                        <div className="w-full h-1.5 bg-[#090B0C] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#F05D63] transition-all duration-300"
                            style={{
                              width: `${
                                activeSignal.isStoppedOut ? 100 : targetProgress.slProgress
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        onClick={() => handleLogTrade()}
                        disabled={isExecutingOrder}
                        className="py-2.5 px-3 bg-[#00E58A] hover:bg-[#00cc7a] text-[#090B0C] font-bold text-xs rounded-xl cursor-pointer transition-all shadow-[0_0_16px_rgba(0,229,138,0.22)] disabled:opacity-60 flex items-center justify-center gap-1.5"
                        title={
                          brokerStatus.connected
                            ? `Execute live trade on ${brokerStatus.provider === "ctrader" ? "cTrader" : "Deriv"} & log signal`
                            : "Log signal to ledger (link a broker for live trade execution)"
                        }
                      >
                        {isExecutingOrder && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                        <span>{isExecutingOrder ? "Placing..." : "Log Signal"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsPairPickerOpen(true)}
                        className="py-2.5 px-3 bg-[#111516] hover:bg-[#171d1e] border border-[#202827] hover:border-[#00E58A]/45 text-[#F5F7F6] font-semibold text-xs rounded-xl cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                        title="Select pairs to watch — added to Dashboard when a signal pops up"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#00E58A]" />
                        <span>Pairs ({engineState.watchedSymbols.length})</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#111516] border border-[#202827] rounded-xl p-6 text-center space-y-3">
                    <RefreshCw className="w-6 h-6 text-[#00E58A] animate-spin mx-auto" />
                    <div className="text-sm font-semibold text-[#F5F7F6]">Loading {selectedSymbol} Feed</div>
                    <p className="text-xs text-[#899591]">
                      Computing RSI and Swing Support &amp; Resistance levels from Twelve Data candles.
                    </p>
                  </div>
                )}
              </>
            )}

            {/* TRADES LEDGER DRAWER */}
            {activeDrawer === "trades" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 font-mono tabular-nums">
                  <div className="bg-[#111516] border border-[#202827] rounded-xl p-3">
                    <div className="text-[11px] font-sans text-[#899591]">Ledger P&amp;L</div>
                    <div
                      className={`text-sm font-bold mt-1 ${
                        ledgerPnlStats.points >= 0 ? "text-[#00E58A]" : "text-[#F05D63]"
                      }`}
                    >
                      {ledgerPnlStats.points >= 0 ? "+" : ""}
                      {ledgerPnlStats.points} pts
                    </div>
                  </div>
                  <div className="bg-[#111516] border border-[#202827] rounded-xl p-3">
                    <div className="text-[11px] font-sans text-[#899591]">Win Rate</div>
                    <div className="text-sm font-bold text-[#F5F7F6] mt-1">
                      {ledgerPnlStats.winRate}% ({ledgerPnlStats.factor})
                    </div>
                  </div>
                </div>

                {journalTrades.map((trade) => {
                  const pointsDiff =
                    trade.direction === "BUY"
                      ? currentLivePrice - trade.entryPrice
                      : trade.entryPrice - currentLivePrice;
                  const isGain = pointsDiff >= 0;
                  const monetaryValue = pointsDiff * trade.size;

                  return (
                    <div
                      key={trade.id}
                      className="bg-[#111516] border border-[#202827] rounded-xl p-3.5 space-y-2 group"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold font-mono ${
                              trade.direction === "BUY"
                                ? "bg-[#00E58A]/12 text-[#00E58A]"
                                : "bg-[#F05D63]/14 text-[#F05D63]"
                            }`}
                          >
                            {trade.direction}
                          </span>
                          <span className="text-xs font-bold text-[#F5F7F6]">{trade.symbol}</span>
                        </div>
                        <button
                          onClick={() => handleDeleteTrade(trade.id)}
                          className="text-[#899591] hover:text-[#F05D63] p-1 rounded-lg cursor-pointer transition-colors"
                          title="Delete Trade"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#899591]">
                        <span>Entry ${trade.entryPrice.toFixed(2)}</span>
                        <span>Units {trade.size}</span>
                      </div>

                      <div className="pt-2 border-t border-[#202827] flex items-center justify-between text-xs font-mono tabular-nums">
                        <span className="text-[#899591] font-sans">Live Return</span>
                        <span className={`font-bold ${isGain ? "text-[#00E58A]" : "text-[#F05D63]"}`}>
                          {isGain ? "+" : ""}
                          {monetaryValue.toFixed(2)} pts
                        </span>
                      </div>
                    </div>
                  );
                })}

                {journalTrades.length === 0 && (
                  <div className="bg-[#111516] border border-dashed border-[#202827] rounded-xl p-6 text-center space-y-2">
                    <Award className="w-6 h-6 text-[#899591] mx-auto" />
                    <div className="text-xs font-semibold text-[#F5F7F6]">No Trades Logged Yet</div>
                    <p className="text-[11px] text-[#899591]">
                      Use Log Signal in Active Signal to record a live position.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* NEWS DRAWER */}
            {activeDrawer === "news" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center bg-[#111516] border border-[#202827] rounded-xl p-0.5 text-[11px]">
                    {(["ALL", "Gold & FX", "Crypto"] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setNewsCategoryFilter(cat)}
                        className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                          newsCategoryFilter === cat
                            ? "bg-[#00E58A]/15 text-[#00E58A]"
                            : "text-[#899591] hover:text-[#F5F7F6]"
                        }`}
                      >
                        {cat === "ALL" ? "All" : cat}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => fetchMarketNews(true)}
                    disabled={isNewsLoading}
                    className="p-2 rounded-xl bg-[#111516] hover:bg-[#171d1e] border border-[#202827] text-[#899591] hover:text-[#00E58A] cursor-pointer transition-colors disabled:opacity-50"
                    title="Refresh live headlines"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isNewsLoading ? "animate-spin text-[#00E58A]" : ""}`} />
                  </button>
                </div>

                {isNewsLoading && newsItems.length === 0 ? (
                  <div className="bg-[#111516] border border-[#202827] rounded-xl p-6 text-center space-y-2">
                    <RefreshCw className="w-5 h-5 text-[#00E58A] animate-spin mx-auto" />
                    <div className="text-xs text-[#899591]">Fetching live market headlines...</div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {newsItems
                      .filter((n) => newsCategoryFilter === "ALL" || n.category === newsCategoryFilter)
                      .map((item) => (
                        <a
                          key={item.id}
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block bg-[#111516] hover:bg-[#151b1c] border border-[#202827] hover:border-[#00E58A]/45 rounded-xl p-3.5 space-y-1.5 transition-colors group"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#899591]">
                            <span className="text-[#00E58A] font-semibold">{item.source}</span>
                            <span>
                              {new Date(item.publishedAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-[#F5F7F6] group-hover:text-[#00E58A] leading-snug transition-colors flex items-start justify-between gap-2">
                            <span>{item.title}</span>
                            <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 opacity-50 group-hover:opacity-100" />
                          </div>
                          <p className="text-[11px] text-[#899591] line-clamp-2 leading-relaxed">
                            {item.summary}
                          </p>
                        </a>
                      ))}
                    {!isNewsLoading &&
                      newsItems.filter((n) => newsCategoryFilter === "ALL" || n.category === newsCategoryFilter).length ===
                        0 && (
                        <div className="bg-[#111516] border border-dashed border-[#202827] rounded-xl p-6 text-center space-y-2">
                          <Newspaper className="w-5 h-5 text-[#899591] mx-auto" />
                          <div className="text-xs font-semibold text-[#F5F7F6]">No Headlines Loaded</div>
                          <p className="text-[11px] text-[#899591]">
                            Click refresh above to fetch the latest Gold, Forex, and Crypto headlines.
                          </p>
                        </div>
                      )}
                  </div>
                )}
              </div>
            )}

            {/* CONSOLE DRAWER (always runs in background, click to open/close) */}
            {activeDrawer === "console" && (
              <div className="flex flex-col h-full space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[#899591] flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[#00E58A] shadow-[0_0_8px_rgba(0,229,138,0.75)] animate-pulse" />
                    Background thread active
                  </span>
                  <button
                    onClick={() => setConsoleLogs([])}
                    className="text-[11px] px-2.5 py-1 rounded-lg bg-[#111516] hover:bg-[#171d1e] border border-[#202827] text-[#F5F7F6] cursor-pointer transition-colors"
                  >
                    Clear
                  </button>
                </div>

                <div className="flex-1 min-h-[340px] bg-[#090B0C] border border-[#202827] rounded-xl p-3 font-mono text-[10px] overflow-y-auto space-y-1.5 select-text">
                  {consoleLogs.map((log) => {
                    let textClass = "text-[#899591]";
                    if (log.type === "success") textClass = "text-[#00E58A]";
                    if (log.type === "warn") textClass = "text-amber-400";
                    if (log.type === "error") textClass = "text-[#F05D63] font-bold";
                    if (log.type === "price") textClass = "text-[#00E58A] font-semibold";
                    return (
                      <div key={log.id} className="leading-relaxed border-b border-[#111516] pb-1 last:border-0">
                        <span className="text-[#899591]/60 mr-1.5">[{log.time}]</span>
                        <span className={textClass}>{log.msg}</span>
                      </div>
                    );
                  })}
                  {consoleLogs.length === 0 && (
                    <div className="text-center text-[#899591]/60 py-12">Waiting for engine events...</div>
                  )}
                  <div ref={logsEndRef} />
                </div>
              </div>
            )}

            {/* TELEMETRY / HELP DRAWER */}
            {activeDrawer === "telemetry" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    onClick={handleForceRefresh}
                    className="bg-[#111516] hover:bg-[#171d1e] border border-[#202827] rounded-xl p-3.5 text-left space-y-2 cursor-pointer transition-colors"
                  >
                    <Activity className="w-5 h-5 text-[#00E58A]" />
                    <div>
                      <div className="text-xs font-bold text-[#F5F7F6]">REST Feed</div>
                      <div className="text-[11px] text-[#899591] mt-0.5">
                        {engineState.rateLimited ? "429 Cooldown" : "Cached 45s · Recalc"}
                      </div>
                    </div>
                  </button>

                  <button
                    onClick={() => {
                      logToConsole("Manual WebSocket reset requested...", "info");
                      signalEngine.connectWS();
                    }}
                    className="bg-[#111516] hover:bg-[#171d1e] border border-[#202827] rounded-xl p-3.5 text-left space-y-2 cursor-pointer transition-colors"
                  >
                    <Wifi className="w-5 h-5 text-[#00E58A]" />
                    <div>
                      <div className="text-xs font-bold text-[#F5F7F6]">WebSocket</div>
                      <div className="text-[11px] text-[#899591] mt-0.5">
                        {engineState.wsConnected ? "Connected · Reset" : "Estimation · Retry"}
                      </div>
                    </div>
                  </button>

                  <button
                    onClick={() => setActiveDrawer("signals")}
                    className="bg-[#111516] hover:bg-[#171d1e] border border-[#202827] rounded-xl p-3.5 text-left space-y-2 cursor-pointer transition-colors"
                  >
                    <Target className="w-5 h-5 text-[#00E58A]" />
                    <div>
                      <div className="text-xs font-bold text-[#F5F7F6]">RSI &amp; S&amp;R</div>
                      <div className="text-[11px] text-[#899591] mt-0.5">
                        Tracks TP1, TP2 &amp; TP3 until hit
                      </div>
                    </div>
                  </button>

                  <button
                    onClick={() => setActiveDrawer("console")}
                    className="bg-[#111516] hover:bg-[#171d1e] border border-[#202827] rounded-xl p-3.5 text-left space-y-2 cursor-pointer transition-colors"
                  >
                    <BookOpen className="w-5 h-5 text-[#00E58A]" />
                    <div>
                      <div className="text-xs font-bold text-[#F5F7F6]">Node Logs</div>
                      <div className="text-[11px] text-[#899591] mt-0.5">
                        Inspect live background telemetry
                      </div>
                    </div>
                  </button>
                </div>

                <div className="bg-[#111516] border border-[#202827] rounded-xl p-3.5 space-y-1.5">
                  <div className="text-xs font-bold text-[#F5F7F6] flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-[#00E58A]" />
                    <span>Signal Persistence Rule</span>
                  </div>
                  <p className="text-[11px] text-[#899591] leading-relaxed">
                    Signals use Twelve Data candles with RSI(14) and 20-bar Support/Resistance pivots. An active signal remains locked until TP1, TP2, and TP3 are reached or the protective Support/Resistance line is breached.
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 3. Main Workspace Area (Top Asset Bar + Central View + Right Order Rail) */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Asset & Account Header */}
        <header className="h-14 bg-[#0D1011] border-b border-[#202827] px-5 flex items-center justify-between gap-4 shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setIsPairPickerOpen(true)}
              className="h-9 px-3 bg-[#111516] hover:bg-[#171d1e] border border-[#202827] hover:border-[#00E58A]/45 rounded-xl flex items-center gap-2 text-[#F5F7F6] cursor-pointer transition-colors shrink-0 text-xs font-semibold"
              title="Select pairs to watch and add to Dashboard when a signal pops up"
            >
              <Plus className="w-4 h-4 text-[#00E58A]" />
              <span>{selectedSymbol}</span>
            </button>
          </div>

          {/* Right Header Controls: Time, Sync Status & Link Account */}
          <div className="flex items-center gap-4 shrink-0 font-mono text-[11px] tabular-nums">
            <div className="hidden xl:flex items-center gap-2 text-[#899591]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#00E58A] shadow-[0_0_8px_rgba(0,229,138,0.85)]" />
              <span className="text-[#F5F7F6]">{currentTime || "Syncing..."}</span>
            </div>

            <span className="hidden sm:inline-block text-[10px] font-sans text-[#899591]">
              {brokerStatus.connected
                ? `${brokerStatus.provider === "ctrader" ? "cTrader" : "Deriv"} Armed`
                : currentUser
                ? "Cloud Vault"
                : "Local Vault"}
            </span>

            {brokerStatus.connected ? (
              <button
                onClick={() => setIsBrokerModalOpen(true)}
                className="flex items-center gap-2 px-3.5 py-1.5 bg-[#0D1011] hover:bg-[#00E58A]/10 border border-[#00E58A]/75 text-[#F5F7F6] hover:text-[#00E58A] font-sans font-semibold text-xs rounded-xl shadow-[0_0_16px_rgba(0,229,138,0.22)] transition-all cursor-pointer whitespace-nowrap shrink-0"
                title="Manage linked Deriv / cTrader broker account"
              >
                <span className="w-2 h-2 rounded-full bg-[#00E58A] shadow-[0_0_8px_rgba(0,229,138,0.9)]" />
                <span>
                  {brokerStatus.provider === "ctrader" ? "cTrader" : "Deriv"} · {brokerStatus.activeAccountId}
                </span>
              </button>
            ) : (
              <button
                onClick={() => setIsBrokerModalOpen(true)}
                className="flex items-center gap-1.5 px-4 py-2 bg-[#0D1011] hover:bg-[#00E58A]/10 border border-[#00E58A]/75 text-[#F5F7F6] hover:text-[#00E58A] font-sans font-semibold text-xs rounded-xl shadow-[0_0_16px_rgba(0,229,138,0.22)] hover:shadow-[0_0_20px_rgba(0,229,138,0.34)] transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Zap className="w-3.5 h-3.5 text-[#00E58A]" />
                <span>Link Account</span>
              </button>
            )}
          </div>
        </header>

        {/* Center Chart + Right Control Rail */}
        <div className="flex-1 flex min-h-0 relative">
          {/* Live Candlestick Chart Canvas OR Signals Sparkline Dashboard */}
          <main className="flex-1 relative min-w-0 bg-[#090B0C]">
            {mainView === "dashboard" ? (
              <SignalDashboard
                engineState={engineState}
                onSelectAsset={(sym) => {
                  setSelectedSymbol(sym);
                  setMainView("chart");
                  setActiveDrawer("signals");
                }}
              />
            ) : (
              <LiveCandleChart
                candles={activeCandles}
                livePrice={activeRawLivePrice}
                lastSignal={activeSignal}
                interval={currentIntervalObj.short}
                decimals={activeMeta.decimals}
              />
            )}

            {/* Floating Interval / Signal Config Popover */}
            {isDurationPopoverOpen && (
              <div className="absolute right-3 top-24 z-30 w-[290px] bg-[#111516] border border-[#202827] rounded-2xl p-4 shadow-[0_16px_40px_rgba(0,0,0,0.55)]">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-semibold text-[#F5F7F6]">Signal Horizon</span>
                  <button
                    onClick={() => setIsDurationPopoverOpen(false)}
                    className="text-[#899591] hover:text-[#F5F7F6] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-5 border-b border-[#202827] mb-3.5 text-xs font-medium">
                  <button
                    onClick={() => setPopoverTab("intervals")}
                    className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                      popoverTab === "intervals"
                        ? "border-[#00E58A] text-[#00E58A]"
                        : "border-transparent text-[#899591] hover:text-[#F5F7F6]"
                    }`}
                  >
                    Intervals
                  </button>
                  <button
                    onClick={() => setPopoverTab("signal")}
                    className={`pb-2 border-b-2 transition-colors cursor-pointer ${
                      popoverTab === "signal"
                        ? "border-[#00E58A] text-[#00E58A]"
                        : "border-transparent text-[#899591] hover:text-[#F5F7F6]"
                    }`}
                  >
                    Signal Targets
                  </button>
                </div>

                {popoverTab === "intervals" ? (
                  <div className="grid grid-cols-2 gap-2">
                    {INTERVAL_OPTIONS.map((opt) => {
                      const active = engineState.interval === opt.api;
                      return (
                        <button
                          key={opt.api}
                          onClick={() => {
                            signalEngine.setIntervalTimeframe(opt.api);
                            setIsDurationPopoverOpen(false);
                          }}
                          className={`py-2.5 rounded-xl text-xs font-semibold font-mono cursor-pointer transition-all ${
                            active
                              ? "bg-[#00E58A]/12 text-[#00E58A] border border-[#00E58A]/60 shadow-[0_0_12px_rgba(0,229,138,0.16)]"
                              : "bg-[#0D1011] hover:bg-[#171d1e] text-[#899591] hover:text-[#F5F7F6] border border-[#202827]"
                          }`}
                        >
                          {opt.short}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-2 text-xs font-mono tabular-nums">
                    {activeSignal ? (
                      <>
                        <div className="flex justify-between text-[#899591]">
                          <span>TP1 / TP2 / TP3</span>
                          <span className="text-[#00E58A]">
                            ${activeSignal.tp1} · ${activeSignal.tp2} · $
                            {activeSignal.tp3}
                          </span>
                        </div>
                        <div className="flex justify-between text-[#899591]">
                          <span>Protective SL</span>
                          <span className="text-[#F05D63]">${activeSignal.stopLoss}</span>
                        </div>
                        <button
                          onClick={() => {
                            handleForceRefresh();
                            setIsDurationPopoverOpen(false);
                          }}
                          className="w-full mt-2 py-2 rounded-xl bg-[#00E58A] hover:bg-[#00cc7a] text-[#090B0C] font-sans font-bold cursor-pointer transition-colors"
                        >
                          Force Signal Recalc
                        </button>
                      </>
                    ) : (
                      <div className="text-[#899591] font-sans py-2">Calculating targets...</div>
                    )}
                  </div>
                )}
              </div>
            )}
          </main>

          {/* 4. Right Order & Signal Rail */}
          <aside className="w-[236px] sm:w-[256px] bg-[#0D1011] border-l border-[#202827] p-3.5 flex flex-col justify-between gap-3 shrink-0 z-20 min-h-0">
            <div className="space-y-3.5 overflow-y-auto min-h-0">
              {/* Amount / Units Input & Stepper */}
              <div className="bg-[#111516] border border-[#202827] rounded-2xl p-3 space-y-2.5">
                <div className="px-1">
                  <span className="text-[11px] text-[#899591] block">Units, {activeMeta.unit}</span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={tradeSize}
                    onChange={(e) => setTradeSize(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full bg-transparent text-lg font-bold font-mono tabular-nums text-[#F5F7F6] outline-none mt-0.5"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setTradeSize((s) => Math.max(1, s - 1))}
                    className="h-9 bg-[#0D1011] hover:bg-[#171d1e] border border-[#202827] hover:border-[#00E58A]/40 rounded-xl flex items-center justify-center text-[#899591] hover:text-[#F5F7F6] cursor-pointer transition-colors"
                    aria-label="Decrease units"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setTradeSize((s) => s + 1)}
                    className="h-9 bg-[#0D1011] hover:bg-[#171d1e] border border-[#202827] hover:border-[#00E58A]/40 rounded-xl flex items-center justify-center text-[#899591] hover:text-[#F5F7F6] cursor-pointer transition-colors"
                    aria-label="Increase units"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Interval / Duration Input & Stepper */}
              <div className="bg-[#111516] border border-[#202827] rounded-2xl p-3 space-y-2.5">
                <button
                  onClick={() => setIsDurationPopoverOpen((o) => !o)}
                  className="w-full text-left px-1 cursor-pointer group"
                >
                  <span className="text-[11px] text-[#899591] block">Interval</span>
                  <span className="text-lg font-bold font-mono tabular-nums text-[#F5F7F6] group-hover:text-[#00E58A] transition-colors block mt-0.5">
                    {currentIntervalObj.label}
                  </span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => stepInterval(-1)}
                    className="h-9 bg-[#0D1011] hover:bg-[#171d1e] border border-[#202827] hover:border-[#00E58A]/40 rounded-xl flex items-center justify-center text-[#899591] hover:text-[#F5F7F6] cursor-pointer transition-colors"
                    aria-label="Shorter interval"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => stepInterval(1)}
                    className="h-9 bg-[#0D1011] hover:bg-[#171d1e] border border-[#202827] hover:border-[#00E58A]/40 rounded-xl flex items-center justify-center text-[#899591] hover:text-[#F5F7F6] cursor-pointer transition-colors"
                    aria-label="Longer interval"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* TP1, TP2, TP3 Profits & SL1 Loss from Entry (scales dynamically with Units) */}
              <div className="bg-[#111516] border border-[#202827] rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#899591]">TP Profits from Entry</span>
                  <span className="text-[10px] font-mono tabular-nums text-[#899591]">
                    {tradeSize} {activeMeta.unit}
                  </span>
                </div>

                {activeSignal ? (
                  <div className="space-y-2 font-sans tabular-nums">
                    {[
                      { label: "TP1", profit: marketInsight.tp1Profit, hit: activeSignal.tp1Hit },
                      { label: "TP2", profit: marketInsight.tp2Profit, hit: activeSignal.tp2Hit },
                      { label: "TP3", profit: marketInsight.tp3Profit, hit: activeSignal.tp3Hit },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-[#0D1011] border border-[#202827]"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#899591]">{row.label}</span>
                          {row.hit && <span className="text-[10px] text-[#00E58A] font-bold">✓</span>}
                        </div>
                        <span className="text-sm font-bold text-[#00E58A]">
                          +${row.profit.toLocaleString("en-US", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                    ))}

                    <div className="flex items-center justify-between px-2.5 py-2 rounded-xl bg-[#0D1011] border border-[#F05D63]/35">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-[#F05D63]">SL1</span>
                        {activeSignal.isStoppedOut && (
                          <span className="text-[10px] text-[#F05D63] font-bold">✕</span>
                        )}
                      </div>
                      <span className="text-sm font-bold text-[#F05D63]">
                        -${marketInsight.sl1Loss.toLocaleString("en-US", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-[#899591] py-1">Calculating targets...</div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* Execution Feedback Toast */}
      {executionToast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm bg-[#111516] border border-[#202827] rounded-2xl p-3.5 shadow-[0_16px_40px_rgba(0,0,0,0.65)] flex items-start gap-3">
          <span
            className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
              executionToast.type === "success"
                ? "bg-[#00E58A] shadow-[0_0_8px_rgba(0,229,138,0.85)]"
                : executionToast.type === "error"
                ? "bg-[#F05D63]"
                : "bg-amber-400"
            }`}
          />
          <div className="flex-1 min-w-0">
            <div className="text-xs font-bold text-[#F5F7F6]">{executionToast.title}</div>
            <div className="text-[11px] text-[#899591] mt-0.5 break-words">{executionToast.detail}</div>
          </div>
          <button
            onClick={() => setExecutionToast(null)}
            className="text-[#899591] hover:text-[#F5F7F6] cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Deriv / cTrader Broker Link Modal */}
      <BrokerLinkModal
        isOpen={isBrokerModalOpen}
        onClose={() => setIsBrokerModalOpen(false)}
        brokerStatus={brokerStatus}
        onStatusUpdated={setBrokerStatus}
        onLog={logToConsole}
        currentUser={currentUser}
        onGoogleSignIn={handleSignIn}
        onGoogleSignOut={async () => {
          await signOut(auth);
        }}
      />

      {/* Pair Selector Modal */}
      <PairSelectorModal
        isOpen={isPairPickerOpen}
        onClose={() => setIsPairPickerOpen(false)}
        engineState={engineState}
        onToggleWatch={(sym) => {
          signalEngine.toggleWatchedSymbol(sym);
        }}
        onOpenChart={(sym) => {
          setSelectedSymbol(sym);
          setMainView("chart");
          setActiveDrawer("signals");
        }}
      />
    </div>
  );
}
