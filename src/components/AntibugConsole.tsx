import React, { useState } from "react";
import { Bug, Wrench, RefreshCw, CheckCircle, Code, Copy, AlertTriangle, ShieldCheck } from "lucide-react";

interface AntibugConsoleProps {
  onNotify: (msg: string) => void;
}

interface AntibugReport {
  explanation: string;
  rootCause: string;
  correctedCode: string;
  preventativeMeasures: string[];
}

const PRESET_ERRORS = [
  {
    label: "Anthropic 401 Authorization (Invalid x-api-key)",
    errorLog: `Anthropic signal API call failed, falling back to simulation: AuthenticationError: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_011CbNAVq39NUygZiYBe5YLR"}
at Function.generate (/app/applet/node_modules/@anthropic-ai/sdk/src/core/error.ts:79:14)`,
    codeSnippet: `const anthropicKey = process.env.ANTHROPIC_API_KEY;
if (isRealApiKey(anthropicKey, "sk-ant-")) {
  anthropic = new Anthropic({ apiKey: anthropicKey });
}`
  },
  {
    label: "TypeScript TS17008: JSX has no corresponding closing tag",
    errorLog: `src/App.tsx(498,10): error TS17008: JSX element 'main' has no corresponding closing tag.
src/App.tsx(506,18): error TS1005: ')' expected.
src/App.tsx(632,17): error TS1005: ')' expected.`,
    codeSnippet: `<main className="flex-1 flex flex-col bg-[#050505] overflow-y-auto">
  <div className="flex-1 p-6 space-y-6">
    <div className="p-4 bg-[#0a0a0a]">
       {/* Active Signal Details... */}
    </div>
  {/* Missing closing main/div tags */}`
  },
  {
    label: "React Infinite Re-render Loop (useEffect dependency)",
    errorLog: `Warning: Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside useEffect, but useEffect does not have the required dependency array or the dependency mutates constantly.`,
    codeSnippet: `useEffect(() => {
  setIsSignalLoading(true);
  fetch("/api/signal", { method: "POST", body: JSON.stringify({ symbol }) })
    .then(r => r.json())
    .then(data => {
      setActiveSignal(data);
      setIsSignalLoading(false);
    });
}, [activeSignal]); // Mutates activeSignal, triggering the effect endlessly`
  },
  {
    label: "WebSocket Disconnected / Reconnection Exhausted",
    errorLog: `[WebSocket] Error connecting to wss://orderbook-stream.vault.internal/v1: WebSocket connection to 'wss://orderbook-stream.vault.internal/v1' failed: Connection timed out. Reconnection attempt 5 of 5 failed.`,
    codeSnippet: `function initOrderBookSocket() {
  const socket = new WebSocket("wss://orderbook-stream.vault.internal/v1");
  socket.onerror = (e) => {
    console.error("Socket error", e);
    // instant reconnect loop without backoff
    initOrderBookSocket();
  };
}`
  }
];

