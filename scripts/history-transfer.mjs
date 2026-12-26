import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

// Finish the active batch before the caller cleans up its staging directory.
export async function inBatches(items, size, transfer) {
  if (!Number.isSafeInteger(size) || size < 1)
    throw new Error("Invalid batch size");
  const results = [];
  for (let i = 0; i < items.length; i += size) {
    const batch = await Promise.allSettled(
      items.slice(i, i + size).map(async (item) => transfer(item)),
    );
    for (const item of batch) {
      if (item.status === "rejected") throw item.reason;
      results.push(item.value);
    }
  }
  return results;
}

// Callers own the temporary path. Only verified downloads leave staging.
export async function download(url, path, digest, size) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(size == null ? 180_000 : 900_000),
  });
  if (!response.ok || !response.body)
    throw new Error(`History download failed: HTTP ${response.status}`);
  let received = 0;
  const hash = createHash("sha256");
  async function* verify(source) {
    for await (const chunk of source) {
      received += chunk.length;
      if (size != null && received > size)
        throw new Error("History download exceeds expected size");
      hash.update(chunk);
      yield chunk;
    }
  }
  await pipeline(
    response.body,
    verify,
    createWriteStream(path, { flags: "wx" }),
  );
  if ((size != null && received !== size) || hash.digest("hex") !== digest)
    throw new Error("History download checksum or size mismatch");
}
