import Fastify from "fastify";
import cors from "@fastify/cors";
import { promises as fs, createReadStream, createWriteStream } from "fs";
import { readFileSync } from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { createHash, createCipheriv, createDecipheriv } from "crypto";
import { pipeline } from "stream/promises";
import { Agent } from "undici";
import { z } from "zod";
import { env, envNumber } from "../shared/config.js";
import { signPayload, verifyPayload } from "../shared/signing.js";
import { streamToFileAndHash } from "../shared/streaming.js";

const host = env("NODE_HOST", "0.0.0.0");
const port = envNumber("NODE_PORT", 9001);
const nodeName = env("NODE_NAME", `node-${port}`);
const baseUrl = env("NODE_BASE_URL", `http://localhost:${port}`);
const dataDir = env("NODE_DATA_DIR", `./data/node-${port}`);
const capacityBytes = envNumber("NODE_CAPACITY_BYTES", 10 * 1024 * 1024 * 1024);
const orchestratorUrl = env("NODE_ORCHESTRATOR_URL", "http://localhost:8080");
const joinCode = env("NODE_JOIN_CODE", "");
const heartbeatSeconds = envNumber("NODE_HEARTBEAT_SECONDS", 10);
const signingSecret = env("ORCHESTRATOR_SIGNING_SECRET");
const replicationSecret = env("ORCHESTRATOR_INTERNAL_REPLICATION_SECRET");
const encryptShardsAtRest = env("NODE_ENCRYPT_SHARDS_AT_REST", "true") === "true";
const tlsEnabled = env("NODE_TLS_ENABLED", "false") === "true";
const tlsKeyPath = process.env.NODE_TLS_KEY_PATH;
const tlsCertPath = process.env.NODE_TLS_CERT_PATH;
const mtlsClientCertPath = process.env.NODE_MTLS_CLIENT_CERT_PATH;
const mtlsClientKeyPath = process.env.NODE_MTLS_CLIENT_KEY_PATH;
const mtlsCaPath = process.env.NODE_MTLS_CA_PATH;

const identityPath = path.join(dataDir, "identity.json");
const keyDir = path.join(dataDir, "keys");
const privateKeyPath = path.join(keyDir, "node_private.pem");
const publicKeyPath = path.join(keyDir, "node_public.pem");
const shardDataKeyPath = path.join(keyDir, "shard_data_key.bin");
const shardDir = path.join(dataDir, "shards");
const tempDir = path.join(dataDir, "tmp");

interface NodeIdentity {
  nodeId: string;
  token: string;
}

const httpsOptions =
  tlsEnabled && tlsKeyPath && tlsCertPath
    ? {
        key: readFileSync(tlsKeyPath),
        cert: readFileSync(tlsCertPath),
      }
    : undefined;

const mtlsDispatcher =
  mtlsClientCertPath && mtlsClientKeyPath
    ? new Agent({
        connect: {
          cert: readFileSync(mtlsClientCertPath, "utf8"),
          key: readFileSync(mtlsClientKeyPath, "utf8"),
          ca: mtlsCaPath ? readFileSync(mtlsCaPath, "utf8") : undefined,
        },
      })
    : undefined;

const fastifyOptions: { logger: boolean; bodyLimit: number; https?: unknown } = {
  logger: true,
  bodyLimit: 1024 * 1024 * 1024,
};
if (httpsOptions) {
  fastifyOptions.https = httpsOptions;
}

const app = Fastify(fastifyOptions);
await app.register(cors, { origin: true });
app.addContentTypeParser("application/octet-stream", (_request, payload, done) => {
  done(null, payload);
});

async function ensureDirs() {
  await fs.mkdir(shardDir, { recursive: true });
  await fs.mkdir(tempDir, { recursive: true });
  await fs.mkdir(keyDir, { recursive: true });
}

async function secureFetch(url: string, init?: RequestInit): Promise<Response> {
  if (!mtlsDispatcher) {
    return fetch(url, init);
  }

  return fetch(url, { ...(init ?? {}), dispatcher: mtlsDispatcher } as RequestInit & { dispatcher: Agent });
}

async function loadIdentity(): Promise<NodeIdentity | null> {
  try {
    const raw = await fs.readFile(identityPath, "utf8");
    return JSON.parse(raw) as NodeIdentity;
  } catch {
    return null;
  }
}

