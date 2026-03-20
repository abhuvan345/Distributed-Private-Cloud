import crypto from "crypto";

export interface SignedPayload {
  tokenId?: string;
  shardId: string;
  nodeId: string;
  exp: number;
  op: "upload" | "download" | "replicate" | "replicate-start";
  fileId?: string;
  shardHash?: string;
  replicaNodeId?: string;
  targetNodeId?: string;
  targetBaseUrl?: string;
}

interface TokenEnvelope {
  payloadB64: string;
  signature: string;
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

function signString(secret: string, raw: string): string {
  return crypto.createHmac("sha256", secret).update(raw).digest("base64url");
}

export function signPayload(payload: SignedPayload, secret: string): string {
  const payloadJson = JSON.stringify(payload);
  const payloadB64 = b64url(payloadJson);
  const signature = signString(secret, payloadB64);
  return b64url(JSON.stringify({ payloadB64, signature } satisfies TokenEnvelope));
}

export function verifyPayload(token: string, secret: string): SignedPayload {
  let envelope: TokenEnvelope;
  try {
    envelope = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid token envelope");
  }

  const expected = signString(secret, envelope.payloadB64);
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(envelope.signature))) {
    throw new Error("Token signature mismatch");
  }

  let payload: SignedPayload;
  try {
    payload = JSON.parse(Buffer.from(envelope.payloadB64, "base64url").toString("utf8"));
  } catch {
    throw new Error("Invalid token payload");
  }

  if (payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error("Token expired");
  }

  return payload;
}
