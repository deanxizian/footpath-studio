import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { verifyHistory } from "./history-files.mjs";
import {
  HEAD_KEY,
  r2Origin,
  readSnapshot,
  referenceKey,
  sha256Bytes,
  snapshotKey,
  validateSnapshot,
} from "./r2-snapshot.mjs";
import {
  headCondition,
  objectInventory,
  putFile,
  putImmutable,
  s3,
} from "./r2-store.mjs";
import { buildTrajectoryReferences } from "./trajectory-references.mjs";
import { writeAnalysisFiles } from "./analysis-files.mjs";
import { expandHistory } from "../src/history-model.js";
import { prepareRuns } from "../src/analysis-model.js";
import { ANALYSIS_VERSION } from "../src/site-data.js";
import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";

const root = resolve(import.meta.dirname, "..");
const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
if (!origin)
  throw new Error("Set FOOTPATH_R2_ORIGIN before publishing history");
const [mode, source, candidatePath] = process.argv.slice(2);
if (!candidatePath || !["stage", "activate"].includes(mode))
  throw new Error(
    "Use stage <data-directory> <candidate-file> or activate <previous-snapshot-id|initialize> <candidate-file>",
  );

async function stage(directory) {
  const { files, history, revision, index, runCount } =
    await verifyHistory(directory);
  if (history.manifest?.revision !== revision)
    throw new Error("History index and revision disagree");
  const runs = prepareRuns(expandHistory(history));
  const refs = await buildTrajectoryReferences(
    directory,
    join(root, ".cache/trajectory-references"),
    { revision, runs },
  );
  const analysis = await writeAnalysisFiles(
    work,
    history,
    runs,
    JSON.parse(refs).runs,
  );
  const references = sha256Bytes(refs) + ".json";
  const snapshot = validateSnapshot({
    format: "footpath-r2-history-v1",
    revision,
    index,
    references,
    analysis: { version: ANALYSIS_VERSION, index: analysis.index },
    trajectoryVersion: TRAJECTORY_VERSION,
    runCount,
  });
  const bytes = JSON.stringify(snapshot) + "\n";
  const id = sha256Bytes(bytes);
  const inventory = await objectInventory("");
  const binaries = [
    ...files
      .filter((name) => name.endsWith(".bin"))
      .map((name) => [name, join(directory, name)]),
    ...analysis.files.map((name) => [name, join(work, name)]),
  ];
  let written = 0;
  for (let i = 0; i < binaries.length; i += 8) {
    const batch = await Promise.all(
      binaries
        .slice(i, i + 8)
        .map(([name, path]) =>
          putImmutable(inventory, name, path, "application/octet-stream"),
        ),
    );
    written += batch.filter(Boolean).length;
  }
  const refPath = join(work, "references.json");
  await writeFile(refPath, refs);
  written += Number(
    await putImmutable(
      inventory,
      referenceKey(references),
      refPath,
      "application/json",
    ),
  );
  const immutable = join(work, "snapshot.json");
  await writeFile(immutable, bytes);
  written += Number(
    await putImmutable(
      inventory,
      snapshotKey(id),
      immutable,
      "application/json",
    ),
  );
  await readSnapshot(origin, id);
  await writeFile(candidatePath, bytes);
  console.log(
    "Verified " +
      runCount +
      " runs; staged R2 snapshot " +
      id +
      " (" +
      written +
      " uploads).",
  );
}

async function activate(previous) {
  const bytes = await readFile(candidatePath);
  const id = sha256Bytes(bytes);
  await readSnapshot(origin, id);
  let condition = ["--if-none-match", "*"];
  if (previous !== "initialize") {
    snapshotKey(previous);
    const file = join(work, "previous.json");
    const info = await s3("get-object", ["--key", HEAD_KEY, file]);
    const existing = sha256Bytes(await readFile(file));
    condition = headCondition(previous, existing, id, info.ETag);
  }
  if (condition)
    await putFile(
      HEAD_KEY,
      candidatePath,
      bytes,
      "application/json",
      condition,
      "no-store",
    );
  if ((await readSnapshot(origin)).snapshotId !== id)
    throw new Error("Public R2 pointer did not reach the staged snapshot");
  console.log(
    (condition ? "Activated R2 snapshot " : "R2 snapshot already current: ") +
      id,
  );
}

const work = await mkdtemp(join(tmpdir(), "footpath-r2-"));
try {
  if (mode === "stage") await stage(resolve(source));
  else await activate(source);
} finally {
  await rm(work, { recursive: true, force: true });
}
