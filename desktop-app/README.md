# VaultMesh Lab Desktop App

This desktop app provides a GUI launcher for VaultMesh lab operations.

## What It Does

- Installs/checks backend and frontend dependencies
- Checks Node.js and optionally installs via winget helper
- Starts master stack (vault, orchestrator, local nodes, frontend)
- Bootstraps project API key + join code
- Bootstraps and exports credentials JSON for lab assistants
- Starts worker node with join code
- One-click Master profile (Node.js check + dependency setup + master start)
- One-click Worker profile (Node.js check + backend setup + worker start)
- Runs health checks
- Stops master stack processes started by the app

## Run In Dev Mode

```powershell
cd desktop-app
npm install
npm run dev
```

## Build Windows Installer

```powershell
cd desktop-app
npm install
npm run build:win
```

Generated installer will be under `desktop-app/dist`.

## Notes

- Each lab PC can install this desktop app.
- It will install project dependencies (backend/frontend) on demand when you click `Install / Check Dependencies`.
- If Node.js is missing, use the `Node.js Setup Helper` button.
