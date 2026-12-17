import React, { useState, useMemo } from "react";
import { JournalTrade, MarketCategory, Asset } from "../types";
import { Trash2, BarChart2, Plus, X } from "lucide-react";
import { getFormattedJHBDateString } from "../utils/timezone";

interface TradeJournalProps {
  trades: JournalTrade[];
  onAddTrade: (trade: Omit<JournalTrade, "id">) => void;
  onDeleteTrade: (id: string) => void;
  activeAsset: Asset;
}

export default function TradeJournal({
  trades,
  onAddTrade,
  onDeleteTrade,
  activeAsset,
}: TradeJournalProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  
  // Local form attributes
  const [symbol, setSymbol] = useState(activeAsset.symbol);
  const [category, setCategory] = useState<MarketCategory>(activeAsset.category);
  const [direction, setDirection] = useState<'BUY' | 'SELL'>('BUY');
  const [entryPrice, setEntryPrice] = useState(activeAsset.price.toString());
  const [exitPrice, setExitPrice] = useState((activeAsset.price * 1.015).toFixed(4));
  const [size, setSize] = useState("100");
  const [notes, setNotes] = useState("");

  const handleCategoryChange = (cat: MarketCategory) => {
    setCategory(cat);
    if (cat === 'Forex') setSymbol('EURUSD');
    else if (cat === 'Crypto') setSymbol('BTCUSD');
    else if (cat === 'Stocks') setSymbol('NVDA');
    else setSymbol('US30');
  };

  const stats = useMemo(() => {
    if (trades.length === 0) {
      return { winRate: 0, totalPnl: 0, avgWin: 0, avgLoss: 0, count: 0 };
    }
    const count = trades.length;
    const wins = trades.filter((t) => t.pnlPercent > 0);
    const winRate = parseFloat(((wins.length / count) * 100).toFixed(1));
    const totalPnl = parseFloat(trades.reduce((acc, t) => acc + t.pnlPercent, 0).toFixed(2));
    
    const winSums = wins.reduce((acc, t) => acc + t.pnlPercent, 0);
    const lossSums = trades.filter((t) => t.pnlPercent <= 0).reduce((acc, t) => acc + t.pnlPercent, 0);

    const avgWin = wins.length > 0 ? parseFloat((winSums / wins.length).toFixed(2)) : 0;
    const avgLoss = (count - wins.length) > 0 ? parseFloat((lossSums / (count - wins.length)).toFixed(2)) : 0;

    return { winRate, totalPnl, avgWin, avgLoss, count };
  }, [trades]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ep = parseFloat(entryPrice) || 0;
    const xp = parseFloat(exitPrice) || 0;
    const sz = parseFloat(size) || 0;

    const rawDiff = direction === 'BUY' ? (xp - ep) : (ep - xp);
    const pnlPercent = ep > 0 ? parseFloat(((rawDiff / ep) * 100).toFixed(2)) : 0;

    onAddTrade({
      symbol,
      category,
      direction,
      entryPrice: ep,
      exitPrice: xp,
      size: sz,
      date: getFormattedJHBDateString(),
      pnlPercent,
      notes: notes || "Manual Execution Setup"
    });

    setNotes("");
    setShowAddForm(false);
  };

  return (
    <div id="vault-dashboard-journal" className="bg-[#0a0a0a] border border-[#222] rounded p-5 flex flex-col space-y-6 font-sans">
      {/* Top Ledger Header */}
      <div className="flex items-center justify-between border-b border-[#222] pb-3 mb-1">
        <div className="flex items-center gap-2.5">
          <BarChart2 className="w-5 h-5 text-[#FFD700]" />
          <div>
            <h3 className="font-sans font-semibold text-xs text-white uppercase tracking-wider">
              SECURITIZED TRADE LEDGER
            </h3>
            <p className="text-[10px] text-gray-500 font-mono">
              Offline Audit Ledger Trail Active
            </p>
          </div>
        </div>
        <button
          id="reveal-add-trade-btn"
          onClick={() => {
            setSymbol(activeAsset.symbol);
            setCategory(activeAsset.category);
            setEntryPrice(activeAsset.price.toString());
            setExitPrice((activeAsset.price * 1.012).toFixed(4));
            setShowAddForm(!showAddForm);
          }}
          className="px-3.5 py-1.5 bg-[#FFD700] hover:bg-[#FFD700]/95 text-black font-sans font-bold text-xs rounded-sm transition-all cursor-pointer flex items-center gap-1.5 shadow"
        >
          {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />} Record Trade
        </button>
      </div>

      {/* Summary KPI Cards Grid is responsive and dense */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {/* Total Return Card */}
        <div className="border border-[#222] bg-[#151515] rounded p-4 flex flex-col justify-between">
          <span className="text-[10px] text-gray-500 font-mono uppercase tracking-wider block">Cumulative ROI</span>
          <span className={`text-xl font-mono font-bold mt-1 block ${stats.totalPnl >= 0 ? "text-green-400" : "text-red-400"}`}>
            {stats.totalPnl >= 0 ? "+" : ""}{stats.totalPnl}%
          </span>
          <span className="text-[9px] text-gray-650 font-mono block mt-1">
            Over {stats.count} completed logs
          </span>
        </div>

        {/* Win Rate Card */}
        <div className="border border-[#222] bg-[#151515] rounded p-4 flex flex-col justify-between">
          <span className="text-[10px] text-gray-500 font-mono uppercase tracking-wider block">Win Ratio</span>
          <span className="text-xl font-mono font-bold text-white mt-1 block">
            {stats.winRate}%
          </span>
          <span className="text-[9px] text-gray-650 font-mono block mt-1">
            {trades.filter((t) => t.pnlPercent > 0).length} wins : {trades.filter((t) => t.pnlPercent <= 0).length} losses
          </span>
        </div>

        {/* Average Gain Card */}
        <div className="border border-[#222] bg-[#151515] rounded p-4 flex flex-col justify-between">
          <span className="text-[10px] text-gray-500 font-mono uppercase tracking-wider block">Average Win</span>
          <span className="text-xl font-mono font-bold text-green-400 mt-1 block">
            +{stats.avgWin}%
          </span>
          <span className="text-[9px] text-gray-650 font-mono block mt-1">
            Profitable positions average
          </span>
        </div>

        {/* Average Loss Card */}
        <div className="border border-[#222] bg-[#151515] rounded p-4 flex flex-col justify-between">
          <span className="text-[10px] text-gray-500 font-mono uppercase tracking-wider block">Average Loss</span>
          <span className="text-xl font-mono font-bold text-red-400 mt-1 block">
            {stats.avgLoss}%
          </span>
          <span className="text-[9px] text-gray-650 font-mono block mt-1">
            Deficit positions average
          </span>
        </div>
      </div>

      {/* Manual Input Recording Form */}
      {showAddForm && (
        <form onSubmit={handleSubmit} className="bg-[#0d0d0d] border border-[#222] rounded p-4 space-y-4 animate-fade-in relative">
          <h4 className="font-sans font-bold text-xs text-white uppercase tracking-newer border-b border-[#222] pb-2">
            Record New Ledger Position
          </h4>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Market Sector</label>
              <select
                id="form-category-select"
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value as MarketCategory)}
                className="w-full bg-[#050505] border border-[#222] rounded-sm py-1.5 px-2.5 text-xs text-gray-300 font-sans focus:outline-none"
              >
                <option value="Forex">Forex</option>
                <option value="Crypto">Crypto</option>
                <option value="Stocks">Stocks</option>
                <option value="Futures">Futures</option>
              </select>
            </div>

            <div>
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Asset Symbol</label>
              <input
                type="text"
                id="form-symbol-input"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                className="w-full bg-[#050505] border border-[#222] rounded-sm py-1.5 px-2.5 text-xs text-white font-mono focus:outline-none focus:border-[#FFD700]"
                required
              />
            </div>

            <div>
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Position Bias</label>
              <div className="grid grid-cols-2 bg-[#050505] rounded p-0.5 border border-[#222]">
                <button
                  type="button"
                  id="form-bias-buy-btn"
                  onClick={() => setDirection('BUY')}
                  className={`py-1 text-xs font-bold rounded cursor-pointer ${direction === 'BUY' ? "bg-green-500/10 border border-green-500/20 text-green-400" : "text-gray-550"}`}
                >
                  BUY
                </button>
                <button
                  type="button"
                  id="form-bias-sell-btn"
                  onClick={() => setDirection('SELL')}
                  className={`py-1 text-xs font-bold rounded cursor-pointer ${direction === 'SELL' ? "bg-red-500/10 border border-red-500/20 text-red-400" : "text-gray-550"}`}
                >
                  SELL
                </button>
              </div>
            </div>

            <div>
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Lot Size / Units</label>
              <input
                type="number"
                id="form-size-input"
                value={size}
                onChange={(e) => setSize(e.target.value)}
                className="w-full bg-[#050505] border border-[#222] rounded-sm py-1.5 px-2.5 text-xs text-white font-mono focus:outline-none focus:border-[#FFD700]"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            <div>
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Entry Value</label>
              <input
                type="number"
                step="any"
                id="form-entry-input"
                value={entryPrice}
                onChange={(e) => setEntryPrice(e.target.value)}
                className="w-full bg-[#050505] border border-[#222] rounded-sm py-1.5 px-2.5 text-xs text-white font-mono focus:outline-none focus:border-[#FFD700]"
                required
              />
            </div>

            <div>
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Exit / Current Value</label>
              <input
                type="number"
                step="any"
                id="form-exit-input"
                value={exitPrice}
                onChange={(e) => setExitPrice(e.target.value)}
                className="w-full bg-[#050505] border border-[#222] rounded-sm py-1.5 px-2.5 text-xs text-white font-mono focus:outline-none focus:border-[#FFD700]"
                required
              />
            </div>

            <div className="col-span-2 md:col-span-1">
              <label className="text-[10px] text-gray-500 font-mono block uppercase mb-1">Narrative Log Notes</label>
              <input
                type="text"
                id="form-notes-input"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Break of daily structure support sweep..."
                className="w-full bg-[#050505] border border-[#222] rounded-sm py-1.5 px-2.5 text-xs text-white font-sans focus:outline-none focus:border-[#FFD700]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              id="form-cancel-btn"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs font-semibold text-gray-400 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              id="form-submit-btn"
              className="px-5 py-2 bg-[#FFD700] hover:bg-[#FFD700]/90 text-black font-sans font-bold text-xs rounded-sm transition-all cursor-pointer shadow-md"
            >
              Commit Log
            </button>
          </div>
        </form>
      )}

      {/* Ledger Positions History List */}
      <div className="overflow-x-auto border border-[#222] rounded bg-[#0a0a0a]">
        {trades.length === 0 ? (
          <div className="py-12 text-center flex flex-col items-center justify-center bg-[#0a0a0a] text-gray-500 text-xs gap-1 leading-relaxed">
            No closed positions logged in audit ledger yet. Add simulated or manual trades to populate analytics.
          </div>
        ) : (
          <table className="w-full text-left font-mono text-xs select-none border-collapse min-w-[650px]">
            <thead className="bg-[#050505] text-gray-400 text-[10px] tracking-wider border-b border-[#222]">
              <tr>
                <th className="p-3">DATE</th>
                <th className="p-3">SYMBOL</th>
                <th className="p-3">SECTOR</th>
                <th className="p-3">DIRECTION</th>
                <th className="p-3 text-right">ENTRY</th>
                <th className="p-3 text-right">EXIT</th>
                <th className="p-3 text-right text-[#FFD700]">PNL (%)</th>
                <th className="p-3">NOTES</th>
                <th className="p-3 text-center">ACTION</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222] bg-[#0a0a0a]/50">
              {trades.map((t) => (
                <tr key={t.id} className="hover:bg-[#111] transition-all">
                  <td className="p-3 text-gray-400 whitespace-nowrap">{t.date}</td>
                  <td className="p-3 text-white font-bold whitespace-nowrap">{t.symbol}</td>
                  <td className="p-3 text-gray-500 text-[10px] whitespace-nowrap uppercase">{t.category}</td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${t.direction === "BUY" ? "bg-green-500/10 text-green-400 border border-green-500/20" : "bg-red-500/10 text-red-400 border border-red-500/20"}`}>
                      {t.direction}
                    </span>
                  </td>
                  <td className="p-3 text-right text-gray-300 whitespace-nowrap">{t.entryPrice}</td>
                  <td className="p-3 text-right text-gray-300 whitespace-nowrap">{t.exitPrice}</td>
                  <td className={`p-3 text-right font-bold whitespace-nowrap ${t.pnlPercent >= 0 ? "text-green-400" : "text-red-400"}`}>
                    {t.pnlPercent >= 0 ? "+" : ""}{t.pnlPercent}%
                  </td>
                  <td className="p-3 text-gray-400 font-sans truncate max-w-[180px]" title={t.notes}>
                    {t.notes}
                  </td>
                  <td className="p-3 text-center">
                    <button
                      id={`delete-trade-btn-${t.id}`}
                      onClick={() => onDeleteTrade(t.id)}
                      className="p-1 hover:bg-[#111] rounded text-gray-600 hover:text-red-400 transition-colors cursor-pointer"
                      title="Purge position"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
