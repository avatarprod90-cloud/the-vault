export function getFormattedJHBSimpleTime(date: Date): string {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: "Africa/Johannesburg",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  };
  return date.toLocaleTimeString("en-US", options);
}

export function getFormattedJHBDateTime(): string {
  const date = new Date();
  const options: Intl.DateTimeFormatOptions = {
    timeZone: "Africa/Johannesburg",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  };
  const parts = new Intl.DateTimeFormat("en-US", options).formatToParts(date);
  const getPart = (type: string) => parts.find(p => p.type === type)?.value || "";
  return `${getPart("year")}-${getPart("month")}-${getPart("day")} ${getPart("hour")}:${getPart("minute")}:${getPart("second")}`;
}

export function getFormattedJHBTime(): string {
  const date = new Date();
  const options: Intl.DateTimeFormatOptions = {
    timeZone: "Africa/Johannesburg",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  };
  return date.toLocaleTimeString("en-US", options);
}

export function getFormattedJHBDateString(): string {
  const date = new Date();
  const options: Intl.DateTimeFormatOptions = {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  };
  const parts = new Intl.DateTimeFormat("en-US", options).formatToParts(date);
  const getPart = (type: string) => parts.find(p => p.type === type)?.value || "";
  return `${getPart("year")}-${getPart("month")}-${getPart("day")}`;
}
