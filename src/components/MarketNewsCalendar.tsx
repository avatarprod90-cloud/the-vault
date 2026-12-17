import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertCircle, Calendar, ExternalLink } from "lucide-react";

export type CalendarRange = "yesterday" | "today" | "tomorrow" | "this_week" | "next_week";

export interface EconomicCalendarEvent {
  id: string;
  title: string;
  currency: "USD";
  dateUtc: string;
  dateKey: string;
  dayLabel: string;
  timeJhb: string;
  isAllDay: boolean;
  isTentative: boolean;
  impact: 0 | 1 | 2 | 3;
  actual: string | null;
  consensus: string | null;
  previous: string | null;
  revised: string | null;
  actualStatus: "better" | "worse" | "neutral" | "pending";
  url?: string;
}

interface CalendarApiResponse {
  range: CalendarRange;
  todayKey: string;
  timezone: string;
  source?: "forexfactory" | "extended";
  updatedAt: string;
  events: EconomicCalendarEvent[];
  error?: string;
}

interface MarketNewsCalendarProps {
  refreshTrigger: number;
  onLoadingChange?: (loading: boolean) => void;
}

const RANGE_TABS: { id: CalendarRange; label: string }[] = [
  { id: "yesterday", label: "Yesterday" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "this_week", label: "This Week" },
  { id: "next_week", label: "Next Week" },
];

const IMPACT_LABELS: Record<0 | 1 | 2 | 3, string> = {
  0: "Minor / holiday",
  1: "Low volatility expected",
  2: "Moderate volatility expected",
  3: "High volatility expected",
};

function UsFlagCircle() {
  const clipId = useId();
  return (
    <svg
      viewBox="0 0 24 24"
      className="w-[19px] h-[19px] rounded-full shrink-0 ring-1 ring-white/15"
      role="img"
      aria-label="United States"
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="12" cy="12" r="12" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect width="24" height="24" fill="#F0F3F2" />
        <rect y="0" width="24" height="1.85" fill="#D13B4B" />
        <rect y="3.7" width="24" height="1.85" fill="#D13B4B" />
        <rect y="7.4" width="24" height="1.85" fill="#D13B4B" />
        <rect y="11.1" width="24" height="1.85" fill="#D13B4B" />
        <rect y="14.8" width="24" height="1.85" fill="#D13B4B" />
        <rect y="18.5" width="24" height="1.85" fill="#D13B4B" />
        <rect y="22.15" width="24" height="1.85" fill="#D13B4B" />
        <rect width="11.5" height="12.95" fill="#1F3E73" />
        <g fill="#F0F3F2">
          <circle cx="2.2" cy="2.1" r="0.65" />
          <circle cx="4.8" cy="2.1" r="0.65" />
          <circle cx="7.4" cy="2.1" r="0.65" />
          <circle cx="10.0" cy="2.1" r="0.65" />
          <circle cx="3.5" cy="4.2" r="0.65" />
          <circle cx="6.1" cy="4.2" r="0.65" />
          <circle cx="8.7" cy="4.2" r="0.65" />
          <circle cx="2.2" cy="6.3" r="0.65" />
          <circle cx="4.8" cy="6.3" r="0.65" />
          <circle cx="7.4" cy="6.3" r="0.65" />
          <circle cx="10.0" cy="6.3" r="0.65" />
          <circle cx="3.5" cy="8.4" r="0.65" />
          <circle cx="6.1" cy="8.4" r="0.65" />
          <circle cx="8.7" cy="8.4" r="0.65" />
          <circle cx="2.2" cy="10.5" r="0.65" />
          <circle cx="4.8" cy="10.5" r="0.65" />
          <circle cx="7.4" cy="10.5" r="0.65" />
          <circle cx="10.0" cy="10.5" r="0.65" />
        </g>
      </g>
    </svg>
  );
}

