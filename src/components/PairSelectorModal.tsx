import React from "react";
import { Check, LineChart, Plus, Radio, X } from "lucide-react";
import { EngineStatus, PAIR_CATALOG, SupportedSymbol } from "../signals";

interface PairSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  engineState: EngineStatus;
  onToggleWatch: (symbol: SupportedSymbol) => void;
  onOpenChart: (symbol: SupportedSymbol) => void;
}

export default function PairSelectorModal({
  isOpen,
  onClose,
  engineState,
  onToggleWatch,
  onOpenChart,
}: PairSelectorModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#0D1011] border border-[#202827] rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#202827] bg-[#111516] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#F5F7F6] tracking-tight">Select Trading Pairs</h2>
            <p className="text-[11px] text-[#899591] mt-0.5">
              Selected pairs are automatically added to the Dashboard when a signal pops up
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#171d1e] text-[#899591] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Close pair selector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pair List */}
        <div className="p-4 space-y-2 max-h-[72vh] overflow-y-auto">
          {PAIR_CATALOG.map((meta) => {
            const isWatched = engineState.watchedSymbols.includes(meta.symbol);
            const feed = engineState.pairs[meta.symbol];
            const sig = feed?.signal;
            const hasActiveSignal = Boolean(sig && sig.signal !== "NEUTRAL");
            const livePrice = feed?.livePrice && feed.livePrice > 0 ? feed.livePrice : sig?.entryPrice;

            return (
              <div
                key={meta.symbol}
                className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                  isWatched
                    ? "bg-[#111516] border-[#00E58A]/45 shadow-[0_0_16px_rgba(0,229,138,0.06)]"
                    : "bg-[#090B0C] border-[#202827] hover:border-[#899591]/45"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggleWatch(meta.symbol)}
                  className="flex-1 flex items-center gap-3 text-left min-w-0 cursor-pointer"
                >
                  <div
                    className="w-8 h-8 rounded-full bg-[#0D1011] border border-[#202827] flex items-center justify-center text-xs font-bold font-mono shrink-0"
                    style={{ color: meta.badgeColor }}
                  >
                    {meta.badge}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#F5F7F6]">{meta.symbol}</span>
                      <span className="text-[10px] text-[#899591]">{meta.category}</span>
                      {livePrice && livePrice > 0 && (
                        <span className="text-[11px] font-mono tabular-nums text-[#F5F7F6]/90">
                          ${livePrice.toFixed(meta.decimals)}
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] mt-0.5 flex items-center gap-1.5">
                      {isWatched ? (
                        hasActiveSignal && sig ? (
                          <span
                            className={`font-semibold flex items-center gap-1 ${
                              sig.signal === "BUY" ? "text-[#00E58A]" : "text-[#F05D63]"
                            }`}
                          >
                            <Radio className="w-3 h-3" />
                            <span>{sig.signal} Signal · On Dashboard</span>
                          </span>
                        ) : (
                          <span className="text-amber-400">Watching · Waiting for signal...</span>
                        )
                      ) : (
                        <span className="text-[#899591]">{meta.name}</span>
                      )}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isWatched) {
                        onToggleWatch(meta.symbol);
                      }
                      onOpenChart(meta.symbol);
                      onClose();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0D1011] hover:bg-[#171d1e] border border-[#202827] text-[11px] font-medium text-[#899591] hover:text-[#F5F7F6] flex items-center gap-1 cursor-pointer transition-colors"
                    title={`Open ${meta.symbol} chart`}
                  >
                    <LineChart className="w-3 h-3" />
                    <span>Chart</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleWatch(meta.symbol)}
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center cursor-pointer transition-all ${
                      isWatched
                        ? "bg-[#00E58A] border-[#00E58A] text-[#090B0C]"
                        : "bg-[#111516] border-[#202827] text-[#899591] hover:text-[#F5F7F6] hover:border-[#00E58A]/50"
                    }`}
                    title={isWatched ? `Remove ${meta.symbol} from watchlist` : `Select ${meta.symbol}`}
                  >
                    {isWatched ? <Check className="w-4 h-4 stroke-[2.5]" /> : <Plus className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
