import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { createDemoSession } from "../src/demo.js";
import { expandHistory, expandRows } from "../src/history-model.js";
import {
  prepareRuns,
  recentBaseline,
  trendRows,
  BASELINE_WINDOWS,
  ANALYSIS_METRICS,
} from "../src/analysis-model.js";
import {
  baselineTrajectories,
  runTrajectories,
} from "../src/trajectory-model.js";
import { distanceProfile, selectDistanceStage } from "../src/distance-model.js";
import { writeAnalysisFiles } from "../scripts/analysis-files.mjs";
import {
  loadHistory,
  loadRunDetail,
  ANALYSIS_VERSION,
} from "../src/site-data.js";
import { sha256Bytes } from "../scripts/r2-snapshot.mjs";

test("the first fetch contains the latest run and exact window results; historical detail is separately addressable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "footpath-analysis-test-"));
  const originalFetch = globalThis.fetch,
    originalWindow = globalThis.window;
  try {
    const { history } = createDemoSession();
    history.manifest = { revision: "a".repeat(64) };
    // Exercise JSON's representation of unbounded outlier thresholds.
    history.runs[0].rows = history.runs[0].rows.slice(0, 6);
    const prepared = prepareRuns(expandHistory(history));
    const references = Object.fromEntries(
      prepared.map((run) => [
        run.id,
        runTrajectories(run.data, run.rows, run.summary),
      ]),
    );
    const written = await writeAnalysisFiles(
      directory,
      history,
      prepared,
      references,
    );
    const version = {
      format: "footpath-studio-public-v1",
      revision: history.manifest.revision,
      index: "b".repeat(64) + ".bin",
      analysis: { version: ANALYSIS_VERSION, index: written.index },
    };
    globalThis.window = {
      location: {
        href: "https://example.test/",
        origin: "https://example.test",
      },
    };
    const requests = [];
    globalThis.fetch = async (url) => {
      const name = basename(url);
      requests.push(name);
      if (name === "version.json") return Response.json(version);
      const bytes = await readFile(join(directory, name));
      assert.equal(name, sha256Bytes(bytes) + ".bin");
      return new Response(bytes);
    };
    const catalog = await loadHistory(),
      latest = prepared.at(-1);
    assert.deepEqual(requests, ["version.json", written.index]);
    assert.equal(written.files.length, prepared.length);
    assert.equal(catalog.latest.id, latest.id);
    assert.equal(catalog.runs.at(-1).detailUrl, undefined);
    assert.ok(
      catalog.runs.every((run) => !run.rows && !run.data && !run.trajectory),
    );
    assert.deepEqual(catalog.latest.trajectory, references[latest.id]);
    for (const days of BASELINE_WINDOWS) {
      const expected = recentBaseline(prepared, latest, days),
        baseline = catalog.baselines[days];
      assert.deepEqual(baseline.summary, expected.summary);
      assert.deepEqual(
        baseline.trajectory,
        baselineTrajectories(expected.runs, references),
      );
      assert.equal(baseline.count, expected.runs.length);
      for (const { key } of ANALYSIS_METRICS) {
        assert.deepEqual(
          trendRows(catalog.runs, catalog.runs.at(-1), days, key),
          trendRows(prepared, latest, days, key),
        );
        assert.equal(
          baseline.validRuns[key],
          expected.runs.filter(
            (r) =>
              Number.isFinite(r.summary[1][key].mean) ||
              Number.isFinite(r.summary[2][key].mean),
          ).length,
        );
      }
    }
    const first = catalog.runs[0],
      original = prepared[0],
      detail = await loadRunDetail(first);
    assert.deepEqual(detail.summary, original.summary);
    const rows = expandRows(detail.rows, first.start);
    const selected = {
      ...first,
      rows,
      summary: detail.summary,
    };
    const profile = distanceProfile(selected),
      range = { start: profile.totalKm * 0.1, end: profile.totalKm * 0.85 };
    assert.deepEqual(
      selectDistanceStage(selected, profile, range),
      selectDistanceStage(original, distanceProfile(original), range),
    );
    assert.deepEqual(detail.trajectory, references[first.id]);
    assert.equal(requests.length, 3);
    await assert.rejects(
      loadRunDetail({ ...first, id: "another-run" }),
      /明细/,
    );
    version.revision = "different";
    await assert.rejects(loadHistory(), /版本不匹配/);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    await rm(directory, { recursive: true, force: true });
  }
});
