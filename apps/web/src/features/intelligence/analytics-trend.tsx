"use client";

import type { analyticsRow } from "@supplygrid/contracts";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { panelClass } from "@/features/organizations/workspace-fields";

type Row = ReturnType<typeof analyticsRow.parse>;
type Datum = { label: string; [series: string]: string | number | null };
const tick = { fill: "var(--muted-foreground)", fontSize: 11 };
const axis = { stroke: "var(--border)" };
const tooltip = { background: "var(--card)", borderRadius: "8px", borderColor: "var(--border)", color: "var(--card-foreground)" };

export function AnalyticsTrend({ title, rows, metric, unit, href, warehouseNames, bars = false, preview = false }: {
  title: string; rows: Row[]; metric: string; unit: string; href: string; warehouseNames?: Record<string,string>; bars?: boolean; preview?: boolean;
}) {
  const groups = new Map<string,{ key: string; name: string; color: string }>();
  const points = new Map<string,Datum>();
  for (const row of rows) {
    const id = bars || !warehouseNames ? "value" : row.warehouseId ?? "total";
    let series = groups.get(id);
    if (!series) {
      series = { key:`series${groups.size}`, name:warehouseNames?.[id] ?? (id === "value" ? title : `Warehouse ${groups.size+1}`),
        color:`var(--chart-${groups.size % 5 + 1})` };
      groups.set(id,series);
    }
    const point = points.get(row.label) ?? { label:row.label };
    const exact = row.values[metric];
    point[series.key] = exact == null ? null : Number(exact);
    points.set(row.label,point);
  }
  const data = [...points.values()];
  const series = [...groups.values()];
  const hasValues = rows.some(row => row.values[metric] != null);
  const format = (value: number) => new Intl.NumberFormat(undefined,{ notation:"compact", maximumFractionDigits:2 }).format(value);
  return <section className={`${panelClass} min-w-0 space-y-3`} aria-label={title}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">{title}</h2>
      <Link className="text-sm underline" href={href}>View report</Link></div>
    {hasValues ? <>
      <div className="h-52 min-w-0">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          {bars ? <BarChart data={data} accessibilityLayer>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
            <XAxis dataKey="label" tick={tick} axisLine={axis} tickLine={false} minTickGap={12} />
            <YAxis tick={tick} axisLine={false} tickLine={false} unit="%" width={45} />
            <Tooltip contentStyle={tooltip} formatter={value => `${String(value)}%`} />
            <Bar dataKey={series[0].key} fill={series[0].color} radius={[4,4,0,0]} isAnimationActive={false} />
          </BarChart> : <LineChart data={data} accessibilityLayer>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
            <XAxis dataKey="label" tick={tick} axisLine={axis} tickLine={false} minTickGap={12} />
            <YAxis tickFormatter={format} tick={tick} axisLine={false} tickLine={false} width={45} />
            <Tooltip contentStyle={tooltip} formatter={value => `${String(value)} ${unit}`} />
            {series.length>1 && <Legend />}
            {series.map(item => <Line key={item.key} dataKey={item.key} name={item.name} stroke={item.color} strokeWidth={2}
              connectNulls={false} isAnimationActive={false} dot={{r:3}} />)}
          </LineChart>}
        </ResponsiveContainer>
      </div>
      <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Chart values</summary>
        <ul className="mt-2 divide-y divide-border">{rows.map(row => <li className="flex flex-wrap justify-between gap-2 py-1" key={row.key}>
          <span>{row.label}{row.warehouseId && warehouseNames?.[row.warehouseId] ? ` · ${warehouseNames[row.warehouseId]}` : ""}</span>
          <span>{row.values[metric] == null ? "N/A" : `${row.values[metric]} ${unit}`}</span>
        </li>)}</ul>
      </details>
      {preview && <p className="text-xs text-muted-foreground">The full report contains additional rows for this period.</p>}
    </> : <p className="text-sm text-muted-foreground">No observations are available for this selection.</p>}
  </section>;
}
