import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

/** Probability as cents per $1 of payout. */
export const cents = (p: number) => `${Math.round(p * 100)}¢`;
export const percent = (p: number) =>
  p > 0 && p < 0.01 ? "<1%" : p < 1 && p > 0.99 ? ">99%" : `${Math.round(p * 100)}%`;
export const dollars = (v: number) =>
  `$${v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
export const clock = (ts: number, seconds = false) =>
  new Date(ts * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    timeZone: "UTC",
  });
