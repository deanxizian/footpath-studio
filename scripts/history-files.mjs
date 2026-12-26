import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { sha256Bytes } from "./r2-snapshot.mjs";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";

export const DATA_FILE = /^(?:version\.json|[a-f0-9]{64}\.bin)$/;

async function existingExport(target) {
  const info = await lstat(target).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (!info) return false;
  const invalid = new Error("Target contains files outside the history export");
  if (!info.isDirectory()) throw invalid;
  const entries = await readdir(target, { withFileTypes: true });
  if (entries.some((e) => e.name !== "data" || !e.isDirectory())) throw invalid;
  if (!entries.length) return true;
  const directory = join(target, "data");
  const files = await readdir(directory, { withFileTypes: true });
  if (files.some((e) => !e.isFile() || !DATA_FILE.test(e.name))) throw invalid;
  if (files.length) {
    const { version, history } = await readHistoryIndex(directory);
    const known = historyFiles(version.index, history.runs);
    if (files.some((entry) => !known.has(entry.name))) throw invalid;
  }
  return true;
}

async function writeRestoreState(file, contents) {
  const parent = dirname(file);
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(join(parent, ".footpath-state-"));
  try {
    const pending = join(temporary, "state.json");
    await writeFile(pending, contents);
    await rename(pending, file);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

// Verify the full restore before swapping directories. Only one writer can
// commit a given target. A failed rollback leaves its backup in the lock.
export async function restoreHistory(target, stateFile, prepare) {
  if (resolve(stateFile).startsWith(resolve(target) + sep))
    throw new Error("Restore state must be outside the history directory");
  await mkdir(dirname(target), { recursive: true });
  const work = await mkdtemp(join(dirname(target), ".footpath-restore-"));
  const lock = target + ".restoring";
  const backup = join(lock, "previous");
  let locked = false;
  try {
    const state = await prepare(work);
    await mkdir(lock);
    locked = true;
    const previous = await existingExport(target);
    if (previous) await rename(target, backup);
    let installed = false;
    try {
      await rename(work, target);
      installed = true;
      await writeRestoreState(stateFile, state);
    } catch (error) {
      if (installed) await rename(target, work);
      if (previous) await rename(backup, target);
      throw error;
    }
    if (previous) await rm(backup, { recursive: true });
  } finally {
    await rm(work, { recursive: true, force: true });
    if (locked) await rmdir(lock);
  }
}

export async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function readHistoryIndex(directory) {
  const version = JSON.parse(
    await readFile(join(directory, "version.json"), "utf8"),
  );
  if (
    version.format !== "footpath-studio-public-v1" ||
    !/^[a-f0-9]{64}\.bin$/.test(version.index)
  )
    throw new Error("Unsupported history version");
  const bytes = await readFile(join(directory, version.index));
  if (sha256Bytes(bytes) !== version.index.slice(0, -4))
    throw new Error("History index checksum mismatch");
  const history = JSON.parse(
    gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 }),
  );
  if (
    history.format !== "footpath-studio-collection-v1" ||
    !Array.isArray(history.runs) ||
    !history.runs.length
  )
    throw new Error("Invalid history collection");
  if (
    history.manifest?.revision &&
    history.manifest.revision !== version.revision
  )
    throw new Error("History index and revision disagree");
  return { version, history };
}

export function historyFiles(index, runs) {
  const files = new Set(["version.json", index]);
  for (const run of runs) {
    if (!/^\/data\/[a-f0-9]{64}\.bin$/.test(run.packedUrl))
      throw new Error("History contains an unsupported data URL");
    files.add(run.packedUrl.slice("/data/".length));
  }
  return files;
}

export async function verifyHistory(directory, expected = {}) {
  const entries = await readdir(directory, { withFileTypes: true });
  if (
    !entries.length ||
    entries.some((e) => !e.isFile() || !DATA_FILE.test(e.name))
  )
    throw new Error("Unexpected file in history directory");
  const files = entries.map((e) => e.name).sort();
  const { version, history } = await readHistoryIndex(directory);
  const referenced = historyFiles(version.index, history.runs);
  if (
    files.length !== referenced.size ||
    files.some((file) => !referenced.has(file))
  )
    throw new Error("History files and index disagree");
  if (expected.runCount != null && history.runs.length !== expected.runCount)
    throw new Error("History run count mismatch");
  if (expected.fileCount != null && files.length !== expected.fileCount)
    throw new Error("History file count mismatch");
  if (expected.revision && version.revision !== expected.revision)
    throw new Error("History revision mismatch");
  if (expected.index && version.index !== expected.index)
    throw new Error("History index mismatch");
  for (const file of files) {
    if (file === version.index || file === "version.json") continue;
    if ((await sha256(join(directory, file))) !== file.slice(0, -4))
      throw new Error(`History checksum mismatch: ${file}`);
  }
  return {
    files,
    runCount: history.runs.length,
    fileCount: files.length,
    revision: version.revision,
    index: version.index,
    history,
  };
}

export function validateArchiveEntries(names, verbose, expectedCount) {
  const dataPaths = new Set(
    names.filter((name) =>
      /^data\/(?:version\.json|[a-f0-9]{64}\.bin)$/.test(name),
    ),
  );
  if (
    dataPaths.size !== expectedCount ||
    new Set(names).size !== names.length ||
    names.some((name) => {
      if (dataPaths.has(name)) return false;
      // Older macOS snapshots include AppleDouble sidecars. Accept only paired
      // metadata for an allowed data file; extraction always discards it.
      return (
        !/^data\/\._(?:version\.json|[a-f0-9]{64}\.bin)$/.test(name) ||
        !dataPaths.has(name.replace("data/._", "data/"))
      );
    })
  )
    throw new Error("Unsafe or unexpected history archive paths");
  if (
    verbose.length !== names.length ||
    verbose.some((line) => !line.startsWith("-"))
  )
    throw new Error("History archive must contain regular files only");
}

export function extractHistoryArchive(archive, target, expectedCount) {
  const options = {
    encoding: "utf8",
    maxBuffer: 4 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  };
  const list = (flag) =>
    execFileSync("tar", [flag, archive], options).trimEnd().split("\n");
  validateArchiveEntries(list("-tf"), list("-tvf"), expectedCount);
  execFileSync(
    "tar",
    [
      "-xf",
      archive,
      "-C",
      target,
      "--no-same-owner",
      "--no-same-permissions",
      "--exclude=data/._*",
    ],
    options,
  );
}
