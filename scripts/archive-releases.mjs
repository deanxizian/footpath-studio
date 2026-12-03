// One-time, read-only GitHub migration. The inventory is written after every
// public R2 download has matched the digest supplied by GitHub.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { sha256 } from "./history-files.mjs";
import { r2Origin } from "./r2-snapshot.mjs";
import { objectInventory, putImmutable } from "./r2-store.mjs";

const repo = process.env.GITHUB_REPOSITORY;
const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
if (!origin || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? ""))
  throw new Error("Configure the source repository and R2 origin");
const prefix = "archive/github-releases/";
const run = promisify(execFile);
async function list(path) {
  const { PATH, HOME, GH_TOKEN } = process.env;
  const { stdout } = await run(
    "gh",
    ["api", "--paginate", "--slurp", "repos/" + repo + path + "?per_page=100"],
    { env: { PATH, HOME, GH_TOKEN }, maxBuffer: 32 * 1024 * 1024 },
  );
  return JSON.parse(stdout).flat();
}
async function body(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!r.ok || !r.body)
    throw new Error(
      "Archive read failed (HTTP " + r.status + "): " + new URL(url).pathname,
    );
  return Readable.fromWeb(r.body);
}
async function verifyRemote(url, bytes, digest) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of await body(url)) {
    hash.update(chunk);
    size += chunk.length;
  }
  if (size !== bytes || hash.digest("hex") !== digest)
    throw new Error("Archived content differs from GitHub: " + url);
}
const temp = await mkdtemp(join(tmpdir(), "footpath-release-archive-"));
try {
  const releases = (await list("/releases"))
    .filter(
      (r) => !r.draft && /^footpath-\d{4}-(0[1-9]|1[0-2])$/.test(r.tag_name),
    )
    .sort((a, b) => a.tag_name.localeCompare(b.tag_name));
  if (!releases.length)
    throw new Error("No published monthly Releases to archive");
  const existing = await objectInventory(prefix);
  const archived = [];
  let count = 0,
    total = 0;
  for (const r of releases) {
    const assets = (await list("/releases/" + r.id + "/assets")).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    if (!assets.length) throw new Error("Empty monthly Release: " + r.tag_name);
    const entries = [];
    for (let i = 0; i < assets.length; i += 4) {
      const batch = await Promise.allSettled(
        assets.slice(i, i + 4).map(async (a) => {
          const source =
            "https://github.com/" +
            repo +
            "/releases/download/" +
            r.tag_name +
            "/" +
            a.name;
          if (
            !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(a.name) ||
            a.browser_download_url !== source ||
            a.state !== "uploaded" ||
            !/^sha256:[a-f0-9]{64}$/.test(a.digest) ||
            !Number.isSafeInteger(a.size) ||
            a.size < 1
          )
            throw new Error("Unverifiable GitHub attachment in " + r.tag_name);
          const key = prefix + r.tag_name + "/" + a.name;
          const digest = a.digest.slice(7);
          const file = join(temp, String(a.id));
          if (!existing.has(key)) {
            try {
              await pipeline(
                await body(source),
                createWriteStream(file, { flags: "wx" }),
              );
              if ((await sha256(file)) !== digest)
                throw new Error("Source asset checksum mismatch: " + key);
              await putImmutable(existing, key, file, a.content_type);
            } finally {
              await rm(file, { force: true });
            }
          }
          const url = origin + "/" + key;
          await verifyRemote(url, a.size, digest);
          return {
            id: a.id,
            name: a.name,
            label: a.label,
            size: a.size,
            sha256: digest,
            contentType: a.content_type,
            createdAt: a.created_at,
            updatedAt: a.updated_at,
            source,
            url,
            key,
          };
        }),
      );
      for (const result of batch) {
        if (result.status === "rejected") throw result.reason;
        entries.push(result.value);
      }
    }
    archived.push({
      id: r.id,
      tag: r.tag_name,
      name: r.name,
      body: r.body,
      prerelease: r.prerelease,
      target: r.target_commitish,
      publishedAt: r.published_at,
      createdAt: r.created_at,
      source: r.html_url,
      assets: entries,
    });
    count += entries.length;
    total += entries.reduce((s, a) => s + a.size, 0);
    console.log(
      "Verified " + r.tag_name + " (" + entries.length + " objects).",
    );
  }
  const index = join(temp, "index.json");
  const bytes = Buffer.from(
    JSON.stringify(
      {
        format: "footpath-github-release-archive-v1",
        repository: repo,
        assetCount: count,
        totalBytes: total,
        releases: archived,
      },
      null,
      2,
    ) + "\n",
  );
  await writeFile(index, bytes);
  await putImmutable(
    existing,
    prefix + "index.json",
    index,
    "application/json",
  );
  await verifyRemote(
    origin + "/" + prefix + "index.json",
    bytes.length,
    createHash("sha256").update(bytes).digest("hex"),
  );
  console.log(
    "Verified R2 archive: " +
      releases.length +
      " releases, " +
      count +
      " attachments, " +
      total +
      " bytes.",
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
