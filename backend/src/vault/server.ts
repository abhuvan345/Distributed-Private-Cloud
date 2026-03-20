import Fastify from "fastify";
import cors from "@fastify/cors";
import Database from "better-sqlite3";
import crypto from "crypto";
import { readFileSync } from "fs";
import { z } from "zod";
import { env, envNumber } from "../shared/config.js";
import { ensureHexKey, randomId } from "../shared/crypto.js";

const host = env("VAULT_HOST", "0.0.0.0");
const port = envNumber("VAULT_PORT", 8090);
const dbPath = env("VAULT_DB_PATH", "./data/vault.db");
const apiToken = env("VAULT_API_TOKEN");
const masterKey = ensureHexKey(env("VAULT_MASTER_KEY_HEX"), 32);
const tlsEnabled = env("VAULT_TLS_ENABLED", "false") === "true";
const tlsKeyPath = process.env.VAULT_TLS_KEY_PATH;
const tlsCertPath = process.env.VAULT_TLS_CERT_PATH;

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS keys (
    id TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    iv TEXT NOT NULL,
    auth_tag TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

const httpsOptions =
  tlsEnabled && tlsKeyPath && tlsCertPath
    ? {
        key: readFileSync(tlsKeyPath),
        cert: readFileSync(tlsCertPath),
      }
    : undefined;

const fastifyOptions: { logger: boolean; https?: unknown } = { logger: true };
if (httpsOptions) {
  fastifyOptions.https = httpsOptions;
}

const app = Fastify(fastifyOptions);
await app.register(cors, { origin: true });

app.addHook("onRequest", async (request, reply) => {
  if (request.url === "/health") {
    return;
  }

  const auth = request.headers.authorization;
  if (!auth?.startsWith("Bearer ")) {
    return reply.code(401).send({ error: "Missing bearer token" });
  }

  const token = auth.slice("Bearer ".length);
  if (token !== apiToken) {
    return reply.code(403).send({ error: "Invalid vault token" });
  }
});

app.get("/health", async () => ({ status: "ok", service: "vault" }));

const storeKeySchema = z.object({
  fileId: z.string().min(1),
  decryptionKey: z.string().min(1),
});

app.post("/v1/keys", async (request, reply) => {
  const parsed = storeKeySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "Invalid payload", details: parsed.error.flatten() });
  }

  const { fileId, decryptionKey } = parsed.data;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", masterKey, iv);
  const ciphertext = Buffer.concat([cipher.update(decryptionKey, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const id = randomId("vkey");
  const now = Date.now();

  db.prepare(
    `INSERT INTO keys (id, file_id, iv, auth_tag, ciphertext, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, fileId, iv.toString("base64"), authTag.toString("base64"), ciphertext.toString("base64"), now);

  return reply.code(201).send({ keyReference: id });
});

app.get("/v1/keys/:id/decrypt", async (request, reply) => {
  const id = (request.params as { id: string }).id;
  const row = db.prepare("SELECT * FROM keys WHERE id = ?").get(id) as
    | { iv: string; auth_tag: string; ciphertext: string }
    | undefined;

  if (!row) {
    return reply.code(404).send({ error: "Key not found" });
  }

  const decipher = crypto.createDecipheriv("aes-256-gcm", masterKey, Buffer.from(row.iv, "base64"));
  decipher.setAuthTag(Buffer.from(row.auth_tag, "base64"));

  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(row.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");

  return { decryptionKey: plaintext };
});

app.listen({ host, port }).then(() => {
  app.log.info(`Vault service listening on ${host}:${port}`);
});
