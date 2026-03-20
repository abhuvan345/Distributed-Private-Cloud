import { pipeline } from "stream/promises";
import { createHash } from "crypto";
import { createWriteStream, promises as fs } from "fs";
import path from "path";

export interface StreamWriteResult {
  sha256: string;
  bytes: number;
}

export async function streamToFileAndHash(input: NodeJS.ReadableStream, destinationPath: string): Promise<StreamWriteResult> {
  await fs.mkdir(path.dirname(destinationPath), { recursive: true });

  const hash = createHash("sha256");
  let bytes = 0;

  input.on("data", (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    hash.update(buf);
    bytes += buf.length;
  });

  await pipeline(input, createWriteStream(destinationPath));

  return {
    sha256: hash.digest("hex"),
    bytes,
  };
}
