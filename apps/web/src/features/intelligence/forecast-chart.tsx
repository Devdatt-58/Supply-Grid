
import type { ForecastView } from "@supplygrid/contracts";

const width = 900;
const height = 260;
const padding = 44;

export function ForecastChart({ history, points }: Pick<ForecastView, "history" | "points">) {
  const actual = history.slice(-42).map(day => ({
    date: day.date,
    value: day.demand !== null && !day.censored && day.source !== "synthetic" ? Number(day.demand) : null,
  }));
  const future = points.filter(point => !actual.length || point.date > actual[actual.length - 1].date);
  const total = actual.length + future.length;
  if (!total) return null;
  const maximum = Math.max(1, ...actual.map(row => row.value ?? 0), ...future.map(row => Number(row.upper ?? row.expected)));
  const x = (index: number) => padding + index * (width - padding * 2) / Math.max(1, total - 1);
  const y = (value: number) => height - padding - value / maximum * (height - padding * 2);
  const actualPath = actual.map((row, index) => {
    if (row.value === null) return "";
    return `${actual[index - 1]?.value != null ? "L" : "M"}${x(index)} ${y(row.value)}`;
  }).join(" ");
  const futurePath = future.map((row, index) => `${x(actual.length + index)},${y(Number(row.expected))}`).join(" ");
  const band = future.flatMap((row, index) =>
    row.upper === null || row.lower === null ? [] : [{ x: x(actual.length + index), upper: Number(row.upper), lower: Number(row.lower) }]);
  const labelDates = [actual[0]?.date, actual.at(-1)?.date, future.at(-1)?.date].filter(Boolean);
  return <figure className="space-y-2">
    <svg role="img" aria-label="Daily observed demand and forecast in base units" viewBox={`0 0 ${width} ${height}`} className="w-full min-h-40">
      {[0, 0.25, 0.5, 0.75, 1].map(tick => <g key={tick}>
        <path d={`M${padding} ${y(maximum * tick)}H${width - padding}`} className="stroke-border" />
        <text x={padding - 6} y={y(maximum * tick) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
          {Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(maximum * tick)}
        </text>
      </g>)}
      {band.length > 1 && <polygon className="fill-amber-500/20" points={[
        ...band.map(row => `${row.x},${y(row.upper)}`),
        ...band.slice().reverse().map(row => `${row.x},${y(row.lower)}`),
      ].join(" ")} />}
      <path d={actualPath} fill="none" strokeWidth="2.5" className="stroke-primary" />
      {actual.map((row, index) => row.value !== null && <circle key={row.date} cx={x(index)} cy={y(row.value)} r="2.3" className="fill-primary">
        <title>{row.date} · Observed {row.value}</title>
      </circle>)}
      <polyline points={futurePath} fill="none" strokeWidth="2.5" strokeDasharray="8 4" className="stroke-amber-600 dark:stroke-amber-400" />
      {future.map((row, index) => <circle key={row.date} cx={x(actual.length + index)} cy={y(Number(row.expected))} r="2.3" className="fill-amber-600 dark:fill-amber-400">
        <title>{row.date} · Forecast {row.expected}</title>
      </circle>)}
    </svg>
    <figcaption className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
      <span>{labelDates.join(" · ")}</span>
      <span>Observed demand · Dashed forecast{band.length > 1 ? " · Shaded historical error band" : ""}</span>
    </figcaption>
  </figure>;
}
