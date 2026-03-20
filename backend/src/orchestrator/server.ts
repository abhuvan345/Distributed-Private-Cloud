import Fastify, { FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import Database from "better-sqlite3";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import os from "os";
import { readFileSync } from "fs";
import { exec } from "child_process";
import { promisify } from "util";
import { z } from "zod";
import { env, envNumber } from "../shared/config.js";
import { generateJoinCode, randomId, randomNonce, sha256Hex } from "../shared/crypto.js";
import { signPayload } from "../shared/signing.js";

const host = env("ORCHESTRATOR_HOST", "0.0.0.0");
const port = envNumber("ORCHESTRATOR_PORT", 8080);
const orchestratorUrl = env("ORCHESTRATOR_URL", `http://localhost:${port}`);
const dbPath = env("ORCHESTRATOR_DB_PATH", "./data/orchestrator.db");
const nodeJwtSecret = env("ORCHESTRATOR_NODE_JWT_SECRET");
const signingSecret = env("ORCHESTRATOR_SIGNING_SECRET");
const internalReplicationSecret = env("ORCHESTRATOR_INTERNAL_REPLICATION_SECRET");
const defaultUrlTtl = Math.min(envNumber("ORCHESTRATOR_URL_TTL_SECONDS", 120), 300);
const heartbeatWindowMs = envNumber("ORCHESTRATOR_HEARTBEAT_WINDOW_MS", 30000);
const vaultUrl = env("ORCHESTRATOR_VAULT_URL", "http://localhost:8090");
const vaultToken = env("ORCHESTRATOR_VAULT_TOKEN");
const requireJoinCode = env("ORCHESTRATOR_REQUIRE_JOIN_CODE", "true") === "true";
const adminToken = process.env.ORCHESTRATOR_ADMIN_TOKEN;
const rateLimitWindowMs = envNumber("ORCHESTRATOR_RATE_LIMIT_WINDOW_MS", 60000);
const rateLimitMax = envNumber("ORCHESTRATOR_RATE_LIMIT_MAX", 300);
const authFailLockMs = envNumber("ORCHESTRATOR_AUTH_FAIL_LOCK_MS", 900000);
const authFailMax = envNumber("ORCHESTRATOR_AUTH_FAIL_MAX", 10);
const tlsEnabled = env("ORCHESTRATOR_TLS_ENABLED", "false") === "true";
const tlsKeyPath = process.env.ORCHESTRATOR_TLS_KEY_PATH;
const tlsCertPath = process.env.ORCHESTRATOR_TLS_CERT_PATH;
const mtlsCaPath = process.env.ORCHESTRATOR_MTLS_CA_PATH;
const mtlsRequireClient = env("ORCHESTRATOR_MTLS_REQUIRE_CLIENT_CERT", "false") === "true";

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  external_id TEXT NOT NULL UNIQUE,
  project_id TEXT,
  playback_start INTEGER NOT NULL,
  playback_end INTEGER NOT NULL,
  total_shards INTEGER NOT NULL,
  key_reference TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shards (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,
  shard_index INTEGER NOT NULL,
  hash TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  primary_node_id TEXT,
  replica_node_id TEXT,
  primary_stored INTEGER NOT NULL DEFAULT 0,
  replica_stored INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(file_id, shard_index)
);
CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  capacity_bytes INTEGER NOT NULL,
  free_bytes INTEGER NOT NULL,
  status TEXT NOT NULL,
  last_heartbeat INTEGER NOT NULL,
  approved INTEGER NOT NULL DEFAULT 1,
  base_url TEXT NOT NULL,
  auth_token_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS join_codes (
  code TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  used_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS manifests (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(file_id) REFERENCES files(id),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);
CREATE TABLE IF NOT EXISTS upload_tokens (
  id TEXT PRIMARY KEY,
  shard_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);
`);

const execAsync = promisify(exec);

function ensureColumn(table: string, column: string, sqlType: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!rows.some((r) => r.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${sqlType}`);
  }
}

ensureColumn("files", "project_id", "TEXT");

interface ChallengeEntry {
  challengeId: string;
  nonce: string;
  createdAt: number;
  publicKey: string;
  name: string;
  capacityBytes: number;
  freeBytes: number;
  baseUrl: string;
  joinCode?: string;
}

interface RequestLike {
  headers: Record<string, unknown>;
  ip: string;
}

const joinChallenges = new Map<string, ChallengeEntry>();

const rateBuckets = new Map<string, number[]>();
const authFailures = new Map<string, { count: number; lockedUntil: number }>();

const httpsOptions =
  tlsEnabled && tlsKeyPath && tlsCertPath
    ? {
        key: readFileSync(tlsKeyPath),
        cert: readFileSync(tlsCertPath),
        ca: mtlsCaPath ? readFileSync(mtlsCaPath) : undefined,
        requestCert: mtlsRequireClient,
        rejectUnauthorized: mtlsRequireClient,
      }
    : undefined;

const fastifyOptions: { logger: boolean; https?: unknown } = { logger: true };
if (httpsOptions) {
  fastifyOptions.https = httpsOptions;
}

const app = Fastify(fastifyOptions);
await app.register(cors, { origin: true });

function authScope(scope: string, request: RequestLike): string {
  return `${scope}:${request.ip}`;
}

function recordAuthFailure(scopeKey: string): void {
  const row = authFailures.get(scopeKey) ?? { count: 0, lockedUntil: 0 };
  row.count += 1;
  if (row.count >= authFailMax) {
    row.lockedUntil = Date.now() + authFailLockMs;
  }
  authFailures.set(scopeKey, row);
}

function clearAuthFailure(scopeKey: string): void {
  authFailures.delete(scopeKey);
}

function enforceAuthLock(scopeKey: string): void {
  const row = authFailures.get(scopeKey);
  if (row && row.lockedUntil > Date.now()) {
    throw new Error("Too many authentication failures; temporarily locked");
  }
}

