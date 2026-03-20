const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("path");
const { spawn } = require("child_process");
let store;

async function ensureStore() {
  if (!store) {
    const { default: Store } = await import("electron-store");
    store = new Store({
      defaults: {
        repoRoot: path.resolve(__dirname, "..", ".."),
        masterHostIp: "localhost",
        joinCode: "",
        nodeName: "node-lab-01",
        nodePort: 9010,
      },
    });
  }

  return store;
}

const processMap = new Map();
const runLogs = [];

function logLine(line) {
  const msg = `[${new Date().toISOString()}] ${line}`;
  runLogs.push(msg);
  if (runLogs.length > 500) {
    runLogs.shift();
  }
}

function runCommand(label, command, args, cwd, background = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: true,
      windowsHide: false,
      env: process.env,
    });

    if (background) {
      processMap.set(label, child);
    }

    child.stdout.on("data", (data) =>
      logLine(`${label}: ${String(data).trimEnd()}`),
    );
    child.stderr.on("data", (data) =>
      logLine(`${label}: ${String(data).trimEnd()}`),
    );

    child.on("close", (code) => {
      if (background) {
        processMap.delete(label);
      }
      const line = `${label} exited with code ${code}`;
      logLine(line);
      if (code === 0 || background) {
        resolve({ ok: true, code, line });
      } else {
        reject(new Error(line));
      }
    });

    child.on("error", (err) => reject(err));

    if (background) {
      resolve({ ok: true, code: 0, line: `${label} started` });
    }
  });
}

async function ensureDependencies(repoRoot) {
  const backendPath = path.join(repoRoot, "backend");
  const frontendPath = path.join(repoRoot, "frontend");

  await runCommand("backend-install", "npm", ["install"], backendPath, false);
  await runCommand("frontend-install", "npm", ["install"], frontendPath, false);
}

async function ensureNodeInstalled() {
  try {
    await runCommand(
      "node-version",
      "node",
      ["--version"],
      process.cwd(),
      false,
    );
    await runCommand("npm-version", "npm", ["--version"], process.cwd(), false);
    return { ok: true, message: "Node.js and npm are available." };
  } catch {
    const choice = await dialog.showMessageBox({
      type: "warning",
      title: "Node.js Required",
      message:
        "Node.js is not installed. Install automatically with winget or open download page?",
      buttons: ["Install with winget", "Open Download Page", "Cancel"],
      defaultId: 0,
      cancelId: 2,
    });

    if (choice.response === 0) {
      try {
        await runCommand(
          "node-install",
          "winget",
          [
            "install",
            "OpenJS.NodeJS.LTS",
            "-e",
            "--accept-source-agreements",
            "--accept-package-agreements",
          ],
          process.cwd(),
          false,
        );
        return {
          ok: true,
          message: "Node.js installed via winget. Please restart this app.",
        };
      } catch (err) {
        return {
          ok: false,
          message: `Auto-install failed: ${String(err.message || err)}`,
        };
      }
    }

    if (choice.response === 1) {
      await shell.openExternal("https://nodejs.org/en/download");
      return { ok: false, message: "Opened Node.js download page." };
    }

    return { ok: false, message: "Node.js installation was cancelled." };
  }
}

async function startMaster(repoRoot) {
  const backendPath = path.join(repoRoot, "backend");
  const frontendPath = path.join(repoRoot, "frontend");

  await runCommand("vault", "npm", ["run", "dev:vault"], backendPath, true);
  await runCommand(
    "orchestrator",
    "powershell",
    [
      "-Command",
      "$env:ORCHESTRATOR_PORT='8081'; $env:ORCHESTRATOR_URL='http://localhost:8081'; npm run dev:orchestrator",
    ],
    backendPath,
    true,
  );
  await runCommand(
    "node-a",
    "powershell",
    [
      "-Command",
      "$env:NODE_PORT='9001'; $env:NODE_BASE_URL='http://localhost:9001'; $env:NODE_NAME='node-a'; $env:NODE_DATA_DIR='./data/node-a'; $env:NODE_ORCHESTRATOR_URL='http://localhost:8081'; npm run dev:node",
    ],
    backendPath,
    true,
  );
  await runCommand(
    "node-b",
    "powershell",
    [
      "-Command",
      "$env:NODE_PORT='9002'; $env:NODE_BASE_URL='http://localhost:9002'; $env:NODE_NAME='node-b'; $env:NODE_DATA_DIR='./data/node-b'; $env:NODE_ORCHESTRATOR_URL='http://localhost:8081'; npm run dev:node",
    ],
    backendPath,
    true,
  );
  await runCommand("frontend", "npm", ["run", "dev"], frontendPath, true);
}

async function stopMaster() {
  for (const [label, child] of processMap.entries()) {
    try {
      child.kill();
      logLine(`${label} stopped`);
    } catch {
      logLine(`${label} stop failed`);
    }
  }
  processMap.clear();
}

async function bootstrap(repoRoot, projectName) {
  const script = path.join(repoRoot, "scripts", "bootstrap-lab.ps1");
  return runCommand(
    "bootstrap",
    "powershell",
    [
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-ProjectName",
      projectName,
    ],
    repoRoot,
    false,
  );
}

