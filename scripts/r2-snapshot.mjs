import { createHash } from "node:crypto";

export const HEAD_KEY = "current.json";
const digest = /^[a-f0-9]{64}$/;
export const sha256Bytes = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");

export function r2Origin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    (value !== url.origin && value !== url.origin + "/")
  )
    throw new Error("FOOTPATH_R2_ORIGIN must be a public HTTPS origin");
  return url.origin;
}

export function snapshotKey(id) {
  if (typeof id !== "string" || !digest.test(id))
    throw new Error("Invalid R2 snapshot ID");
  return "snapshot-" + id + ".json";
}

export function referenceKey(name) {
  if (typeof name !== "string" || !/^[a-f0-9]{64}\.json$/.test(name))
    throw new Error("Invalid R2 trajectory reference");
  return "references-" + name;
}

export function validateSnapshot(s) {
  if (
    s?.format !== "footpath-r2-history-v1" ||
    typeof s.revision !== "string" ||
    !digest.test(s.revision) ||
    typeof s.index !== "string" ||
    !/^[a-f0-9]{64}\.bin$/.test(s.index) ||
    typeof s.references !== "string" ||
    !/^[a-f0-9]{64}\.json$/.test(s.references) ||
    (s.analysis !== undefined &&
      (!Number.isSafeInteger(s.analysis?.version) ||
        s.analysis.version < 1 ||
        typeof s.analysis.index !== "string" ||
        !/^[a-f0-9]{64}\.bin$/.test(s.analysis.index))) ||
    !Number.isSafeInteger(s.trajectoryVersion) ||
    s.trajectoryVersion < 1 ||
    !Number.isSafeInteger(s.runCount) ||
    s.runCount < 1
  )
    throw new Error("Invalid R2 history snapshot");
  return s;
}

export function siteVersion(snapshot, origin) {
  const { index, revision, references, analysis } = validateSnapshot(snapshot);
  return {
    format: "footpath-studio-public-v1",
    index,
    revision,
    references,
    ...(analysis && { analysis }),
    dataOrigin: origin,
    storageLayout: "flat",
  };
}

// A pinned read never follows the changing current pointer.
export async function readSnapshot(origin, id, request = fetch) {
  const key =
    id === undefined ? HEAD_KEY + "?check=" + Date.now() : snapshotKey(id);
  const response = await request(origin + "/" + key, {
    cache: "no-store",
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok)
    throw new Error("R2 snapshot unavailable (HTTP " + response.status + ")");
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > 8192) throw new Error("Oversized R2 snapshot");
  const actual = sha256Bytes(Buffer.from(bytes));
  if (id !== undefined && actual !== id)
    throw new Error("R2 snapshot checksum mismatch");
  return {
    ...validateSnapshot(JSON.parse(Buffer.from(bytes).toString("utf8"))),
    snapshotId: actual,
  };
}