app.addHook("onRequest", async (request, reply) => {
  if (request.url === "/health") {
    return;
  }

  const now = Date.now();
  const key = request.ip;
  const bucket = rateBuckets.get(key) ?? [];
  const fresh = bucket.filter((ts) => now - ts < rateLimitWindowMs);
  fresh.push(now);
  rateBuckets.set(key, fresh);

  if (fresh.length > rateLimitMax) {
    return reply.code(429).send({ error: "Rate limit exceeded" });
  }
});

function isNodeOnline(lastHeartbeat: number): boolean {
  return Date.now() - lastHeartbeat <= heartbeatWindowMs;
}

function signNodeJwt(nodeId: string): string {
  return jwt.sign({ sub: nodeId, typ: "node" }, nodeJwtSecret, { expiresIn: "30d" });
}

function hashToken(token: string): string {
  return sha256Hex(token);
}

function authenticateNode(request: RequestLike): { nodeId: string } {
  const scopeKey = authScope("node", request);
  enforceAuthLock(scopeKey);

  const auth = request.headers.authorization;
  const authValue = typeof auth === "string" ? auth : undefined;
  if (!authValue?.startsWith("Bearer ")) {
    recordAuthFailure(scopeKey);
    throw new Error("Missing node bearer token");
  }
  const token = authValue.slice("Bearer ".length);
  const payload = jwt.verify(token, nodeJwtSecret) as { sub: string; typ: string };
  if (payload.typ !== "node" || !payload.sub) {
    recordAuthFailure(scopeKey);
    throw new Error("Invalid node token");
  }

  const node = db
    .prepare("SELECT id, auth_token_hash, approved FROM nodes WHERE id = ?")
    .get(payload.sub) as { id: string; auth_token_hash: string | null; approved: number } | undefined;

  if (!node || node.approved !== 1) {
    recordAuthFailure(scopeKey);
    throw new Error("Node not registered or approved");
  }

  if (!node.auth_token_hash || node.auth_token_hash !== hashToken(token)) {
    recordAuthFailure(scopeKey);
    throw new Error("Token does not match registered node identity");
  }

  clearAuthFailure(scopeKey);

  return { nodeId: node.id };
}

function requireAdmin(request: RequestLike): void {
  const scopeKey = authScope("admin", request);
  enforceAuthLock(scopeKey);

  if (!adminToken) {
    return;
  }

  const header = request.headers["x-admin-token"];
  if (typeof header !== "string" || header !== adminToken) {
    recordAuthFailure(scopeKey);
    throw new Error("Missing or invalid admin token");
  }

  clearAuthFailure(scopeKey);
}

function createExternalApiKey(): { plain: string; hash: string; prefix: string } {
  const raw = crypto.randomBytes(32).toString("base64url");
  const plain = `vmesh_pk_${raw}`;
  return {
    plain,
    hash: sha256Hex(plain),
    prefix: plain.slice(0, 16),
  };
}

function authenticateProject(request: RequestLike): { projectId: string; keyId: string } {
  const scopeKey = authScope("project", request);
  enforceAuthLock(scopeKey);

  const apiKey = request.headers["x-api-key"];
  if (!apiKey || typeof apiKey !== "string") {
    recordAuthFailure(scopeKey);
    throw new Error("Missing x-api-key");
  }

  const keyHash = sha256Hex(apiKey);
  const key = db
    .prepare("SELECT id, project_id, is_active FROM api_keys WHERE key_hash = ?")
    .get(keyHash) as { id: string; project_id: string; is_active: number } | undefined;

  if (!key || key.is_active !== 1) {
    recordAuthFailure(scopeKey);
    throw new Error("Invalid API key");
  }

  const project = db.prepare("SELECT id, status FROM projects WHERE id = ?").get(key.project_id) as
    | { id: string; status: string }
    | undefined;

  if (!project || project.status !== "ACTIVE") {
    recordAuthFailure(scopeKey);
    throw new Error("Project is not active");
  }

  db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(Date.now(), key.id);
  clearAuthFailure(scopeKey);
  return { projectId: project.id, keyId: key.id };
}

function localSubnetBase(): string | null {
  const interfaces = os.networkInterfaces();
  for (const addresses of Object.values(interfaces)) {
    for (const addr of addresses ?? []) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      const octets = addr.address.split(".");
      if (octets.length === 4) {
        return `${octets[0]}.${octets[1]}.${octets[2]}`;
      }
    }
  }
  return null;
}

async function arpNeighbors(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const { stdout } = await execAsync("arp -a");
    const lines = stdout.split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F\-:]{11,20})\s+/);
      if (m) {
        map.set(m[1], m[2].replace(/-/g, ":").toUpperCase());
      }
    }
  } catch {
    // Ignore ARP failures and continue with probe-only discovery.
  }
  return map;
}

function getHealthyNodes(excludeNodeIds: string[] = []) {
  const rows = db
    .prepare(
      "SELECT id, free_bytes, capacity_bytes, base_url, status, approved, last_heartbeat FROM nodes WHERE approved = 1"
    )
    .all() as Array<{
    id: string;
    free_bytes: number;
    capacity_bytes: number;
    base_url: string;
    status: string;
    approved: number;
    last_heartbeat: number;
  }>;

  return rows
    .filter((r) => r.status === "ONLINE" && isNodeOnline(r.last_heartbeat) && !excludeNodeIds.includes(r.id))
    .sort((a, b) => b.free_bytes - a.free_bytes);
}

function choosePrimaryReplica() {
  const candidates = getHealthyNodes();
  if (candidates.length < 2) {
    throw new Error("At least two healthy nodes are required");
  }

  const top = candidates.slice(0, Math.min(candidates.length, 6));
  const primary = top[Math.floor(Math.random() * top.length)];
  const replicaPool = top.filter((n) => n.id !== primary.id);
  const replica = replicaPool[Math.floor(Math.random() * replicaPool.length)];

  return { primary, replica };
}

