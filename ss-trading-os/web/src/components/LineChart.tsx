import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";

export interface Series {
  key: string;
  label: string;
  /** Categorical slot 1 to 3 (validated palette, see chart tokens in base.css). */
  slot: 1 | 2 | 3;
  points: { x: string; y: number }[];
}

/**
 * Small dependency free line chart (dataviz method): one y axis, 2px lines, recessive grid, legend plus direct end
 * labels, crosshair tooltip on hover or touch, and a table view so nothing relies on color or on seeing the plot.
 * Time runs left to right in both languages; numbers use the caller's formatter.
 */
export function LineChart({ series, format, formatX, title, height = 220 }: { series: Series[]; format: (n: number) => string; formatX: (x: string) => string; title: string; height?: number }) {
  const { t } = useTranslation();
  const id = useId();
  const [hover, setHover] = useState<string | null>(null);
  // Drawn at the width it is shown at, so labels stay at their set size instead of stretching with the card.
  const plot = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(420);
  const H = height;
  const pad = { l: 58, r: 96, t: 14, b: 30 };
  const xs = useMemo(() => [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort(), [series]);
  const ys = series.flatMap((s) => s.points.map((p) => p.y));
  const hasData = xs.length > 0 && ys.length > 0;
  useEffect(() => {
    const el = plot.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setW(Math.max(280, Math.round(e.contentRect.width)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasData]);
  if (!hasData) return null;
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  if (lo === hi) {
    lo = lo * 0.95;
    hi = hi * 1.05 || 1;
  }
  const span = hi - lo;
  lo -= span * 0.08;
  hi += span * 0.08;
  const t0 = Date.parse(xs[0]!);
  const t1 = Date.parse(xs[xs.length - 1]!);
  const sx = (x: string) => (t1 === t0 ? (pad.l + W - pad.r) / 2 : pad.l + ((Date.parse(x) - t0) / (t1 - t0)) * (W - pad.l - pad.r));
  const sy = (y: number) => pad.t + (1 - (y - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = xs[0]!;
    for (const x of xs) if (Math.abs(sx(x) - px) < Math.abs(sx(best) - px)) best = x;
    setHover(best);
  };
  const hx = hover ? sx(hover) : 0;
  // Text alternative: what the chart says, not what it looks like (latest value of each series and its date).
  const summary = `${title}. ${series
    .map((s) => {
      const last = [...s.points].sort((a, b) => a.x.localeCompare(b.x)).pop()!;
      return `${s.label}: ${format(last.y)} (${formatX(last.x)}), ${s.points.length}`;
    })
    .join("; ")}.`;

  return (
    <figure className="chart" aria-labelledby={`${id}-t`}>
      <figcaption id={`${id}-t`} className="chart-title">
        {title}
      </figcaption>
      {series.length > 1 && (
        <ul className="chart-legend" aria-hidden>
          {series.map((s) => (
            <li key={s.key}>
              <span className={`chart-key chart-s${s.slot}`} /> {s.label}
            </li>
          ))}
        </ul>
      )}
      <div className="chart-plot" dir="ltr" ref={plot}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {ticks.map((v, i) => (
            <g key={i}>
              <line x1={pad.l} x2={W - pad.r} y1={sy(v)} y2={sy(v)} className="chart-grid" />
              <text x={pad.l - 6} y={sy(v)} className="chart-axis" textAnchor="end" dominantBaseline="middle">
                {format(v)}
              </text>
            </g>
          ))}
          <text x={pad.l} y={H - 8} className="chart-axis">
            {formatX(xs[0]!)}
          </text>
          {xs.length > 1 && (
            <text x={W - pad.r} y={H - 8} className="chart-axis" textAnchor="end">
              {formatX(xs[xs.length - 1]!)}
            </text>
          )}
          {series.map((s) => {
            const pts = [...s.points].sort((a, b) => a.x.localeCompare(b.x));
            const last = pts[pts.length - 1]!;
            return (
              <g key={s.key}>
                <polyline className={`chart-line chart-s${s.slot}`} points={pts.map((p) => `${sx(p.x)},${sy(p.y)}`).join(" ")} />
                {pts.length <= 40 && pts.map((p) => <circle key={p.x} className={`chart-dot chart-s${s.slot}`} cx={sx(p.x)} cy={sy(p.y)} r={4} />)}
                <text x={sx(last.x) + 8} y={sy(last.y)} className="chart-label" dominantBaseline="middle">
                  {s.label}
                </text>
              </g>
            );
          })}
          {hover && <line x1={hx} x2={hx} y1={pad.t} y2={H - pad.b} className="chart-cross" />}
        </svg>
        {hover && (
          <div className="chart-tip" style={{ left: `${(hx / W) * 100}%` }} role="status">
            <strong>{formatX(hover)}</strong>
            {series.map((s) => {
              const p = s.points.find((q) => q.x === hover);
              return p ? (
                <div key={s.key}>
                  <span className={`chart-key chart-s${s.slot}`} /> {s.label}: <span className="num">{format(p.y)}</span>
                </div>
              ) : null;
            })}
          </div>
        )}
      </div>
      <details className="chart-table">
        <summary>{t("numbers.chart.table")}</summary>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t("numbers.chart.date")}</th>
              {series.map((s) => (
                <th key={s.key} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...xs].reverse().map((x) => (
              <tr key={x}>
                <td>{formatX(x)}</td>
                {series.map((s) => {
                  const p = s.points.find((q) => q.x === x);
                  return (
                    <td key={s.key} className="num">
                      {p ? format(p.y) : ""}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
