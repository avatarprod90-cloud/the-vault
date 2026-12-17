import React, { useMemo, useRef, useState, useEffect } from "react";
import { TwelveDataCandle, XAUUSDSignal } from "../signals";
import { ZoomIn, ZoomOut, Layers } from "lucide-react";

interface LiveCandleChartProps {
  candles: TwelveDataCandle[];
  livePrice: number;
  lastSignal: XAUUSDSignal | null;
  interval: string;
  decimals?: number;
}

interface ParsedCandle {
  datetime: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

export default function LiveCandleChart({
  candles,
  livePrice,
  lastSignal,
  interval,
  decimals = 2,
}: LiveCandleChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 900, height: 520 });
  const [visibleCount, setVisibleCount] = useState(30);
  const [showSignalLevels, setShowSignalLevels] = useState(true);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [mouseY, setMouseY] = useState<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDimensions({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Convert newest-first candles to oldest-first and sync the latest candle close/high/low with livePrice
  const parsedCandles = useMemo<ParsedCandle[]>(() => {
    if (!candles || candles.length === 0) return [];
    const chronological = [...candles]
      .reverse()
      .map((c) => ({
        datetime: c.datetime,
        open: parseFloat(c.open),
        high: parseFloat(c.high),
        low: parseFloat(c.low),
        close: parseFloat(c.close),
      }))
      .filter((c) => !isNaN(c.open) && !isNaN(c.high) && !isNaN(c.low) && !isNaN(c.close));

    if (chronological.length > 0 && livePrice > 0) {
      const last = chronological[chronological.length - 1];
      chronological[chronological.length - 1] = {
        ...last,
        close: livePrice,
        high: Math.max(last.high, livePrice),
        low: Math.min(last.low, livePrice),
      };
    }

    return chronological.slice(-visibleCount);
  }, [candles, livePrice, visibleCount]);

  const padding = { top: 28, right: 76, bottom: 32, left: 16 };
  const plotWidth = Math.max(100, dimensions.width - padding.left - padding.right);
  const plotHeight = Math.max(100, dimensions.height - padding.top - padding.bottom);

  // Price bounds including active signal levels when visible
  const { minPrice, maxPrice } = useMemo(() => {
    if (parsedCandles.length === 0) {
      const anchor = livePrice > 0 ? livePrice : 2392.5;
      return { minPrice: anchor - 8, maxPrice: anchor + 8 };
    }

    let min = Infinity;
    let max = -Infinity;
    for (const c of parsedCandles) {
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
    }

    if (livePrice > 0) {
      if (livePrice < min) min = livePrice;
      if (livePrice > max) max = livePrice;
    }

    if (showSignalLevels && lastSignal) {
      const mid = (min + max) / 2;
      const maxSpan = Math.max(40, mid * 0.02);
      const levels = [lastSignal.tp1, lastSignal.tp2, lastSignal.tp3, lastSignal.stopLoss, lastSignal.entryPrice];
      for (const lv of levels) {
        if (lv && !isNaN(lv)) {
          // Only stretch bounds if reasonably close to current candles so chart remains legible
          if (Math.abs(lv - mid) < maxSpan) {
            if (lv < min) min = lv;
            if (lv > max) max = lv;
          }
        }
      }
    }

    const range = Math.max(1.5, max - min);
    const pad = range * 0.14;
    return {
      minPrice: min - pad,
      maxPrice: max + pad,
    };
  }, [parsedCandles, livePrice, showSignalLevels, lastSignal]);

  const priceToY = (price: number) => {
    const ratio = (price - minPrice) / Math.max(0.0001, maxPrice - minPrice);
    return padding.top + plotHeight - ratio * plotHeight;
  };

  const yToPrice = (y: number) => {
    const ratio = (padding.top + plotHeight - y) / Math.max(1, plotHeight);
    return minPrice + ratio * (maxPrice - minPrice);
  };

  // Grid ticks
  const yTicks = useMemo(() => {
    const count = 6;
    const step = (maxPrice - minPrice) / count;
    return Array.from({ length: count + 1 }, (_, idx) => minPrice + idx * step);
  }, [minPrice, maxPrice]);

  // Right margin reserved for future space just like Olymp Trade chart
  const candleAreaWidth = plotWidth * 0.88;
  const slotWidth = parsedCandles.length > 0 ? candleAreaWidth / parsedCandles.length : 12;
  const candleBodyWidth = Math.max(3, Math.min(14, slotWidth * 0.62));

  const currentPrice = livePrice > 0 ? livePrice : parsedCandles[parsedCandles.length - 1]?.close ?? 2392.5;
  const liveY = priceToY(currentPrice);

  const hoveredCandle = hoverIndex !== null ? parsedCandles[hoverIndex] : null;
  const activeDisplayCandle = hoveredCandle || parsedCandles[parsedCandles.length - 1] || null;

  const formatTimeLabel = (dt: string) => {
    if (!dt) return "";
    const parts = dt.split(" ");
    if (parts.length > 1) return parts[1].slice(0, 5);
    return dt.slice(0, 5);
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (y >= padding.top && y <= padding.top + plotHeight && x >= padding.left && x <= padding.left + plotWidth) {
      setMouseY(y);
      const relX = x - padding.left;
      const idx = Math.floor(relX / slotWidth);
      if (idx >= 0 && idx < parsedCandles.length) {
        setHoverIndex(idx);
      } else {
        setHoverIndex(null);
      }
    } else {
      setHoverIndex(null);
      setMouseY(null);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-[#090B0C] select-none overflow-hidden"
    >
      {/* Top-left clean OHLC + Indicator Overlay */}
      <div className="absolute top-3 left-4 z-10 flex flex-wrap items-center gap-3 pointer-events-none">
        {activeDisplayCandle && (
          <div className="flex items-center gap-2.5 bg-[#111516]/90 border border-[#202827] rounded-xl px-3 py-1.5 text-[11px] font-mono tabular-nums backdrop-blur-sm">
            <span className="text-[#899591] font-semibold">{interval}</span>
            <span className="text-[#899591]">O <span className="text-[#F5F7F6]">{activeDisplayCandle.open.toFixed(decimals)}</span></span>
            <span className="text-[#899591]">H <span className="text-[#F5F7F6]">{activeDisplayCandle.high.toFixed(decimals)}</span></span>
            <span className="text-[#899591]">L <span className="text-[#F5F7F6]">{activeDisplayCandle.low.toFixed(decimals)}</span></span>
            <span className="text-[#899591]">C <span className={activeDisplayCandle.close >= activeDisplayCandle.open ? "text-[#00E58A] font-semibold" : "text-[#F05D63] font-semibold"}>{activeDisplayCandle.close.toFixed(decimals)}</span></span>
          </div>
        )}

        {lastSignal && (
          <div className="hidden sm:flex items-center gap-2.5 bg-[#111516]/90 border border-[#202827] rounded-xl px-3 py-1.5 text-[11px] font-mono tabular-nums backdrop-blur-sm">
            <span className="text-[#899591]">
              RSI(14){" "}
              <span className={lastSignal.rsiValue && lastSignal.rsiValue < 40 ? "text-[#00E58A] font-bold" : lastSignal.rsiValue && lastSignal.rsiValue > 60 ? "text-[#F05D63] font-bold" : "text-[#F5F7F6] font-bold"}>
                {lastSignal.rsiValue ?? 50}
              </span>
            </span>
            <span className="text-[#202827]">|</span>
            <span className="text-[#899591]">
              S1 <span className="text-[#00E58A]">${lastSignal.supportLine ?? "—"}</span>
            </span>
            <span className="text-[#899591]">
              R1 <span className="text-[#F05D63]">${lastSignal.resistanceLine ?? "—"}</span>
            </span>
          </div>
        )}
      </div>

      {/* Bottom-left Chart Controls */}
      <div className="absolute bottom-10 left-4 z-10 flex items-center gap-1.5">
        <button
          onClick={() => setVisibleCount((c) => Math.max(12, c - 6))}
          className="w-8 h-8 rounded-lg bg-[#111516]/90 hover:bg-[#171d1e] border border-[#202827] text-[#899591] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer transition-colors"
          title="Zoom In Candles"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => setVisibleCount((c) => Math.min(30, c + 6))}
          className="w-8 h-8 rounded-lg bg-[#111516]/90 hover:bg-[#171d1e] border border-[#202827] text-[#899591] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer transition-colors"
          title="Zoom Out Candles"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => setShowSignalLevels((v) => !v)}
          className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer transition-all ${
            showSignalLevels
              ? "bg-[#111516] border-[#00E58A]/55 text-[#00E58A] shadow-[0_0_12px_rgba(0,229,138,0.16)]"
              : "bg-[#111516]/90 border-[#202827] text-[#899591] hover:text-[#F5F7F6]"
          }`}
          title="Toggle Target & Support Levels on Chart"
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Levels</span>
        </button>
      </div>

      {/* Main SVG Candlestick Canvas */}
      <svg
        width={dimensions.width}
        height={dimensions.height}
        className="block w-full h-full cursor-crosshair"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => {
          setHoverIndex(null);
          setMouseY(null);
        }}
      >
        {/* Subtle Horizontal Gridlines & Y-Axis Labels */}
        {yTicks.map((priceVal, idx) => {
          const y = priceToY(priceVal);
          return (
            <g key={idx}>
              <line
                x1={padding.left}
                y1={y}
                x2={dimensions.width - padding.right}
                y2={y}
                stroke="#141918"
                strokeWidth="1"
              />
              <text
                x={dimensions.width - padding.right + 8}
                y={y + 3.5}
                fill="#899591"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {priceVal.toFixed(decimals)}
              </text>
            </g>
          );
        })}

        {/* Vertical Gridlines & X-Axis Time Labels */}
        {parsedCandles.map((c, i) => {
          if (i % 5 !== 0) return null;
          const x = padding.left + i * slotWidth + slotWidth / 2;
          return (
            <g key={`v-${i}`}>
              <line
                x1={x}
                y1={padding.top}
                x2={x}
                y2={dimensions.height - padding.bottom}
                stroke="#141918"
                strokeWidth="1"
              />
              <text
                x={x}
                y={dimensions.height - 10}
                fill="#899591"
                fontSize="10"
                textAnchor="middle"
                fontFamily="JetBrains Mono, monospace"
              >
                {formatTimeLabel(c.datetime)}
              </text>
            </g>
          );
        })}

        {/* Signal Support / Resistance / TP1-3 / SL Horizontal Guides */}
        {showSignalLevels && lastSignal && (
          <g>
            {[
              { label: "TP3", price: lastSignal.tp3, color: "#00E58A", dash: "4 4", hit: lastSignal.tp3Hit },
              { label: "TP2", price: lastSignal.tp2, color: "#00E58A", dash: "3 4", hit: lastSignal.tp2Hit },
              { label: "TP1", price: lastSignal.tp1, color: "#00E58A", dash: "2 3", hit: lastSignal.tp1Hit },
              { label: "ENTRY", price: lastSignal.entryPrice, color: "#899591", dash: "2 4", hit: false },
              { label: "SL1", price: lastSignal.stopLoss, color: "#F05D63", dash: "4 3", hit: lastSignal.isStoppedOut },
            ].map((lvl) => {
              if (!lvl.price || isNaN(lvl.price)) return null;
              const y = priceToY(lvl.price);
              if (y < padding.top - 10 || y > padding.top + plotHeight + 10) return null;
              return (
                <g key={lvl.label} opacity={lvl.hit ? 0.95 : 0.7}>
                  <line
                    x1={padding.left}
                    y1={y}
                    x2={dimensions.width - padding.right}
                    y2={y}
                    stroke={lvl.color}
                    strokeWidth="1"
                    strokeDasharray={lvl.dash}
                  />
                  <rect
                    x={dimensions.width - padding.right + 4}
                    y={y - 8}
                    width={64}
                    height={16}
                    rx={4}
                    fill="#111516"
                    stroke={lvl.color}
                    strokeWidth="0.75"
                  />
                  <text
                    x={dimensions.width - padding.right + 8}
                    y={y + 3}
                    fill={lvl.color}
                    fontSize="9"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {lvl.label} {lvl.price.toFixed(decimals === 4 ? 4 : 1)}
                  </text>
                </g>
              );
            })}
          </g>
        )}

        {/* Candlesticks */}
        {parsedCandles.map((c, i) => {
          const isUp = c.close >= c.open;
          const color = isUp ? "#00E58A" : "#F05D63";
          const xCenter = padding.left + i * slotWidth + slotWidth / 2;
          const yHigh = priceToY(c.high);
          const yLow = priceToY(c.low);
          const yOpen = priceToY(c.open);
          const yClose = priceToY(c.close);
          const bodyTop = Math.min(yOpen, yClose);
          const bodyHeight = Math.max(1.5, Math.abs(yClose - yOpen));

          return (
            <g key={`${c.datetime}-${i}`}>
              <line
                x1={xCenter}
                y1={yHigh}
                x2={xCenter}
                y2={yLow}
                stroke={color}
                strokeWidth="1.25"
              />
              <rect
                x={xCenter - candleBodyWidth / 2}
                y={bodyTop}
                width={candleBodyWidth}
                height={bodyHeight}
                rx={1.5}
                fill={color}
              />
            </g>
          );
        })}

        {/* Hover Crosshair */}
        {hoverIndex !== null && mouseY !== null && parsedCandles[hoverIndex] && (
          <g pointerEvents="none">
            <line
              x1={padding.left + hoverIndex * slotWidth + slotWidth / 2}
              y1={padding.top}
              x2={padding.left + hoverIndex * slotWidth + slotWidth / 2}
              y2={padding.top + plotHeight}
              stroke="#202827"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              x1={padding.left}
              y1={mouseY}
              x2={dimensions.width - padding.right}
              y2={mouseY}
              stroke="#202827"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <rect
              x={dimensions.width - padding.right + 4}
              y={mouseY - 9}
              width={64}
              height={18}
              rx={4}
              fill="#111516"
              stroke="#202827"
            />
            <text
              x={dimensions.width - padding.right + 36}
              y={mouseY + 3.5}
              fill="#F5F7F6"
              fontSize="10"
              textAnchor="middle"
              fontFamily="JetBrains Mono, monospace"
            >
              {yToPrice(mouseY).toFixed(decimals)}
            </text>
          </g>
        )}

        {/* Current Live Streaming Price Line & Illuminated Marker */}
        <g>
          <line
            x1={padding.left}
            y1={liveY}
            x2={dimensions.width - padding.right}
            y2={liveY}
            stroke="#00E58A"
            strokeWidth="1"
            strokeDasharray="2 3"
            opacity="0.75"
          />
          {parsedCandles.length > 0 && (
            <circle
              cx={padding.left + (parsedCandles.length - 1) * slotWidth + slotWidth / 2}
              cy={liveY}
              r="4"
              fill="#00E58A"
              style={{ filter: "drop-shadow(0 0 6px rgba(0, 229, 138, 0.85))" }}
            />
          )}
          <rect
            x={dimensions.width - padding.right + 4}
            y={liveY - 10}
            width={66}
            height={20}
            rx={4}
            fill="#00E58A"
          />
          <text
            x={dimensions.width - padding.right + 37}
            y={liveY + 3.5}
            fill="#090B0C"
            fontSize="10"
            fontWeight="800"
            textAnchor="middle"
            fontFamily="JetBrains Mono, monospace"
          >
            {currentPrice.toFixed(decimals)}
          </text>
        </g>
      </svg>
    </div>
  );
}