async function saveIdentity(identity: NodeIdentity): Promise<void> {
  await fs.writeFile(identityPath, JSON.stringify(identity, null, 2), "utf8");
}

async function ensureKeyPair(): Promise<{ privateKey: string; publicKey: string }> {
  try {
    const [privateKey, publicKey] = await Promise.all([
      fs.readFile(privateKeyPath, "utf8"),
      fs.readFile(publicKeyPath, "utf8"),
    ]);
    return { privateKey, publicKey };
  } catch {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 4096,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "pkcs1", format: "pem" },
    });

    await fs.writeFile(privateKeyPath, privateKey, "utf8");
    await fs.writeFile(publicKeyPath, publicKey, "utf8");
    return { privateKey, publicKey };
  }
}

async function ensureShardDataKey(): Promise<Buffer> {
  try {
    const key = await fs.readFile(shardDataKeyPath);
    if (key.length !== 32) {
      throw new Error("Invalid shard data key length");
    }
    return key;
  } catch {
    const key = crypto.randomBytes(32);
    await fs.writeFile(shardDataKeyPath, key);
    return key;
  }
}

async function calculateUsedBytes(): Promise<number> {
  const entries = await fs.readdir(shardDir, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const stat = await fs.stat(path.join(shardDir, entry.name));
    total += stat.size;
  }
  return total;
}

async function heartbeat(identity: NodeIdentity): Promise<void> {
  const used = await calculateUsedBytes();
  const freeBytes = Math.max(0, capacityBytes - used);

  const response = await secureFetch(`${orchestratorUrl}/api/nodes/heartbeat`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${identity.token}`,
    },
    body: JSON.stringify({ freeBytes, capacityBytes }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Heartbeat rejected: ${response.status} ${body}`);
  }
}

