import crypto from "crypto";

export function sha256Hex(input: Buffer | string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function randomId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

export function randomNonce(length = 32): string {
  return crypto.randomBytes(length).toString("base64url");
}

export function generateJoinCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const segment = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  return `JOIN-${segment()}-${segment()}-${segment()}`;
}

export function ensureHexKey(hexKey: string, expectedBytes: number): Buffer {
  const key = Buffer.from(hexKey, "hex");
  if (key.length !== expectedBytes) {
    throw new Error(`Key must be ${expectedBytes} bytes`);
  }
  return key;
}
