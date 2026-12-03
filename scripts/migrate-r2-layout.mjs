// One-time migration of the maintainer's verified legacy R2 inventory.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { r2Origin, sha256Bytes, validateSnapshot } from "./r2-snapshot.mjs";
import { objectInventory, putFile, putImmutable, s3 } from "./r2-store.mjs";

const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
const site = r2Origin(process.env.STRYD_SITE_URL);
const archiveIndex = "archive/github-releases/index.json";
const legacyHead = "history/current.json";
const bootstrapReceipt =
  "snapshots/v2/58a685b49bf47a788f6d362463a5f3846013b162ba8ac64d4272effaea92ebc9.json";
const archiveHash =
  "c5ffb675fb3624947e6ea24559fa192b4680ea5fe07a85e9ab9fef53863c9cfb";
const receiptHash =
  "f42c3441464944885306483fed9ce4a8e7bd56d7aabfa05de1bcc61701b4aedf";
if (!origin || !site)
  throw new Error("Configure the R2 origin and production site");

function rootKey(key) {
  if (/^data\/[a-f0-9]{64}\.bin$/.test(key)) return key.slice(5);
  if (/^references\/[a-f0-9]{64}\.json$/.test(key))
    return "references-" + key.slice("references/".length);
  if (/^history\/snapshots\/[a-f0-9]{64}\.json$/.test(key))
    return "snapshot-" + key.slice("history/snapshots/".length);
}
async function read(url) {
  const response = await fetch(url + "?migration=" + Date.now(), {
    cache: "no-store",
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok)
    throw new Error(
      "HTTP " + response.status + " for " + new URL(url).pathname,
    );
  return Buffer.from(await response.arrayBuffer());
}
const etag = (bytes) =>
  '"' + createHash("md5").update(bytes).digest("hex") + '"';
function matches(row, bytes) {
  return row?.size === bytes.length && row.etag === etag(bytes);
}
function verifyPair(source, target) {
  if (!source || source.etag !== target?.etag || source.size !== target.size)
    throw new Error("Missing or different root copy for " + source?.key);
}

async function prepare(inventory, temp) {
  const before = await read(origin + "/" + legacyHead);
  const id = sha256Bytes(before);
  const descriptor = validateSnapshot(JSON.parse(before));
  for (const key of [
    "data/" + descriptor.index,
    "references/" + descriptor.references,
    "history/snapshots/" + id + ".json",
  ])
    if (!inventory.has(key)) throw new Error("Missing migration source " + key);
  const objects = [...inventory.values()].filter((row) => rootKey(row.key));
  for (let i = 0; i < objects.length; i += 8) {
    await Promise.all(
      objects.slice(i, i + 8).map(async (row) => {
        const target = rootKey(row.key);
        const bytes = await read(origin + "/" + row.key);
        if (
          !matches(row, bytes) ||
          sha256Bytes(bytes) !== row.key.split("/").at(-1).split(".")[0]
        )
          throw new Error("Source checksum mismatch for " + row.key);
        const file = join(temp, target);
        await writeFile(file, bytes);
        await putImmutable(
          inventory,
          target,
          file,
          target.endsWith(".bin")
            ? "application/octet-stream"
            : "application/json",
        );
        await rm(file);
      }),
    );
    if (i % 80 === 0)
      console.log(
        "Checked " +
          Math.min(i + 8, objects.length) +
          " / " +
          objects.length +
          " root objects",
      );
  }
  const stored = await objectInventory("");
  for (const row of objects) verifyPair(row, stored.get(rootKey(row.key)));
  if (
    !matches(stored.get(legacyHead), before) ||
    !matches(stored.get("snapshot-" + id + ".json"), before)
  )
    throw new Error("Legacy pointer advanced or pinned snapshot is missing");
  const previous = stored.get("current.json");
  if (!matches(previous, before)) {
    if (previous) {
      const version = JSON.parse(await read(site + "/data/version.json"));
      if (version.storageLayout === "flat" || version.dataOrigin !== origin)
        throw new Error(
          "The root pointer is already live or the site origin differs",
        );
    }
    const file = join(temp, "current.json");
    await writeFile(file, before);
    await putFile(
      "current.json",
      file,
      before,
      "application/json",
      previous ? ["--if-match", previous.etag] : ["--if-none-match", "*"],
      "no-store",
    );
  }
  if (sha256Bytes(await read(origin + "/current.json")) !== id)
    throw new Error("The root pointer is not readable");
  console.log(
    "Prepared " +
      objects.length +
      " immutable objects and current.json for " +
      descriptor.runCount +
      " runs, snapshot " +
      id,
  );
}

async function remove(keys) {
  for (let i = 0; i < keys.length; i += 500) {
    const batch = keys.slice(i, i + 500);
    const result = await s3("delete-objects", [
      "--delete",
      JSON.stringify({ Objects: batch.map((Key) => ({ Key })), Quiet: true }),
    ]);
    if (result?.Errors?.length)
      throw new Error(
        "R2 did not delete every object: " + JSON.stringify(result.Errors),
      );
  }
}

// Older open tabs still request these public URLs directly. Identical bytes alone
// cannot distinguish a working rewrite from the old object we are about to retire.
async function checkLegacyUrl(inventory, key, target) {
  const root = await s3("head-object", ["--key", target]);
  const rootDate = new Date(root.LastModified).toUTCString();
  if (inventory.has(key)) {
    const old = await s3("head-object", ["--key", key]);
    if (new Date(old.LastModified).toUTCString() === rootDate)
      throw new Error("Cannot distinguish the root copy from " + key);
  }
  const response = await fetch(origin + "/" + key + "?cutover=" + Date.now(), {
    method: "HEAD",
    cache: "no-store",
    headers: { Origin: site, "Accept-Encoding": "identity" },
    signal: AbortSignal.timeout(60000),
  });
  if (
    !response.ok ||
    response.headers.get("etag") !== root.ETag ||
    response.headers.get("last-modified") !== rootDate ||
    !["*", site].includes(response.headers.get("access-control-allow-origin"))
  )
    throw new Error(
      "Configure the public legacy URL to serve the root object: " + key,
    );
}
async function cleanup(inventory, temp) {
  if (process.env.ARCHIVE_DIGEST !== archiveHash)
    throw new Error("Supply the SHA-256 of the audited release inventory");
  const descriptorBytes = await read(origin + "/current.json");
  const descriptor = validateSnapshot(JSON.parse(descriptorBytes));
  const production = JSON.parse(await read(site + "/data/version.json"));
  if (
    production.storageLayout !== "flat" ||
    production.dataOrigin !== origin ||
    production.index !== descriptor.index ||
    production.references !== descriptor.references ||
    production.revision !== descriptor.revision ||
    !matches(
      inventory.get("snapshot-" + sha256Bytes(descriptorBytes) + ".json"),
      descriptorBytes,
    )
  )
    throw new Error("Production has not switched to the root snapshot");
  // Every run found in the 99 monthly packages is present in this audited index.
  const auditedCatalog =
    "a1da4d68586fb8f0ed2ccd851668fd4e20b2deb64be459a4c227c151508288c1.bin";
  const bytes = await read(origin + "/" + auditedCatalog);
  if (
    sha256Bytes(bytes) !== auditedCatalog.slice(0, -4) ||
    !matches(inventory.get(auditedCatalog), bytes)
  )
    throw new Error("The audited catalog is missing from the root");
  const { runs } = JSON.parse(
    gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 }),
  );
  for (const run of runs) {
    if (
      !/^\/data\/[a-f0-9]{64}\.bin$/.test(run.packedUrl) ||
      !inventory.has(run.packedUrl.slice(6))
    )
      throw new Error("A trajectory from the retired archives is missing");
  }
  await checkLegacyUrl(inventory, "data/" + auditedCatalog, auditedCatalog);
  await checkLegacyUrl(
    inventory,
    "references/" + descriptor.references,
    "references-" + descriptor.references,
  );
  const allowed = new Set();
  if (inventory.has(archiveIndex)) {
    const bytes = await read(origin + "/" + archiveIndex);
    if (
      sha256Bytes(bytes) !== archiveHash ||
      !matches(inventory.get(archiveIndex), bytes)
    )
      throw new Error("The release inventory has changed");
    for (const release of JSON.parse(bytes).releases)
      for (const asset of release.assets) {
        const row = inventory.get(asset.key);
        if (!row) continue; // A prior cleanup may already have removed this attachment.
        if (
          !asset.key.startsWith("archive/github-releases/") ||
          row.size !== asset.size
        )
          throw new Error("Unexpected release attachment: " + asset.key);
        allowed.add(asset.key);
      }
  }
  for (const [key, row] of inventory) {
    const target = rootKey(key);
    if (target) {
      verifyPair(row, inventory.get(target));
      allowed.add(key);
    } else if (key === legacyHead) {
      const file = join(temp, "legacy-current.json");
      await s3("get-object", ["--key", key, file]);
      const bytes = await readFile(file);
      if (
        !matches(row, bytes) ||
        !matches(
          inventory.get("snapshot-" + sha256Bytes(bytes) + ".json"),
          bytes,
        )
      )
        throw new Error("Legacy snapshot has not been preserved");
      allowed.add(key);
    } else if (key === bootstrapReceipt) {
      const bytes = await read(origin + "/" + key);
      if (sha256Bytes(bytes) !== receiptHash || !matches(row, bytes))
        throw new Error("Bootstrap receipt differs from the audited copy");
      allowed.add(key);
    } else if (key.includes("/") && key !== archiveIndex && !allowed.has(key))
      throw new Error("Unrecognized nested object: " + key);
  }
  await remove([...allowed]);
  if (inventory.has(archiveIndex)) await remove([archiveIndex]);
  const final = await objectInventory("");
  if ([...final.keys()].some((k) => k.includes("/")))
    throw new Error("Nested objects remain");
  console.log(
    JSON.stringify({
      rootObjects: final.size,
      nestedObjects: 0,
      bytes: [...final.values()].reduce((n, r) => n + r.size, 0),
      removed: inventory.size - final.size,
    }),
  );
}
const temp = await mkdtemp(join(tmpdir(), "footpath-flat-"));
try {
  const inventory = await objectInventory("");
  if (process.env.OPERATION === "prepare") await prepare(inventory, temp);
  else if (process.env.OPERATION === "cleanup") await cleanup(inventory, temp);
  else throw new Error("Choose prepare or cleanup");
} finally {
  await rm(temp, { recursive: true, force: true });
}
