const { contextBridge, ipcRenderer } = require("electron");
const path = require("path");

contextBridge.exposeInMainWorld("vaultMesh", {
  runAction: (action, args = {}) =>
    ipcRenderer.invoke("run-action", { action, args }),
  checkPrereqs: () => ipcRenderer.invoke("check-prereqs"),
  nodejsHelper: () => ipcRenderer.invoke("nodejs-helper"),
  getLogs: () => ipcRenderer.invoke("get-logs"),
  defaultRepoRoot: path.resolve(__dirname, "..", ".."),
});