async function callVaultStore(fileId: string, decryptionKey: string): Promise<string> {
  const response = await fetch(`${vaultUrl}/v1/keys`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${vaultToken}`,
    },
    body: JSON.stringify({ fileId, decryptionKey }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Vault store failed: ${response.status} ${body}`);
  }

  const payload = (await response.json()) as { keyReference: string };
  return payload.keyReference;
}

async function triggerReplication(sourceNodeId: string, shardId: string, targetNodeId: string) {
  const source = db.prepare("SELECT id, base_url FROM nodes WHERE id = ?").get(sourceNodeId) as
    | { id: string; base_url: string }
    | undefined;
  const target = db.prepare("SELECT id, base_url FROM nodes WHERE id = ?").get(targetNodeId) as
    | { id: string; base_url: string }
    | undefined;

  if (!source || !target) {
    throw new Error("Source or target node missing for replication");
  }

  const shard = db.prepare("SELECT hash, file_id FROM shards WHERE id = ?").get(shardId) as
    | { hash: string; file_id: string }
    | undefined;
  if (!shard) {
    throw new Error("Shard not found for replication trigger");
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const replicateToken = signPayload(
    {
      op: "replicate",
      shardId,
      nodeId: sourceNodeId,
      targetNodeId,
      shardHash: shard.hash,
      fileId: shard.file_id,
      exp: nowSec + defaultUrlTtl,
    },
    signingSecret
  );

  const startToken = signPayload(
    {
      op: "replicate-start",
      shardId,
      nodeId: sourceNodeId,
      targetNodeId,
      targetBaseUrl: target.base_url,
      shardHash: shard.hash,
      fileId: shard.file_id,
      exp: nowSec + defaultUrlTtl,
    },
    internalReplicationSecret
  );

  const response = await fetch(`${source.base_url}/v1/internal/replicate/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ startToken, replicateToken }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Replication trigger failed: ${response.status} ${body}`);
  }
}

app.get("/health", async () => ({ status: "ok", service: "orchestrator" }));

const createProjectSchema = z.object({
  name: z.string().min(2).max(120),
});

app.post("/api/projects", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const parsed = createProjectSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const projectId = randomId("proj");
  const now = Date.now();
  db.prepare("INSERT INTO projects(id, name, status, created_at, updated_at) VALUES (?, ?, 'ACTIVE', ?, ?)").run(
    projectId,
    parsed.data.name,
    now,
    now
  );

  const generated = createExternalApiKey();
  db.prepare("INSERT INTO api_keys(id, project_id, key_hash, key_prefix, created_at) VALUES (?, ?, ?, ?, ?)").run(
    randomId("pkey"),
    projectId,
    generated.hash,
    generated.prefix,
    now
  );

  return reply.code(201).send({ projectId, name: parsed.data.name, apiKey: generated.plain });
});

app.get("/api/projects", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const rows = db
    .prepare(
      `SELECT p.id, p.name, p.status, p.created_at,
              COALESCE((SELECT COUNT(*) FROM files f WHERE f.project_id = p.id), 0) as files_count,
              COALESCE((SELECT COUNT(*) FROM api_keys k WHERE k.project_id = p.id AND k.is_active = 1), 0) as active_keys
       FROM projects p
       ORDER BY p.created_at DESC`
    )
    .all() as Array<{
    id: string;
    name: string;
    status: string;
    created_at: number;
    files_count: number;
    active_keys: number;
  }>;

  return { projects: rows };
});

app.post("/api/projects/:projectId/keys", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const projectId = (request.params as { projectId: string }).projectId;
  const exists = db.prepare("SELECT id FROM projects WHERE id = ?").get(projectId) as { id: string } | undefined;
  if (!exists) {
    return reply.code(404).send({ error: "Project not found" });
  }

  const generated = createExternalApiKey();
  db.prepare("INSERT INTO api_keys(id, project_id, key_hash, key_prefix, created_at) VALUES (?, ?, ?, ?, ?)").run(
    randomId("pkey"),
    projectId,
    generated.hash,
    generated.prefix,
    Date.now()
  );

  return reply.code(201).send({ projectId, apiKey: generated.plain });
});

app.get("/api/projects/:projectId/keys", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const projectId = (request.params as { projectId: string }).projectId;
  const rows = db
    .prepare("SELECT id, key_prefix, is_active, created_at, last_used_at FROM api_keys WHERE project_id = ? ORDER BY created_at DESC")
    .all(projectId) as Array<{
    id: string;
    key_prefix: string;
    is_active: number;
    created_at: number;
    last_used_at: number | null;
  }>;

  return { keys: rows };
});

app.post("/api/projects/:projectId/keys/rotate", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const projectId = (request.params as { projectId: string }).projectId;
  const exists = db.prepare("SELECT id FROM projects WHERE id = ?").get(projectId) as { id: string } | undefined;
  if (!exists) {
    return reply.code(404).send({ error: "Project not found" });
  }

  db.prepare("UPDATE api_keys SET is_active = 0 WHERE project_id = ? AND is_active = 1").run(projectId);
  const generated = createExternalApiKey();
  db.prepare("INSERT INTO api_keys(id, project_id, key_hash, key_prefix, created_at) VALUES (?, ?, ?, ?, ?)").run(
    randomId("pkey"),
    projectId,
    generated.hash,
    generated.prefix,
    Date.now()
  );

  return { projectId, apiKey: generated.plain };
});

app.post("/api/projects/:projectId/keys/:keyId/revoke", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const { projectId, keyId } = request.params as { projectId: string; keyId: string };
  const result = db.prepare("UPDATE api_keys SET is_active = 0 WHERE id = ? AND project_id = ?").run(keyId, projectId);
  if (result.changes === 0) {
    return reply.code(404).send({ error: "Key not found" });
  }

  return { ok: true };
});

const networkScanSchema = z.object({
  subnetBase: z.string().regex(/^\d+\.\d+\.\d+$/).optional(),
  probeNodePort: z.number().int().min(1).max(65535).default(9001),
});

