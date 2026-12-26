import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchingRuns,
  runOption,
  runStats,
  metricText,
  pct,
} from "../src/presentation.js";
import { ANALYSIS_METRICS } from "../src/analysis-model.js";

test("pace uses unrounded meters and moving time, including hour boundaries", () => {
  assert.deepEqual(runStats({ distance: 10004, moving_time: 3606 }), {
    distance: "10.00",
    time: "1:00:06",
    pace: "6′00″",
  });
  assert.equal(runStats({ distance: 5000, moving_time: 1499 }).pace, "5′00″");
  assert.equal(runStats({ moving_time: 3599.8 }).time, "1:00:00");
});

test("missing activity fields never produce an invented pace or duration", () => {
  assert.deepEqual(runStats(), { distance: "—", time: "—", pace: "—" });
  assert.deepEqual(runStats({ distance: 0, moving_time: 50 }), {
    distance: "—",
    time: "00:50",
    pace: "—",
  });
  assert.deepEqual(runStats({ distance: 6500, moving_time: null }), {
    distance: "6.50",
    time: "—",
    pace: "—",
  });
});

test("friendly labels retain their source axes and display units", () => {
  const expected = [
    ["zSpan", "上下幅度", "cm", "12.34"],
    ["xSpan", "前后幅度", "cm", "12.34"],
    ["ySpan", "左右幅度", "cm", "12.34"],
    ["groundContactTime", "触地时间", "ms", "235"],
    ["strideTime", "跨步周期", "ms", "235"],
  ];
  assert.deepEqual(
    ANALYSIS_METRICS.map((m) => [
      m.key,
      m.label,
      m.unit,
      metricText(m.unit === "cm" ? 0.1234 : 234.6, m),
    ]),
    expected,
  );
  for (const m of ANALYSIS_METRICS) assert.equal(metricText(null, m), "—");
});

test("rounded percentages keep direction except at zero", () => {
  assert.deepEqual([null, -12.31, -0.04, 0, 0.04, 2.66].map(pct), [
    "—",
    "-12.3%",
    "0.0%",
    "0.0%",
    "0.0%",
    "+2.7%",
  ]);
});

test("run picker and search use Shanghai time across UTC day boundaries", () => {
  const item = runOption({
    id: "a",
    startTime: Date.parse("2026-09-14T17:00:00Z") / 1000,
    activity: { name: "Moderate Tempo Run", distance: 6250 },
  });
  assert.equal(item.label, "2026/09/15  01:00");
  assert.equal(item.detail, "6.25 km");
  assert.deepEqual(matchingRuns([item], "2026-09-15"), [item]);
  assert.deepEqual(matchingRuns([item], "tempo"), [item]);
  assert.deepEqual(matchingRuns([item], "2026/09/14"), []);
});

test("run menu searches local dates across years without matching time or name by accident", () => {
  const a = { label: "2026/12/08 17:54", name: "Tempo Run" };
  const b = { label: "2025/12/08 13:12", name: "节奏跑" };
  const c = { label: "2024/01/13 12:08", name: "Easy Run" };
  const items = [a, b, c];
  for (const query of ["12月8日", "12/08", " 12-8 "])
    assert.deepEqual(matchingRuns(items, query), [a, b]);
  for (const query of ["2026-12-8", "2026年12月08日", "20261208", " TEMPO "])
    assert.deepEqual(matchingRuns(items, query), [a]);
  assert.deepEqual(matchingRuns(items, "节奏"), [b]);
  assert.deepEqual(matchingRuns(items, "不存在"), []);
  assert.deepEqual(matchingRuns(items, " "), items);
});
