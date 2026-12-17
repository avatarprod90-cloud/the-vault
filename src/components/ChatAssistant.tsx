import React, { useState, useRef, useEffect } from "react";
import { ChatMessage } from "../types";
import { Send, HelpCircle, ArrowUpRight, Search, Globe, RefreshCw } from "lucide-react";

interface ChatAssistantProps {
  symbol: string;
  messages: ChatMessage[];
  onSendMessage: (text: string) => void;
  isSending: boolean;
  onClearHistory?: () => void;
}

export default function ChatAssistant({
  symbol,
  messages,
  onSendMessage,
  isSending,
  onClearHistory,
}: ChatAssistantProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  // Auto scroll to current message
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isSending) return;
    onSendMessage(input.trim());
    setInput("");
  };

  const handleRecommendClick = (text: string) => {
    if (isSending) return;
    onSendMessage(text);
  };

  const recommendPhrases = [
    `Why is ${symbol} moving right now?`,
    `What are the macroeconomic drivers of ${symbol}?`,
    `Are there key support / resistance zones for ${symbol}?`
  ];

  return (
    <div id="vault-dashboard-assistant" className="bg-[#030303] border border-[#121212] rounded flex flex-col h-[580px] relative overflow-hidden font-sans fabric-card-glow">
      {/* Header Panel */}
      <div className="flex items-center justify-between border-b border-[#121212] bg-[#050505] p-4">
        <div className="flex items-center gap-2.5">
          <Globe className="w-4 h-4 text-emerald-400 animate-pulse" />
          <div>
            <h3 className="font-gothic font-bold text-xs tracking-wider text-white uppercase">
              AI MARKET RESEARCH GROUNDING
            </h3>
            <p className="text-[10px] text-gray-500 font-mono uppercase">
              Google Search Grounding Live Link
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {messages.length > 0 && onClearHistory && (
            <button
              type="button"
              id="clear-chat-history-btn"
              onClick={onClearHistory}
              className="text-[9px] hover:text-[#e5c158] bg-[#0a0a0a] hover:bg-[#121212] text-gray-400 border border-[#151515] hover:border-[#222] px-2.5 py-1 rounded-sm transition-all cursor-pointer font-mono tracking-widest uppercase font-bold"
              title="Clear all chat memories across this account"
            >
              Clear Logs
            </button>
          )}
          <span className="font-gothic text-[10px] bg-[#0c0c0c] text-[#e5c158] border border-[#121212] px-2.5 py-1 rounded-sm">
            {symbol} Focus
          </span>
        </div>
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 scrollbar-thin bg-[#020202]">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center px-4">
            <div className="p-3 bg-[#0a0a0a] rounded-full border border-[#121212] mb-3 text-emerald-400">
              <Search className="w-5 h-5" />
            </div>
            <h4 className="font-gothic font-bold text-sm text-white uppercase tracking-wider">
              VAULT COGNITIVE LABORATORY
            </h4>
            <p className="text-xs text-gray-400 max-w-sm mt-1 mb-6 leading-relaxed">
              Ask any research question about global macro policies, industry fundamentals, or order flows. The engine connects with Google Search for live updates.
            </p>

            {/* Quick recommend triggers */}
            <div className="space-y-2 w-full max-w-sm">
              {recommendPhrases.map((text, i) => (
                <button
                  key={i}
                  id={`recommend-phrase-${i}`}
                  onClick={() => handleRecommendClick(text)}
                  className="w-full text-left p-2.5 bg-[#070707] hover:bg-[#0c0c0c] border border-[#121212] hover:border-[#1a1a1a] rounded text-xs text-gray-300 hover:text-white font-sans transition-all cursor-pointer flex items-center justify-between"
                >
                  <span className="truncate">{text}</span>
                  <HelpCircle className="w-3.5 h-3.5 text-gray-600 flex-shrink-0 ml-2" />
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col max-w-[85%] ${
              m.role === "user" ? "ml-auto items-end" : "mr-auto items-start"
            }`}
          >
            {/* Sender tag */}
            <span className="font-mono text-[9px] text-gray-500 mb-1 tracking-wider uppercase">
              {m.role === "user" ? "Trader Terminal" : "Vault Cognitive Link"}
            </span>

            {/* Message Body bubble */}
            <div
              className={`p-3.5 rounded text-xs leading-relaxed ${
                m.role === "user"
                  ? "bg-[#0c0c0c] border border-[#1a1a1a] text-white"
                  : "bg-[#070707] border border-[#121212] text-gray-250"
              }`}
            >
              <div className="space-y-2 whitespace-pre-wrap">
                {m.text}
              </div>

              {/* Citations block */}
              {m.sources && m.sources.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-[#121212] font-mono text-[9px]">
                  <span className="text-gray-500 block uppercase tracking-wider mb-1.5 flex items-center gap-1 font-gothic font-bold">
                    <Globe className="w-3 h-3 text-gray-450" /> Google Search References
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {m.sources.map((src, i) => (
                      <a
                        key={i}
                        href={src.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="bg-[#020202] hover:bg-[#111] border border-[#121212] hover:border-[#1e1e1e] text-gray-400 hover:text-[#e5c158] px-2 py-0.5 rounded transition-all flex items-center gap-1 cursor-pointer max-w-[200px]"
                      >
                        <span className="truncate">{src.title}</span>
                        <ArrowUpRight className="w-2.5 h-2.5 opacity-60 flex-shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}

        {isSending && (
          <div className="flex flex-col items-start max-w-[80%] animate-pulse">
            <span className="font-mono text-[9px] text-gray-550 mb-1 tracking-wider uppercase">
              Vault System Link
            </span>
            <div className="bg-[#070707] border border-[#121212] p-3.5 rounded flex items-center gap-2.5 text-xs text-gray-400 font-mono">
              <RefreshCw className="w-3.5 h-3.5 text-[#e5c158] animate-spin" />
              <span>Querying search indices and analyzing pricing drivers...</span>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Footer input form */}
      <form onSubmit={handleSubmit} className="p-3 bg-[#050505] border-t border-[#121212] flex gap-2">
        <input
          type="text"
          id="chat-input-field"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={`Inquire macro details on ${symbol}...`}
          disabled={isSending}
          className="flex-1 bg-[#020202] border border-[#121212] hover:border-[#222] rounded px-3 py-2 text-xs font-sans text-white placeholder-gray-600 focus:outline-none focus:border-[#e5c158] transition-colors"
        />
        <button
          type="submit"
          id="chat-send-btn"
          disabled={!input.trim() || isSending}
          className="px-3.5 py-2 bg-[#e5c158] hover:bg-[#e5c158]/90 text-black font-gothic font-bold rounded-sm transition-all cursor-pointer disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center col-auto"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
