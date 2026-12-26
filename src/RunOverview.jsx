import React, { useMemo } from "react";
import { dateText, clockTime } from "./model.js";
import { BASELINE_WINDOWS } from "./analysis-model.js";
import { runStats } from "./presentation.js";
import Picker from "./Picker.jsx";
import { Brand, Icon } from "./StudioControls.jsx";

const weekday = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  weekday: "short",
});
const date = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "long",
  day: "numeric",
});
const runName = (run) => run.activity?.name || run.title || "跑步";
const timeOfDay = (run) => clockTime(run.startTime).slice(0, 5);

export function RunHeader({ runs, index, onSelect, demo, baseline, onDays }) {
  const options = useMemo(
    () =>
      runs.toReversed().map((run) => ({
        value: run.id,
        label: dateText(run.startTime) + "  " + timeOfDay(run),
        name: runName(run),
        detail:
          run.activity?.distance > 0
            ? (run.activity.distance / 1000).toFixed(2) + " km"
            : null,
      })),
    [runs],
  );
  const run = runs[index];
  const fullDate = dateText(run.startTime);
  const sameYear =
    fullDate.slice(0, 4) === dateText(runs.at(-1).startTime).slice(0, 4);
  const day = sameYear
    ? `${date.format(run.startTime * 1000)} ${weekday.format(run.startTime * 1000)}`
    : fullDate;
  return (
    <header className="studio-header">
      <div className="brand-group">
        <Brand runId={run.id} />
        {demo && <span>合成演示</span>}
      </div>
      <div className="run-selector">
        <button
          className="icon-button"
          aria-label="上一次跑步"
          disabled={index <= 0}
          onClick={() => onSelect(runs[index - 1].id)}
        >
          <Icon name="previous" />
        </button>
        <Picker
          id="activity-select"
          aria-label="选择跑步"
          title={`${fullDate} · ${runName(run)}`}
          value={run.id}
          onChange={onSelect}
          options={options}
          searchable
          caption={
            <>
              <Icon name="calendar" size={20} />
              {day} {timeOfDay(run)}
            </>
          }
        />
        <button
          className="icon-button"
          aria-label="下一次跑步"
          disabled={index >= runs.length - 1}
          onClick={() => onSelect(runs[index + 1].id)}
        >
          <Icon name="next" />
        </button>
      </div>
      <Picker
        aria-label="对比基准范围"
        data-testid="baseline-label"
        title={`${dateText(baseline.start)} 至 ${dateText(baseline.end)}`}
        value={baseline.days}
        onChange={onDays}
        options={BASELINE_WINDOWS.map((days) => ({
          value: days,
          label: "近 " + days + " 天",
        }))}
        caption={`近 ${baseline.label}`}
      />
    </header>
  );
}

export function RunOverview({ activity }) {
  const stats = runStats(activity);
  return (
    <dl className="run-stats">
      <div>
        <dt>距离</dt>
        <dd>
          {stats.distance} <small>km</small>
        </dd>
      </div>
      <div>
        <dt>时长</dt>
        <dd>{stats.time}</dd>
      </div>
      <div>
        <dt>配速</dt>
        <dd>
          {stats.pace} <small>/km</small>
        </dd>
      </div>
    </dl>
  );
}
