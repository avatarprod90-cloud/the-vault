import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { User } from "../firebase";
import { isTrustedOAuthOrigin } from "../lib/oauthOrigin";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
  Zap,
} from "lucide-react";

export type BrokerProvider = "deriv" | "ctrader";

export interface BrokerAccountView {
  id: string;
  label: string;
  currency: string;
  isDemo: boolean;
  balance?: number;
  brokerName?: string;
}

export interface BrokerStatusResponse {
  connected: boolean;
  provider: BrokerProvider | null;
  activeAccountId: string | null;
  authMode: "oauth" | "token" | null;
  accounts: BrokerAccountView[];
  config?: {
    derivOAuthConfigured: boolean;
    ctraderOAuthConfigured: boolean;
    callbacks: {
      deriv: string;
      ctrader: string;
    };
  };
}

interface BrokerLinkModalProps {
  isOpen: boolean;
  onClose: () => void;
  brokerStatus: BrokerStatusResponse;
  onStatusUpdated: (next: BrokerStatusResponse) => void;
  onLog: (msg: string, type?: "info" | "success" | "warn" | "error") => void;
  currentUser: User | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
}

export default function BrokerLinkModal({
  isOpen,
  onClose,
  brokerStatus,
  onStatusUpdated,
  onLog,
  currentUser,
  onGoogleSignIn,
  onGoogleSignOut,
}: BrokerLinkModalProps) {
  const [connectingProvider, setConnectingProvider] = useState<BrokerProvider | null>(null);
  const [derivTokenInput, setDerivTokenInput] = useState("");
  const [showDerivTokenBox, setShowDerivTokenBox] = useState(false);
  const [showTokenValue, setShowTokenValue] = useState(false);
  const [isSubmittingToken, setIsSubmittingToken] = useState(false);
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const shouldReduceMotion = useReducedMotion();
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const refreshBrokerStatus = async (): Promise<BrokerStatusResponse | null> => {
    try {
      const res = await fetch("/api/broker/status", { credentials: "include" });
      if (!res.ok) return null;
      const data = (await res.json()) as BrokerStatusResponse;
      onStatusUpdated(data);
      return data;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        stopPolling();
        popupRef.current = null;
        setConnectingProvider(null);
        setErrorMsg(null);
        const latest = await refreshBrokerStatus();
        const label = latest?.provider === "ctrader" ? "cTrader" : "Deriv";
        onLog(`${label} broker account linked via OAuth.`, "success");
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        stopPolling();
        popupRef.current = null;
        setConnectingProvider(null);
        const msg = event.data?.error || "Broker OAuth authorization failed.";
        setErrorMsg(msg);
        onLog(`Broker OAuth warning: ${msg}`, "warn");
      }
    };

    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      stopPolling();
    };
  }, []);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const handleOAuthConnect = async (provider: BrokerProvider) => {
    setErrorMsg(null);
    setConnectingProvider(provider);
    onLog(`Initiating ${provider === "deriv" ? "Deriv" : "cTrader"} OAuth handshake...`, "info");

    try {
      const resp = await fetch(`/api/broker/auth/url?provider=${provider}`, {
        credentials: "include",
      });
      const payload = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !payload.url) {
        throw new Error(payload.error || "Failed to generate broker OAuth URL.");
      }

      const popup = window.open(payload.url, "oauth_popup", "width=600,height=720");
      if (!popup) {
        setConnectingProvider(null);
        setErrorMsg("Popup blocked by browser. Please allow popups for this site and try again.");
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingProvider(null);
        const latest = await refreshBrokerStatus();
        if (latest?.connected) {
          onLog(
            `${latest.provider === "ctrader" ? "cTrader" : "Deriv"} broker session active (${latest.activeAccountId}).`,
            "success"
          );
        }
      }, 500);
    } catch (err: any) {
      setConnectingProvider(null);
      const msg = err?.message || "Failed to start OAuth flow.";
      setErrorMsg(msg);
      if (provider === "deriv") {
        setShowDerivTokenBox(true);
      }
    }
  };

  const handleDerivTokenConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = derivTokenInput.trim();
    if (!cleaned) {
      setErrorMsg("Enter your Deriv API token first.");
      return;
    }

    setErrorMsg(null);
    setIsSubmittingToken(true);
    try {
      const resp = await fetch("/api/broker/deriv/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ token: cleaned }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || "Failed to authorize Deriv token.");
      }
      setDerivTokenInput("");
      setShowDerivTokenBox(false);
      await refreshBrokerStatus();
      onLog(`Deriv account ${data.activeAccountId} linked securely.`, "success");
    } catch (err: any) {
      setErrorMsg(err?.message || "Deriv API token verification failed.");
    } finally {
      setIsSubmittingToken(false);
    }
  };

  const handleSelectAccount = async (accountId: string) => {
    setErrorMsg(null);
    setIsSwitchingAccount(true);
    try {
      const resp = await fetch("/api/broker/select-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ accountId }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || "Unable to switch account.");
      }
      await refreshBrokerStatus();
      onLog(`Active broker account switched to ${accountId}.`, "info");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to switch account.");
    } finally {
      setIsSwitchingAccount(false);
    }
  };

  const handleDisconnectBroker = async () => {
    setErrorMsg(null);
    try {
      await fetch("/api/broker/logout", {
        method: "POST",
        credentials: "include",
      });
      await refreshBrokerStatus();
      onLog("Broker session disconnected.", "warn");
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to disconnect broker.");
    }
  };

  const copyCallback = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setErrorMsg("Unable to access clipboard. Select and copy the callback URL manually.");
    }
  };

  const derivCallbackUrl =
    brokerStatus.config?.callbacks.deriv || `${window.location.origin}/auth/deriv/callback`;
  const ctraderCallbackUrl =
    brokerStatus.config?.callbacks.ctrader || `${window.location.origin}/auth/ctrader/callback`;

  const transitionDuration = shouldReduceMotion ? 0 : 0.18;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="broker-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: transitionDuration, ease: "easeOut" }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-[#030505]/80 backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
        >
          {/* Outer rim-lit frame */}
          <motion.div
            key="broker-modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="broker-modal-title"
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
            animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 4 }}
            transition={{ duration: transitionDuration, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-[680px] rounded-3xl p-px bg-gradient-to-br from-[#00E58A]/55 via-[#1C2924] to-[#111916] shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_48px_rgba(0,229,138,0.08)]"
          >
            {/* Inner obsidian shell */}
            <div className="relative rounded-[23px] bg-[#070B0A] overflow-hidden flex flex-col max-h-[90vh]">
              {/* Subtle top-left corner emerald bloom */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-[radial-gradient(circle,rgba(0,229,138,0.18)_0%,rgba(0,229,138,0)_70%)]"
              />

              {/* Modal Header */}
              <div className="relative px-6 sm:px-7 py-5 flex items-center justify-between gap-4 bg-gradient-to-b from-[#0D1613]/90 to-[#090F0D]/70 border-b border-[#182520] shrink-0">
                {/* Directional right-edge sheen along header divider */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-[#00E58A]/25 via-transparent to-[#00E58A]/60"
                />

                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-[#07140F] border border-[#00E58A]/55 flex items-center justify-center shrink-0 shadow-[0_0_20px_rgba(0,229,138,0.22),inset_0_1px_0_rgba(255,255,255,0.08)]">
                    <Zap className="w-5 h-5 text-[#00E58A]" strokeWidth={2} />
                  </div>
                  <div className="min-w-0">
                    <h2
                      id="broker-modal-title"
                      className="text-lg font-bold text-[#F5F7F6] tracking-tight leading-snug text-balance"
                    >
                      Broker Execution Link
                    </h2>
                    <p className="text-xs sm:text-[13px] text-[#8EA099] leading-snug mt-0.5">
                      Connect Deriv or cTrader to place trades when pressing Log Signal
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  className="w-10 h-10 rounded-xl text-[#8EA099] hover:text-[#F5F7F6] hover:bg-[#131E1A] flex items-center justify-center shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60"
                  aria-label="Close broker execution link dialog"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="relative p-6 sm:p-7 space-y-5 overflow-y-auto">
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-[#F05D63]/10 border border-[#F05D63]/35 text-xs text-[#FCA5A8] leading-relaxed"
                  >
                    <AlertCircle className="w-4 h-4 text-[#F05D63] shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Connected Broker Session */}
                {brokerStatus.connected && (
                  <section className="rounded-2xl bg-[#0A1410] border border-[#00E58A]/40 p-5 space-y-4 shadow-[0_0_28px_rgba(0,229,138,0.08)]">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-[#00E58A]/12 border border-[#00E58A]/35 flex items-center justify-center shrink-0">
                          <CheckCircle2 className="w-4.5 h-4.5 text-[#00E58A]" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#F5F7F6] tracking-tight">
                            {brokerStatus.provider === "ctrader" ? "cTrader Open API" : "Deriv Broker"} connected
                          </div>
                          <div className="text-xs text-[#8EA099] mt-0.5">
                            Auto-execution armed on{" "}
                            <span className="text-[#00E58A] font-medium">Log Signal</span>
                            {brokerStatus.authMode && (
                              <>
                                <span aria-hidden="true" className="mx-1.5 text-[#3F524B]">
                                  ·
                                </span>
                                <span>{brokerStatus.authMode === "oauth" ? "OAuth" : "API Token"}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleDisconnectBroker}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-[#080E0C] hover:bg-[#F05D63]/12 border border-[#1E2C27] hover:border-[#F05D63]/45 text-xs font-medium text-[#9EB0A9] hover:text-[#FCA5A8] flex items-center gap-2 shrink-0 whitespace-nowrap cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F05D63]/50"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Disconnect</span>
                      </button>
                    </div>

                    {/* Execution Account Selector */}
                    <div className="space-y-2.5 pt-3.5 border-t border-[#182922]">
                      <div className="text-xs font-medium text-[#8EA099]">
                        Execution account
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {brokerStatus.accounts.map((acc) => {
                          const isActive = acc.id === brokerStatus.activeAccountId;
                          return (
                            <button
                              key={acc.id}
                              type="button"
                              disabled={isSwitchingAccount}
                              onClick={() => handleSelectAccount(acc.id)}
                              className={`p-3.5 rounded-xl border text-left transition-all duration-150 cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60 ${
                                isActive
                                  ? "bg-[#00E58A]/10 border-[#00E58A]/65 shadow-[0_0_16px_rgba(0,229,138,0.12)]"
                                  : "bg-[#070B0A] border-[#1A2622] hover:border-[#344A42]"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold font-mono tabular-nums text-[#F5F7F6] truncate">
                                  {acc.id}
                                </span>
                                <span className="text-[11px] font-medium shrink-0 flex items-center gap-1.5">
                                  <span className={acc.isDemo ? "text-amber-300" : "text-[#00E58A]"}>
                                    {acc.isDemo ? "Demo" : "Live"}
                                  </span>
                                  {isActive && (
                                    <Check className="w-3.5 h-3.5 text-[#00E58A]" aria-label="Active account" />
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center justify-between mt-1.5 text-xs font-mono tabular-nums text-[#8EA099]">
                                <span>{acc.currency}</span>
                                {typeof acc.balance === "number" && (
                                  <span className="text-[#F5F7F6] font-semibold">
                                    $
                                    {acc.balance.toLocaleString("en-US", {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    })}
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                )}

                {/* Broker Platform Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5 items-stretch">
                  {/* Deriv Card (Featured Focal Anchor) */}
                  <div className="rounded-2xl p-px bg-gradient-to-br from-[#00E58A]/55 via-[#1C2C26] to-[#121B18] h-full">
                    <div className="relative h-full rounded-[15px] bg-[#0A100E] p-5 sm:p-6 flex flex-col justify-between gap-6 overflow-hidden">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -top-16 -left-16 w-48 h-48 rounded-full bg-[radial-gradient(circle,rgba(0,229,138,0.14)_0%,rgba(0,229,138,0)_72%)]"
                      />

                      <div className="relative space-y-2.5">
                        <div className="flex items-baseline justify-between gap-3">
                          <h3 className="text-xl font-bold text-[#F5F7F6] tracking-tight">
                            Deriv
                          </h3>
                          <span className="text-[11px] font-mono text-[#7E928B] whitespace-nowrap shrink-0">
                            Multipliers / CFD
                          </span>
                        </div>
                        <p className="text-[13px] text-[#94A69F] leading-relaxed">
                          Executes XAU/USD, BTC/USD &amp; ETH/USD orders via Deriv WebSocket with SL &amp; TP1.
                        </p>
                      </div>

                      <div className="relative space-y-2.5">
                        <button
                          type="button"
                          onClick={() => handleOAuthConnect("deriv")}
                          disabled={connectingProvider !== null}
                          className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#0BE890] via-[#1DF29C] to-[#00D884] hover:from-[#1FF09C] hover:via-[#34F8AA] hover:to-[#08E58E] active:scale-[0.99] text-[#03140D] font-bold text-[13px] flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-all duration-150 shadow-[0_8px_26px_rgba(0,229,138,0.34),inset_0_1px_0_rgba(255,255,255,0.45)] hover:shadow-[0_10px_32px_rgba(0,229,138,0.46)] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A100E]"
                        >
                          {connectingProvider === "deriv" ? (
                            <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <ExternalLink className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                          )}
                          <span>
                            {connectingProvider === "deriv" ? "Authorizing..." : "Connect Deriv OAuth"}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setShowDerivTokenBox((v) => !v)}
                          aria-expanded={showDerivTokenBox}
                          className="w-full min-h-[42px] py-2 px-3 rounded-xl bg-[#070C0A] hover:bg-[#0E1714] border border-[#1D2B26] hover:border-[#2F463E] text-[#CBD7D2] hover:text-[#F5F7F6] text-xs font-medium flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60"
                        >
                          <Link2 className="w-3.5 h-3.5 text-[#00E58A] shrink-0" />
                          <span>
                            {showDerivTokenBox ? "Hide API Token Input" : "Or Link with Deriv API Token"}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* cTrader Card */}
                  <div className="rounded-2xl bg-[#0A0F0D] border border-[#1A2622] hover:border-[#293E36] p-5 sm:p-6 flex flex-col justify-between gap-6 transition-colors duration-150 h-full">
                    <div className="space-y-2.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-xl font-bold text-[#F5F7F6] tracking-tight">
                          cTrader
                        </h3>
                        <span className="text-[11px] font-mono text-[#7E928B] whitespace-nowrap shrink-0">
                          Open API v2
                        </span>
                      </div>
                      <p className="text-[13px] text-[#94A69F] leading-relaxed">
                        Places instant Market Orders on your linked Spotware cTrader Demo or Live broker account.
                      </p>
                    </div>

                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() => handleOAuthConnect("ctrader")}
                        disabled={connectingProvider !== null}
                        className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-[#070D0B] hover:bg-[#00E58A]/10 active:scale-[0.99] border border-[#00E58A]/70 hover:border-[#00E58A] text-[#F5F7F6] hover:text-white font-semibold text-[13px] flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-all duration-150 shadow-[0_6px_22px_rgba(0,229,138,0.14)] hover:shadow-[0_8px_26px_rgba(0,229,138,0.24)] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60"
                      >
                        {connectingProvider === "ctrader" ? (
                          <RefreshCw className="w-4 h-4 animate-spin text-[#00E58A] shrink-0" />
                        ) : (
                          <ExternalLink className="w-4 h-4 text-[#00E58A] shrink-0" />
                        )}
                        <span>
                          {connectingProvider === "ctrader" ? "Authorizing..." : "Connect cTrader OAuth"}
                        </span>
                      </button>

                      <div className="min-h-[42px] flex items-center justify-center text-[11px] text-[#7E928B] text-center px-1">
                        {brokerStatus.config?.ctraderOAuthConfigured ? (
                          <span className="inline-flex items-center gap-1.5 text-[#8EE8BE]">
                            <Check className="w-3.5 h-3.5 text-[#00E58A]" />
                            cTrader app credentials active
                          </span>
                        ) : (
                          <span>Requires CTRADER_CLIENT_ID &amp; SECRET</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Direct Deriv API Token Form (stored server-side in HttpOnly cookie) */}
                <AnimatePresence initial={false}>
                  {showDerivTokenBox && (
                    <motion.form
                      key="deriv-token-form"
                      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                      animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                      exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                      transition={{ duration: transitionDuration, ease: [0.16, 1, 0.3, 1] }}
                      onSubmit={handleDerivTokenConnect}
                      className="rounded-2xl bg-[#0A100E] border border-[#1E332B] p-4 sm:p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor="deriv-api-token-input"
                          className="text-xs font-semibold text-[#F5F7F6] flex items-center gap-2"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-[#00E58A]" />
                          <span>Link via Deriv API Token (Trade scope)</span>
                        </label>
                        <span className="text-[11px] text-[#8EA099] flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-[#00E58A]" />
                          <span>Stored in HttpOnly session</span>
                        </span>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <div className="relative flex-1">
                          <input
                            id="deriv-api-token-input"
                            type={showTokenValue ? "text" : "password"}
                            value={derivTokenInput}
                            onChange={(e) => setDerivTokenInput(e.target.value)}
                            autoComplete="off"
                            spellCheck={false}
                            placeholder="Paste Deriv token from app.deriv.com/account/api-token"
                            className="w-full min-h-[42px] bg-[#060908] border border-[#1C2A25] focus:border-[#00E58A]/75 rounded-xl pl-3.5 pr-10 py-2 text-xs font-mono text-[#F5F7F6] placeholder:text-[#5E7069] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#00E58A]/40"
                          />
                          <button
                            type="button"
                            onClick={() => setShowTokenValue((v) => !v)}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-[#7E928B] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60"
                            aria-label={showTokenValue ? "Hide token" : "Show token"}
                          >
                            {showTokenValue ? (
                              <EyeOff className="w-3.5 h-3.5" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <button
                          type="submit"
                          disabled={isSubmittingToken}
                          className="min-h-[42px] px-5 py-2 bg-[#00E58A] hover:bg-[#19EE99] text-[#03140D] font-bold text-xs rounded-xl cursor-pointer transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]"
                        >
                          {isSubmittingToken ? "Linking..." : "Link Token"}
                        </button>
                      </div>
                    </motion.form>
                  )}
                </AnimatePresence>

                {/* OAuth Callback URLs */}
                <section className="rounded-2xl bg-[#0A0F0D] border border-[#1A2622] p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <ShieldCheck className="w-4 h-4 text-[#00E58A] shrink-0" />
                    <h3 className="text-[13px] font-semibold text-[#F5F7F6] tracking-tight">
                      OAuth Callback URLs
                    </h3>
                    <span className="text-xs text-[#7E928B]">
                      (for Broker App Registration)
                    </span>
                  </div>

                  <div className="space-y-2 font-mono text-xs">
                    {[
                      { key: "deriv", label: "Deriv:", url: derivCallbackUrl },
                      { key: "ctrader", label: "cTrader:", url: ctraderCallbackUrl },
                    ].map((row) => {
                      const isCopied = copiedKey === row.key;
                      return (
                        <div
                          key={row.key}
                          className="flex items-center justify-between gap-3 bg-[#060908] border border-[#16211D] rounded-xl px-3.5 py-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-[#00E58A] font-semibold w-16 shrink-0">
                              {row.label}
                            </span>
                            <span
                              title={row.url}
                              className="text-[#9AAEA6] truncate select-all"
                            >
                              {row.url}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyCallback(row.key, row.url)}
                            aria-label={`Copy ${row.key === "deriv" ? "Deriv" : "cTrader"} callback URL`}
                            className="inline-flex items-center gap-1.5 px-2 py-1 -mr-1 rounded-lg font-sans text-xs font-medium text-[#00E58A] hover:text-[#5CFFC0] hover:bg-[#00E58A]/10 shrink-0 whitespace-nowrap cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60"
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{isCopied ? "Copied" : "Copy"}</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>

              {/* Footer: Cloud Trade Ledger Sync */}
              <div className="relative px-6 sm:px-7 py-4 border-t border-[#182520] bg-[#060A09]/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 text-xs text-[#8EA099] min-w-0">
                  <RefreshCw className="w-4 h-4 text-[#00E58A] shrink-0" />
                  {currentUser ? (
                    <span className="truncate">
                      Cloud Ledger Synced{" "}
                      <span aria-hidden="true" className="mx-1 text-[#3F524B]">
                        ·
                      </span>
                      <strong className="text-[#F5F7F6] font-medium">
                        {currentUser.displayName || "Trader"}
                      </strong>
                    </span>
                  ) : (
                    <span>
                      Trade Ledger Sync:{" "}
                      <span className="text-[#C8D5D0]">Local Vault</span>{" "}
                      <span className="text-[#7E928B]">(Sign in for Cloud Sync)</span>
                    </span>
                  )}
                </div>

                {currentUser ? (
                  <button
                    type="button"
                    onClick={onGoogleSignOut}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B110F] hover:bg-[#F05D63]/10 border border-[#1E2C27] hover:border-[#F05D63]/45 text-xs font-medium text-[#9EB0A9] hover:text-[#FCA5A8] whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F05D63]/50"
                  >
                    Sign Out Vault
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onGoogleSignIn}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#09120F] hover:bg-[#00E58A]/10 border border-[#00E58A]/55 hover:border-[#00E58A] text-xs font-semibold text-[#F5F7F6] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-all duration-150 shadow-[0_0_18px_rgba(0,229,138,0.16)] hover:shadow-[0_0_24px_rgba(0,229,138,0.28)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E58A]/60"
                  >
                    <svg
                      className="w-4 h-4 shrink-0"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4-3.1Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.6l4 3.1C6.23 6.86 8.88 4.75 12 4.75Z"
                      />
                    </svg>
                    <span>Sync with Google</span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