app.post("/api/network/scan", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const parsed = networkScanSchema.safeParse(request.body ?? {});
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const subnet = parsed.data.subnetBase ?? localSubnetBase();
  if (!subnet) {
    return reply.code(400).send({ error: "Unable to infer local subnet; provide subnetBase" });
  }

  const arp = await arpNeighbors();
  const discovered = new Map<string, { ip: string; mac: string; status: "online" | "offline"; hasNodeAgent: boolean; nodeName: string }>();

  for (let i = 1; i <= 254; i += 1) {
    const ip = `${subnet}.${i}`;
    discovered.set(ip, {
      ip,
      mac: arp.get(ip) ?? "UNKNOWN",
      status: arp.has(ip) ? "online" : "offline",
      hasNodeAgent: false,
      nodeName: `host-${i}`,
    });
  }

  const ips = [...discovered.keys()];
  const chunkSize = 32;
  for (let i = 0; i < ips.length; i += chunkSize) {
    const chunk = ips.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async (ip) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 350);
        try {
          const response = await fetch(`http://${ip}:${parsed.data.probeNodePort}/health`, { signal: controller.signal });
          if (response.ok) {
            const payload = (await response.json()) as { service?: string };
            if (payload.service === "storage-node") {
              const row = discovered.get(ip);
              if (row) {
                row.status = "online";
                row.hasNodeAgent = true;
                row.nodeName = `node-${ip.split(".").at(-1)}`;
              }
            }
          }
        } catch {
          // Ignore probe failures.
        } finally {
          clearTimeout(timeout);
        }
      })
    );
  }

  const joinedNodes = db.prepare("SELECT id, name, base_url FROM nodes").all() as Array<{ id: string; name: string; base_url: string }>;
  const byIp = new Map<string, { id: string; name: string }>();
  for (const node of joinedNodes) {
    try {
      const url = new URL(node.base_url);
      byIp.set(url.hostname, { id: node.id, name: node.name });
    } catch {
      // Ignore malformed URLs.
    }
  }

  const devices = [...discovered.values()]
    .filter((d) => d.status === "online" || d.hasNodeAgent)
    .map((d) => {
      const joined = byIp.get(d.ip);
      return {
        id: joined?.id ?? `scan-${d.ip.replace(/\./g, "-")}`,
        name: joined?.name ?? d.nodeName,
        ip: d.ip,
        mac: d.mac,
        status: d.status,
        approved: !!joined,
        hasNodeAgent: d.hasNodeAgent,
      };
    });

  return { subnet, devices };
});

const createJoinCodeSchema = z.object({
  expiresInSeconds: z.number().int().min(60).max(86400).default(3600),
});

app.post("/api/join-codes", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const parsed = createJoinCodeSchema.safeParse(request.body ?? {});
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const code = generateJoinCode();
  const now = Date.now();
  const expires = now + parsed.data.expiresInSeconds * 1000;
  db.prepare("INSERT INTO join_codes(code, expires_at, created_at) VALUES (?, ?, ?)").run(code, expires, now);
  return reply.code(201).send({ code, expiresAt: expires });
});

const challengeSchema = z.object({
  name: z.string().min(1),
  publicKey: z.string().min(64),
  baseUrl: z.string().url(),
  capacityBytes: z.number().int().positive(),
  freeBytes: z.number().int().nonnegative(),
  joinCode: z.string().optional(),
});

app.post("/api/nodes/join/challenge", async (request, reply) => {
  const parsed = challengeSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid node challenge payload", details: parsed.error.flatten() });
  }

  if (requireJoinCode && !parsed.data.joinCode) {
    return reply.code(403).send({ error: "Join code is required" });
  }

  if (parsed.data.joinCode) {
    const joinCode = db.prepare("SELECT code, expires_at, used_by FROM join_codes WHERE code = ?").get(parsed.data.joinCode) as
      | { code: string; expires_at: number; used_by: string | null }
      | undefined;
    if (!joinCode || joinCode.expires_at < Date.now() || joinCode.used_by) {
      return reply.code(403).send({ error: "Invalid or expired join code" });
    }
  }

  const challenge: ChallengeEntry = {
    challengeId: randomId("chall"),
    nonce: randomNonce(32),
    createdAt: Date.now(),
    publicKey: parsed.data.publicKey,
    name: parsed.data.name,
    capacityBytes: parsed.data.capacityBytes,
    freeBytes: parsed.data.freeBytes,
    baseUrl: parsed.data.baseUrl,
    joinCode: parsed.data.joinCode,
  };

  joinChallenges.set(challenge.challengeId, challenge);
  return reply.send({ challengeId: challenge.challengeId, nonce: challenge.nonce, expiresInSeconds: 60 });
});

const verifyJoinSchema = z.object({
  challengeId: z.string().min(1),
  signature: z.string().min(32),
});

app.post("/api/nodes/join/verify", async (request, reply) => {
  const parsed = verifyJoinSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const challenge = joinChallenges.get(parsed.data.challengeId);
  if (!challenge) {
    return reply.code(404).send({ error: "Challenge not found" });
  }

  if (Date.now() - challenge.createdAt > 60_000) {
    joinChallenges.delete(challenge.challengeId);
    return reply.code(410).send({ error: "Challenge expired" });
  }

  const verifier = crypto.createVerify("SHA256");
  verifier.update(challenge.nonce);
  verifier.end();

  const ok = verifier.verify(challenge.publicKey, Buffer.from(parsed.data.signature, "base64"));
  if (!ok) {
    return reply.code(403).send({ error: "Signature verification failed" });
  }

  const existing = db.prepare("SELECT id FROM nodes WHERE public_key = ?").get(challenge.publicKey) as { id: string } | undefined;
  const nodeId = existing?.id ?? randomId("node");
  const token = signNodeJwt(nodeId);
  const now = Date.now();

  db.prepare(
    `INSERT INTO nodes(id, name, public_key, capacity_bytes, free_bytes, status, last_heartbeat, approved, base_url, auth_token_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       capacity_bytes = excluded.capacity_bytes,
       free_bytes = excluded.free_bytes,
       status = excluded.status,
       last_heartbeat = excluded.last_heartbeat,
       approved = excluded.approved,
       base_url = excluded.base_url,
       auth_token_hash = excluded.auth_token_hash,
       updated_at = excluded.updated_at`
  ).run(
    nodeId,
    challenge.name,
    challenge.publicKey,
    challenge.capacityBytes,
    challenge.freeBytes,
    "ONLINE",
    now,
    1,
    challenge.baseUrl,
    hashToken(token),
    now,
    now
  );

  if (challenge.joinCode) {
    db.prepare("UPDATE join_codes SET used_by = ? WHERE code = ?").run(nodeId, challenge.joinCode);
  }

  joinChallenges.delete(challenge.challengeId);
  return reply.send({ nodeId, token, orchestratorUrl });
});