function ImpactBulls({ impact }: { impact: 0 | 1 | 2 | 3 }) {
  const label = IMPACT_LABELS[impact];
  return (
    <div
      className="flex items-center gap-[3px] mt-2"
      title={label}
      aria-label={label}
      role="img"
    >
      {[1, 2, 3].map((level) => {
        const filled = level <= impact;
        return (
          <svg
            key={level}
            viewBox="0 0 14 12"
            className={`w-[12px] h-[10px] ${
              filled
                ? impact === 3
                  ? "text-[#F5F7F6]"
                  : "text-[#CFDAD6]"
                : "text-[#25302D]"
            }`}
            aria-hidden="true"
          >
            <path
              fill="currentColor"
              d="M0.9 1.2C1.4 3.1 2.4 4.1 3.4 4.5L2.3 5.2C2.8 5.9 3.4 6.2 4.0 6.2L4.9 9.1C5.2 9.9 5.9 10.5 6.8 10.5H7.2C8.1 10.5 8.8 9.9 9.1 9.1L10.0 6.2C10.6 6.2 11.2 5.9 11.7 5.2L10.6 4.5C11.6 4.1 12.6 3.1 13.1 1.2C12.3 2.0 11.5 2.7 10.4 3.0C9.4 2.7 8.2 2.5 7.0 2.5C5.8 2.5 4.6 2.7 3.6 3.0C2.5 2.7 1.7 2.0 0.9 1.2Z"
            />
          </svg>
        );
      })}
    </div>
  );
}

