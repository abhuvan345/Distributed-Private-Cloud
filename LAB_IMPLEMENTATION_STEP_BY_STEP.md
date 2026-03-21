# VaultMesh Lab Implementation (Step-by-Step)

This document explains exactly how to deploy and test VaultMesh in a college computer lab where one system is the master and many systems are worker nodes on the same LAN.

## Quick Commands

Start full lab test stack:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-lab-test.ps1
```

Stop full lab test stack:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-stop-lab-test.ps1
```

## 1. Goal

Build a private in-network distributed cloud where:

- External apps push encrypted shards to VaultMesh.
- Shards are distributed randomly across worker systems.
- Decryption key is stored in vault.
- Master controls and monitors all nodes from frontend.

## 2. Lab Topology

- Master machine:
  - Runs frontend, orchestrator, vault, and 2 local worker nodes for baseline.
- Worker machines:
  - Join using join code and become storage nodes.
- External app:
  - Uses project API key and uploads shards through orchestrator APIs.

## 3. Ports Used

- Frontend: 8080 (or next available Vite port if 8080 is occupied)
- Orchestrator: 8081
- Vault: 8090
- Local worker A: 9001
- Local worker B: 9002
- Remote workers: choose unique ports (e.g. 9010, 9011, ...)

## 4. Master Machine Setup

Desktop-app path (recommended for non-technical operators):

- Install `VaultMesh Lab Setup` on master.
- Open app and run `One-Click Master Profile`.
- Use `Bootstrap + Export JSON` to save credentials file for operator handoff.

### 4.1 Install prerequisites

- Install Node.js LTS.
- Clone repository to a local path.

### 4.2 Install dependencies

```powershell
cd backend
npm install
cd ..\frontend
npm install
cd ..\CinemaShield
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd ..
```

### 4.3 Configure env files

Check:

- backend/.env
- frontend/.env

Minimum required values:

- backend/.env:
  - ORCHESTRATOR_ADMIN_TOKEN
  - ORCHESTRATOR_REQUIRE_JOIN_CODE=true
  - ORCHESTRATOR_SIGNING_SECRET
  - ORCHESTRATOR_INTERNAL_REPLICATION_SECRET
  - ORCHESTRATOR_NODE_JWT_SECRET
  - ORCHESTRATOR_VAULT_TOKEN
  - VAULT_API_TOKEN
- frontend/.env:
  - VITE_ORCHESTRATOR_URL=http://localhost:8081
  - VITE_NODE_URL=http://localhost:9001
  - VITE_ADMIN_TOKEN=<same admin token as backend>

### 4.4 Start everything (one-click mode)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-lab-test.ps1
```

This single command will:

- Install missing dependencies (backend/frontend/CinemaShield)
- Start VaultMesh services
- Bootstrap project API key + join code
- Start CinemaShield with VaultMesh bridge env values
- Open browser tabs for VaultMesh + CinemaShield producer/theatre

### 4.5 Start everything (manual mode)

```powershell
powershell -ExecutionPolicy Bypass -File scripts/lab-launcher.ps1
```

Then choose:

- Option 1: Start Master Stack

Or direct command:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-lab-master.ps1
```

## 5. Bootstrap Project + Join Code

From launcher choose option 2, or run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/bootstrap-lab.ps1 -OrchestratorUrl http://127.0.0.1:8081
```

Optional (export credentials JSON for handoff):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/bootstrap-lab.ps1 -OrchestratorUrl http://127.0.0.1:8081 -OutputPath .\bootstrap-credentials.json
```

Output includes:

- Project ID
- Project API Key (for external shard sender)
- Join code for worker nodes

Save these securely for your test session.

## 6. Worker Machine Setup

Desktop-app path (recommended):

- Install `VaultMesh Lab Setup` on worker PC.
- Open app.
- Fill Master Host IP, Join Code, Worker Node Name, Worker Node Port.
- Run `One-Click Worker Profile`.

Repeat on each worker machine.

### 6.1 Prepare machine

- Ensure machine can reach master IP over LAN.
- Clone/copy repository.
- Install backend deps:

```powershell
cd backend
npm install
cd ..
```

### 6.2 Start worker node

