import { createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { readHistoryIndex, sha256, verifyHistory } from "./history-files.mjs";
import { ANALYSIS_VERSION } from "../src/site-data.js";
import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";
import { resolveRepository } from "./history-source.mjs";
import { r2Origin, readSnapshot } from "./r2-snapshot.mjs";

const root = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    target: { type: "string" },
    state: { type: "string" },
    snapshot: { type: "string" },
    manifest: { type: "string" },
    "catalog-only": { type: "boolean" },
  },
});
const origin =
  r2Origin(process.env.FOOTPATH_R2_ORIGIN) ??
  (resolveRepository({ cwd: root }).toLowerCase() ===
  "deanxizian/footpath-studio"
    ? "https://footpath-data.deanxi.xyz"
    : null);
if (values.manifest || !origin) {
  // Preserve pinned monthly imports and self-contained builds for existing forks.
  if (values.snapshot || values.state)
    throw new Error("Configure an R2 origin for pinned snapshot restores");
  await import("./fetch-release-history.mjs");
} else {
  const snapshot = await readSnapshot(origin, values.snapshot);
  const target = resolve(root, values.target ?? "public-history");
  const state = resolve(root, values.state ?? ".cache/published-history.json");
  await mkdir(dirname(target), { recursive: true });
  const work = await mkdtemp(join(dirname(target), ".footpath-restore-"));
  const data = join(work, "data");
  try {
    await mkdir(data);
    const download = async (name) => {
      if (!/^[a-f0-9]{64}\.bin$/.test(name))
        throw new Error("Invalid trajectory filename");
      const path = join(data, name);
      const response = await fetch(origin + "/" + name, {
        signal: AbortSignal.timeout(180000),
      });
      if (!response.ok || !response.body)
        throw new Error(
          "R2 data unavailable: " + name + " HTTP " + response.status,
        );
      await pipeline(
        Readable.fromWeb(response.body),
        createWriteStream(path, { flags: "wx" }),
      );
      if ((await sha256(path)) !== name.slice(0, -4))
        throw new Error("R2 data checksum mismatch: " + name);
    };
    await download(snapshot.index);
    await writeFile(
      join(data, "version.json"),
      JSON.stringify({
        format: "footpath-studio-public-v1",
        index: snapshot.index,
        revision: snapshot.revision,
      }) + "\n",
    );
    const { history } = await readHistoryIndex(data);
    if (
      history.manifest?.revision !== snapshot.revision ||
      history.runs.length !== snapshot.runCount
    )
      throw new Error("R2 index and snapshot disagree");
    if (!values["catalog-only"]) {
      const names = new Set();
      for (const run of history.runs) {
        if (!/^\/data\/[a-f0-9]{64}\.bin$/.test(run.packedUrl))
          throw new Error("Invalid R2 run URL");
        names.add(run.packedUrl.slice(6));
      }
      names.delete(snapshot.index);
      const files = [...names];
      for (let i = 0; i < files.length; i += 8) {
        const batch = await Promise.allSettled(
          files.slice(i, i + 8).map(download),
        );
        for (const item of batch)
          if (item.status === "rejected") throw item.reason;
      }
      await verifyHistory(data, snapshot);
    }
    // Replace only an existing history export, preserving other directories.
    const previous = await readdir(target).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (previous && previous.some((name) => name !== "data"))
      throw new Error("Target contains files outside the history export");
    if (previous?.includes("data")) {
      const names = await readdir(join(target, "data"));
      if (!names.every((n) => /^(?:version\.json|[a-f0-9]{64}\.bin)$/.test(n)))
        throw new Error("Target contains files outside the history export");
    }
    if (previous) await rm(target, { recursive: true });
    await rename(work, target);
    await mkdir(dirname(state), { recursive: true });
    await writeFile(
      state,
      JSON.stringify({
        ...snapshot,
        needsReferenceUpdate:
          snapshot.trajectoryVersion !== TRAJECTORY_VERSION ||
          snapshot.analysis?.version !== ANALYSIS_VERSION,
      }) + "\n",
    );
    console.log(
      "Verified R2 " +
        (values["catalog-only"] ? "catalog" : "history") +
        ": " +
        snapshot.runCount +
        " runs.",
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