export default function MarketNewsCalendar({
  refreshTrigger,
  onLoadingChange,
}: MarketNewsCalendarProps) {
  const [activeRange, setActiveRange] = useState<CalendarRange>("today");
  const [events, setEvents] = useState<EconomicCalendarEvent[]>([]);
  const [todayKey, setTodayKey] = useState<string>("");
  const [feedSource, setFeedSource] = useState<"forexfactory" | "extended">("forexfactory");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const cacheRef = useRef<
    Map<
      CalendarRange,
      { events: EconomicCalendarEvent[]; todayKey: string; source: "forexfactory" | "extended"; fetchedAt: number }
    >
  >(new Map());
  const lastRefreshRef = useRef<number>(refreshTrigger);
  const requestIdRef = useRef<number>(0);
  const onLoadingChangeRef = useRef(onLoadingChange);

  useEffect(() => {
    onLoadingChangeRef.current = onLoadingChange;
  }, [onLoadingChange]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadRange = useCallback(async (range: CalendarRange, forceRefresh: boolean) => {
    const reqId = ++requestIdRef.current;

    if (forceRefresh) {
      cacheRef.current.clear();
    } else {
      const cached = cacheRef.current.get(range);
      if (cached && Date.now() - cached.fetchedAt < 45_000) {
        setEvents(cached.events);
        setTodayKey(cached.todayKey);
        setFeedSource(cached.source);
        setErrorMsg(null);
        setIsLoading(false);
        onLoadingChangeRef.current?.(false);
        return;
      }
    }

    setIsLoading(true);
    setErrorMsg(null);
    onLoadingChangeRef.current?.(true);

    try {
      const res = await fetch(
        `/api/economic-calendar?range=${encodeURIComponent(range)}${forceRefresh ? "&refresh=1" : ""}`
      );
      const data = (await res.json()) as CalendarApiResponse;
      if (reqId !== requestIdRef.current) return;
      if (!res.ok) {
        throw new Error(data?.error || "Unable to load USD economic calendar.");
      }
      const usdOnly = Array.isArray(data.events)
        ? data.events.filter((ev) => ev.currency === "USD")
        : [];
      const src = data.source === "forexfactory" ? "forexfactory" : "extended";
      cacheRef.current.set(range, {
        events: usdOnly,
        todayKey: data.todayKey || "",
        source: src,
        fetchedAt: Date.now(),
      });
      setEvents(usdOnly);
      setTodayKey(data.todayKey || "");
      setFeedSource(src);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(err?.message || "Unable to load USD economic calendar.");
    } finally {
      if (reqId === requestIdRef.current) {
        setIsLoading(false);
        onLoadingChangeRef.current?.(false);
      }
    }
  }, []);

  useEffect(() => {
    const isForced = refreshTrigger !== lastRefreshRef.current;
    lastRefreshRef.current = refreshTrigger;
    loadRange(activeRange, isForced);
  }, [activeRange, refreshTrigger, loadRange]);

  const isMultiDay = activeRange === "this_week" || activeRange === "next_week";

  const groupedByDay = useMemo(() => {
    const groups: { dateKey: string; dayLabel: string; items: EconomicCalendarEvent[] }[] = [];
    for (const ev of events) {
      const last = groups[groups.length - 1];
      if (last && last.dateKey === ev.dateKey) {
        last.items.push(ev);
      } else {
        groups.push({ dateKey: ev.dateKey, dayLabel: ev.dayLabel, items: [ev] });
      }
    }
    return groups;
  }, [events]);

  const renderEventRow = (ev: EconomicCalendarEvent, showNowDivider: boolean, isReleased: boolean) => {
    const actualColorClass =
      ev.actualStatus === "better"
        ? "text-[#00E58A] font-semibold"
        : ev.actualStatus === "worse"
        ? "text-[#F05D63] font-semibold"
        : ev.actualStatus === "neutral"
        ? "text-[#E6EEEB] font-semibold"
        : "";

    const displayedPrev = ev.revised ?? ev.previous;
    const isRevised = Boolean(ev.revised && ev.previous && ev.revised !== ev.previous);
    const safeUrl =
      ev.url &&
      (ev.url.startsWith("https://www.forexfactory.com/") ||
        ev.url.startsWith("https://za.investing.com/"))
        ? ev.url
        : "https://www.forexfactory.com/calendar";

    return (
      <a
        key={ev.id}
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={`group relative px-4 py-3 flex items-start gap-3 transition-colors duration-150 focus-visible:outline-none focus-visible:bg-[#141C1A] ${
          isReleased
            ? "bg-[#101615] hover:bg-[#141C1A]"
            : "bg-[#090B0C] hover:bg-[#0E1312]"
        } ${
          showNowDivider
            ? "border-t border-[#00E58A]/45 shadow-[0_-2px_14px_rgba(0,229,138,0.18)]"
            : ""
        }`}
      >
        {/* Time & Volatility Bulls */}
        <div className="w-[46px] shrink-0 pt-0.5">
          <div className="text-[13px] font-mono tabular-nums text-[#9AA8A3] leading-none">
            {ev.timeJhb}
          </div>
          <ImpactBulls impact={ev.impact} />
        </div>

        {/* USD Code & Flag */}
        <div className="w-[34px] shrink-0 flex flex-col items-center pt-0.5">
          <span className="text-[13px] font-semibold text-[#E2EAE7] leading-none tracking-tight">
            USD
          </span>
          <div className="mt-[6px]">
            <UsFlagCircle />
          </div>
        </div>

        {/* Event Name & Act / Cons / Prev */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[13.5px] font-medium text-[#F5F7F6] group-hover:text-[#00E58A] leading-snug break-words transition-colors">
              {ev.title}
            </span>
            <ExternalLink
              className="w-3 h-3 shrink-0 mt-1 text-[#00E58A] opacity-0 group-hover:opacity-80 group-focus-visible:opacity-80 transition-opacity"
              aria-hidden="true"
            />
          </div>
          <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#899591] leading-tight flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span>
              Act:{" "}
              {ev.actual !== null && (
                <span className={actualColorClass}>{ev.actual}</span>
              )}
            </span>
            <span aria-hidden="true" className="text-[#2D3A36]">
              |
            </span>
            <span>
              Cons:{" "}
              {ev.consensus !== null && (
                <span className="text-[#D7E0DD] font-medium">{ev.consensus}</span>
              )}
            </span>
            <span aria-hidden="true" className="text-[#2D3A36]">
              |
            </span>
            <span title={isRevised ? `Revised from ${ev.previous}` : undefined}>
              Prev:{" "}
              {displayedPrev !== null && (
                <span
                  className={`text-[#D7E0DD] font-medium ${
                    isRevised ? "underline decoration-dotted decoration-[#5E7069] underline-offset-2" : ""
                  }`}
                >
                  {displayedPrev}
                </span>
              )}
            </span>
          </div>
        </div>
      </a>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#090B0C]">
      {/* Horizontal Date Range Tabs */}
      <div
        role="tablist"
        aria-label="Economic calendar timeframe"
        className="flex items-stretch bg-[#111516] border-b border-[#202827] overflow-x-auto shrink-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {RANGE_TABS.map((tab) => {
          const isActive = activeRange === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveRange(tab.id)}
              className={`relative px-4 py-3 text-[13px] whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:text-[#00E58A] ${
                isActive
                  ? "text-[#F5F7F6] font-semibold"
                  : "text-[#899591] hover:text-[#DCE5E1] font-medium"
              }`}
            >
              <span>{tab.label}</span>
              {isActive && (
                <>
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 h-[2px] rounded-t-full bg-[#00E58A] shadow-[0_0_8px_rgba(0,229,138,0.65)]"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 -translate-x-1/2 bottom-[2px] w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[4px] border-b-[#00E58A]"
                  />
                </>
              )}
            </button>
          );
        })}
      </div>

      {/* Calendar Rows */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {isLoading && events.length === 0 ? (
          <div className="divide-y divide-[#1A2220]" aria-busy="true" aria-label="Loading USD economic events">
            {Array.from({ length: 7 }).map((_, idx) => (
              <div key={idx} className="px-4 py-3 flex items-start gap-3 animate-pulse">
                <div className="w-[46px] shrink-0 space-y-2 pt-0.5">
                  <div className="h-3.5 w-10 rounded bg-[#1A2220]" />
                  <div className="h-2.5 w-10 rounded bg-[#141B19]" />
                </div>
                <div className="w-[34px] shrink-0 flex flex-col items-center space-y-1.5 pt-0.5">
                  <div className="h-3.5 w-7 rounded bg-[#1A2220]" />
                  <div className="h-[19px] w-[19px] rounded-full bg-[#141B19]" />
                </div>
                <div className="flex-1 space-y-2 pt-0.5">
                  <div className="h-4 w-3/4 rounded bg-[#1A2220]" />
                  <div className="h-3 w-5/6 rounded bg-[#141B19]" />
                </div>
              </div>
            ))}
          </div>
        ) : errorMsg ? (
          <div className="p-6 text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-[#F05D63] mx-auto" />
            <div className="text-xs font-semibold text-[#F5F7F6]">Calendar Unavailable</div>
            <p className="text-[11px] text-[#899591] leading-relaxed">{errorMsg}</p>
            <button
              type="button"
              onClick={() => loadRange(activeRange, true)}
              className="px-4 py-2 rounded-xl bg-[#111516] hover:bg-[#171F1D] border border-[#202827] hover:border-[#00E58A]/50 text-xs font-medium text-[#F5F7F6] cursor-pointer transition-colors"
            >
              Retry
            </button>
          </div>
        ) : events.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <Calendar className="w-6 h-6 text-[#899591] mx-auto" />
            <div className="text-xs font-semibold text-[#F5F7F6]">No USD Events Scheduled</div>
            <p className="text-[11px] text-[#899591] leading-relaxed">
              There are no US dollar economic releases scheduled for this timeframe.
            </p>
            {activeRange !== "this_week" && (
              <button
                type="button"
                onClick={() => setActiveRange("this_week")}
                className="px-4 py-2 rounded-xl bg-[#111516] hover:bg-[#171F1D] border border-[#202827] hover:border-[#00E58A]/50 text-xs font-medium text-[#00E58A] cursor-pointer transition-colors"
              >
                View This Week
              </button>
            )}
          </div>
        ) : (
          <div>
            {groupedByDay.map((group) => {
              let sawReleasedInGroup = false;
              let placedDividerInGroup = false;
              const isTodayGroup = todayKey !== "" && group.dateKey === todayKey;

              return (
                <div key={group.dateKey}>
                  {isMultiDay && (
                    <div className="sticky top-0 z-10 px-4 py-1.5 bg-[#0C100F]/95 backdrop-blur-sm border-y border-[#1E2724] flex items-center justify-between text-[11px] font-medium">
                      <span className={isTodayGroup ? "text-[#00E58A]" : "text-[#9AA8A3]"}>
                        {isTodayGroup ? `Today · ${group.dayLabel}` : group.dayLabel}
                      </span>
                      <span className="font-mono tabular-nums text-[#6F7E79]">
                        {group.items.length} {group.items.length === 1 ? "event" : "events"}
                      </span>
                    </div>
                  )}
                  <div className="divide-y divide-[#1A2220]">
                    {group.items.map((ev) => {
                      const eventMs = new Date(ev.dateUtc).getTime();
                      const isReleased =
                        ev.actual !== null ||
                        (!ev.isAllDay && !Number.isNaN(eventMs) && eventMs <= nowMs) ||
                        (todayKey !== "" && ev.dateKey < todayKey);

                      let showNowDivider = false;
                      if (isReleased) {
                        sawReleasedInGroup = true;
                      } else if (isTodayGroup && sawReleasedInGroup && !placedDividerInGroup) {
                        showNowDivider = true;
                        placedDividerInGroup = true;
                      }

                      return renderEventRow(ev, showNowDivider, isReleased);
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* External Calendar Source Links */}
      <div className="px-4 py-2.5 bg-[#0D1011] border-t border-[#202827] flex items-center justify-between gap-2 text-[11px] text-[#899591] shrink-0">
        <span className="truncate">
          {feedSource === "forexfactory" ? "ForexFactory feed" : "USD calendar feed"}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href="https://www.forexfactory.com/calendar"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#00E58A] focus-visible:outline-none focus-visible:text-[#00E58A] transition-colors"
          >
            <span>ForexFactory</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
          <span aria-hidden="true" className="text-[#2D3A36]">
            ·
          </span>
          <a
            href="https://za.investing.com/economic-calendar/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 hover:text-[#00E58A] focus-visible:outline-none focus-visible:text-[#00E58A] transition-colors"
          >
            <span>Investing.com</span>
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        </div>
      </div>
    </div>
  );
}
