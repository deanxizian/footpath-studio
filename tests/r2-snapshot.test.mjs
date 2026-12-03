import assert from "node:assert/strict";
import test from "node:test";
import {
  r2Origin,
  snapshotKey,
  validateSnapshot,
} from "../scripts/r2-snapshot.mjs";
import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";

const index = "a".repeat(64),
  catalog = "b".repeat(64);
const manifest = {
  format: "footpath-studio-monthly-history-v2",
  revision: "c".repeat(64),
  runCount: 2,
  catalog: {
    sha256: catalog,
    url: `https://github.com/example/studio/releases/download/footpath-2026-11/footpath-catalog-${index}.tar`,
  },
};
const snapshot = {
  format: "footpath-r2-snapshot-v1",
  index: `${index}.bin`,
  references: `${"d".repeat(64)}.json`,
  trajectoryVersion: TRAJECTORY_VERSION,
  revision: manifest.revision,
  runCount: 2,
  catalogSha256: catalog,
};
test("R2 deployment selects the exact Release catalog and reference algorithm", () => {
  assert.equal(
    snapshotKey(manifest),
    `snapshots/v${TRAJECTORY_VERSION}/${catalog}.json`,
  );
  assert.equal(validateSnapshot(snapshot, manifest), snapshot);
  for (const change of [
    { index: catalog + ".bin" },
    { trajectoryVersion: 0 },
    { catalogSha256: index },
    { runCount: 3 },
    { revision: index },
    { references: "https://elsewhere.test/refs.json" },
  ])
    assert.throws(() => validateSnapshot({ ...snapshot, ...change }, manifest));
});
test("only bare HTTPS origins can deliver a remote snapshot", () => {
  assert.equal(r2Origin(""), null);
  assert.equal(r2Origin("https://data.test/"), "https://data.test");
  for (const value of [
    "ftp://data.test",
    "https://user@data.test",
    "https://data.test/path",
    "https://data.test?secret=1",
  ])
    assert.throws(() => r2Origin(value));
});
