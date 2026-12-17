import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  EngineStatus,
  getPairMetadata,
  PairMetadata,
  SupportedSymbol,
  TwelveDataCandle,
  XAUUSDSignal,
} from "../signals";

interface SignalDashboardProps {
  engineState: EngineStatus;
  onSelectAsset: (symbol: SupportedSymbol) => void;
}

interface SignalBoxProps {
  id: string;
  meta: PairMetadata;
  intervalLabel: string;
  livePrice: number;
  signal: XAUUSDSignal | null;
  candles: TwelveDataCandle[];
  nowMs: number;
  onSelect: (symbol: SupportedSymbol) => void;
}

function formatPrice(value: number | undefined, decimals = 2): string {
  if (value === undefined || isNaN(value) || value <= 0) return "—";
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatElapsed(sentAt: number | undefined, nowMs: number): string {
  if (!sentAt || sentAt <= 0) return "Pending";
  const totalSec = Math.max(0, Math.floor((nowMs - sentAt) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m ago`;
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s ago`;
  return `${secs}s ago`;
}

function computeSignalConfidence(signal: XAUUSDSignal | null): number {
  const rsi = signal?.rsiValue ?? 50;
  const dir = signal?.signal ?? "NEUTRAL";
  if (dir === "BUY") {
    const rsiEdge = Math.max(0, 56 - rsi) * 1.1;
    const tpBonus = signal?.tp1Hit ? 7 : 0;
    return Math.round(Math.min(94, Math.max(62, 68 + rsiEdge + tpBonus)));
  }
  if (dir === "SELL") {
    const rsiEdge = Math.max(0, rsi - 44) * 1.1;
    const tpBonus = signal?.tp1Hit ? 7 : 0;
    return Math.round(Math.min(94, Math.max(62, 68 + rsiEdge + tpBonus)));
  }
  return Math.round(Math.min(64, Math.max(46, 55 - Math.abs(rsi - 50) * 0.4)));
}

function buildSmoothCurvePaths(points: number[], width: number, height: number): {
  linePath: string;
  areaPath: string;
} {
  const safePoints = points.length >= 2 ? points : [1, 1.002, 1.001, 1.004, 1.003, 1.006];
  const min = Math.min(...safePoints);
  const max = Math.max(...safePoints);
  const range = Math.max(0.0001, max - min);
  const padTop = 8;
  const padBottom = 10;

  const coords = safePoints.map((p, idx) => {
    const x = (idx / (safePoints.length - 1)) * width;
    const y = height - padBottom - ((p - min) / range) * (height - padTop - padBottom);
    return { x, y };
  });

  if (coords.length < 2) {
    return { linePath: "", areaPath: "" };
  }

  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i === 0 ? i : i - 1];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2 < coords.length ? i + 2 : i + 1];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }

  const area = `${d} L ${width} ${height} L 0 ${height} Z`;
  return { linePath: d, areaPath: area };
}

function formatShortInterval(apiInterval: string): string {
  switch (apiInterval) {
    case "1min":
      return "1m";
    case "5min":
      return "5m";
    case "15min":
      return "15m";
    case "30min":
      return "30m";
    case "1h":
      return "1h";
    case "4h":
      return "4h";
    default:
      return apiInterval;
  }
}

