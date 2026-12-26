import React, { useMemo, useState } from "react";
import { dateText } from "./model.js";
import { ANALYSIS_METRICS, trendChange } from "./analysis-model.js";
import { metricText, valueText, pct } from "./presentation.js";
import { HistoryPlot } from "./AnalysisCharts.jsx";
import Picker from "./Picker.jsx";
import { Segments } from "./StudioControls.jsx";

function TrendSummary({ changes, metric }) {
  const balance = changes.difference;
  return (
    <section
      className="trend-summary"
      aria-label="期初与期末对比"
      data-testid="trend-summary"
    >
      <h3>期初 → 期末</h3>
      <div className="trend-summary-values">
        {[1, 2].map((side) => (
          <div
            key={side}
            className={side === 1 ? "foot-left" : "foot-right"}
            data-foot={side}
          >
            <span className="foot-dot">{side === 1 ? "左脚" : "右脚"}</span>
            <small>
              {metricText(changes[side].before.mean, metric)} →{" "}
              {metricText(changes[side].after.mean, metric)} {metric.unit}
            </small>
            <strong>
              {Number.isFinite(changes[side].percent)
                ? pct(changes[side].percent)
                : changes[side].enough
                  ? "—"
                  : "样本不足"}
            </strong>
          </div>
        ))}
        <div>
          <span title="左右差异的绝对值">左右差异</span>
          <small>
            {Number.isFinite(balance.delta) ? (
              <>
                {valueText(balance.before.mean)}% →{" "}
                {valueText(balance.after.mean)}%
              </>
            ) : (
              "—"
            )}
          </small>
          <strong>
            {Number.isFinite(balance.delta)
              ? Math.abs(balance.delta) < 0.05
                ? "基本持平"
                : balance.delta > 0
                  ? "增大"
                  : "减小"
              : "样本不足"}
          </strong>
        </div>
      </div>
    </section>
  );
}

export default function Trends({
  selectedId,
  rows,
  baseline,
  validRuns,
  metric,
  onMetric,
  onSelect,
}) {
  const [difference, setDifference] = useState(false);
  const changes = useMemo(() => trendChange(rows), [rows]);
  return (
    <section className="studio-trends studio-panel" aria-label="变化趋势">
      <div className="panel-heading">
        <h2>趋势</h2>
        <Picker
          aria-label="趋势指标"
          value={metric.key}
          caption={metric.label}
          onChange={onMetric}
          options={ANALYSIS_METRICS.map(({ key, label }) => ({
            value: key,
            label,
          }))}
        />
        <span
          className="trend-count"
          title={`${dateText(baseline.start)} 至 ${dateText(baseline.end)}`}
        >
          {validRuns} 次
        </span>
        {difference && (
          <p className="direction-legend">− 左脚更大　＋ 右脚更大</p>
        )}
        <Segments
          label="趋势图显示"
          options={[
            [false, "双脚"],
            [true, "差异"],
          ]}
          value={difference}
          onChange={setDifference}
        />
      </div>
      <HistoryPlot
        selectedId={selectedId}
        rows={rows}
        metric={metric}
        startTime={baseline.start}
        endTime={baseline.end}
        onSelect={onSelect}
        difference={difference}
      />
      <TrendSummary changes={changes} metric={metric} />
    </section>
  );
}
