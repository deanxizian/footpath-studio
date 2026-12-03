import { readdir, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { r2Origin } from "./r2-snapshot.mjs";
import { verifyHistory } from "./history-files.mjs";

const root = resolve(import.meta.dirname, "..");
const dist = join(root, "dist");
const history = process.argv.includes("--history");
const entries = await readdir(dist, { withFileTypes: true });
const allowed = new Set(["index.html", "assets", ...(history ? ["data"] : [])]);
if (entries.some((entry) => !allowed.has(entry.name) || entry.isSymbolicLink()))
  throw new Error("Unexpected file in public build");
if (!entries.some((entry) => entry.name === "index.html"))
  throw new Error("Missing app entry point");
if (history) {
  const directory = join(dist, "data");
  const manifest = JSON.parse(
    await readFile(join(root, ".cache/published-history.json"), "utf8"),
  );
  const origin = r2Origin(process.env.FOOTPATH_R2_ORIGIN);
  if (origin) {
    const files = await readdir(directory);
    if (files.length !== 1 || files[0] !== "version.json")
      throw new Error(
        "R2 build must contain only the version pointer in /data",
      );
    const version = JSON.parse(
      await readFile(join(directory, "version.json"), "utf8"),
    );
    if (
      version.format !== "footpath-studio-public-v1" ||
      version.dataOrigin !== origin ||
      version.storageLayout !== "flat" ||
      version.revision !== manifest.revision ||
      version.index !== manifest.index ||
      version.references !== manifest.references ||
      version.analysis?.index !== manifest.analysis?.index ||
      version.analysis?.version !== manifest.analysis?.version ||
      !/^[a-f0-9]{64}\.json$/.test(version.references) ||
      !/^[a-f0-9]{64}\.bin$/.test(version.index)
    )
      throw new Error("Invalid R2 data version in build");
  } else await verifyHistory(directory, manifest);
}
let tracked = [];
try {
  tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\0")
    .filter(Boolean);
} catch {}
const prohibited =
  /(^|\/)(?:private-data|public-history|sync-state|\.cache|\.vercel|node_modules|dist)(\/|$)|(^|\/)\.env(?:\.|$)|\.(?:bin|tar|gz|key|pem)$|(?:session|cookies|storage-state).*\.json$/i;
if (tracked.some((path) => prohibited.test(path)))
  throw new Error(
    "Local data or credentials must not enter the source repository",
  );
console.log(
  `Public build verified (${history ? "verified history snapshot" : "synthetic demo"}).`,
);
