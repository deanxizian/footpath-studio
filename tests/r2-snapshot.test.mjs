import assert from "node:assert/strict";
import test from "node:test";
import { headCondition } from "../scripts/r2-store.mjs";
import {
  r2Origin,
  readSnapshot,
  siteVersion,
  referenceKey,
  sha256Bytes,
  snapshotKey,
  validateSnapshot,
} from "../scripts/r2-snapshot.mjs";
const origin = "https://data.test";
const snapshot = {
  format: "footpath-r2-history-v1",
  revision: "a".repeat(64),
  index: "b".repeat(64) + ".bin",
  references: "c".repeat(64) + ".json",
  trajectoryVersion: 2,
  runCount: 1,
};
test("R2 current and pinned snapshots can be read without a repository or Releases", async () => {
  const bytes = JSON.stringify(snapshot) + "\n";
  const id = sha256Bytes(bytes);
  const requested = [];
  const get = async (url) => {
    requested.push(url);
    return new Response(bytes);
  };
  assert.deepEqual(await readSnapshot(origin, undefined, get), {
    ...snapshot,
    snapshotId: id,
  });
  assert.deepEqual(await readSnapshot(origin, id, get), {
    ...snapshot,
    snapshotId: id,
  });
  assert.ok(requested[0].startsWith(origin + "/current.json?check="));
  assert.equal(requested[1], origin + "/snapshot-" + id + ".json");
  assert.equal(snapshotKey(id), "snapshot-" + id + ".json");
  assert.equal(
    referenceKey(snapshot.references),
    "references-" + snapshot.references,
  );
  assert.throws(() => referenceKey("../references.json"));
  await assert.rejects(readSnapshot(origin, "d".repeat(64), get), /checksum/);
  await assert.rejects(readSnapshot(origin, "../latest", get), /snapshot ID/);
  await assert.rejects(
    readSnapshot(origin, id, async () => new Response("", { status: 404 })),
    /404/,
  );
});
test("site version exposes only the public pointer fields and optional analysis", () => {
  const pointer = {
    format: "footpath-studio-public-v1",
    index: snapshot.index,
    revision: snapshot.revision,
    references: snapshot.references,
    dataOrigin: origin,
    storageLayout: "flat",
  };
  assert.deepEqual(
    siteVersion({ ...snapshot, snapshotId: "internal" }, origin),
    pointer,
  );
  const analysis = { version: 1, index: "d".repeat(64) + ".bin" };
  assert.deepEqual(siteVersion({ ...snapshot, analysis }, origin), {
    ...pointer,
    analysis,
  });
});
test("rejects malformed history or absolute data paths", () => {
  for (const change of [
    { revision: null },
    { revision: [snapshot.revision] },
    { index: "../" + snapshot.index },
    { references: "https://elsewhere.test/refs.json" },
    { analysis: null },
    { analysis: { version: 1, index: "../" + snapshot.index } },
    { analysis: { version: 0, index: snapshot.index } },
    { trajectoryVersion: 0 },
    { runCount: 0 },
  ])
    assert.throws(() => validateSnapshot({ ...snapshot, ...change }));
});
test("concurrent or retried publishers cannot overwrite a different current version", () => {
  assert.deepEqual(headCondition("before", "before", "after", '"etag"'), [
    "--if-match",
    '"etag"',
  ]);
  assert.equal(headCondition("before", "after", "after", '"etag"'), null);
  assert.throws(
    () => headCondition("before", "newer", "after", '"etag"'),
    /advanced/,
  );
  assert.throws(
    () => headCondition("before", "before", "after", null),
    /advanced/,
  );
});
test("only bare HTTPS origins can deliver a remote snapshot", () => {
  assert.equal(r2Origin(""), null);
  assert.equal(r2Origin(origin + "/"), origin);
  for (const url of [
    "ftp://data.test",
    "https://user@data.test",
    "https://data.test/path",
    "https://data.test?secret=1",
  ])
    assert.throws(() => r2Origin(url));
});
