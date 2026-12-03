import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
export async function s3(command, args) {
  const {
    R2_ACCOUNT_ID: account,
    R2_BUCKET: bucket,
    AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY,
    AWS_SESSION_TOKEN,
    PATH,
    HOME,
  } = process.env;
  if (
    !/^[a-f0-9]{32}$/.test(account ?? "") ||
    !bucket ||
    !AWS_ACCESS_KEY_ID ||
    !AWS_SECRET_ACCESS_KEY
  )
    throw new Error(
      "Configure the R2 account, bucket and bucket-scoped S3 credentials",
    );
  const { stdout } = await run(
    "aws",
    [
      "s3api",
      command,
      "--endpoint-url",
      "https://" + account + ".r2.cloudflarestorage.com",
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
        PATH,
        HOME,
        AWS_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY,
        AWS_SESSION_TOKEN,
        AWS_PAGER: "",
        AWS_REQUEST_CHECKSUM_CALCULATION: "when_required",
      },
    },
  );
  return stdout.trim() ? JSON.parse(stdout) : null;
}

export async function putFile(key, file, bytes, type, condition, cacheControl) {
  const md5 = createHash("md5").update(bytes).digest();
  const reply = await s3("put-object", [
    "--key",
    key,
    "--body",
    file,
    "--content-md5",
    md5.toString("base64"),
    "--content-type",
    type,
    "--cache-control",
    cacheControl,
    ...condition,
  ]);
  if (reply.ETag !== '"' + md5.toString("hex") + '"')
    throw new Error("R2 checksum mismatch for " + key);
}

export async function objectInventory(prefix) {
  const rows = await s3("list-objects-v2", [
    "--prefix",
    prefix,
    "--query",
    "Contents[].{key:Key,size:Size,etag:ETag}",
  ]);
  return new Map((rows ?? []).map((item) => [item.key, item]));
}

export async function putImmutable(inventory, key, file, type) {
  const bytes = await readFile(file);
  const previous = inventory.get(key);
  if (previous) {
    const etag = '"' + createHash("md5").update(bytes).digest("hex") + '"';
    if (previous.etag !== etag || previous.size !== bytes.length)
      throw new Error("An immutable R2 object has different content: " + key);
    return false;
  }
  await putFile(
    key,
    file,
    bytes,
    type,
    ["--if-none-match", "*"],
    "public, max-age=31536000, immutable",
  );
  return true;
}

// The precondition is checked atomically by R2 when it commits the new pointer.
export function headCondition(expected, current, candidate, etag) {
  if (current === candidate) return null;
  if (current !== expected || !etag)
    throw new Error(
      "R2 advanced since this sync started; rerun from the current snapshot",
    );
  return ["--if-match", etag];
}
