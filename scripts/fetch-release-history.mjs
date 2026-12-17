import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { resolve, join } from "node:path";
import { parseArgs } from "node:util";
import {
  sha256,
  extractHistoryArchive,
  readHistoryIndex,
  restoreHistory,
} from "./history-files.mjs";
import {
  assembleMonthlyHistory,
  validatePublishedHistory,
} from "./monthly-history.mjs";
import { fetchPublishedHistory, resolveRepository } from "./history-source.mjs";

const root = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    target: { type: "string" },
    manifest: { type: "string" },
    "catalog-only": { type: "boolean" },
  },
});
const catalogOnly = values["catalog-only"];
const manifest = values.manifest
  ? validatePublishedHistory(
      JSON.parse(await readFile(resolve(root, values.manifest), "utf8")),
    )
  : await fetchPublishedHistory(resolveRepository({ cwd: root }));
const cache = join(root, ".cache", "history-releases");
async function fetchArchive(asset) {
  const parts = new URL(asset.url).pathname.split("/");
  const directory = join(cache, parts.at(-2));
  const archive = join(directory, parts.at(-1));
  await mkdir(directory, { recursive: true });
  try {
    if (
      (await stat(archive)).size === asset.bytes &&
      (await sha256(archive)) === asset.sha256
    )
      return archive;
  } catch {}
  if (
    asset.url.startsWith(
      "https://github.com/deanxizian/footpath-studio/releases/download/",
    )
  )
    throw new Error(
      "Monthly download retired. Restore the current history from R2, or supply the verified local package at " +
        archive,
    );
  console.log(`Downloading ${parts.at(-1)}…`);
  const partial = archive + "." + randomUUID() + ".partial";
  try {
    const response = await fetch(asset.url, {
      signal: AbortSignal.timeout(15 * 60 * 1000),
    });
    if (!response.ok || !response.body)
      throw new Error(`History download failed: HTTP ${response.status}`);
    let received = 0;
    const limit = new Transform({
      transform(chunk, encoding, callback) {
        received += chunk.length;
        callback(
          received > asset.bytes
            ? new Error("History download exceeds expected size")
            : null,
          chunk,
        );
      },
    });
    await pipeline(
      Readable.fromWeb(response.body),
      limit,
      createWriteStream(partial),
    );
    if (received !== asset.bytes || (await sha256(partial)) !== asset.sha256)
      throw new Error("History archive checksum or size mismatch");
    await rename(partial, archive);
    return archive;
  } finally {
    await rm(partial, { force: true });
  }
}
const assets = [manifest.catalog, ...(catalogOnly ? [] : manifest.months)];
const archives = new Map();
for (let i = 0; i < assets.length; i += 4) {
  const downloaded = await Promise.all(
    assets
      .slice(i, i + 4)
      .map(async (asset) => [asset.url, await fetchArchive(asset)]),
  );
  for (const [url, path] of downloaded) archives.set(url, path);
}
const target = resolve(root, values.target ?? "public-history");
const state = join(root, ".cache/published-history.json");
await restoreHistory(target, state, async (work) => {
  if (catalogOnly) {
    extractHistoryArchive(archives.get(manifest.catalog.url), work, 2);
    const { version, history } = await readHistoryIndex(join(work, "data"));
    if (
      history.runs.length !== manifest.runCount ||
      version.revision !== manifest.revision
    )
      throw new Error("Catalog and manifest disagree");
  } else await assembleMonthlyHistory(manifest, archives, work);
  return JSON.stringify(manifest, null, 2) + "\n";
});
console.log(
  catalogOnly
    ? `Catalog verified: ${manifest.runCount} runs in ${manifest.months.length} months.`
    : `Verified ${manifest.runCount} runs in ${manifest.months.length} months; ready for the public history build.`,
);
