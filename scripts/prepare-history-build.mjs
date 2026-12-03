import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fetchPublishedHistory, resolveRepository } from "./history-source.mjs";
import { r2Origin, readSnapshot } from "./r2-snapshot.mjs";

const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
if (!origin) {
  await import("./fetch-public-history.mjs");
} else {
  const root = resolve(import.meta.dirname, "..");
  const manifest = await fetchPublishedHistory(
    resolveRepository({ cwd: root }),
  );
  const snapshot = await readSnapshot(origin, manifest);
  const directory = join(root, ".cache/r2-site/data");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "version.json"),
    JSON.stringify({
      format: "footpath-studio-public-v1",
      index: snapshot.index,
      revision: snapshot.revision,
      references: snapshot.references,
      dataOrigin: origin,
    }) + "\n",
  );
  await writeFile(
    join(root, ".cache/published-history.json"),
    JSON.stringify(manifest),
  );
  console.log(
    `R2 snapshot ready: ${snapshot.runCount} runs; deploying the version pointer.`,
  );
}