async function joinOrchestrator(): Promise<NodeIdentity> {
  const keys = await ensureKeyPair();
  const used = await calculateUsedBytes();
  const freeBytes = Math.max(0, capacityBytes - used);

  const challengeResp = await secureFetch(`${orchestratorUrl}/api/nodes/join/challenge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: nodeName,
      publicKey: keys.publicKey,
      baseUrl,
      capacityBytes,
      freeBytes,
      joinCode: joinCode || undefined,
    }),
  });

  if (!challengeResp.ok) {
    const body = await challengeResp.text();
    throw new Error(`Join challenge rejected: ${challengeResp.status} ${body}`);
  }

  const challenge = (await challengeResp.json()) as { challengeId: string; nonce: string };
  const signer = crypto.createSign("SHA256");
  signer.update(challenge.nonce);
  signer.end();
  const signature = signer.sign(keys.privateKey).toString("base64");

  const verifyResp = await secureFetch(`${orchestratorUrl}/api/nodes/join/verify`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ challengeId: challenge.challengeId, signature }),
  });

  if (!verifyResp.ok) {
    const body = await verifyResp.text();
    throw new Error(`Join verification failed: ${verifyResp.status} ${body}`);
  }

  const payload = (await verifyResp.json()) as { nodeId: string; token: string };
  const identity = { nodeId: payload.nodeId, token: payload.token };
  await saveIdentity(identity);
  return identity;
}

function getShardPath(shardId: string): string {
  return path.join(shardDir, `${shardId}.bin`);
}

function getShardMetaPath(shardId: string): string {
  return path.join(shardDir, `${shardId}.meta.json`);
}

async function writeShardWithSecurity(input: NodeJS.ReadableStream, shardId: string): Promise<{ sha256: string; bytes: number }> {
  const finalPath = getShardPath(shardId);

  if (!encryptShardsAtRest) {
    const result = await streamToFileAndHash(input, finalPath);
    await fs.writeFile(
      getShardMetaPath(shardId),
      JSON.stringify({ encrypted: false, sha256: result.sha256, bytes: result.bytes, createdAt: Date.now() }),
      "utf8"
    );
    return result;
  }

  const key = await ensureShardDataKey();
  const iv = crypto.randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const hash = createHash("sha256");
  let bytes = 0;

  input.on("data", (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    hash.update(buf);
    bytes += buf.length;
  });

  await pipeline(input, cipher, createWriteStream(finalPath));
  const authTag = cipher.getAuthTag();
  const sha256 = hash.digest("hex");

  await fs.writeFile(
    getShardMetaPath(shardId),
    JSON.stringify(
      {
        encrypted: true,
        iv: iv.toString("base64"),
        authTag: authTag.toString("base64"),
        sha256,
        bytes,
        createdAt: Date.now(),
      },
      null,
      2
    ),
    "utf8"
  );

  return { sha256, bytes };
}

async function getShardReadableStream(shardId: string) {
  const shardPath = getShardPath(shardId);
  const metaPath = getShardMetaPath(shardId);
  const rawMeta = await fs.readFile(metaPath, "utf8");
  const meta = JSON.parse(rawMeta) as
    | { encrypted: false }
    | { encrypted: true; iv: string; authTag: string };

  if (!meta.encrypted) {
    return createReadStream(shardPath);
  }

  const key = await ensureShardDataKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(meta.iv, "base64"));
  decipher.setAuthTag(Buffer.from(meta.authTag, "base64"));
  return createReadStream(shardPath).pipe(decipher);
}

async function consumeUploadToken(identity: NodeIdentity, tokenId: string, shardId: string): Promise<void> {
  const response = await secureFetch(`${orchestratorUrl}/api/internal/upload-tokens/consume`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${identity.token}`,
    },
    body: JSON.stringify({
      tokenId,
      shardId,
      nodeId: identity.nodeId,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Upload token consume failed: ${response.status} ${body}`);
  }
}

async function notifyIngested(identity: NodeIdentity, shardId: string, sha256: string, bytes: number) {
  const response = await secureFetch(`${orchestratorUrl}/api/internal/shards/${shardId}/ingested`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${identity.token}`,
    },
    body: JSON.stringify({ sha256, bytes }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Ingest notify failed: ${response.status} ${body}`);
  }
}

app.get("/health", async () => ({ status: "ok", service: "storage-node", host: os.hostname() }));

app.post("/v1/shards/:shardId/upload", async (request, reply) => {
  const token = (request.query as { token?: string }).token;
  if (!token) {
    return reply.code(401).send({ error: "Missing token" });
  }

  const identity = await loadIdentity();
  if (!identity) {
    return reply.code(503).send({ error: "Node has not joined orchestrator yet" });
  }

  let payload;
  try {
    payload = verifyPayload(token, signingSecret);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const shardId = (request.params as { shardId: string }).shardId;
  if (payload.op !== "upload" || payload.shardId !== shardId || payload.nodeId !== identity.nodeId) {
    return reply.code(403).send({ error: "Signed URL payload mismatch" });
  }

  if (!payload.tokenId) {
    return reply.code(403).send({ error: "Missing one-time upload token id" });
  }

  try {
    await consumeUploadToken(identity, payload.tokenId, shardId);
  } catch (err) {
    return reply.code(409).send({ error: (err as Error).message });
  }

  const input = ((request.body as NodeJS.ReadableStream | undefined) ?? request.raw) as NodeJS.ReadableStream;
  const result = await writeShardWithSecurity(input, shardId);
  if (payload.shardHash && result.sha256 !== payload.shardHash) {
    await fs.rm(getShardPath(shardId), { force: true });
    await fs.rm(getShardMetaPath(shardId), { force: true });
    return reply.code(409).send({ error: "Content hash mismatch against manifest hash" });
  }

  try {
    await notifyIngested(identity, shardId, result.sha256, result.bytes);
  } catch (err) {
    return reply.code(502).send({ error: (err as Error).message });
  }

  return { ok: true, shardId, sha256: result.sha256, bytes: result.bytes };
});

app.put("/v1/shards/:shardId/replicate", async (request, reply) => {
  const token = (request.query as { token?: string }).token;
  if (!token) {
    return reply.code(401).send({ error: "Missing replication token" });
  }

  const identity = await loadIdentity();
  if (!identity) {
    return reply.code(503).send({ error: "Node not joined" });
  }

  let payload;
  try {
    payload = verifyPayload(token, signingSecret);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const shardId = (request.params as { shardId: string }).shardId;
  if (payload.op !== "replicate" || payload.shardId !== shardId || payload.targetNodeId !== identity.nodeId) {
    return reply.code(403).send({ error: "Replication token does not authorize this node" });
  }

  const input = ((request.body as NodeJS.ReadableStream | undefined) ?? request.raw) as NodeJS.ReadableStream;
  const result = await writeShardWithSecurity(input, shardId);

  if (payload.shardHash && result.sha256 !== payload.shardHash) {
    await fs.rm(getShardPath(shardId), { force: true });
    await fs.rm(getShardMetaPath(shardId), { force: true });
    return reply.code(409).send({ error: "Replication hash mismatch" });
  }

  try {
    await notifyIngested(identity, shardId, result.sha256, result.bytes);
  } catch (err) {
    return reply.code(502).send({ error: (err as Error).message });
  }

  return { ok: true, shardId, sha256: result.sha256, bytes: result.bytes };
});

const replicateStartSchema = z.object({
  startToken: z.string().min(1),
  replicateToken: z.string().min(1),
});

app.post("/v1/internal/replicate/start", async (request, reply) => {
  const parsed = replicateStartSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const identity = await loadIdentity();
  if (!identity) {
    return reply.code(503).send({ error: "Node not joined" });
  }

  let payload;
  try {
    payload = verifyPayload(parsed.data.startToken, replicationSecret);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  if (payload.op !== "replicate-start" || payload.nodeId !== identity.nodeId || !payload.targetNodeId || !payload.targetBaseUrl) {
    return reply.code(403).send({ error: "Invalid replicate start token" });
  }

  const sourcePath = getShardPath(payload.shardId);
  try {
    await fs.access(sourcePath);
  } catch {
    return reply.code(404).send({ error: "Source shard not found" });
  }

  let bodyStream;
  try {
    bodyStream = await getShardReadableStream(payload.shardId);
  } catch {
    return reply.code(500).send({ error: "Failed to decrypt source shard for replication" });
  }

  const url = `${payload.targetBaseUrl}/v1/shards/${payload.shardId}/replicate?token=${encodeURIComponent(parsed.data.replicateToken)}`;
  const requestInit = {
    method: "PUT",
    headers: {
      "content-type": "application/octet-stream",
    },
    body: bodyStream as unknown as BodyInit,
    duplex: "half",
  } as unknown as RequestInit;

  const response = await secureFetch(url, requestInit);

  if (!response.ok) {
    const body = await response.text();
    return reply.code(502).send({ error: `Replication forward failed: ${response.status} ${body}` });
  }

  return { ok: true };
});

app.get("/v1/shards/:shardId/download", async (request, reply) => {
  const token = (request.query as { token?: string }).token;
  if (!token) {
    return reply.code(401).send({ error: "Missing token" });
  }

  const identity = await loadIdentity();
  if (!identity) {
    return reply.code(503).send({ error: "Node not joined" });
  }

  let payload;
  try {
    payload = verifyPayload(token, signingSecret);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const shardId = (request.params as { shardId: string }).shardId;
  if (payload.op !== "download" || payload.shardId !== shardId || payload.nodeId !== identity.nodeId) {
    return reply.code(403).send({ error: "Download token mismatch" });
  }

  const filePath = getShardPath(shardId);
  try {
    await fs.access(filePath);
  } catch {
    return reply.code(404).send({ error: "Shard not found" });
  }

  let stream;
  try {
    stream = await getShardReadableStream(shardId);
  } catch {
    return reply.code(500).send({ error: "Failed to decrypt shard" });
  }

  reply.header("content-type", "application/octet-stream");
  reply.send(stream);
});

app.post("/v1/node/join", async (_request, reply) => {
  try {
    const identity = await joinOrchestrator();
    return reply.send({ ok: true, nodeId: identity.nodeId });
  } catch (err) {
    return reply.code(500).send({ error: (err as Error).message });
  }
});

app.get("/v1/node/status", async () => {
  const identity = await loadIdentity();
  const used = await calculateUsedBytes();
  return {
    nodeName,
    nodeId: identity?.nodeId ?? null,
    joined: !!identity,
    capacityBytes,
    usedBytes: used,
    freeBytes: Math.max(0, capacityBytes - used),
  };
});

await ensureDirs();
let identity = await loadIdentity();
if (!identity) {
  try {
    identity = await joinOrchestrator();
    app.log.info(`Node joined successfully: ${identity.nodeId}`);
  } catch (err) {
    app.log.warn({ err }, "Node start without join; call POST /v1/node/join after orchestrator is ready");
  }
}

setInterval(async () => {
  const id = await loadIdentity();
  if (!id) return;
  try {
    await heartbeat(id);
  } catch (err) {
    app.log.error({ err }, "Heartbeat failed");
  }
}, heartbeatSeconds * 1000);

app.listen({ host, port }).then(() => {
  app.log.info(`Storage node listening on ${host}:${port}`);
});
