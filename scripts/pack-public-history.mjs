import { parseArgs } from "node:util";
import { writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { packMonthlyHistory } from "./monthly-history.mjs";
import { resolveRepository } from "./history-source.mjs";

const root = resolve(import.meta.dirname, "..");
const { values } = parseArgs({
  options: {
    source: { type: "string", default: "private-data" },
    output: { type: "string", default: ".cache/monthly-publication" },
  },
});
const source = resolve(root, values.source);
const output = resolve(root, values.output);
const repository = resolveRepository({ cwd: root });
const manifest = await packMonthlyHistory(
  source,
  output,
  `https://github.com/${repository}`,
  {
    owner: repository.split("/")[0],
    snapshotDate: new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
    }).format(new Date()),
  },
);
await writeFile(
  join(output, "published-history.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(
  `Prepared ${manifest.runCount} runs across ${manifest.months.length} monthly archives in ${output}. No source files changed.`,
);
