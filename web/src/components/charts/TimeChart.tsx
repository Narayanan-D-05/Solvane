import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { clock } from "../../lib/utils.ts";

export interface Sample {
  ts: number;
  v: number;
}

interface Props {
  /** At least one sample, oldest first. */
  data: Sample[];
  /** Used in the tooltip, table and accessible name. */
  label: string;
  format: (v: number) => string;
  color?: string;
  domain?: [number, number];
  /** Horizontal reference, such as a strike price. */
  reference?: { v: number; label: string };
  /** Shade the side of the reference line where the chosen outcome wins. */
  zone?: { side: "below" | "above"; color: string; label: string };
  /** Hold each value until the next change instead of interpolating. */
  step?: boolean;
  height?: number;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const PAD = { top: 14, right: 56, bottom: 26, left: 4 };

/** Single-series time chart with crosshair, tooltip, keyboard stepping and a table view. */
export function TimeChart({
  data,
  label,
  format,
  color = "var(--yes)",
  domain,
  reference,
  zone,
  step,
  height = 260,
}: Props) {
  const [ref, width] = useWidth();
  const gradient = useId();
  const [hover, setHover] = useState<number | null>(null);

  const values = data.map((d) => d.v).concat(reference ? [reference.v] : []);
  let [lo, hi] = domain ?? [Math.min(...values), Math.max(...values)];
  if (!domain) {
    const pad = (hi - lo) * 0.12 || Math.abs(hi) * 0.01 || 1;
    lo -= pad;
    hi += pad;
  }
  const t0 = data[0].ts;
  const last = data[data.length - 1];
  const t1 = Math.max(last.ts, t0 + 1);
  // Show seconds when minutes alone would repeat along the axis.
  const short = t1 - t0 < 600;
  const w = Math.max(width - PAD.left - PAD.right, 1);
  const h = height - PAD.top - PAD.bottom;
  const x = (t: number) => PAD.left + ((t - t0) / (t1 - t0)) * w;
  const y = (v: number) => PAD.top + (1 - (v - lo) / (hi - lo)) * h;

  const line = data
    .map((d, i) =>
      i === 0 ? `M${x(d.ts)} ${y(d.v)}` : step ? `H${x(d.ts)}V${y(d.v)}` : `L${x(d.ts)} ${y(d.v)}`,
    )
    .join("");
  const area = `${line}V${PAD.top + h}H${x(t0)}Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + f * (hi - lo));
  const timeTicks = width < 480 ? [0, 1] : [0, 0.33, 0.67, 1];

  const at = hover === null ? null : data[Math.min(hover, data.length - 1)];

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.left;
    const t = t0 + (px / w) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < data.length; i++) {
      // On a step line the value under the cursor is the last change before it.
      if (step ? data[i].ts <= t : Math.abs(data[i].ts - t) < Math.abs(data[best].ts - t)) best = i;
    }
    setHover(best);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const from = hover ?? data.length - 1;
    setHover(Math.max(0, Math.min(data.length - 1, from + (e.key === "ArrowLeft" ? -1 : 1))));
  };

  return (
    <figure className="m-0 min-w-0">
      <div ref={ref} className="relative" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            tabIndex={0}
            aria-label={`${label}, latest ${format(last.v)}. Use arrow keys to step through.`}
            className="absolute inset-0 touch-pan-y rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onPointerMove={move}
            onPointerLeave={() => setHover(null)}
            onKeyDown={key}
            onBlur={() => setHover(null)}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={PAD.left + w} y1={y(v)} y2={y(v)} className="stroke-grid" />
                <text x={width - 4} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                  {format(v)}
                </text>
              </g>
            ))}
            {timeTicks.map((f) => (
              <text
                key={f}
                x={x(t0 + f * (t1 - t0))}
                y={height - 6}
                textAnchor={f === 0 ? "start" : f === 1 ? "end" : "middle"}
                className="fill-muted-foreground text-[11px] tabular-nums"
              >
                {clock(t0 + f * (t1 - t0), short)}
              </text>
            ))}
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style={{ stopColor: color }} stopOpacity={0.32} />
                <stop offset="1" style={{ stopColor: color }} stopOpacity={0} />
              </linearGradient>
            </defs>
            {zone && reference && (
              <g>
                <rect
                  x={PAD.left}
                  width={w}
                  y={zone.side === "above" ? PAD.top : y(reference.v)}
                  height={Math.max(zone.side === "above" ? y(reference.v) - PAD.top : PAD.top + h - y(reference.v), 0)}
                  style={{ fill: zone.color }}
                  opacity={0.13}
                />
                <text
                  x={PAD.left + w - 6}
                  y={zone.side === "above" ? PAD.top + 14 : PAD.top + h - 7}
                  textAnchor="end"
                  className="fill-foreground text-[11px] font-bold"
                >
                  {zone.label}
                </text>
              </g>
            )}
            <path d={area} fill={`url(#${gradient})`} />
            <path d={line} fill="none" style={{ stroke: color }} strokeWidth={2.25} strokeLinejoin="round" />
            {reference && (
              <g>
                <line x1={PAD.left} x2={PAD.left + w} y1={y(reference.v)} y2={y(reference.v)} stroke="var(--brand)" strokeWidth={2} strokeDasharray="6 5" />
                <text x={PAD.left + 6} y={y(reference.v) - 7} className="fill-foreground text-[11px] font-semibold">
                  {reference.label}
                </text>
              </g>
            )}
            <circle cx={x(last.ts)} cy={y(last.v)} r={4.5} style={{ fill: color }} className="stroke-card" strokeWidth={2} />
            {at && (
              <g pointerEvents="none">
                <line x1={x(at.ts)} x2={x(at.ts)} y1={PAD.top} y2={PAD.top + h} className="stroke-muted-foreground" />
                <circle cx={x(at.ts)} cy={y(at.v)} r={5} style={{ fill: color }} className="stroke-card" strokeWidth={2} />
              </g>
            )}
          </svg>
        )}
        {at && (
          <div
            role="status"
            className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs shadow-lg"
            style={{ left: Math.min(Math.max(x(at.ts), 70), width - 70) }}
          >
            <div className="font-bold tabular-nums">{format(at.v)}</div>
            <div className="whitespace-nowrap text-muted-foreground">{clock(at.ts, short)} UTC</div>
          </div>
        )}
      </div>
      <details className="mt-2 text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1">Show data as a table</summary>
        <div className="max-h-40 overflow-auto">
          <table className="w-full tabular-nums">
            <thead>
              <tr className="text-left">
                <th className="py-1 font-semibold">Time (UTC)</th>
                <th className="font-semibold">{label}</th>
              </tr>
            </thead>
            <tbody>
              {[...data].reverse().map((d, i) => (
                <tr key={`${d.ts}-${i}`} className="border-t border-border">
                  <td className="py-1">{clock(d.ts, short)}</td>
                  <td>{format(d.v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/**
 * A market card's miniature probability line. The scale zooms to the data but
 * never spans less than 20 points, so small moves do not look dramatic.
 */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <div className="h-10 border-b border-dashed border-border" aria-hidden />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 0.2);
  const low = (min + max) / 2 - span / 2;
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${38 - ((v - low) / span) * 36}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-10 w-full" role="img" aria-label={label}>
      <polyline points={points} fill="none" stroke="var(--yes)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}