function PairIcon({ meta }: { meta: PairMetadata }) {
  if (meta.assetType === "gold") {
    return (
      <div className="w-8 h-8 rounded-full bg-[#2A200C] border border-[#5B4416]/70 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-[#F4C44E]">
          <path d="M5 14h6l-1 4H4l1-4zm8 0h6l1 4h-6l-1-4zM9 7h6l1.2 4.5H7.8L9 7z" />
        </svg>
      </div>
    );
  }
  if (meta.assetType === "btc") {
    return (
      <div className="w-8 h-8 rounded-full bg-[#2A1C0B] border border-[#6E4414]/70 flex items-center justify-center text-sm font-bold text-[#F7931A] shrink-0">
        ₿
      </div>
    );
  }
  if (meta.assetType === "eth") {
    return (
      <div className="w-8 h-8 rounded-full bg-[#161D2C] border border-[#3B5180]/70 flex items-center justify-center shrink-0">
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-[#8FA8FF]">
          <path d="M12 2L5.5 12.2L12 16l6.5-3.8L12 2zm0 15.3L5.5 13.5L12 22l6.5-8.5L12 17.3z" />
        </svg>
      </div>
    );
  }
  return (
    <div
      className="w-8 h-8 rounded-full bg-[#0D1011] border border-[#202827] flex items-center justify-center text-xs font-bold font-mono shrink-0"
      style={{ color: meta.badgeColor }}
    >
      {meta.badge}
    </div>
  );
}

const SignalBox: React.FC<SignalBoxProps> = ({
  id,
  meta,
  intervalLabel,
  livePrice,
  signal,
  candles,
  nowMs,
  onSelect,
}) => {
  const displayPrice = livePrice > 0 ? livePrice : signal?.entryPrice ?? 0;

  const deltaPct = useMemo(() => {
    if (!signal || !signal.prevClose || displayPrice <= 0) return 0;
    return ((displayPrice - signal.prevClose) / signal.prevClose) * 100;
  }, [displayPrice, signal]);

  const points = useMemo(() => {
    if (!candles || candles.length < 2) {
      return [1, 1.001, 1.003, 1.002, 1.005, 1.004, 1.007, 1.006, 1.009];
    }
    const closes = [...candles]
      .reverse()
      .slice(-20)
      .map((c) => parseFloat(c.close))
      .filter((n) => !isNaN(n));
    if (displayPrice > 0 && closes.length > 0) {
      closes[closes.length - 1] = displayPrice;
    }
    return closes;
  }, [candles, displayPrice]);

  const { linePath, areaPath } = useMemo(() => buildSmoothCurvePaths(points, 360, 82), [points]);

  const areaGradId = `signal-box-area-${id}`;
  const arcGradId = `signal-box-arc-${id}`;
  const isBuy = signal?.signal === "BUY";
  const isSell = signal?.signal === "SELL";
  const dirColor = isBuy ? "#00E58A" : isSell ? "#F05D63" : "#899591";
  const dirBg = isBuy
    ? "rgba(0, 229, 138, 0.14)"
    : isSell
    ? "rgba(240, 93, 99, 0.14)"
    : "rgba(137, 149, 145, 0.12)";
  const elapsedText = formatElapsed(signal?.sentAt, nowMs);
  const confidence = computeSignalConfidence(signal);
  const arcRadius = 24;
  const gaugeArcLen = (240 / 360) * (2 * Math.PI * arcRadius);
  const filledLen = (confidence / 100) * gaugeArcLen;

  return (
    <button
      type="button"
      onClick={() => onSelect(meta.symbol)}
      className="text-left w-full bg-[#111516] border border-[#202827] hover:border-[#00E58A]/50 rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-[0_12px_36px_rgba(0,0,0,0.45)] hover:shadow-[0_0_28px_rgba(0,229,138,0.14)] transition-all duration-200 cursor-pointer"
    >
      {/* Top Header: Icon + Symbol + Signal Badge | Sent Elapsed + Interval */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <PairIcon meta={meta} />

          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-[#F5F7F6] tracking-tight whitespace-nowrap">
              {meta.symbol}
            </span>
            <span
              className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-md leading-tight shrink-0"
              style={{ color: dirColor, backgroundColor: dirBg }}
            >
              {signal ? signal.signal : "SCAN"}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-[#899591] shrink-0 font-mono tabular-nums whitespace-nowrap">
          <span>{elapsedText}</span>
          <span className="text-[#202827]">·</span>
          <span className="inline-flex items-center gap-0.5">
            {intervalLabel}
            <ChevronDown className="w-3 h-3 opacity-75" />
          </span>
        </div>
      </div>

      {/* Hero Row: Large Price + Delta | Glowing Confidence Arc */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[26px] xl:text-[30px] leading-none font-bold font-sans tabular-nums text-[#F5F7F6] tracking-tight truncate">
            {formatPrice(displayPrice, meta.decimals)}
          </div>
          <div
            className="flex items-center gap-1.5 mt-2 text-xs font-semibold tabular-nums"
            style={{ color: deltaPct >= 0 ? "#00E58A" : "#F05D63" }}
          >
            <span className="text-[10px] leading-none">{deltaPct >= 0 ? "▲" : "▼"}</span>
            <span>
              {deltaPct >= 0 ? "+" : ""}
              {deltaPct.toFixed(2)}%
            </span>
          </div>
        </div>

        {/* Confidence Radial Gauge */}
        <div className="flex flex-col items-center shrink-0">
          <div className="relative w-[66px] h-[52px] flex items-center justify-center">
            <svg
              viewBox="0 0 64 56"
              className="w-full h-full overflow-visible"
              style={{ filter: "drop-shadow(0 0 10px rgba(0, 229, 138, 0.35))" }}
            >
              <defs>
                <linearGradient id={arcGradId} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#00C878" />
                  <stop offset="55%" stopColor="#4FFFB0" />
                  <stop offset="100%" stopColor="#00E58A" />
                </linearGradient>
              </defs>
              <circle
                cx="32"
                cy="32"
                r={arcRadius}
                fill="none"
                stroke="#202827"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={`${gaugeArcLen} ${2 * Math.PI * arcRadius}`}
                transform="rotate(150 32 32)"
              />
              <circle
                cx="32"
                cy="32"
                r={arcRadius}
                fill="none"
                stroke={`url(#${arcGradId})`}
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={`${filledLen} ${2 * Math.PI * arcRadius}`}
                transform="rotate(150 32 32)"
                className="transition-all duration-300"
              />
            </svg>
            <span className="absolute top-[19px] text-xs font-bold tabular-nums text-[#F5F7F6]">
              {confidence}%
            </span>
          </div>
          <span className="text-[10px] text-[#899591] -mt-0.5">Confidence</span>
        </div>
      </div>

      {/* Smooth Neon Green Sparkline with Soft Gradient Fill */}
      <div className="pt-0.5">
        <svg viewBox="0 0 360 82" className="w-full h-18 overflow-visible">
          <defs>
            <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#00E58A" stopOpacity="0.34" />
              <stop offset="65%" stopColor="#00E58A" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#00E58A" stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${areaGradId})`} />
          <path
            d={linePath}
            fill="none"
            stroke="#00E58A"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ filter: "drop-shadow(0 0 8px rgba(0, 229, 138, 0.55))" }}
          />
        </svg>
      </div>
    </button>
  );
};

export default function SignalDashboard({ engineState, onSelectAsset }: SignalDashboardProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const shortInterval = formatShortInterval(engineState.interval);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Only show watched pairs whose signal has popped up (BUY or SELL), or waiting state if none active yet
  const activeSignalPairs = useMemo(() => {
    return engineState.watchedSymbols.filter((sym) => {
      const feed = engineState.pairs[sym];
      return feed?.signal && feed.signal.signal !== "NEUTRAL";
    });
  }, [engineState.watchedSymbols, engineState.pairs]);

  const scanningCount = engineState.watchedSymbols.length - activeSignalPairs.length;

  return (
    <div className="h-full w-full overflow-y-auto bg-[#090B0C] p-6 sm:p-8 space-y-6">
      <div className="border-b border-[#202827]/70 pb-4 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#F5F7F6] tracking-tight">Signals Dashboard</h1>
          <p className="text-xs text-[#899591] mt-1">Live Market Signals</p>
        </div>
        {scanningCount > 0 && (
          <div className="text-[11px] text-[#899591] font-mono flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00E58A] animate-pulse" />
            <span>
              Scanning {scanningCount} selected {scanningCount === 1 ? "pair" : "pairs"} for signal...
            </span>
          </div>
        )}
      </div>

      {activeSignalPairs.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 w-full">
          {activeSignalPairs.map((sym) => {
            const meta = getPairMetadata(sym);
            const feed = engineState.pairs[sym];
            return (
              <SignalBox
                key={sym}
                id={sym.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}
                meta={meta}
                intervalLabel={shortInterval}
                livePrice={feed?.livePrice ?? 0}
                signal={feed?.signal ?? null}
                candles={feed?.candles ?? []}
                nowMs={nowMs}
                onSelect={onSelectAsset}
              />
            );
          })}
        </div>
      ) : (
        <div className="bg-[#111516] border border-dashed border-[#202827] rounded-2xl p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-[#F5F7F6]">Waiting for Signals</div>
          <p className="text-xs text-[#899591]">
            Selected pairs will appear here automatically as soon as a live BUY or SELL signal pops up.
          </p>
        </div>
      )}
    </div>
  );
}
