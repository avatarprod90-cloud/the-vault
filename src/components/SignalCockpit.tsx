import React from "react";
import { TradingSignal, MarketCategory } from "../types";
import { Zap, Target, Shield, Percent, TrendingUp, RefreshCw, Plus, Camera, Download, X, Copy, Check } from "lucide-react";
import html2canvas from "html2canvas";

interface SignalCockpitProps {
  signal: TradingSignal | null;
  onGetSignal: () => void;
  isLoading: boolean;
  symbol: string;
  category: MarketCategory;
  currentPrice: number;
  onQuickJournalAdd?: (direction: 'BUY' | 'SELL', entry: number, sl: number) => void;
}

export default function SignalCockpit({
  signal,
  onGetSignal,
  isLoading,
  symbol,
  category,
  currentPrice,
  onQuickJournalAdd,
}: SignalCockpitProps) {
  
  const cockpitRef = React.useRef<HTMLDivElement>(null);
  const [isCapturing, setIsCapturing] = React.useState(false);
  const [capturedUrl, setCapturedUrl] = React.useState<string | null>(null);
  const [showShareModal, setShowShareModal] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  const handleCapture = async () => {
    if (!cockpitRef.current) return;
    setIsCapturing(true);
    try {
      // Small delay to ensure any dynamic rendering is stable
      await new Promise(resolve => setTimeout(resolve, 200));
      
      const element = cockpitRef.current;
      const canvas = await html2canvas(element, {
        useCORS: true,
        backgroundColor: "#030303",
        scale: 2, // Double DPI snapshot for ultra-premium clarity
        logging: false,
        onclone: (clonedDoc) => {
          // Hide elements marked with data-capture-ignore attribute
          const ignores = clonedDoc.querySelectorAll("[data-capture-ignore]");
          ignores.forEach((el) => {
            (el as HTMLElement).style.display = "none";
          });
          
          // Style adjustments for compiled view
          const container = clonedDoc.getElementById("vault-dashboard-sigcockpit");
          if (container) {
            container.style.border = "1px solid #1a1a1a";
            container.style.borderRadius = "8px";
            container.style.padding = "24px";
          }
        }
      });
      
      const dataUrl = canvas.toDataURL("image/png");
      setCapturedUrl(dataUrl);
      setShowShareModal(true);
    } catch (err) {
      console.error("Failed to compile signal picture card:", err);
    } finally {
      setIsCapturing(false);
    }
  };
  
  const biasLabelColorAndBg = (bias: "Bullish" | "Bearish" | "Neutral") => {
    switch (bias) {
      case "Bullish":
        return {
          bg: "bg-emerald-950/45 border-emerald-500/30 text-emerald-400",
          dots: "bg-emerald-500",
          heading: "BUY / LONG"
        };
      case "Bearish":
        return {
          bg: "bg-rose-950/45 border-rose-500/30 text-rose-400",
          dots: "bg-rose-500",
          heading: "SELL / SHORT"
        };
      case "Neutral":
      default:
        return {
          bg: "bg-[#151515] border-[#222] text-gray-450",
          dots: "bg-gray-500",
          heading: "RANGE BOUND"
        };
    }
  };

  const biasData = signal ? biasLabelColorAndBg(signal.bias) : null;

  return (
    <>
      <div 
        ref={cockpitRef}
        id="vault-dashboard-sigcockpit" 
        className="bg-[#030303] border border-[#121212] rounded p-5 flex flex-col justify-between h-full relative fabric-card-glow font-sans"
      >
        <div>
          {/* Core Header */}
          <div className="flex items-center justify-between border-b border-[#121212] pb-3 mb-4">
            <div className="flex items-center gap-2">
              <div className="w-5 h-5 bg-white rounded-sm flex items-center justify-center shrink-0">
                <div className="w-2.5 h-2.5 bg-black transform rotate-45"></div>
              </div>
              <div className="flex flex-col">
                <h3 className="font-gothic font-bold text-xs text-white uppercase tracking-wider">
                  QUANT INTELLIGENCE SIGNALS
                </h3>
                <span className="text-[7px] text-[#e5c158]/55 font-gothic tracking-widest font-bold -mt-0.5">THE VAULT SECURITY SEALS</span>
              </div>
            </div>
            
            <div className="flex items-center gap-2" data-capture-ignore="true">
              {signal && (
                <button
                  onClick={handleCapture}
                  disabled={isCapturing}
                  className="flex items-center gap-1.5 px-2 py-1 bg-[#101010] hover:bg-[#151515] text-gray-450 hover:text-[#e5c158] border border-[#161616] hover:border-[#333] rounded-sm text-[9px] font-gothic tracking-wider uppercase transition-all cursor-pointer disabled:opacity-50"
                  title="Generate shareable signal snapshot"
                >
                  {isCapturing ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      CAPTURED
                    </>
                  ) : (
                    <>
                      <Camera className="w-3.5 h-3.5" />
                      SHARE PICTURE
                    </>
                  )}
                </button>
              )}
              <span className="font-mono text-[9px] text-[#e5c158]/80 uppercase tracking-widest bg-[#151515]/30 px-1.5 py-0.5 rounded border border-[#222]/30">
                AUTO-ENGAGED
              </span>
            </div>
          </div>

        {/* Signal Trigger Panel */}
        {!signal && !isLoading && (
          <div className="flex flex-col items-center justify-center py-10 px-4 text-center">
            <div className="w-12 h-12 rounded-full bg-[#050505] border border-[#121212] flex items-center justify-center text-gray-600 mb-4 animate-pulse">
              <Zap className="w-5 h-5 text-[#e5c158]" />
            </div>
            <p className="text-xs text-gray-400 max-w-xs mb-5 font-sans leading-relaxed">
              No active AI recommendation scanned for <span className="font-semibold text-white">{symbol}</span>. Trigger the quantitative matrix analysis to simulate immediate institutional signals.
            </p>
            <button
              id="get-ai-signal-init-btn"
              onClick={onGetSignal}
              className="px-6 py-2.5 bg-[#e5c158] hover:bg-[#e5c158]/90 text-black font-gothic font-bold text-xs rounded-sm transition-all cursor-pointer shadow-xl flex items-center gap-2 uppercase tracking-wide"
            >
              Analyze {symbol} Now
            </button>
          </div>
        )}

        {/* Loading Spinner Screen */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <RefreshCw className="w-8 h-8 text-[#FFD700] animate-spin mb-4" />
            <p className="text-xs text-white font-mono animate-pulse">
              CALCULATING LEVEL PROBABILITY MATRICES...
            </p>
            <p className="text-[10px] text-gray-600 font-mono mt-1">
              SCANNING ORDER BOOKS & EXTRAPOLATING DIRECTION
            </p>
          </div>
        )}

        {/* Loaded Signal Display Grid */}
        {signal && !isLoading && (
          <div className="space-y-4">
            {/* Bias Flag Banner */}
            <div className={`p-3 rounded border flex items-center justify-between ${biasData?.bg}`}>
              <div className="flex items-center gap-2.5">
                <span className={`w-2 h-2 rounded-full ${biasData?.dots} animate-pulse`} />
                <span className="text-xs font-mono font-bold tracking-wider">{biasData?.heading} BIAS</span>
              </div>
              <div className="text-right">
                <span className="text-[10px] text-gray-500 font-mono block">CONFIDENCE</span>
                <span className="text-xs font-mono font-bold text-white">{signal.confidence}%</span>
              </div>
            </div>

            {/* Target Details Grid */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-[#050505] p-2.5 rounded border border-[#121212]">
                <span className="text-[10px] text-gray-500 font-gothic flex items-center gap-1 uppercase tracking-tight">
                  <TrendingUp className="w-3 h-3 text-[#e5c158]" /> ENTRY CAP
                </span>
                <span className="text-sm font-mono font-bold text-[#e5c158] block mt-0.5">
                  {signal.entryPrice}
                </span>
              </div>

              <div className="bg-[#050505] p-2.5 rounded border border-[#121212]">
                <span className="text-[10px] text-gray-500 font-gothic flex items-center gap-1 uppercase tracking-tight">
                  <Percent className="w-3 h-3 text-[#e5c158]" /> RISK:REWARD
                </span>
                <span className="text-sm font-mono font-bold text-white block mt-0.5">
                  {signal.riskRewardRatio}
                </span>
              </div>
            </div>

            {/* Take Profits & Stop Loss Stack */}
            <div className="p-3 bg-[#050505] rounded border border-[#121212] space-y-2.5">
              <div className="flex items-center justify-between font-gothic text-xs text-gray-400">
                <span className="flex items-center gap-1 font-bold tracking-tight">
                  <Target className="w-3.5 h-3.5 text-emerald-500" /> TARGET SPREAD
                </span>
                <span className="text-[9px] text-[#e5c158] font-bold uppercase tracking-widest bg-[#151515]/30 px-1 py-0.5 rounded">LEVEL SPREAD</span>
              </div>
              
              <div className="space-y-1.5 font-mono text-xs">
                <div className="flex justify-between bg-[#0a0a0a] border border-[#121212] p-1.5 rounded">
                  <span className="text-emerald-500/80">TP1 (Conservative)</span>
                  <span className="text-emerald-400 font-semibold">{signal.tp1}</span>
                </div>
                <div className="flex justify-between bg-[#0a0a0a] border border-[#121212] p-1.5 rounded">
                  <span className="text-emerald-500/80">TP2 (Intermediate)</span>
                  <span className="text-emerald-400 font-semibold">{signal.tp2}</span>
                </div>
                <div className="flex justify-between bg-[#0a0a0a] border border-[#121212] p-1.5 rounded">
                  <span className="text-emerald-500/80">TP3 (Aggressive)</span>
                  <span className="text-[#e5c158] font-bold">{signal.tp3}</span>
                </div>

                <div className="flex justify-between bg-rose-500/5 px-1.5 py-2 rounded border border-rose-500/10 text-rose-450">
                  <span className="flex items-center gap-1 text-rose-500 font-gothic text-[11px] tracking-tight">
                    <Shield className="w-3 h-3 text-rose-500" /> Protective Stop-Loss
                  </span>
                  <span className="font-semibold text-rose-400">{signal.stopLoss}</span>
                </div>
              </div>
            </div>

            {/* Technical Indicators HUD block */}
            <div className="grid grid-cols-3 gap-2 text-[10px] font-mono">
              <div className="bg-[#050505] border border-[#121212] p-2 rounded text-center">
                <span className="text-gray-500 block uppercase">RSI (14)</span>
                <span className={`font-bold mt-1 block ${signal.indicators.rsi > 70 ? 'text-rose-450' : signal.indicators.rsi < 30 ? 'text-emerald-400' : 'text-gray-300'}`}>
                  {signal.indicators.rsi}
                </span>
               </div>
              <div className="bg-[#050505] border border-[#121212] p-2 rounded text-center col-span-2">
                <span className="text-gray-500 block uppercase">Adaptive EMA Band</span>
                <span className="text-[#e5c158] truncate font-semibold mt-1 block">
                  {signal.indicators.ema}
                </span>
              </div>
            </div>

            {/* Quantitative narrative explanation */}
            <div className="text-xs leading-relaxed text-gray-400 font-sans border-t border-[#121212] pt-3">
              <span className="text-[10px] font-mono text-gray-500 block uppercase tracking-wider mb-1">Vault Analyst Commentary</span>
              {signal.analysis}
            </div>
          </div>
        )}
      </div>

      {/* Primary CTA and Journal Sync Trigger */}
      {signal && !isLoading && (
        <div className="mt-5 pt-3 border-t border-[#121212] flex gap-2.5 shrink-0" data-capture-ignore="true">
          {onQuickJournalAdd && (
            <button
              id="cockpit-journal-quickadd-btn"
              onClick={() => onQuickJournalAdd(
                signal.bias === "Bullish" ? 'BUY' : 'SELL',
                signal.entryPrice,
                signal.stopLoss
              )}
              className="flex-1 py-2 border border-[#1a1a1a] hover:border-[#e5c158] bg-[#0c0c0c] hover:bg-[#121212] text-[#e5c158] font-gothic text-xs rounded-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5 text-[#e5c158]" /> Keep In Journal
            </button>
          )}

          <button
            id="cockpit-get-signal-refresh-btn"
            onClick={onGetSignal}
            className="px-3 py-2 bg-[#0c0c0c] hover:bg-[#121212] text-gray-500 border border-[#1a1a1a] hover:text-white rounded-sm transition-all cursor-pointer flex items-center justify-center"
            title="Recalculate AI Signals"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      </div>

      {/* Premium Share Modal */}
      {showShareModal && capturedUrl && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md flex items-center justify-center z-[999] p-4 transition-all duration-300">
          <div className="bg-[#050505] border border-[#161616] rounded max-w-sm w-full overflow-hidden shadow-2xl relative font-sans flex flex-col">
            
            {/* Modal Header */}
            <div className="p-4 border-b border-[#121212] flex items-center justify-between bg-[#080808]">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-[#e5c158]" />
                <span className="font-gothic font-bold text-xs text-white uppercase tracking-wider">
                  SHARE QUANT SIGNAL CARD
                </span>
              </div>
              <button
                onClick={() => setShowShareModal(false)}
                className="text-gray-400 hover:text-white p-1 hover:bg-[#121212] rounded transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body / Image Preview */}
            <div className="p-5 flex flex-col items-center justify-center bg-[#020202] text-center border-b border-[#121212]">
              <p className="text-[10px] text-gray-400 font-sans mb-4 leading-relaxed max-w-xs">
                Your luxury high-fidelity trading card with full directional metrics and secure verification stamps is ready.
              </p>
              
              <div className="relative border border-[#161616] rounded overflow-hidden bg-[#030303] max-h-[300px] shadow-inner mb-2 group">
                <img 
                  src={capturedUrl} 
                  alt="Vault Signal Tab" 
                  className="max-w-full h-auto object-contain max-h-[290px] block"
                  referrerPolicy="no-referrer"
                />
              </div>
              
              <span className="text-[8px] text-gray-500 font-mono tracking-widest uppercase mb-1">DPI-SCALE: 2.0x (PNG)</span>
            </div>

            {/* Modal Footer Controls */}
            <div className="p-3 bg-[#080808] flex items-center gap-2 justify-end">
              <button
                onClick={async () => {
                  try {
                    const response = await fetch(capturedUrl);
                    const blob = await response.blob();
                    await navigator.clipboard.write([
                      new ClipboardItem({
                        [blob.type]: blob
                      })
                    ]);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  } catch (e) {
                    try {
                      await navigator.clipboard.writeText(capturedUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    } catch (err) {}
                  }
                }}
                className="px-3.5 py-1.5 border border-[#161616] bg-[#0b0b0b] hover:bg-[#121212] text-gray-450 hover:text-[#e5c158] font-gothic text-[10px] font-semibold rounded-sm transition-all cursor-pointer flex items-center gap-1.5"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    COPIED TICKET!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    COPY TO CLIPBOARD
                  </>
                )}
              </button>

              <a
                href={capturedUrl}
                download={`VAULT_SIGNAL_${symbol.replace("/", "_")}_${new Date().toISOString().split('T')[0]}.png`}
                className="px-4 py-1.5 bg-[#e5c158] hover:bg-[#e5c158]/90 text-black font-gothic text-[10px] font-bold rounded-sm transition-all flex items-center gap-1.5 shadow-md"
              >
                <Download className="w-3.5 h-3.5" />
                SAVE CARD
              </a>
            </div>

          </div>
        </div>
      )}
    </>
  );
}
