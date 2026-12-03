import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";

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

export function snapshotKey(manifest) {
  return `snapshots/v${TRAJECTORY_VERSION}/${manifest.catalog.sha256}.json`;
}

export function validateSnapshot(snapshot, manifest) {
  if (
    snapshot?.format !== "footpath-r2-snapshot-v1" ||
    snapshot.revision !== manifest.revision ||
    snapshot.catalogSha256 !== manifest.catalog.sha256 ||
    snapshot.runCount !== manifest.runCount ||
    snapshot.trajectoryVersion !== TRAJECTORY_VERSION ||
    !/^[a-f0-9]{64}\.bin$/.test(snapshot.index) ||
    !/^[a-f0-9]{64}\.json$/.test(snapshot.references) ||
    (manifest.format === "footpath-studio-monthly-history-v2" &&
      !manifest.catalog.url.endsWith(
        `/footpath-catalog-${snapshot.index.slice(0, -4)}.tar`,
      ))
  )
    throw new Error("R2 snapshot does not match the published Release");
  return snapshot;
}

export async function readSnapshot(origin, manifest, allowMissing = false) {
  // A new snapshot can follow an earlier CDN 404 during an interrupted publish.
  const url = `${origin}/${snapshotKey(manifest)}?check=${Date.now()}`;
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok)
    throw new Error(`R2 snapshot unavailable (HTTP ${response.status})`);
  return validateSnapshot(await response.json(), manifest);
}
