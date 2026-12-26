import React, { memo, useMemo } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  dateText,
  shortDate,
  elapsed,
  valueText,
  metricText,
  pct,
} from "./presentation.js";

const series = {
  left: { side: 1, label: "左脚" },
  right: { side: 2, label: "右脚" },
  difference: { label: "左右差异" },
};
const axis = {
  tick: { fill: "var(--tick)", fontSize: 12 },
  axisLine: false,
  tickLine: false,
};
const line = { isAnimationActive: false, connectNulls: false };
const paceText = (value) =>
  Number.isFinite(value) ? elapsed(value * 60) : "—";

function axisBounds(rows, keys, zero = false) {
  const values = rows
    .flatMap((row) => keys.map((key) => row[key]))
    .filter(Number.isFinite);
  if (!values.length) return null;
  let low = Math.min(...values),
    high = Math.max(...values);
  if (zero) {
    low = Math.min(low, 0);
    high = Math.max(high, 0);
  }
  const padding = (high - low || Math.abs(high) * 0.1 || 1) * 0.13;
  return [low - padding, high + padding];
}

function TrendTooltip({ active, payload, metric }) {
  const row = payload?.find((item) => item.payload?.id)?.payload;
  if (!active || !row) return null;
  return (
    <div className="studio-tooltip">
      <strong>{dateText(row.time)}</strong>
      <p className="foot-dot foot-left">
        左脚 {metricText(row.left, metric)} {metric.unit}
      </p>
      <p className="foot-dot foot-right">
        右脚 {metricText(row.right, metric)} {metric.unit}
      </p>
      <p>右 − 左 {pct(row.difference)}</p>
    </div>
  );
}

export const HistoryPlot = memo(function HistoryPlot({
  selectedId,
  rows,
  metric,
  startTime,
  endTime,
  onSelect,
  difference = false,
}) {
  const keys = difference ? ["difference"] : ["left", "right"];
  const domain = axisBounds(rows, keys, difference);
  const first = startTime ?? rows[0]?.time ?? 0,
    last = endTime ?? rows.at(-1)?.time ?? 1;
  const extent = first === last ? [first - 43200, last + 43200] : [first, last];
  const ticks = Array.from(
    { length: 5 },
    (_, i) => extent[0] + ((extent[1] - extent[0]) * i) / 4,
  );
  const point = (field) => (props) => {
    if (!Number.isFinite(props.value) || !Number.isFinite(props.cy))
      return null;
    return (
      <circle
        key={`${props.payload.id}-${field}`}
        cx={props.cx}
        cy={props.cy}
        data-foot={series[field].side}
        aria-pressed={props.payload.id === selectedId}
        r={2.6}
        fill={`var(--${field})`}
        fillOpacity={0.72}
        stroke={`var(--${field})`}
        strokeOpacity={0}
        strokeWidth={9}
        role="button"
        tabIndex={0}
        aria-label={`选择 ${dateText(props.payload.time)} 的跑步，${series[field].label}`}
        onClick={() => onSelect(props.payload.id)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(props.payload.id);
          }
        }}
      />
    );
  };
  return (
    <div
      key={`${metric.key}-${first}-${difference}`}
      className={`studio-history-plot ${difference ? "difference-plot" : "feet-plot"}`}
      data-testid={difference ? "difference-chart" : "feet-chart"}
    >
      {!domain ? (
        <p className="chart-empty">这段时间没有足够的{metric.label}数据</p>
      ) : (
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart
            data={rows}
            margin={{ top: 12, right: 32, bottom: 4, left: 0 }}
            accessibilityLayer
          >
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis
              dataKey="time"
              type="number"
              scale="time"
              domain={extent}
              ticks={ticks}
              tickFormatter={shortDate}
              {...axis}
              tickMargin={10}
              minTickGap={26}
              interval="preserveStartEnd"
            />
            <YAxis
              domain={domain}
              tickCount={5}
              width={68}
              {...axis}
              tickFormatter={(value) =>
                difference
                  ? `${value.toFixed(1)}%`
                  : `${metricText(value, metric)} ${metric.unit}`
              }
            />
            {difference && (
              <ReferenceLine y={0} stroke="var(--tick)" strokeDasharray="4 4" />
            )}
            <Tooltip
              content={<TrendTooltip metric={metric} />}
              cursor={{ stroke: "var(--tick)", strokeDasharray: "3 3" }}
              isAnimationActive={false}
            />
            {keys.map((key) => (
              <Line
                key={`${key}-observed`}
                className={"series-" + key}
                dataKey={key}
                stroke="none"
                dot={point(key)}
                activeDot={{
                  r: 4.5,
                  fill: `var(--${key})`,
                  fillOpacity: 1,
                  stroke: "var(--panel)",
                  strokeWidth: 1.5,
                  pointerEvents: "none",
                }}
                {...line}
              />
            ))}
            {keys.map((key) => (
              <Line
                key={`${key}-trend`}
                className={"series-" + key}
                strokeLinecap="round"
                strokeLinejoin="round"
                dataKey={`${key}Trend`}
                type="linear"
                pointerEvents="none"
                stroke={`var(--${key})`}
                strokeWidth={2.75}
                dot={false}
                activeDot={false}
                {...line}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      )}
    </div>
  );
});

function PaceTooltip({ active, payload, label }) {
  const pace = payload?.[0]?.value;
  if (!active || !Number.isFinite(pace)) return null;
  return (
    <div className="studio-tooltip pace-tooltip">
      <span>≈ {valueText(label, 2)} km</span>
      <strong>{paceText(pace)} /km</strong>
    </div>
  );
}

export const PacePlot = memo(function PacePlot({
  rows,
  totalKm,
  stage,
  loading,
}) {
  const domain = useMemo(() => axisBounds(rows, ["pace"]) ?? [0, 1], [rows]);
  return (
    <div className="studio-pace-plot" aria-label="本次跑步配速与估算公里位置">
      {!rows.length ? (
        <p className="chart-empty" role="status">
          {loading ? "正在加载配速…" : "距离数据不足，显示整次跑步"}
        </p>
      ) : (
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart
            data={rows}
            margin={{ top: 10, right: 24, left: 0, bottom: 8 }}
          >
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis
              dataKey="distance"
              type="number"
              domain={[0, totalKm]}
              hide
            />
            <YAxis
              domain={domain}
              reversed
              width={48}
              tickCount={3}
              tickFormatter={paceText}
              {...axis}
            />
            {!stage.fullRange && (
              <ReferenceArea
                x1={stage.start}
                x2={stage.end}
                fill="var(--right)"
                fillOpacity={0.1}
                stroke="none"
              />
            )}
            <Line
              dataKey="pace"
              stroke="var(--pace)"
              strokeWidth={1.25}
              activeDot={{ stroke: "var(--panel)" }}
              dot={false}
              {...line}
            />
            <Tooltip
              content={<PaceTooltip />}
              cursor={{ stroke: "var(--range)", strokeDasharray: "3 3" }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      )}
    </div>
  );
});
