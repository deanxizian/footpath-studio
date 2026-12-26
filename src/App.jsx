import React, { useCallback, useMemo, useState } from "react";
import { useAnalysisRun } from "./use-analysis-run.js";
import { ANALYSIS_FORMAT } from "./site-data.js";
import { expandHistory } from "./history-model.js";
import TrajectoryPanel from "./TrajectoryPanel.jsx";
import DistanceRange, { RANGE_STEPS } from "./DistanceRange.jsx";
import { RunHeader } from "./RunOverview.jsx";
import { Icon } from "./StudioControls.jsx";
import Comparison from "./Comparison.jsx";
import Trends from "./Trends.jsx";
import { valueText } from "./presentation.js";
import { PacePlot } from "./AnalysisCharts.jsx";
import {
  ANALYSIS_METRICS,
  BASELINE_DAYS,
  prepareRuns,
  recentBaseline,
  trendRows,
} from "./analysis-model.js";
import {
  distanceProfile,
  selectDistanceStage,
  distancePaceSeries,
} from "./distance-model.js";

function Timeline({ distance, stage, loading, selected, range, onChange }) {
  const pace = useMemo(
    () => distancePaceSeries(selected, distance),
    [selected, distance],
  );
  return (
    <div className="run-timeline" role="group" aria-label="分段配速">
      <div className="timeline-heading">
        <span>
          <Icon name="chart" /> 分段配速
        </span>
        <span data-testid="stage-label">
          {!stage.fullRange
            ? `≈ ${valueText(stage.start, 2)}–${valueText(stage.end, 2)} km`
            : distance.available
              ? `全程 · ${distance.hasRecordedTotal ? "" : "≈ "}${valueText(distance.totalKm, 2)} km`
              : "全程"}
        </span>
        {!stage.fullRange && (
          <button onClick={() => onChange([0, RANGE_STEPS])}>恢复全程</button>
        )}
      </div>
      <PacePlot
        rows={pace}
        totalKm={distance.totalKm}
        stage={stage}
        loading={loading}
      />
      <DistanceRange
        range={range}
        onChange={onChange}
        totalKm={distance.totalKm}
        disabled={!distance.available}
      />
    </div>
  );
}

export default function App({ history, source = "archive" }) {
  const prepared = useMemo(
    () =>
      history.format === ANALYSIS_FORMAT
        ? history.runs
        : prepareRuns(expandHistory(history)),
    [history],
  );
  const [selectedId, setSelectedId] = useState(() => prepared.at(-1).id);
  const [emphasis, setEmphasis] = useState(0);
  const [metricKey, setMetricKey] = useState(ANALYSIS_METRICS[0].key);
  const [baselineDays, setBaselineDays] = useState(BASELINE_DAYS);
  const [distanceRange, setDistanceRange] = useState([0, RANGE_STEPS]);
  const latest = prepared.at(-1);
  const selectedIndex = prepared.findIndex((run) => run.id === selectedId);
  const {
    selected,
    ready: detailReady,
    error: detailError,
    retry: retryDetail,
  } = useAnalysisRun(prepared[selectedIndex] ?? latest, history.latest);
  const baseline = useMemo(
    () =>
      history.baselines?.[baselineDays] ??
      recentBaseline(prepared, latest, baselineDays),
    [history.baselines, prepared, latest, baselineDays],
  );
  const distance = useMemo(() => distanceProfile(selected), [selected]);
  const stage = useMemo(
    () =>
      selectDistanceStage(selected, distance, {
        start: distance.totalKm * (distanceRange[0] / RANGE_STEPS),
        end: distance.totalKm * (distanceRange[1] / RANGE_STEPS),
      }),
    [selected, distance, distanceRange],
  );
  const rows = useMemo(
    () => trendRows(prepared, latest, baselineDays, metricKey),
    [prepared, latest, baselineDays, metricKey],
  );
  const metric = ANALYSIS_METRICS.find((item) => item.key === metricKey);
  const activateRun = useCallback((id) => {
    setSelectedId(id);
    setDistanceRange([0, RANGE_STEPS]);
  }, []);
  function emphasize(event) {
    if (event.pointerType === "touch") return;
    setEmphasis(Number(event.target.closest("[data-foot]")?.dataset.foot ?? 0));
  }
  const validRuns =
    baseline.validRuns?.[metricKey] ??
    rows.filter(
      (row) => Number.isFinite(row.left) || Number.isFinite(row.right),
    ).length;

  return (
    <div
      className="studio"
      data-emphasis={emphasis}
      onPointerOver={emphasize}
      onPointerLeave={() => setEmphasis(0)}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) emphasize(event);
      }}
      onBlur={() => setEmphasis(0)}
      data-testid="footpath-analysis"
      data-selected-run={selected.id}
      data-baseline-count={validRuns}
      data-baseline-days={baseline.days}
    >
      <RunHeader
        runs={prepared}
        index={selectedIndex}
        onSelect={activateRun}
        demo={source === "demo"}
        baseline={baseline}
        onDays={setBaselineDays}
      />
      <main className="studio-layout">
        <TrajectoryPanel
          emphasis={emphasis}
          selected={selected}
          baseline={baseline}
          allRuns={prepared}
          stage={stage}
          detailError={detailError}
          retryDetail={retryDetail}
        >
          <Timeline
            distance={distance}
            stage={stage}
            loading={!detailReady && !detailError}
            selected={selected}
            range={distanceRange}
            onChange={setDistanceRange}
          />
        </TrajectoryPanel>
        <Comparison
          stage={stage}
          baseline={baseline}
          metric={metric}
          onMetric={setMetricKey}
        />
        <Trends
          selectedId={selected.id}
          rows={rows}
          baseline={baseline}
          validRuns={validRuns}
          metric={metric}
          onMetric={setMetricKey}
          onSelect={activateRun}
        />
      </main>
    </div>
  );
}
