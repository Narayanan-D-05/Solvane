import { percent } from "../../lib/utils.ts";

/** Chance of finishing below each strike: one hue, because it is one measure. */
export function Ladder({ rows }: { rows: { key: string; label: string; p: number; href: string }[] }) {
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.key}>
          <a
            href={r.href}
            title={`${percent(r.p)} chance SOL ends ${r.label.toLowerCase()}`}
            className="grid grid-cols-[7.5rem_1fr_3rem] items-center gap-3 rounded-lg px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="text-sm font-semibold tabular-nums">{r.label}</span>
            <span className="h-4 rounded-r bg-muted">
              <span
                className="block h-full rounded-r bg-yes transition-[width] duration-500 motion-reduce:transition-none"
                style={{ width: `${r.p * 100}%` }}
              />
            </span>
            <span className="text-right text-sm font-bold tabular-nums">{percent(r.p)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Stacked Yes and No volume per row, with a legend and direct totals. */
export function SplitBars({
  rows,
  format,
}: {
  rows: { key: string; label: string; yes: number; no: number }[];
  format: (v: number) => string;
}) {
  const max = Math.max(...rows.map((r) => r.yes + r.no), 1);
  return (
    <div>
      <div className="mb-3 flex gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm bg-yes" />
          Yes
        </span>
        <span className="flex items-center gap-1.5">
          <i className="size-2.5 rounded-sm bg-no" />
          No
        </span>
      </div>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li
            key={r.key}
            className="grid grid-cols-[7.5rem_1fr_5rem] items-center gap-3 text-sm"
            title={`${r.label}: Yes ${format(r.yes)}, No ${format(r.no)}`}
          >
            <span className="font-semibold tabular-nums">{r.label}</span>
            <span className="flex h-4 gap-0.5">
              {r.yes > 0 && <i className="bg-yes last:rounded-r" style={{ width: `${(r.yes / max) * 100}%` }} />}
              {r.no > 0 && <i className="bg-no last:rounded-r" style={{ width: `${(r.no / max) * 100}%` }} />}
            </span>
            <span className="text-right font-bold tabular-nums">{format(r.yes + r.no)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
