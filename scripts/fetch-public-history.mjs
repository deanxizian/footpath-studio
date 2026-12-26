import { download, inBatches } from "./history-transfer.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  historyFiles,
  readHistoryIndex,
  restoreHistory,
  verifyHistory,
} from "./history-files.mjs";
import { ANALYSIS_VERSION } from "../src/site-data.js";
import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";
import { resolveHistoryOrigin } from "./history-source.mjs";
import { readSnapshot } from "./r2-snapshot.mjs";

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
const origin = values.manifest ? null : resolveHistoryOrigin({ cwd: root });
if (!origin) {
  // Preserve pinned monthly imports and self-contained builds for existing forks.
  if (values.snapshot || values.state)
    throw new Error("Configure an R2 origin for pinned snapshot restores");
  await import("./fetch-release-history.mjs");
} else {
  const snapshot = await readSnapshot(origin, values.snapshot);
  const target = resolve(root, values.target ?? "public-history");
  const state = resolve(root, values.state ?? ".cache/published-history.json");
  await restoreHistory(target, state, async (work) => {
    const data = join(work, "data");
    await mkdir(data);
    const fetchBinary = (name) =>
      download(origin + "/" + name, join(data, name), name.slice(0, -4));
    await fetchBinary(snapshot.index);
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
    const names = historyFiles(snapshot.index, history.runs);
    if (!values["catalog-only"]) {
      names.delete("version.json");
      names.delete(snapshot.index);
      await inBatches([...names], 8, fetchBinary);
      await verifyHistory(data, snapshot);
    }
    return (
      JSON.stringify({
        ...snapshot,
        needsReferenceUpdate:
          snapshot.trajectoryVersion !== TRAJECTORY_VERSION ||
          snapshot.analysis?.version !== ANALYSIS_VERSION,
      }) + "\n"
    );
  });
  const type = values["catalog-only"] ? "catalog" : "history";
  console.log(`Verified R2 ${type}: ${snapshot.runCount} runs.`);
}