app.post("/api/nodes/heartbeat", async (request, reply) => {
  let auth;
  try {
    auth = authenticateNode(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const schema = z.object({
    freeBytes: z.number().int().nonnegative(),
    capacityBytes: z.number().int().positive(),
  });

  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  db.prepare(
    "UPDATE nodes SET free_bytes = ?, capacity_bytes = ?, status = 'ONLINE', last_heartbeat = ?, updated_at = ? WHERE id = ?"
  ).run(parsed.data.freeBytes, parsed.data.capacityBytes, Date.now(), Date.now(), auth.nodeId);

  return { ok: true, nodeId: auth.nodeId };
});

app.get("/api/nodes", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const rows = db
    .prepare(
      `SELECT n.id, n.name, n.base_url, n.capacity_bytes, n.free_bytes, n.status, n.last_heartbeat,
              COALESCE(SUM(CASE WHEN s.primary_node_id = n.id OR s.replica_node_id = n.id THEN 1 ELSE 0 END), 0) as shard_count
       FROM nodes n
       LEFT JOIN shards s ON s.primary_node_id = n.id OR s.replica_node_id = n.id
       GROUP BY n.id`
    )
    .all() as Array<{
    id: string;
    name: string;
    base_url: string;
    capacity_bytes: number;
    free_bytes: number;
    status: string;
    last_heartbeat: number;
    shard_count: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    capacityBytes: row.capacity_bytes,
    freeBytes: row.free_bytes,
    status: isNodeOnline(row.last_heartbeat) ? row.status : "OFFLINE",
    lastHeartbeat: row.last_heartbeat,
    shardCount: row.shard_count,
  }));
});

app.post("/api/nodes/:nodeId/approve", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const nodeId = (request.params as { nodeId: string }).nodeId;
  const result = db.prepare("UPDATE nodes SET approved = 1, updated_at = ? WHERE id = ?").run(Date.now(), nodeId);
  if (result.changes === 0) {
    return reply.code(404).send({ error: "Node not found" });
  }
  return { ok: true };
});

app.post("/api/nodes/:nodeId/token/rotate", async (request, reply) => {
  try {
    requireAdmin(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const nodeId = (request.params as { nodeId: string }).nodeId;
  const exists = db.prepare("SELECT id FROM nodes WHERE id = ?").get(nodeId) as { id: string } | undefined;
  if (!exists) {
    return reply.code(404).send({ error: "Node not found" });
  }

  const token = signNodeJwt(nodeId);
  db.prepare("UPDATE nodes SET auth_token_hash = ?, updated_at = ? WHERE id = ?").run(hashToken(token), Date.now(), nodeId);
  return { nodeId, token };
});

const initUploadSchema = z.object({
  externalFileId: z.string().min(1),
  playbackStart: z.number().int().positive(),
  playbackEnd: z.number().int().positive(),
  totalShards: z.number().int().positive().max(100_000),
});

app.post("/api/uploads/init", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const parsed = initUploadSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  if (parsed.data.playbackStart >= parsed.data.playbackEnd) {
    return reply.code(400).send({ error: "playbackStart must be before playbackEnd" });
  }

  const now = Date.now();
  const fileId = randomId("file");
  const sessionId = randomId("up");

  db.prepare(
    "INSERT INTO files(id, external_id, project_id, playback_start, playback_end, total_shards, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    fileId,
    parsed.data.externalFileId,
    projectAuth.projectId,
    parsed.data.playbackStart,
    parsed.data.playbackEnd,
    parsed.data.totalShards,
    "UPLOADING",
    now,
    now
  );

  db.prepare("INSERT INTO upload_sessions(id, file_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
    sessionId,
    fileId,
    "UPLOADING",
    now,
    now
  );

  return reply.code(201).send({ fileId, sessionId, status: "UPLOADING" });
});

const keySchema = z.object({ decryptionKey: z.string().min(1) });

app.post("/api/files/:fileId/key", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const fileId = (request.params as { fileId: string }).fileId;
  const parsed = keySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const file = db
    .prepare("SELECT id FROM files WHERE id = ? AND project_id = ?")
    .get(fileId, projectAuth.projectId) as { id: string } | undefined;
  if (!file) {
    return reply.code(404).send({ error: "File not found" });
  }

  try {
    const keyReference = await callVaultStore(fileId, parsed.data.decryptionKey);
    db.prepare("UPDATE files SET key_reference = ?, updated_at = ? WHERE id = ?").run(keyReference, Date.now(), fileId);
    return { keyReference };
  } catch (err) {
    return reply.code(502).send({ error: (err as Error).message });
  }
});

const manifestSchema = z.object({
  externalFileId: z.string().min(1),
  totalShards: z.number().int().positive(),
  playbackStart: z.number().int().positive(),
  playbackEnd: z.number().int().positive(),
  shards: z
    .array(
      z.object({
        shardIndex: z.number().int().nonnegative(),
        hash: z.string().regex(/^[a-f0-9]{64}$/i),
        sizeBytes: z.number().int().positive(),
      })
    )
    .min(1),
});