export default function AntibugConsole({ onNotify }: AntibugConsoleProps) {
  const [selectedPresetIndex, setSelectedPresetIndex] = useState<number>(-1);
  const [errorLog, setErrorLog] = useState("");
  const [codeSnippet, setCodeSnippet] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [report, setReport] = useState<AntibugReport | null>(null);

  const handleApplyPreset = (index: number) => {
    setSelectedPresetIndex(index);
    if (index >= 0) {
      setErrorLog(PRESET_ERRORS[index].errorLog);
      setCodeSnippet(PRESET_ERRORS[index].codeSnippet);
    } else {
      setErrorLog("");
      setCodeSnippet("");
    }
  };

  const runAntibugScanner = async () => {
    if (!errorLog.trim()) {
      onNotify("Please enter or select an error log to analyze.");
      return;
    }

    setIsLoading(true);
    setReport(null);

    try {
      const res = await fetch("/api/antibug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          errorLog,
          codeSnippet,
          systemContext: "Client Browser: SPA, Runtime: Vite Node.js Express Server, Theme: Monochrome Luxury"
        })
      });

      if (!res.ok) {
        throw new Error("API analysis request rejected.");
      }

      const data = await res.json();
      setReport(data);
      onNotify("Antibug analysis completed successfully!");
    } catch (e: any) {
      console.error(e);
      onNotify("Failed to contact the dynamic Antibug Intelligence endpoint.");
    } finally {
      setIsLoading(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    onNotify("Diagnostic source code copied to clipboard!");
  };

  return (
    <div id="antibug-console-widget" className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      
      {/* Input Panel Column (2/5) */}
      <div className="lg:col-span-2 space-y-4">
        
        {/* Presets and Selectors */}
        <div className="bg-[#0a0a0a] border border-[#222] rounded p-4">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-[#e5c158]" />
            <h3 className="text-xs font-gothic font-bold text-white uppercase tracking-wider">
              Diagnose Common Exceptions
            </h3>
          </div>
          
          <label className="text-[10px] uppercase font-mono text-gray-400 block mb-1.5">
            Select Error Profile:
          </label>
          <select
            id="error-preset-selector"
            value={selectedPresetIndex}
            onChange={(e) => handleApplyPreset(Number(e.target.value))}
            className="w-full bg-[#020202] text-xs text-gray-300 border border-[#222] rounded px-3 py-2 focus:outline-none focus:border-[#e5c158] transition-colors"
          >
            <option value={-1}>-- Input Custom Bug / Error Log --</option>
            {PRESET_ERRORS.map((err, i) => (
              <option key={i} value={i}>
                {err.label}
              </option>
            ))}
          </select>
        </div>

        {/* Console Workspace */}
        <div className="bg-[#0a0a0a] border border-[#222] rounded p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-[#1c1c1c] pb-2">
            <div className="flex items-center gap-2">
              <Bug className="w-4 h-4 text-rose-500" />
              <span className="text-[10px] font-bold font-mono text-white uppercase tracking-wider">
                RAW EXCEPTION & CONSOLE FEED
              </span>
            </div>
            <span className="text-[8px] bg-[#1a1010] text-rose-400 border border-rose-950/40 px-1.5 py-0.5 rounded font-mono">
              STATE: INPUT
            </span>
          </div>

          <div>
            <label className="text-[10px] uppercase font-mono text-gray-500 block mb-1">
              Terminal Log / Stack Trace:
            </label>
            <textarea
              id="antibug-error-log-input"
              value={errorLog}
              onChange={(e) => setErrorLog(e.target.value)}
              placeholder="Paste terminal exception lines, build failures, or API reject codes here..."
              rows={4}
              className="w-full bg-[#020202] text-xs font-mono text-gray-300 border border-[#222] hover:border-[#2e2e2e] focus:border-[#e5c158] rounded p-2.5 focus:outline-none transition-colors scrollbar-none"
            />
          </div>

          <div>
            <label className="text-[10px] uppercase font-mono text-gray-500 block mb-1">
              Associated Source Code Snippet (Optional):
            </label>
            <textarea
              id="antibug-code-snippet-input"
              value={codeSnippet}
              onChange={(e) => setCodeSnippet(e.target.value)}
              placeholder="Paste the suspected broken code block, parameters, or schema configurations here..."
              rows={5}
              className="w-full bg-[#020202] text-xs font-mono text-gray-300 border border-[#222] hover:border-[#2e2e2e] focus:border-[#e5c158] rounded p-2.5 focus:outline-none transition-colors scrollbar-none"
            />
          </div>

          <button
            id="trigger-antibug-analysis-btn"
            onClick={runAntibugScanner}
            disabled={isLoading || !errorLog.trim()}
            className="w-full py-2.5 px-4 bg-[#e5c158] hover:bg-[#e5c158]/90 text-black font-gothic font-bold text-xs rounded transition-all cursor-pointer shadow-md flex items-center justify-center gap-2 uppercase tracking-wide disabled:opacity-35"
          >
            {isLoading ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin text-black" />
                <span>Scanning Core Code & Compilation Graphs...</span>
              </>
            ) : (
              <>
                <Wrench className="w-4 h-4 text-black" />
                <span>Run Antibug Diagnostic Compiler</span>
              </>
            )}
          </button>
        </div>

      </div>

      {/* Output Panel Column (3/5) */}
      <div className="lg:col-span-3">
        
        <div className="bg-[#0a0a0a] border border-[#222] rounded min-h-[500px] flex flex-col overflow-hidden">
          
          {/* Output Header */}
          <div className="flex items-center justify-between border-b border-[#222] bg-[#0c0c0c] p-4 shrink-0">
            <div className="flex items-center gap-2">
              <div className="w-5 h-5 bg-[#e5c158] rounded-sm flex items-center justify-center">
                <div className="w-2.5 h-2.5 bg-black transform rotate-45 animate-spin-slow"></div>
              </div>
              <div>
                <h3 className="font-gothic font-bold text-xs text-white uppercase tracking-wider mt-0.5">
                  GEMINI AI SECURITY & ANTIBUG COMPILER
                </h3>
                <span className="text-[8px] text-emerald-450 font-mono uppercase block -mt-0.5 tracking-wider">
                  Active Shield powered by Google Gemini SDK
                </span>
              </div>
            </div>

            {report && (
              <span className="text-[9px] bg-emerald-950/55 text-emerald-400 border border-emerald-900/30 px-2 py-0.5 rounded font-mono uppercase font-bold animate-pulse">
                GEMINI RESOLVED
              </span>
            )}
          </div>

          {/* Output Content */}
          <div className="flex-1 p-5 overflow-y-auto space-y-5 bg-[#030303]/40">
            
            {!report && !isLoading && (
              <div className="flex flex-col items-center justify-center h-full text-center py-16 px-4">
                <Bug className="w-10 h-10 text-gray-700 mb-3 animate-pulse" />
                <h4 className="font-gothic font-bold text-xs text-white uppercase tracking-wider">
                  Awaiting Gemini Security & Repair Trigger
                </h4>
                <p className="text-xs text-gray-500 max-w-sm mt-1 mb-0 leading-relaxed">
                  Select an error profile from presets on the left or paste an error log from your runtime console to invoke Google's raw cognitive intelligence for real-time compilation repairs.
                </p>
              </div>
            )}

            {isLoading && (
              <div className="flex flex-col items-center justify-center h-full text-center py-16 px-4 space-y-3">
                <RefreshCw className="w-8 h-8 text-[#e5c158] animate-spin" />
                <p className="text-xs text-[#e5c158] font-mono uppercase tracking-widest animate-pulse">
                  RECONSTRUCTING COGNITIVE COMPILER GRAPH...
                </p>
                <p className="text-[10px] text-gray-500 max-w-xs font-mono">
                  Accessing structural tokens, diagnosing dependency patterns, and drafting modular resolutions.
                </p>
              </div>
            )}

            {report && !isLoading && (
              <div className="space-y-5 animate-fadeIn">
                
                {/* Root Cause Box */}
                <div className="p-3 bg-red-950/10 border border-red-500/20 rounded">
                  <div className="flex items-center gap-2 text-rose-400 text-[10px] font-mono font-bold uppercase mb-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                    ROOT CAUSE DIAGNOSTIC SIGNATURE
                  </div>
                  <span className="text-white text-xs font-mono bg-[#140c0c] border border-red-950 px-2 py-0.5 rounded block mt-1 w-fit">
                    {report.rootCause}
                  </span>
                </div>

                {/* Narrative Explanation */}
                <div>
                  <h4 className="text-[10px] font-bold font-mono text-gray-400 uppercase tracking-wider mb-2">
                    EXPLANATION REPORT
                  </h4>
                  <div className="p-4 bg-[#0a0a0a] border border-[#1a1a1a] rounded text-xs text-gray-300 leading-relaxed">
                    {report.explanation}
                  </div>
                </div>

                {/* Code Block Fix Box */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-[10px] font-bold font-mono text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                      <Code className="w-3.5 h-3.5 text-emerald-400" /> CORRECTED SOURCE IMPLEMENTATION
                    </h4>
                    <button
                      id="copy-repaired-code-btn"
                      onClick={() => copyToClipboard(report.correctedCode)}
                      className="px-2.5 py-1 bg-[#151515] hover:bg-[#1a1a1a] text-gray-300 hover:text-white rounded border border-[#222] text-[9px] font-mono transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Fix</span>
                    </button>
                  </div>
                  
                  <div className="relative">
                    <pre className="p-4 bg-[#010101] border border-[#222] rounded text-[11px] font-mono text-emerald-400 overflow-x-auto scrollbar-thin whitespace-pre leading-relaxed">
                      <code>{report.correctedCode}</code>
                    </pre>
                  </div>
                </div>

                {/* Preventative Measures Checklist */}
                <div>
                  <h4 className="text-[10px] font-bold font-mono text-gray-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#e5c158]" /> PREVENTATIVE INTEGRITY ACTIONS
                  </h4>
                  <div className="space-y-1.5 font-sans">
                    {report.preventativeMeasures.map((measure, idx) => (
                      <div key={idx} className="flex gap-2.5 items-start text-xs text-gray-300 bg-[#080808] p-2.5 rounded border border-[#161616]">
                        <CheckCircle className="w-3.5 h-3.5 text-[#e5c158] shrink-0 mt-0.5" />
                        <span>{measure}</span>
                      </div>
                    ))}
                  </div>
                </div>

              </div>
            )}

          </div>

        </div>

      </div>

    </div>
  );
}
