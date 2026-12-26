import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  writeFile,
  rm,
  mkdir,
  readdir,
  readFile,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { download, inBatches } from "../scripts/history-transfer.mjs";
import {
  restoreHistory,
  verifyHistory,
  validateArchiveEntries,
  extractHistoryArchive,
} from "../scripts/history-files.mjs";

test("restore protects unrelated files and rolls back a failed state update", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "footpath-restore-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, "history");
  const state = join(root, "state.json");
  const version = join(target, "data", "version.json");
  const prepare = (revision) => async (work) => {
    const data = join(work, "data");
    await mkdir(data);
    const bytes = gzipSync(
      JSON.stringify({
        format: "footpath-studio-collection-v1",
        runs: [{ id: revision, packedUrl: "/data/" + "b".repeat(64) + ".bin" }],
      }),
    );
    const index = createHash("sha256").update(bytes).digest("hex") + ".bin";
    await writeFile(join(data, index), bytes);
    await writeFile(
      join(data, "version.json"),
      JSON.stringify({
        format: "footpath-studio-public-v1",
        index,
        revision,
      }),
    );
    return revision;
  };
  const readRevision = async () => JSON.parse(await readFile(version)).revision;
  await restoreHistory(target, state, prepare("first"));
  await assert.rejects(
    restoreHistory(target, version, prepare("bad")),
    /outside/,
  );
  assert.equal(await readRevision(), "first");
  const note = join(target, "notes.txt");
  await writeFile(note, "keep");
  await assert.rejects(
    restoreHistory(target, state, prepare("next")),
    /outside/,
  );
  assert.equal(await readFile(note, "utf8"), "keep");
  await rm(note);
  const link = join(target, "data", "a".repeat(64) + ".bin");
  await symlink(state, link);
  await assert.rejects(
    restoreHistory(target, state, prepare("next")),
    /outside/,
  );
  await rm(link);
  await writeFile(link, "unrelated");
  await assert.rejects(
    restoreHistory(target, state, prepare("next")),
    /outside/,
  );
  assert.equal(await readFile(link, "utf8"), "unrelated");
  await rm(link);
  await assert.rejects(
    restoreHistory(target, state, async (work) => {
      await prepare("partial")(work);
      throw new Error("Invalid archive");
    }),
    /Invalid archive/,
  );
  // A directory cannot be replaced by a state file.
  await assert.rejects(restoreHistory(target, root, prepare("next")));
  assert.equal(await readRevision(), "first");
  assert.equal(await readFile(state, "utf8"), "first");
  await restoreHistory(target, state, prepare("next"));
  assert.equal(await readRevision(), "next");
  assert.equal(await readFile(state, "utf8"), "next");
  assert.deepEqual((await readdir(root)).sort(), ["history", "state.json"]);
});

test("history rejects corrupt geometry and unreferenced files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "footpath-test-"));
  const packed = gzipSync('{"segments":[]}');
  const name = (buffer) =>
    createHash("sha256").update(buffer).digest("hex") + ".bin";
  const index = gzipSync(
    JSON.stringify({
      format: "footpath-studio-collection-v1",
      runs: [{ packedUrl: "/data/" + name(packed) }],
    }),
  );
  try {
    await writeFile(join(directory, name(packed)), packed);
    await writeFile(join(directory, name(index)), index);
    await writeFile(
      join(directory, "version.json"),
      JSON.stringify({
        format: "footpath-studio-public-v1",
        index: name(index),
      }),
    );
    assert.equal((await verifyHistory(directory)).runCount, 1);
    await assert.rejects(
      verifyHistory(directory, { index: name(packed) }),
      /index mismatch/,
    );
    await writeFile(join(directory, "session.json"), "{}");
    await assert.rejects(verifyHistory(directory), /Unexpected/);
    await rm(join(directory, "session.json"));
    await writeFile(join(directory, name(packed)), "corrupt");
    await assert.rejects(verifyHistory(directory), /checksum/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("downloads verify exact length and content before exposing a file", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "footpath-download-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const url = "data:text/plain,abc";
  const digest = createHash("sha256").update("abc").digest("hex");
  await download(url, join(root, "ok"), digest, 3);
  assert.equal(await readFile(join(root, "ok"), "utf8"), "abc");
  await assert.rejects(
    download(url, join(root, "small"), digest, 2),
    /exceeds/,
  );
  await assert.rejects(download(url, join(root, "short"), digest, 4), /size/);
  await assert.rejects(
    download(url, join(root, "bad"), "0".repeat(64)),
    /checksum/,
  );
});

test("a rejected transfer drains its batch and stops before the next one", async () => {
  const finished = [];
  await assert.rejects(
    inBatches([1, 2, 3], 2, async (n) => {
      if (n === 1) throw new Error("offline");
      await new Promise((resolve) => setImmediate(resolve));
      finished.push(n);
    }),
    /offline/,
  );
  assert.deepEqual(finished, [2]);
});

test("archive accepts only paired regular AppleDouble metadata without changing the data count", () => {
  const names = ["data/._version.json", "data/version.json"];
  assert.doesNotThrow(() => validateArchiveEntries(names, ["-rw", "-rw"], 1));
  assert.throws(() => validateArchiveEntries(names, ["-rw", "-rw"], 2));
  assert.throws(() => validateArchiveEntries(names, ["lrwxrwxrwx", "-rw"], 1));
  assert.throws(() =>
    validateArchiveEntries(["data/._version.json"], ["-rw"], 1),
  );
  assert.throws(() =>
    validateArchiveEntries(
      [...names, `data/._${"a".repeat(64)}.bin`],
      ["-rw", "-rw", "-rw"],
      1,
    ),
  );
  assert.throws(() =>
    validateArchiveEntries(
      [...names, "data/._session.json"],
      ["-rw", "-rw", "-rw"],
      1,
    ),
  );
});

test("native tar extraction discards macOS metadata on Linux and macOS", async () => {
  const directory = await mkdtemp(join(tmpdir(), "footpath-archive-"));
  const archive = join(directory, "history.tar");
  const target = join(directory, "extracted");
  const dataFile = `${"a".repeat(64)}.bin`;
  const names = ["version.json", dataFile];
  try {
    await mkdir(join(directory, "data"));
    await mkdir(target);
    for (const name of names) {
      await writeFile(join(directory, "data", name), `content: ${name}`);
      await writeFile(join(directory, "data", "._" + name), "metadata");
    }
    execFileSync(
      "tar",
      [
        "--format=ustar",
        "-cf",
        archive,
        "-C",
        directory,
        ...names.flatMap((name) => [`data/._${name}`, `data/${name}`]),
      ],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } },
    );
    extractHistoryArchive(archive, target, names.length);
    assert.deepEqual(
      (await readdir(join(target, "data"))).sort(),
      names.sort(),
    );
    assert.equal(
      await readFile(join(target, "data", dataFile), "utf8"),
      `content: ${dataFile}`,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("archive rejects path traversal, duplicate entries and symbolic links before extraction", () => {
  assert.doesNotThrow(() =>
    validateArchiveEntries(
      ["data/version.json"],
      ["-rw-r--r-- version.json"],
      1,
    ),
  );
  assert.throws(() =>
    validateArchiveEntries(["data/../../secret"], ["-rw"], 1),
  );
  assert.throws(() =>
    validateArchiveEntries(
      ["data/version.json", "data/version.json"],
      ["-rw", "-rw"],
      2,
    ),
  );
  assert.throws(() =>
    validateArchiveEntries(["data/version.json"], ["lrwxrwxrwx"], 1),
  );
});
