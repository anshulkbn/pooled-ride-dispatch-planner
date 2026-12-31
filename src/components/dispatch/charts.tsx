import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export interface Series {
  key: string;
  label: string;
  color: string;
}

/** Small themed line chart used across the dashboard. */
export function TrendChart<T extends object>({
  data,
  xKey,
  xLabel,
  series,
  yFormat,
  xFormat,
  description,
  height = 220,
  dots = false,
}: {
  data: T[];
  xKey: string;
  xLabel: string;
  series: Series[];
  yFormat?: (value: number) => string;
  xFormat?: (value: number) => string;
  description: string;
  height?: number;
  dots?: boolean;
}) {
  return (
    <div role="img" aria-label={description} style={{ height }} className="w-full text-xs">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 18, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeOpacity={0.5} vertical={false} />
          <XAxis
            dataKey={xKey}
            type="number"
            domain={["dataMin", "dataMax"]}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            stroke="var(--border)"
            {...(xFormat ? { tickFormatter: xFormat } : {})}
            label={{ value: xLabel, position: "insideBottom", offset: -10, fill: "var(--muted-foreground)", fontSize: 11 }}
          />
          <YAxis
            width={48}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            stroke="var(--border)"
            {...(yFormat ? { tickFormatter: yFormat } : {})}
          />
          <Tooltip
            contentStyle={{
              background: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              fontSize: 12,
            }}
            labelStyle={{ color: "var(--muted-foreground)" }}
            labelFormatter={(value) => `${xLabel}: ${xFormat ? xFormat(Number(value)) : value}`}
            formatter={(value) => (yFormat ? yFormat(Number(value)) : Number(value).toFixed(1))}
          />
          <Legend verticalAlign="top" height={24} iconType="plainline" wrapperStyle={{ fontSize: 11 }} />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={s.color}
              strokeWidth={1.75}
              dot={dots ? { r: 3, fill: s.color } : false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
