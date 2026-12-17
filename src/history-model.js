import { normalizeData } from "./model.js";
import { parseGzipJson, readDataJson } from "./site-data.js";
import { deriveRows, median } from "./trends.js";

export const ROW_FIELDS = [
  "index",
  "side",
  "time",
  "speed",
  "xSpan",
  "ySpan",
  "zSpan",
  "groundContactTime",
  "strideTime",
];
export const signature = (run) =>
  `${run.start}:${run.end}:${run.rows.length}:${run.pointCount}`;

export function expandRows(rows, start) {
  return rows.map((row) => ({
    ...Object.fromEntries(ROW_FIELDS.map((key, i) => [key, row[i]])),
    elapsed: row[2] - start,
  }));
}

export function expandHistory(input) {
  if (
    input?.format !== "footpath-studio-collection-v1" ||
    !Array.isArray(input.runs) ||
    !input.runs.length
  )
    throw new Error("历史数据格式无效");
  return input.runs
    .map((run) => ({
      ...run,
      rows: expandRows(run.rows, run.start),
    }))
    .sort((a, b) => a.start - b.start);
}

export function runFromRaw(input, fileName) {
  const data = normalizeData(input, fileName);
  const rows = deriveRows(data);
  return {
    id: `import-${data.start}-${data.end}-${rows.length}-${data.pointCount}`,
    title: data.title,
    start: data.start,
    end: data.end,
    pointCount: data.pointCount,
    activity: { name: data.title },
    rows,
    data,
  };
}

export function mergeRuns(existing, incoming) {
  const seen = new Set(existing.map(signature));
  const result = [...existing];
  for (const run of incoming)
    if (!seen.has(signature(run))) {
      seen.add(signature(run));
      result.push(run);
    }
  return result.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

const cache = new Map();
export function clearRunCache() {
  cache.clear();
}
export async function loadRunData(run) {
  if (run.data) return run.data;
  // A corrected recording can have the same activity ID but different bytes.
  const key = run.packedGzip || run.packedUrl;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const raw = run.packedGzip
    ? parseGzipJson(
        Uint8Array.from(atob(run.packedGzip), (c) => c.charCodeAt(0)),
      )
    : readDataJson(run.packedUrl);
  const promise = raw.then(normalizeData);
  cache.set(key, promise);
  while (cache.size > 3) cache.delete(cache.keys().next().value);
  try {
    return await promise;
  } catch (error) {
    if (cache.get(key) === promise) cache.delete(key);
    throw error;
  }
}

export function defaultTarget(runs) {
  const middle = median(
    runs.map((run) => median(run.rows.map((row) => row.speed))),
  );
  return middle === null ? 3.5 : Math.round(middle / 0.05) * 0.05;
}

export function targetSpeedOptions(runs, current) {
  const values = [
    ...Array.from({ length: 71 }, (_, index) => 2 + index * 0.05),
    defaultTarget(runs),
    current,
  ];
  return [
    ...new Set(values.filter(Number.isFinite).map((value) => value.toFixed(2))),
  ].sort((a, b) => Number(a) - Number(b));
}
