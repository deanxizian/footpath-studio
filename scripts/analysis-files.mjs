import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { ANALYSIS_FORMAT } from "../src/site-data.js";
import {
  ANALYSIS_METRICS,
  BASELINE_WINDOWS,
  recentBaseline,
} from "../src/analysis-model.js";
import { baselineTrajectories } from "../src/trajectory-model.js";
import { sha256Bytes } from "./r2-snapshot.mjs";

// The latest detail travels with the catalog. Older details have stable keys
// so a new activity doesn't invalidate the browser cache for previous runs.
export async function writeAnalysisFiles(
  directory,
  history,
  prepared,
  references,
) {
  const files = [];
  async function write(data) {
    const bytes = gzipSync(JSON.stringify(data));
    const name = sha256Bytes(bytes) + ".bin";
    await writeFile(join(directory, name), bytes);
    files.push(name);
    return name;
  }
  const latest = prepared.at(-1);
  const rowsById = new Map(history.runs.map((run) => [run.id, run.rows]));
  const runs = [];
  let latestDetail;
  for (const run of prepared) {
    const {
      id,
      start,
      startTime,
      duration,
      packedUrl,
      title,
      summary,
      activity,
    } = run;
    const detail = {
      id,
      rows: rowsById.get(id),
      summary,
      trajectory: references[id],
    };
    if (!detail.trajectory || !detail.rows)
      throw new Error("Missing analysis detail for " + id);
    // Trends and whole-run comparisons use just the mean and sample count.
    const overview = {};
    for (const side of [1, 2]) {
      overview[side] = {};
      for (const { key } of ANALYSIS_METRICS) {
        const { mean, n } = summary[side][key];
        overview[side][key] = { mean, n };
      }
    }
    const entry = {
      id,
      start,
      startTime,
      duration,
      packedUrl,
      title,
      summary: overview,
      activity: {
        name: activity?.name,
        distance: activity?.distance,
        moving_time: activity?.moving_time,
      },
    };
    if (run === latest) latestDetail = detail;
    else entry.detailUrl = "/data/" + (await write(detail));
    runs.push(entry);
  }
  const baselines = {};
  for (const days of BASELINE_WINDOWS) {
    const { runs: included, ...baseline } = recentBaseline(
      prepared,
      latest,
      days,
    );
    const validRuns = Object.fromEntries(
      ANALYSIS_METRICS.map(({ key }) => [
        key,
        included.filter(
          (run) =>
            Number.isFinite(run.summary[1][key].mean) ||
            Number.isFinite(run.summary[2][key].mean),
        ).length,
      ]),
    );
    baselines[days] = {
      ...baseline,
      count: included.length,
      validRuns,
      trajectory: baselineTrajectories(included, references),
    };
  }
  const index = await write({
    format: ANALYSIS_FORMAT,
    revision: history.manifest.revision,
    runs,
    latest: latestDetail,
    baselines,
  });
  return { index, files };
}
