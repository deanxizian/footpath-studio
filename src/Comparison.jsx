import React from "react";
import {
  ANALYSIS_METRICS,
  footDifference,
  percentage,
} from "./analysis-model.js";
import { metricText, pct, valueText } from "./presentation.js";

function FootCell({ side, current, baseline, metric }) {
  return (
    <td className="foot-cell" data-foot={side}>
      {metricText(current.mean, metric)}
      <small title={`${baseline.n} 次跑步，当前 ${current.n} 个有效片段`}>
        {metricText(baseline.mean, metric)}
        <span>{pct(percentage(current.mean, baseline.mean))}</span>
      </small>
    </td>
  );
}

export default function Comparison({ stage, baseline, metric, onMetric }) {
  const { summary } = baseline;
  const { delta, percent } = footDifference(
    stage.summary[1][metric.key].mean,
    stage.summary[2][metric.key].mean,
  );
  return (
    <aside className="studio-comparison studio-panel" aria-label="本次对比">
      <h2>左右对比</h2>
      <table className="studio-metrics" data-testid="comparison-table">
        <thead>
          <tr>
            <th scope="col">指标</th>
            <th scope="col" data-foot="1">
              <span className="foot-dot foot-left">左脚</span>
            </th>
            <th scope="col" data-foot="2">
              <span className="foot-dot foot-right">右脚</span>
            </th>
          </tr>
        </thead>
        <tbody
          style={{
            "--metric": ANALYSIS_METRICS.indexOf(metric),
          }}
        >
          {ANALYSIS_METRICS.map((item) => (
            <tr
              key={item.key}
              className={metric.key === item.key ? "selected-metric" : ""}
              data-metric={item.key}
              onClick={() => onMetric(item.key)}
            >
              <th scope="row">
                <button aria-pressed={metric.key === item.key}>
                  {item.label} <small>{item.unit}</small>
                </button>
                <small>
                  {item.unit === "cm" && item.key[0].toUpperCase() + " 轴 · "}
                  均值
                </small>
              </th>
              {[1, 2].map((side) => (
                <FootCell
                  key={side}
                  side={side}
                  current={stage.summary[side][item.key]}
                  baseline={summary[side][item.key]}
                  metric={item}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div
        className="studio-balance"
        data-testid="current-balance"
        aria-live="polite"
        aria-label={metric.label + "左右差值"}
        title="按未舍入的左右脚均值计算"
      >
        <h3>左右差值</h3>
        <strong key={metric.key}>
          {Number.isFinite(delta) ? (
            <>
              {metricText(Math.abs(delta), metric)} <small>{metric.unit}</small>
            </>
          ) : (
            "—"
          )}
        </strong>
        <span key={metric.key + "-pct"}>
          {Number.isFinite(percent) ? valueText(Math.abs(percent)) + "%" : "—"}
        </span>
        <div className="balance-detail">
          <span>右 − 左</span>
          <span>
            {stage.fullRange ? "本次" : "分段"} {pct(percent)}
          </span>
          <span>
            近 {baseline.label} {pct(summary.difference[metric.key].mean)}
          </span>
        </div>
      </div>
    </aside>
  );
}
