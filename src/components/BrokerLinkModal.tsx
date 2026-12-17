import React, { useEffect, useRef, useState } from "react";
import { User } from "../firebase";
import { isTrustedOAuthOrigin } from "../lib/oauthOrigin";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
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
  const [isSubmittingToken, setIsSubmittingToken] = useState(false);
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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

  if (!isOpen) return null;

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

  const copyCallback = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const derivCallbackUrl =
    brokerStatus.config?.callbacks.deriv || `${window.location.origin}/auth/deriv/callback`;
  const ctraderCallbackUrl =
    brokerStatus.config?.callbacks.ctrader || `${window.location.origin}/auth/ctrader/callback`;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-[#0D1011] border border-[#202827] rounded-2xl shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#202827] flex items-center justify-between bg-[#111516]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#090B0C] border border-[#00E58A]/60 flex items-center justify-center shadow-[0_0_12px_rgba(0,229,138,0.22)]">
              <Zap className="w-4 h-4 text-[#00E58A]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#F5F7F6] tracking-tight">
                Broker Execution Link
              </h2>
              <p className="text-[11px] text-[#899591]">
                Connect Deriv or cTrader to place trades when pressing Log Signal
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#171d1e] text-[#899591] hover:text-[#F5F7F6] flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {errorMsg && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-[#F05D63]/10 border border-[#F05D63]/40 text-xs text-[#F05D63] leading-relaxed"
            >
              {errorMsg}
            </div>
          )}

          {/* Connected Broker View */}
          {brokerStatus.connected && (
            <div className="bg-[#111516] border border-[#00E58A]/45 rounded-2xl p-4 space-y-3.5 shadow-[0_0_24px_rgba(0,229,138,0.08)]">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4.5 h-4.5 text-[#00E58A] shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-[#F5F7F6]">
                      {brokerStatus.provider === "ctrader" ? "cTrader Open API" : "Deriv Broker"} Connected
                    </div>
                    <div className="text-[11px] text-[#899591]">
                      Auto-execution armed on <span className="text-[#00E58A] font-semibold">Log Signal</span>
                    </div>
                  </div>
                </div>
                <button
                  onClick={handleDisconnectBroker}
                  className="px-3 py-1.5 rounded-xl bg-[#0D1011] hover:bg-[#F05D63]/12 border border-[#202827] hover:border-[#F05D63]/45 text-[11px] font-semibold text-[#899591] hover:text-[#F05D63] flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>

              {/* Trading Accounts Selector */}
              <div className="space-y-2 pt-2 border-t border-[#202827]">
                <div className="text-[11px] font-medium text-[#899591]">
                  Select Execution Account
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {brokerStatus.accounts.map((acc) => {
                    const isActive = acc.id === brokerStatus.activeAccountId;
                    return (
                      <button
                        key={acc.id}
                        disabled={isSwitchingAccount}
                        onClick={() => handleSelectAccount(acc.id)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          isActive
                            ? "bg-[#00E58A]/10 border-[#00E58A]/70 shadow-[0_0_14px_rgba(0,229,138,0.16)]"
                            : "bg-[#0D1011] border-[#202827] hover:border-[#899591]/50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold font-mono text-[#F5F7F6] truncate">
                            {acc.id}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              acc.isDemo
                                ? "bg-amber-500/15 text-amber-400"
                                : "bg-[#00E58A]/15 text-[#00E58A]"
                            }`}
                          >
                            {acc.isDemo ? "DEMO" : "REAL"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-1 text-[11px] font-mono text-[#899591]">
                          <span>{acc.currency}</span>
                          {typeof acc.balance === "number" && (
                            <span className="text-[#F5F7F6] font-semibold">
                              ${acc.balance.toLocaleString("en-US", {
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
            </div>
          )}

          {/* Broker Platform Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* DERIV CARD */}
            <div className="bg-[#111516] border border-[#202827] hover:border-[#00E58A]/40 rounded-2xl p-4 flex flex-col justify-between gap-3.5 transition-colors">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#F5F7F6]">Deriv</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#090B0C] border border-[#202827] text-[#899591]">
                    Multipliers / CFD
                  </span>
                </div>
                <p className="text-[11px] text-[#899591] leading-relaxed">
                  Executes XAU/USD, BTC/USD &amp; ETH/USD orders via Deriv WebSocket with SL &amp; TP1.
                </p>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => handleOAuthConnect("deriv")}
                  disabled={connectingProvider !== null}
                  className="w-full py-2.5 px-3 bg-[#00E58A] hover:bg-[#00cc7a] text-[#090B0C] font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                >
                  {connectingProvider === "deriv" ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {connectingProvider === "deriv" ? "Authorizing..." : "Connect Deriv OAuth"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowDerivTokenBox((v) => !v)}
                  className="w-full py-2 px-3 bg-[#0D1011] hover:bg-[#171d1e] border border-[#202827] text-[#899591] hover:text-[#F5F7F6] text-[11px] font-medium rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#00E58A]" />
                  <span>{showDerivTokenBox ? "Hide API Token Input" : "Or Link with Deriv API Token"}</span>
                </button>
              </div>
            </div>

            {/* CTRADER CARD */}
            <div className="bg-[#111516] border border-[#202827] hover:border-[#00E58A]/40 rounded-2xl p-4 flex flex-col justify-between gap-3.5 transition-colors">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#F5F7F6]">cTrader</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#090B0C] border border-[#202827] text-[#899591]">
                    Open API v2
                  </span>
                </div>
                <p className="text-[11px] text-[#899591] leading-relaxed">
                  Places instant Market Orders on your linked Spotware cTrader Demo or Live broker account.
                </p>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => handleOAuthConnect("ctrader")}
                  disabled={connectingProvider !== null}
                  className="w-full py-2.5 px-3 bg-[#090B0C] hover:bg-[#00E58A]/10 border border-[#00E58A]/70 text-[#F5F7F6] hover:text-[#00E58A] font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                >
                  {connectingProvider === "ctrader" ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#00E58A]" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5 text-[#00E58A]" />
                  )}
                  <span>
                    {connectingProvider === "ctrader" ? "Authorizing..." : "Connect cTrader OAuth"}
                  </span>
                </button>

                <div className="text-[10px] text-[#899591] text-center">
                  {brokerStatus.config?.ctraderOAuthConfigured
                    ? "cTrader App Credentials Active"
                    : "Requires CTRADER_CLIENT_ID & SECRET"}
                </div>
              </div>
            </div>
          </div>

          {/* Direct Deriv API Token Form (kept server-side in HttpOnly cookie) */}
          {showDerivTokenBox && (
            <form
              onSubmit={handleDerivTokenConnect}
              className="bg-[#111516] border border-[#202827] rounded-2xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#F5F7F6]">
                  Link via Deriv API Token (Trade Scope)
                </span>
                <span className="text-[10px] text-[#899591] flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-[#00E58A]" />
                  HttpOnly Session
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={derivTokenInput}
                  onChange={(e) => setDerivTokenInput(e.target.value)}
                  placeholder="Paste Deriv token from app.deriv.com/account/api-token"
                  className="flex-1 bg-[#090B0C] border border-[#202827] focus:border-[#00E58A]/70 rounded-xl px-3 py-2 text-xs font-mono text-[#F5F7F6] outline-none"
                />
                <button
                  type="submit"
                  disabled={isSubmittingToken}
                  className="px-4 py-2 bg-[#00E58A] hover:bg-[#00cc7a] text-[#090B0C] font-bold text-xs rounded-xl cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {isSubmittingToken ? "Linking..." : "Link Token"}
                </button>
              </div>
            </form>
          )}

          {/* OAuth Redirect URI Reference (for user app registration) */}
          <div className="bg-[#111516] border border-[#202827] rounded-2xl p-3.5 space-y-2">
            <div className="text-[11px] font-semibold text-[#F5F7F6]">
              OAuth Callback URLs (for Broker App Registration)
            </div>
            <div className="space-y-1.5 font-mono text-[10px]">
              <div className="flex items-center justify-between gap-2 bg-[#090B0C] border border-[#202827] rounded-lg px-2.5 py-1.5">
                <span className="text-[#899591] truncate">Deriv: {derivCallbackUrl}</span>
                <button
                  type="button"
                  onClick={() => copyCallback("deriv", derivCallbackUrl)}
                  className="text-[#00E58A] hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedKey === "deriv" ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 bg-[#090B0C] border border-[#202827] rounded-lg px-2.5 py-1.5">
                <span className="text-[#899591] truncate">cTrader: {ctraderCallbackUrl}</span>
                <button
                  type="button"
                  onClick={() => copyCallback("ctrader", ctraderCallbackUrl)}
                  className="text-[#00E58A] hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copiedKey === "ctrader" ? "Copied" : "Copy"}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Optional Cloud Trade Ledger Sync (Google Firebase) */}
          <div className="pt-2 border-t border-[#202827] flex items-center justify-between gap-3">
            <div className="text-[11px] text-[#899591]">
              {currentUser ? (
                <span>
                  Cloud Ledger Synced: <strong className="text-[#F5F7F6]">{currentUser.displayName || "Trader"}</strong>
                </span>
              ) : (
                <span>Trade Ledger Sync: Local Vault (Sign in for Cloud Sync)</span>
              )}
            </div>
            {currentUser ? (
              <button
                type="button"
                onClick={onGoogleSignOut}
                className="px-3 py-1.5 rounded-xl bg-[#111516] hover:bg-[#F05D63]/10 border border-[#202827] text-[11px] font-medium text-[#899591] hover:text-[#F05D63] cursor-pointer transition-colors"
              >
                Sign Out Vault
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoogleSignIn}
                className="px-3 py-1.5 rounded-xl bg-[#111516] hover:bg-[#171d1e] border border-[#202827] text-[11px] font-medium text-[#F5F7F6] cursor-pointer transition-colors"
              >
                Sync with Google
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