app.post("/api/uploads/:sessionId/manifest", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const sessionId = (request.params as { sessionId: string }).sessionId;
  const parsed = manifestSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  if (parsed.data.playbackStart >= parsed.data.playbackEnd) {
    return reply.code(400).send({ error: "Invalid playback window" });
  }

  const session = db.prepare("SELECT id, file_id FROM upload_sessions WHERE id = ?").get(sessionId) as
    | { id: string; file_id: string }
    | undefined;
  if (!session) {
    return reply.code(404).send({ error: "Upload session not found" });
  }

  const fileForProject = db
    .prepare("SELECT id FROM files WHERE id = ? AND project_id = ?")
    .get(session.file_id, projectAuth.projectId) as { id: string } | undefined;
  if (!fileForProject) {
    return reply.code(404).send({ error: "Upload session not found for this project" });
  }

  if (parsed.data.shards.length !== parsed.data.totalShards) {
    return reply.code(400).send({ error: "totalShards does not match shards length" });
  }

  const uniqueIndexes = new Set(parsed.data.shards.map((s) => s.shardIndex));
  if (uniqueIndexes.size !== parsed.data.shards.length) {
    return reply.code(400).send({ error: "Duplicate shardIndex values detected" });
  }

  const now = Date.now();
  db.prepare(
    "UPDATE files SET external_id = ?, playback_start = ?, playback_end = ?, total_shards = ?, updated_at = ? WHERE id = ?"
  ).run(parsed.data.externalFileId, parsed.data.playbackStart, parsed.data.playbackEnd, parsed.data.totalShards, now, session.file_id);

  const insertShard = db.prepare(
    `INSERT INTO shards(id, file_id, shard_index, hash, size_bytes, status, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(file_id, shard_index) DO UPDATE SET
       hash = excluded.hash,
       size_bytes = excluded.size_bytes,
       status = excluded.status,
       updated_at = excluded.updated_at`
  );

  const tx = db.transaction(() => {
    for (const shard of parsed.data.shards) {
      const shardId = randomId("shard");
      insertShard.run(shardId, session.file_id, shard.shardIndex, shard.hash.toLowerCase(), shard.sizeBytes, "PENDING", now);
    }
  });

  tx();
  db.prepare("INSERT INTO manifests(id, file_id, project_id, manifest_json, created_at) VALUES (?, ?, ?, ?, ?)").run(
    randomId("manifest"),
    session.file_id,
    projectAuth.projectId,
    JSON.stringify(parsed.data),
    now
  );

  return { ok: true, fileId: session.file_id };
});

app.post("/api/uploads/:sessionId/shards/:shardIndex/request-upload", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const { sessionId, shardIndex } = request.params as { sessionId: string; shardIndex: string };

  const session = db.prepare("SELECT id, file_id FROM upload_sessions WHERE id = ?").get(sessionId) as
    | { id: string; file_id: string }
    | undefined;
  if (!session) {
    return reply.code(404).send({ error: "Upload session not found" });
  }

  const projectFile = db
    .prepare("SELECT id FROM files WHERE id = ? AND project_id = ?")
    .get(session.file_id, projectAuth.projectId) as { id: string } | undefined;
  if (!projectFile) {
    return reply.code(404).send({ error: "Upload session not found for this project" });
  }

  const shard = db.prepare("SELECT * FROM shards WHERE file_id = ? AND shard_index = ?").get(session.file_id, Number(shardIndex)) as
    | {
        id: string;
        hash: string;
      }
    | undefined;

  if (!shard) {
    return reply.code(404).send({ error: "Shard not found in manifest" });
  }

  try {
    const { primary, replica } = choosePrimaryReplica();
    const nowSec = Math.floor(Date.now() / 1000);
    const tokenId = randomId("utok");
    db.prepare("INSERT INTO upload_tokens(id, shard_id, node_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)").run(
      tokenId,
      shard.id,
      primary.id,
      (nowSec + defaultUrlTtl) * 1000,
      Date.now()
    );

    const token = signPayload(
      {
        tokenId,
        shardId: shard.id,
        nodeId: primary.id,
        replicaNodeId: replica.id,
        shardHash: shard.hash,
        fileId: session.file_id,
        op: "upload",
        exp: nowSec + defaultUrlTtl,
      },
      signingSecret
    );

    db.prepare(
      "UPDATE shards SET primary_node_id = ?, replica_node_id = ?, status = 'ASSIGNED', updated_at = ? WHERE id = ?"
    ).run(primary.id, replica.id, Date.now(), shard.id);

    return {
      shardId: shard.id,
      primaryNodeId: primary.id,
      replicaNodeId: replica.id,
      uploadUrl: `${primary.base_url}/v1/shards/${shard.id}/upload?token=${encodeURIComponent(token)}`,
      expiresInSeconds: defaultUrlTtl,
    };
  } catch (err) {
    return reply.code(409).send({ error: (err as Error).message });
  }
});

app.post("/api/internal/shards/:shardId/ingested", async (request, reply) => {
  let auth;
  try {
    auth = authenticateNode(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const shardId = (request.params as { shardId: string }).shardId;
  const schema = z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/i), bytes: z.number().int().positive() });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  const shard = db.prepare("SELECT * FROM shards WHERE id = ?").get(shardId) as
    | {
        id: string;
        hash: string;
        primary_node_id: string | null;
        replica_node_id: string | null;
        primary_stored: number;
        replica_stored: number;
      }
    | undefined;

  if (!shard) {
    return reply.code(404).send({ error: "Shard not found" });
  }

  if (shard.hash !== parsed.data.sha256.toLowerCase()) {
    return reply.code(409).send({ error: "Hash mismatch against manifest" });
  }

  let primaryStored = shard.primary_stored;
  let replicaStored = shard.replica_stored;

  if (auth.nodeId === shard.primary_node_id) {
    primaryStored = 1;
  }
  if (auth.nodeId === shard.replica_node_id) {
    replicaStored = 1;
  }

  const status = primaryStored && replicaStored ? "STORED" : "REPLICATING";
  db.prepare("UPDATE shards SET primary_stored = ?, replica_stored = ?, status = ?, updated_at = ? WHERE id = ?").run(
    primaryStored,
    replicaStored,
    status,
    Date.now(),
    shardId
  );

  if (auth.nodeId === shard.primary_node_id && !replicaStored && shard.replica_node_id) {
    try {
      await triggerReplication(auth.nodeId, shardId, shard.replica_node_id);
    } catch (err) {
      app.log.error({ err }, "Failed to trigger immediate replication");
    }
  }

  return { ok: true, status };
});

