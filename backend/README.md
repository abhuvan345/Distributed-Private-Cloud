# VaultMesh Backend

Production-style zero-trust distributed shard storage control/data plane implementation.

## Services

- `orchestrator` (control plane): metadata, shard placement, signed URL generation, health, self-healing.
- `storage-node` (data plane): direct shard upload/download, stream hashing, replication, heartbeat.
- `vault` (key plane): encrypted decryption-key storage with AES-256-GCM.

## Guarantees implemented

- Orchestrator never stores shard bytes.
- Signed URL checks: operation, node identity, shard identity, expiry, signature.
- Upload and replication use streaming to disk with hash verification.
- Mandatory 1 primary + 1 replica assignment per shard.
- Node heartbeat and automatic OFFLINE detection.
- Automatic self-healing: promote healthy replica and re-replicate.
- Zero-trust challenge/response node join with RSA signatures.
- Database stores only key reference, never plaintext key.
- One-time upload tokens prevent signed URL replay.
- Optional admin token protects master/control endpoints.
- Optional mandatory join code blocks unauthorized node enrollment.
- Node shards are encrypted again at rest with per-node data keys.
- TLS-ready service mode for orchestrator, node, and vault.
- mTLS-ready node client mode for orchestrator communication.
- Auth abuse controls: IP rate limiting and temporary lockout after repeated auth failures.
- API key and node token rotation/revocation endpoints.

## Quick Start

1. Copy `.env.example` to `.env` and fill secure secrets.
2. Install dependencies:

```bash
cd backend
npm install
```

3. Start vault:

```bash
npm run dev:vault
```

4. Start orchestrator:

```bash
npm run dev:orchestrator
```

5. Start one or more nodes (per process, override env vars):

```bash
npm run dev:node
```

Example second node on a different terminal:

```bash
set NODE_PORT=9002
set NODE_BASE_URL=http://localhost:9002
set NODE_NAME=node-b
set NODE_DATA_DIR=./data/node-b
npm run dev:node
```

## Primary API Surface

### Orchestrator

Admin-protected endpoints (send `x-admin-token` when `ORCHESTRATOR_ADMIN_TOKEN` is set):

- `POST /api/projects`
- `GET /api/projects`
- `POST /api/projects/:projectId/keys`
- `GET /api/projects/:projectId/keys`
- `POST /api/projects/:projectId/keys/rotate`
- `POST /api/projects/:projectId/keys/:keyId/revoke`
- `POST /api/nodes/:nodeId/token/rotate`
- `POST /api/join-codes`
- `GET /api/nodes`
- `POST /api/nodes/:nodeId/approve`
- `POST /api/network/scan`

External project endpoints (send `x-api-key`):

- `POST /api/uploads/init`
- `POST /api/files/:fileId/key`
- `POST /api/uploads/:sessionId/manifest`
- `POST /api/uploads/:sessionId/shards/:shardIndex/request-upload`
- `POST /api/uploads/:sessionId/complete`
- `GET /api/files/:fileId/retrieve`
- `GET /api/files/:fileId/manifest`
- `POST /api/nodes/join/challenge`
- `POST /api/nodes/join/verify`
- `POST /api/nodes/heartbeat`
- `GET /api/nodes`
- `GET /api/topology`
- `POST /api/join-codes`

### Node

- `POST /v1/shards/:shardId/upload?token=...`
- `PUT /v1/shards/:shardId/replicate?token=...`
- `GET /v1/shards/:shardId/download?token=...`
- `POST /v1/internal/replicate/start`
- `POST /v1/node/join`
- `GET /v1/node/status`

### Vault

- `POST /v1/keys`
- `GET /v1/keys/:id/decrypt`

## Notes

- Use HTTPS, mTLS, and secret manager integration in production.
- Add rate limiting and API gateway auth for control-plane endpoints.
- Use PostgreSQL in production for HA metadata.
- Rotate `ORCHESTRATOR_ADMIN_TOKEN`, project API keys, and vault token regularly.

### Security Env Reference

- `ORCHESTRATOR_RATE_LIMIT_WINDOW_MS`, `ORCHESTRATOR_RATE_LIMIT_MAX`
- `ORCHESTRATOR_AUTH_FAIL_LOCK_MS`, `ORCHESTRATOR_AUTH_FAIL_MAX`
- `ORCHESTRATOR_TLS_ENABLED`, `ORCHESTRATOR_TLS_KEY_PATH`, `ORCHESTRATOR_TLS_CERT_PATH`
- `ORCHESTRATOR_MTLS_CA_PATH`, `ORCHESTRATOR_MTLS_REQUIRE_CLIENT_CERT`
- `NODE_TLS_ENABLED`, `NODE_TLS_KEY_PATH`, `NODE_TLS_CERT_PATH`
- `NODE_MTLS_CLIENT_CERT_PATH`, `NODE_MTLS_CLIENT_KEY_PATH`, `NODE_MTLS_CA_PATH`
- `VAULT_TLS_ENABLED`, `VAULT_TLS_KEY_PATH`, `VAULT_TLS_CERT_PATH`
