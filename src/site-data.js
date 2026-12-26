import { BASELINE_WINDOWS } from "./analysis-model.js";
import { validTrajectory } from "./trajectory-model.js";

export const ANALYSIS_VERSION = 1;
export const ANALYSIS_FORMAT = "footpath-studio-analysis-v1";

export async function fetchDataBytes(
  url,
  dataOrigin = import.meta.env?.VITE_FOOTPATH_DATA_ORIGIN,
) {
  const target = new URL(url, window.location.href);
  if (
    target.origin !== window.location.origin ||
    !/^\/data\/[a-f0-9]{64}\.bin$/.test(target.pathname) ||
    target.search ||
    target.hash
  )
    throw new Error("数据地址不正确。");
  const filename = target.pathname.slice("/data/".length);
  const source = dataOrigin
    ? new URL("/" + filename, dataOrigin).href
    : target.href;
  const response = await fetch(source);
  if (!response.ok)
    throw new Error(`数据下载失败 (${response.status})，请稍后再试。`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const digest = Array.from(hash, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  if (digest !== filename.slice(0, -".bin".length))
    throw new Error("数据校验失败，请刷新重试。");
  return bytes;
}

export async function parseGzipJson(bytes, reviver) {
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text(), reviver);
}

export async function readDataJson(url, reviver) {
  return parseGzipJson(await fetchDataBytes(url), reviver);
}

function readAnalysisJson(url) {
  // JSON represents unbounded outlier thresholds as null.
  return readDataJson(url, (key, value) =>
    key === "bounds" && Array.isArray(value)
      ? [value[0] ?? -Infinity, value[1] ?? Infinity]
      : value,
  );
}

function checkedDetail(detail, id) {
  if (
    !id ||
    detail?.id !== id ||
    !Array.isArray(detail.rows) ||
    !validTrajectory(detail.trajectory) ||
    !detail.summary
  )
    throw new Error("跑步明细与所选活动不匹配。");
  return detail;
}

export async function loadRunDetail(run) {
  return checkedDetail(await readAnalysisJson(run.detailUrl), run.id);
}

export async function loadHistory() {
  const response = await fetch("/data/version.json", { cache: "no-store" });
  if (!response.ok) throw new Error("暂时无法获取数据版本，请刷新重试。");
  const version = await response.json();
  if (version.format !== "footpath-studio-public-v1")
    throw new Error("数据版本不受支持。");
  if (version.analysis?.version === ANALYSIS_VERSION) {
    const history = await readAnalysisJson("/data/" + version.analysis.index);
    if (
      history?.format !== ANALYSIS_FORMAT ||
      history.revision !== version.revision ||
      !Array.isArray(history.runs) ||
      !history.runs.length ||
      !BASELINE_WINDOWS.every((days) =>
        validTrajectory(history.baselines?.[days]?.trajectory, 1),
      )
    )
      throw new Error("分析数据版本不匹配，请刷新重试。");
    checkedDetail(history.latest, history.runs.at(-1).id);
    return history;
  }
  const history = await readDataJson("/data/" + version.index);
  if (
    history.format !== "footpath-studio-collection-v1" ||
    !Array.isArray(history.runs) ||
    !history.runs.length
  )
    throw new Error("还没有可用的 Footpath 数据。");
  return history;
}