async function bootstrapAndExport(repoRoot, projectName) {
  const save = await dialog.showSaveDialog({
    title: "Export Bootstrap Credentials",
    defaultPath: `vaultmesh-bootstrap-${Date.now()}.json`,
    filters: [{ name: "JSON", extensions: ["json"] }],
  });

  if (save.canceled || !save.filePath) {
    return { ok: false, message: "Export cancelled." };
  }

  const script = path.join(repoRoot, "scripts", "bootstrap-lab.ps1");
  await runCommand(
    "bootstrap-export",
    "powershell",
    [
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-ProjectName",
      projectName,
      "-OutputPath",
      save.filePath,
    ],
    repoRoot,
    false,
  );

  return {
    ok: true,
    message: `Bootstrap credentials exported to ${save.filePath}`,
  };
}

async function startWorker(
  repoRoot,
  masterHostIp,
  nodeName,
  nodePort,
  joinCode,
) {
  const script = path.join(repoRoot, "scripts", "start-worker-node.ps1");
  return runCommand(
    "worker-start",
    "powershell",
    [
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-NodeName",
      nodeName,
      "-NodePort",
      String(nodePort),
      "-MasterHostIp",
      masterHostIp,
      "-JoinCode",
      joinCode,
    ],
    repoRoot,
    false,
  );
}

async function health(repoRoot, masterHostIp) {
  const script = path.join(repoRoot, "scripts", "lab-launcher.ps1");
  return runCommand(
    "health",
    "powershell",
    [
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-Action",
      "health",
      "-MasterHostIp",
      masterHostIp,
    ],
    repoRoot,
    false,
  );
}

function createWindow() {
  const win = new BrowserWindow({
    width: 980,
    height: 760,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "renderer.html"));
}

ipcMain.handle("check-prereqs", async () => {
  const state = await ensureStore();
  const repoRoot = state.get("repoRoot");
  try {
    await ensureDependencies(repoRoot);
    return { ok: true, message: "Dependencies are installed." };
  } catch (err) {
    return { ok: false, message: String(err.message || err) };
  }
});

ipcMain.handle("nodejs-helper", async () => {
  return ensureNodeInstalled();
});

ipcMain.handle("run-action", async (_event, payload) => {
  const state = await ensureStore();
  const { action, args } = payload;
  const repoRoot = args?.repoRoot || state.get("repoRoot");
  const masterHostIp = args?.masterHostIp || state.get("masterHostIp");
  const joinCode = args?.joinCode ?? state.get("joinCode");
  const nodeName = args?.nodeName || state.get("nodeName");
  const nodePort = Number(args?.nodePort || state.get("nodePort"));
  const projectName = args?.projectName || "LabExternalProject";

  state.set("repoRoot", repoRoot);
  state.set("masterHostIp", masterHostIp);
  state.set("joinCode", joinCode);
  state.set("nodeName", nodeName);
  state.set("nodePort", nodePort);

  try {
    if (action === "start-master") {
      await startMaster(repoRoot);
      return { ok: true, message: "Master stack started." };
    }
    if (action === "stop-master") {
      await stopMaster();
      return { ok: true, message: "Master stack stopped." };
    }
    if (action === "bootstrap") {
      await bootstrap(repoRoot, projectName);
      return {
        ok: true,
        message: "Bootstrap complete. Check logs for API key and join code.",
      };
    }
    if (action === "bootstrap-export") {
      return bootstrapAndExport(repoRoot, projectName);
    }
    if (action === "start-worker") {
      if (!joinCode) {
        return {
          ok: false,
          message: "Join code is required to start worker node.",
        };
      }
      await startWorker(repoRoot, masterHostIp, nodeName, nodePort, joinCode);
      return { ok: true, message: "Worker start command executed." };
    }
    if (action === "health") {
      await health(repoRoot, masterHostIp);
      return { ok: true, message: "Health check completed." };
    }
    if (action === "profile-master") {
      const nodeState = await ensureNodeInstalled();
      if (!nodeState.ok) {
        return nodeState;
      }
      await ensureDependencies(repoRoot);
      await startMaster(repoRoot);
      return {
        ok: true,
        message:
          "Master profile completed: dependencies ensured and master stack started.",
      };
    }
    if (action === "profile-worker") {
      const nodeState = await ensureNodeInstalled();
      if (!nodeState.ok) {
        return nodeState;
      }
      await runCommand(
        "backend-install",
        "npm",
        ["install"],
        path.join(repoRoot, "backend"),
        false,
      );
      if (!joinCode) {
        return {
          ok: false,
          message: "Join code is required for worker profile.",
        };
      }
      await startWorker(repoRoot, masterHostIp, nodeName, nodePort, joinCode);
      return {
        ok: true,
        message:
          "Worker profile completed: backend dependencies ensured and worker started.",
      };
    }

    return { ok: false, message: `Unknown action: ${action}` };
  } catch (err) {
    return { ok: false, message: String(err.message || err) };
  }
});

ipcMain.handle("get-logs", async () => ({
  ok: true,
  logs: runLogs.join("\n"),
}));

app.whenReady().then(() => {
  ensureStore()
    .then(() => {
      createWindow();
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow();
        }
      });
    })
    .catch((err) => {
      logLine(`store init failed: ${String(err.message || err)}`);
      app.quit();
    });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