Use launcher option 3 or run directly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-worker-node.ps1 -RepoRoot <PATH_TO_REPO> -NodeName node-lab-01 -NodePort 9010 -MasterHostIp <MASTER_IP> -JoinCode <JOIN_CODE>
```

For each additional worker, use unique node name and node port.

## 7. Validate from Master Dashboard

Open:

- http://<MASTER_IP>:8080

If frontend is not on 8080, use the port shown in the frontend terminal output.

Steps:

- Go to master scan page and scan nodes.
- Verify workers appear online.
- Go to topology page and verify cluster map updates.

## 8. External Sender (CinemaShield) Integration Test

CinemaShield is the external sender app in this lab.

If you used one-click mode in section 4.4, CinemaShield is already started.

Manual CinemaShield start (if needed):

```powershell
cd CinemaShield
.\.venv\Scripts\Activate.ps1
$env:VAULTMESH_ENABLED='true'
$env:VAULTMESH_ORCHESTRATOR_URL='http://127.0.0.1:8081'
$env:VAULTMESH_PROJECT_API_KEY='<PROJECT_API_KEY>'
$env:VAULTMESH_TIMEOUT_SEC='60'
$env:VAULTMESH_MAX_PARALLEL='6'
cd frontend
python app.py
```

Then open:

- http://localhost:5000/producer
- http://localhost:5000/theatre

Runtime flow to verify:

1. Upload movie in Producer page.
2. CinemaShield shards + encrypts locally.
3. CinemaShield pushes encrypted shards to VaultMesh using upload APIs.
4. In Theatre page, paste decryption key from Producer output.
5. Theatre retrieves encrypted shards from VaultMesh, decrypts, concatenates, and plays.

Use the Project API key as:

- x-api-key: <PROJECT_API_KEY>

Upload flow:

1. POST /api/uploads/init
2. POST /api/files/:fileId/key
3. POST /api/uploads/:sessionId/manifest
4. For each shard: POST /api/uploads/:sessionId/shards/:shardIndex/request-upload
5. Upload shard bytes to returned uploadUrl directly (node endpoint)
6. POST /api/uploads/:sessionId/complete

Retrieval flow:

1. GET /api/files/:fileId/retrieve

Manifest fetch:

1. GET /api/files/:fileId/manifest

## 9. Security Controls Active

- Admin token protection for control-plane operations.
- Project API keys for external app isolation.
- Key rotation/revocation endpoints.
- Join code required for node enrollment.
- One-time upload token anti-replay.
- Shard encryption at rest on worker disks.
- Auth lockout and request rate limiting.

## 10. Day-2 Operations

### 10.1 Health check

From launcher choose option 5, or run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/lab-launcher.ps1 -Action health -MasterHostIp <MASTER_IP>
```

### 10.2 Stop lab stack

One-click stop (recommended):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/one-click-stop-lab-test.ps1
```

Manual stop:

From launcher choose option 4, or run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/stop-lab-master.ps1
```

If additional local workers were started (for example 9010), stop with explicit ports:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/stop-lab-master.ps1 -Ports @(8080,8081,8090,9001,9002,9010)
```

### 10.3 Rotate a project key

Use orchestrator endpoint:

- POST /api/projects/:projectId/keys/rotate
- header: x-admin-token

## 11. Troubleshooting

- Worker not joining:
  - Check join code validity and expiry.
  - Check worker can reach http://<MASTER_IP>:8081.
  - Check worker NodePort is open on local firewall.
- Bootstrap returns 404 or unexpected HTML:
  - Run bootstrap with -OrchestratorUrl http://127.0.0.1:8081 on master machine.
- Worker start throws working directory/repo path errors:
  - Pass -RepoRoot <PATH_TO_REPO> explicitly.
- Scan not showing nodes:
  - Ensure same subnet and ARP visibility.
  - Ensure worker node process is running.
- 401 on master actions:
  - Verify frontend VITE_ADMIN_TOKEN matches backend ORCHESTRATOR_ADMIN_TOKEN.
- 401 on external upload APIs:
  - Verify x-api-key and whether key was revoked/rotated.

## 12. Recommended Lab Rollout Pattern

1. Start master stack.
2. Bootstrap project and get join code.
3. Start 3 to 10 worker nodes across lab systems.
4. Verify scan + topology.
5. Run external encrypted shard upload tests.
6. Kill one worker process and verify recovery behavior.
7. Rotate project key and verify old key rejection.

This gives you a realistic functional + security validation in a classroom network.
