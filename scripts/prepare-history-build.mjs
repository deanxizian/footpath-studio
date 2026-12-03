import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { r2Origin, readSnapshot } from "./r2-snapshot.mjs";
import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";

const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
if (!origin) {
  await import("./fetch-public-history.mjs");
} else {
  const root = resolve(import.meta.dirname, "..");
  const snapshot = await readSnapshot(origin);
  if (snapshot.trajectoryVersion !== TRAJECTORY_VERSION)
    throw new Error(
      "Rebuild the R2 trajectory references for this algorithm version",
    );
  const directory = join(root, ".cache/r2-site/data");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "version.json"),
    JSON.stringify({
      format: "footpath-studio-public-v1",
      index: snapshot.index,
      revision: snapshot.revision,
      references: snapshot.references,
      analysis: snapshot.analysis,
      dataOrigin: origin,
      storageLayout: "flat",
    }) + "\n",
  );
  await writeFile(
    join(root, ".cache/published-history.json"),
    JSON.stringify(snapshot),
  );
  console.log(
    "R2 snapshot ready: " +
      snapshot.runCount +
      " runs; deploying the version pointer.",
  );
}
