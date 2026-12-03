import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { verifyHistory } from "./history-files.mjs";
import {
  resolveRepository,
  validateSourceManifest,
} from "./history-source.mjs";
import {
  r2Origin,
  readSnapshot,
  snapshotKey,
  validateSnapshot,
} from "./r2-snapshot.mjs";
import { buildTrajectoryReferences } from "./trajectory-references.mjs";
import { TRAJECTORY_VERSION } from "../src/trajectory-model.js";

const run = promisify(execFile);
const root = resolve(import.meta.dirname, "..");
const [manifestPath, sourcePath] = process.argv.slice(2);
const manifest = validateSourceManifest(
  JSON.parse(await readFile(manifestPath, "utf8")),
  resolveRepository({ cwd: root }),
);
const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
if (!origin) throw new Error("Set FOOTPATH_R2_ORIGIN before mirroring data");

async function publish() {
  const account = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET;
  if (
    !/^[a-f0-9]{32}$/.test(account ?? "") ||
    !bucket ||
    !process.env.AWS_ACCESS_KEY_ID ||
    !process.env.AWS_SECRET_ACCESS_KEY
  )
    throw new Error(
      "Configure the R2 account, bucket and bucket-scoped S3 credentials",
    );
  const aws = async (command, args) => {
    const { stdout } = await run(
      "aws",
      [
        "s3api",
        command,
        "--endpoint-url",
        `https://${account}.r2.cloudflarestorage.com`,
        "--region",
        "auto",
        "--bucket",
        bucket,
        "--output",
        "json",
        ...args,
      ],
      {
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...process.env,
          AWS_PAGER: "",
          AWS_REQUEST_CHECKSUM_CALCULATION: "when_required",
        },
      },
    );
    return stdout.trim() ? JSON.parse(stdout) : null;
  };
  await mkdir(join(root, ".cache"), { recursive: true });
  const work = await mkdtemp(join(root, ".cache/r2-publish-"));
  try {
    const source = sourcePath
      ? resolve(sourcePath)
      : join(work, "history/data");
    if (!sourcePath) {
      // Recover a missing snapshot on a no-change day using the immutable Release.
      const publicEnv = { ...process.env };
      for (const key of [
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
      ])
        delete publicEnv[key];
      await run(
        process.execPath,
        [
          "scripts/fetch-public-history.mjs",
          "--manifest",
          resolve(manifestPath),
          "--target",
          join(work, "history"),
        ],
        { cwd: root, env: publicEnv },
      );
    }
    const { files, index } = await verifyHistory(source, manifest);
    const refs = await buildTrajectoryReferences(
      source,
      join(root, ".cache/trajectory-references"),
    );
    const refName = createHash("sha256").update(refs).digest("hex") + ".json";
    const refFile = join(work, refName);
    await writeFile(refFile, refs);
    const snapshot = validateSnapshot(
      {
        format: "footpath-r2-snapshot-v1",
        revision: manifest.revision,
        catalogSha256: manifest.catalog.sha256,
        trajectoryVersion: TRAJECTORY_VERSION,
        runCount: manifest.runCount,
        index,
        references: refName,
      },
      manifest,
    );
    const inventory = await aws("list-objects-v2", [
      "--query",
      "Contents[].{key:Key,size:Size,etag:ETag}",
    ]);
    const existing = new Map((inventory ?? []).map((item) => [item.key, item]));
    let written = 0;
    const put = async (key, file, type, createOnly = false) => {
      const bytes = await readFile(file);
      const md5 = createHash("md5").update(bytes).digest();
      const etag = `"${md5.toString("hex")}"`;
      const previous = existing.get(key);
      if (previous?.etag === etag && previous.size === bytes.length) return;
      if (createOnly && previous)
        throw new Error(
          "A different immutable R2 snapshot already exists; check the trajectory algorithm version",
        );
      const reply = await aws("put-object", [
        ...(createOnly ? ["--if-none-match", "*"] : []),
        "--key",
        key,
        "--body",
        file,
        "--content-md5",
        md5.toString("base64"),
        "--content-type",
        type,
        "--cache-control",
        "public, max-age=31536000, immutable",
      ]);
      if (reply.ETag !== etag)
        throw new Error(`R2 checksum mismatch for ${key}`);
      written++;
    };
    const binaries = files.filter((name) => name.endsWith(".bin"));
    for (let i = 0; i < binaries.length; i += 8) {
      await Promise.all(
        binaries
          .slice(i, i + 8)
          .map((name) =>
            put(`data/${name}`, join(source, name), "application/octet-stream"),
          ),
      );
    }
    await put(`references/${refName}`, refFile, "application/json");
    // The immutable snapshot is the commit point. Builders only discover complete data.
    const receipt = join(work, "snapshot.json");
    await writeFile(receipt, JSON.stringify(snapshot) + "\n");
    await put(snapshotKey(manifest), receipt, "application/json", true);
    const published = await readSnapshot(origin, manifest);
    if (published.references !== refName)
      throw new Error("Public R2 snapshot verification failed");
    console.log(
      `R2 verified ${binaries.length} data objects, references and snapshot; ${written} uploads.`,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// When source data is available, reconcile every object, even after an interrupted run.
if (sourcePath || !(await readSnapshot(origin, manifest, true)))
  await publish();
else console.log(`R2 snapshot current: ${manifest.runCount} runs.`);