app.post("/api/internal/upload-tokens/consume", async (request, reply) => {
  let auth;
  try {
    auth = authenticateNode(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const schema = z.object({
    tokenId: z.string().min(1),
    shardId: z.string().min(1),
    nodeId: z.string().min(1),
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: parsed.error.flatten() });
  }

  if (parsed.data.nodeId !== auth.nodeId) {
    return reply.code(403).send({ error: "Node mismatch for token consume" });
  }

  const token = db
    .prepare("SELECT id, shard_id, node_id, expires_at, used_at FROM upload_tokens WHERE id = ?")
    .get(parsed.data.tokenId) as
    | { id: string; shard_id: string; node_id: string; expires_at: number; used_at: number | null }
    | undefined;

  if (!token) {
    return reply.code(404).send({ error: "Upload token not found" });
  }

  if (token.shard_id !== parsed.data.shardId || token.node_id !== parsed.data.nodeId) {
    return reply.code(403).send({ error: "Upload token binding mismatch" });
  }

  if (token.expires_at < Date.now()) {
    return reply.code(410).send({ error: "Upload token expired" });
  }

  if (token.used_at) {
    return reply.code(409).send({ error: "Upload token already used" });
  }

  db.prepare("UPDATE upload_tokens SET used_at = ? WHERE id = ?").run(Date.now(), token.id);
  return { ok: true };
});

app.post("/api/uploads/:sessionId/complete", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const sessionId = (request.params as { sessionId: string }).sessionId;
  const session = db.prepare("SELECT * FROM upload_sessions WHERE id = ?").get(sessionId) as
    | { id: string; file_id: string }
    | undefined;

  if (!session) {
    return reply.code(404).send({ error: "Session not found" });
  }

  const file = db.prepare("SELECT * FROM files WHERE id = ? AND project_id = ?").get(session.file_id, projectAuth.projectId) as
    | { id: string; key_reference: string | null; total_shards: number }
    | undefined;

  if (!file) {
    return reply.code(404).send({ error: "File not found" });
  }

  const incomplete = db
    .prepare("SELECT COUNT(*) as c FROM shards WHERE file_id = ? AND (primary_stored = 0 OR replica_stored = 0)")
    .get(file.id) as { c: number };
  const shardCount = db.prepare("SELECT COUNT(*) as c FROM shards WHERE file_id = ?").get(file.id) as { c: number };

  if (!file.key_reference) {
    return reply.code(409).send({ error: "Key reference missing" });
  }

  if (shardCount.c !== file.total_shards || incomplete.c > 0) {
    return reply.code(409).send({ error: "Not all shards are fully stored and replicated" });
  }

  db.prepare("UPDATE files SET status = 'ACTIVE', updated_at = ? WHERE id = ?").run(Date.now(), file.id);
  db.prepare("UPDATE upload_sessions SET status = 'COMPLETED', updated_at = ? WHERE id = ?").run(Date.now(), sessionId);

  return { ok: true, fileId: file.id, status: "ACTIVE" };
});

app.get("/api/files/:fileId/retrieve", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const fileId = (request.params as { fileId: string }).fileId;
  const file = db.prepare("SELECT * FROM files WHERE id = ? AND project_id = ?").get(fileId, projectAuth.projectId) as
    | {
        id: string;
        status: string;
        playback_start: number;
        playback_end: number;
      }
    | undefined;

  if (!file) {
    return reply.code(404).send({ error: "File not found" });
  }

  if (file.status !== "ACTIVE") {
    return reply.code(409).send({ error: "File is not active" });
  }

  const now = Date.now();
  if (now < file.playback_start || now > file.playback_end) {
    return reply.code(403).send({ error: "Playback window violation" });
  }

  const shards = db.prepare("SELECT * FROM shards WHERE file_id = ? ORDER BY shard_index ASC").all(fileId) as Array<{
    id: string;
    shard_index: number;
    hash: string;
    primary_node_id: string | null;
    replica_node_id: string | null;
  }>;

  const nodes = db.prepare("SELECT id, base_url, status, last_heartbeat FROM nodes").all() as Array<{
    id: string;
    base_url: string;
    status: string;
    last_heartbeat: number;
  }>;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const nowSec = Math.floor(Date.now() / 1000);
  const urls = shards.map((shard) => {
    const primary = shard.primary_node_id ? nodeById.get(shard.primary_node_id) : undefined;
    const replica = shard.replica_node_id ? nodeById.get(shard.replica_node_id) : undefined;

    const primaryHealthy = !!primary && primary.status === "ONLINE" && isNodeOnline(primary.last_heartbeat);
    const replicaHealthy = !!replica && replica.status === "ONLINE" && isNodeOnline(replica.last_heartbeat);

    const selected = primaryHealthy ? primary : replicaHealthy ? replica : undefined;
    if (!selected) {
      throw new Error(`No healthy node for shard ${shard.id}`);
    }

    const token = signPayload(
      {
        shardId: shard.id,
        nodeId: selected.id,
        op: "download",
        fileId,
        shardHash: shard.hash,
        exp: nowSec + defaultUrlTtl,
      },
      signingSecret
    );

    return {
      shardId: shard.id,
      shardIndex: shard.shard_index,
      sha256: shard.hash,
      nodeId: selected.id,
      downloadUrl: `${selected.base_url}/v1/shards/${shard.id}/download?token=${encodeURIComponent(token)}`,
    };
  });

  return { fileId, shards: urls };
});

