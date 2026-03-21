# VaultMesh Lab Testing Guide

This guide covers the full lab flow from GitHub clone to end-to-end testing.

## Quick Commands

Start full lab test stack:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-lab-test.ps1
```

Stop full lab test stack:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-stop-lab-test.ps1
```

For deep architecture/deployment notes, see [LAB_IMPLEMENTATION_STEP_BY_STEP.md](LAB_IMPLEMENTATION_STEP_BY_STEP.md).
For desktop app details, see [desktop-app/README.md](desktop-app/README.md).

## 1. Prerequisites

Install on every machine that will run VaultMesh components:

- Windows PowerShell 5.1+
- Node.js LTS (npm included)
- Git

## 2. Clone from GitHub

Run on master and worker machines:

```powershell
git clone <REPO_URL> vaultMesh
cd vaultMesh
```

If the repo is copied by USB/shared drive instead of cloning, ensure folder name and structure remain unchanged.

## 3. Install Dependencies

From repo root:

```powershell
cd backend
npm install
cd ..\frontend
npm install
cd ..\desktop-app
npm install
cd ..
```

## 4. Configure Environment

Verify these files exist and are configured:

- backend/.env
- frontend/.env

Minimum checks:

- frontend/.env has VITE_ORCHESTRATOR_URL and VITE_NODE_URL.
- frontend/.env VITE_ADMIN_TOKEN matches backend/.env ORCHESTRATOR_ADMIN_TOKEN.
- backend/.env has the security secrets/tokens required by orchestrator/node/vault.

## 5. Master Machine Start Options

Use one of the following methods.

### Option 0: One-Click Full Test (fastest for lab demos)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-lab-test.ps1
```

This single command does all of the following:

- Ensures dependencies (backend/frontend/CinemaShield) on first run
- Starts VaultMesh services (vault, orchestrator, node-a, node-b, frontend)
- Bootstraps project API key and join code
- Starts CinemaShield with VaultMesh bridge env values
- Opens VaultMesh dashboard and CinemaShield producer/theatre pages

To stop everything with one command:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-stop-lab-test.ps1
```

### Option A: Desktop App (recommended)

1. Open VaultMesh Lab desktop app.
2. Click Node.js Setup Helper if needed.
3. Click One-Click Master Profile.
4. Use Bootstrap + Export JSON to generate/share test credentials for the session.

### Option B: Script

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-lab-master.ps1
```

This launches vault, orchestrator, two local nodes, and frontend.

Important:

- Frontend is expected on 8080, but if that port is already occupied, Vite can pick another port.
- Orchestrator API checks are most reliable with 127.0.0.1 on the master machine.

## 6. Bootstrap Project and Join Code

Generate one project API key and one join code:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/bootstrap-lab.ps1 -OrchestratorUrl http://127.0.0.1:8081
```

You will receive:

- Project ID
- Project API Key
- Join Code
- Join Code expiry

Optional export to JSON:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/bootstrap-lab.ps1 -OrchestratorUrl http://127.0.0.1:8081 -OutputPath .\bootstrap-credentials.json
```

## 7. Add Worker Nodes

On each worker machine:

```powershell
cd <PATH_TO_REPO>
powershell -ExecutionPolicy Bypass -File scripts/start-worker-node.ps1 -RepoRoot <PATH_TO_REPO> -NodeName node-lab-01 -NodePort 9010 -MasterHostIp <MASTER_IP> -JoinCode <JOIN_CODE>
```

Use a unique node name and port per worker.

## 8. Validate Cluster from Frontend

Open:

- http://<MASTER_IP>:8080

If frontend did not bind to 8080, use the port printed in the frontend terminal.

Validate:

- Scan nodes
- Generate join code (if needed)
- Verify topology and node status

## 9. Validate External API Flow

Use header:

- x-api-key: <PROJECT_API_KEY>

Core sequence:

1. POST /api/uploads/init
2. POST /api/files/:fileId/key
3. POST /api/uploads/:sessionId/manifest
4. POST /api/uploads/:sessionId/shards/:shardIndex/request-upload
5. Upload shard bytes to returned node upload URL
6. POST /api/uploads/:sessionId/complete

## 10. Stop Services and Cleanup

One-click stop (recommended):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-stop-lab-test.ps1
```

Manual stop (advanced):

Default stop:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/stop-lab-master.ps1
```

If you started extra local workers (for example 9010), include those ports explicitly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/stop-lab-master.ps1 -Ports @(8080,8081,8090,9001,9002,9010)
```

## 11. Troubleshooting

- Bootstrap returns 404 or unexpected HTML:
  - Use -OrchestratorUrl http://127.0.0.1:8081 on master.
- Worker does not start:
  - Provide -RepoRoot explicitly and verify backend folder exists there.
- Worker cannot join:
  - Check master reachability on port 8081 and verify join code is not expired.
- Frontend not on 8080:
  - Read actual Vite output port and open that URL.

## 12. Security Notes

- Do not share backend/.env.
- Rotate default admin token before wider use.
- Treat exported bootstrap JSON as sensitive material.