app.get("/api/files/:fileId/manifest", async (request, reply) => {
  let projectAuth;
  try {
    projectAuth = authenticateProject(request);
  } catch (err) {
    return reply.code(401).send({ error: (err as Error).message });
  }

  const fileId = (request.params as { fileId: string }).fileId;
  const row = db
    .prepare(
      "SELECT m.id, m.manifest_json, m.created_at FROM manifests m WHERE m.file_id = ? AND m.project_id = ? ORDER BY m.created_at DESC LIMIT 1"
    )
    .get(fileId, projectAuth.projectId) as { id: string; manifest_json: string; created_at: number } | undefined;

  if (!row) {
    return reply.code(404).send({ error: "Manifest not found" });
  }

  return {
    manifestId: row.id,
    fileId,
    createdAt: row.created_at,
    manifest: JSON.parse(row.manifest_json),
  };
});

app.get("/api/topology", async () => {
  const nodes = db.prepare("SELECT * FROM nodes ORDER BY created_at ASC").all() as Array<{
    id: string;
    name: string;
    base_url: string;
    capacity_bytes: number;
    free_bytes: number;
    status: string;
    last_heartbeat: number;
  }>;

  const rows = nodes.map((n) => {
    const activeShards = db
      .prepare("SELECT COUNT(*) as c FROM shards WHERE primary_node_id = ? OR replica_node_id = ?")
      .get(n.id, n.id) as { c: number };
    const online = n.status === "ONLINE" && isNodeOnline(n.last_heartbeat);
    return {
      id: n.id,
      name: n.name,
      ip: n.base_url,
      status: online ? "healthy" : "offline",
      storageTotal: Math.round(n.capacity_bytes / 1024 / 1024 / 1024),
      storageUsed: Math.max(0, Math.round((n.capacity_bytes - n.free_bytes) / 1024 / 1024 / 1024)),
      activeShards: activeShards.c,
      lastHeartbeat: `${Math.max(0, Math.round((Date.now() - n.last_heartbeat) / 1000))}s ago`,
      replicationStatus: online ? "synced" : "stale",
    };
  });

  return { nodes: rows };
});

async function runHealthMonitor() {
  const rows = db.prepare("SELECT id, last_heartbeat FROM nodes WHERE status != 'OFFLINE'").all() as Array<{
    id: string;
    last_heartbeat: number;
  }>;

  for (const row of rows) {
    if (!isNodeOnline(row.last_heartbeat)) {
      db.prepare("UPDATE nodes SET status = 'OFFLINE', updated_at = ? WHERE id = ?").run(Date.now(), row.id);
      app.log.warn(`Node marked OFFLINE: ${row.id}`);
    }
  }
}

async function runSelfHealing() {
  const affected = db
    .prepare(
      `SELECT s.* FROM shards s
       LEFT JOIN nodes p ON p.id = s.primary_node_id
       LEFT JOIN nodes r ON r.id = s.replica_node_id
       WHERE (p.id IS NOT NULL AND p.status = 'OFFLINE') OR (r.id IS NOT NULL AND r.status = 'OFFLINE')`
    )
    .all() as Array<{
    id: string;
    primary_node_id: string | null;
    replica_node_id: string | null;
    primary_stored: number;
    replica_stored: number;
  }>;

  for (const shard of affected) {
    const primary = shard.primary_node_id
      ? (db.prepare("SELECT id, status, last_heartbeat FROM nodes WHERE id = ?").get(shard.primary_node_id) as
          | { id: string; status: string; last_heartbeat: number }
          | undefined)
      : undefined;

    const replica = shard.replica_node_id
      ? (db.prepare("SELECT id, status, last_heartbeat FROM nodes WHERE id = ?").get(shard.replica_node_id) as
          | { id: string; status: string; last_heartbeat: number }
          | undefined)
      : undefined;

    const primaryHealthy = !!primary && primary.status === "ONLINE" && isNodeOnline(primary.last_heartbeat);
    const replicaHealthy = !!replica && replica.status === "ONLINE" && isNodeOnline(replica.last_heartbeat);

    let newPrimary = shard.primary_node_id;
    let newReplica = shard.replica_node_id;
    let primaryStored = shard.primary_stored;
    let replicaStored = shard.replica_stored;

    if (!primaryHealthy && replicaHealthy && shard.replica_node_id) {
      newPrimary = shard.replica_node_id;
      primaryStored = shard.replica_stored;
      newReplica = null;
      replicaStored = 0;
    }

    const healthyCandidates = getHealthyNodes([newPrimary ?? ""]);
    if (healthyCandidates.length > 0) {
      if (!newReplica || newReplica === newPrimary || !(replicaHealthy && newReplica === shard.replica_node_id)) {
        newReplica = healthyCandidates[0].id;
        replicaStored = 0;
      }
    }

    db.prepare(
      "UPDATE shards SET primary_node_id = ?, replica_node_id = ?, primary_stored = ?, replica_stored = ?, status = ?, updated_at = ? WHERE id = ?"
    ).run(newPrimary, newReplica, primaryStored, replicaStored, replicaStored ? "STORED" : "REPLICATING", Date.now(), shard.id);

    if (newPrimary && newReplica && newPrimary !== newReplica && primaryStored === 1 && replicaStored === 0) {
      try {
        await triggerReplication(newPrimary, shard.id, newReplica);
      } catch (err) {
        app.log.error({ err, shardId: shard.id }, "Self-healing replication trigger failed");
      }
    }
  }
}

setInterval(() => {
  runHealthMonitor().catch((err) => app.log.error({ err }, "Health monitor failed"));
}, 10_000);

setInterval(() => {
  runSelfHealing().catch((err) => app.log.error({ err }, "Self-healing loop failed"));
}, 15_000);

app.listen({ host, port }).then(() => {
  app.log.info(`Orchestrator listening on ${host}:${port}`);
});
