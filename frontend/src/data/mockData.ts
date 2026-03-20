export interface NetworkDevice {
  id: string;
  name: string;
  ip: string;
  mac: string;
  status: "online" | "offline";
  approved: boolean;
}

export interface WorkerNode {
  id: string;
  name: string;
  ip: string;
  status: "healthy" | "high-load" | "offline";
  storageTotal: number;
  storageUsed: number;
  activeShards: number;
  lastHeartbeat: string;
  replicationStatus: "synced" | "syncing" | "stale";
}

export const mockDevices: NetworkDevice[] = [
  { id: "d1", name: "node-alpha-01", ip: "192.168.1.101", mac: "AA:BB:CC:DD:EE:01", status: "online", approved: false },
  { id: "d2", name: "node-beta-02", ip: "192.168.1.102", mac: "AA:BB:CC:DD:EE:02", status: "online", approved: true },
  { id: "d3", name: "node-gamma-03", ip: "192.168.1.103", mac: "AA:BB:CC:DD:EE:03", status: "offline", approved: false },
  { id: "d4", name: "node-delta-04", ip: "192.168.1.104", mac: "AA:BB:CC:DD:EE:04", status: "online", approved: true },
  { id: "d5", name: "node-epsilon-05", ip: "192.168.1.105", mac: "AA:BB:CC:DD:EE:05", status: "online", approved: false },
  { id: "d6", name: "node-zeta-06", ip: "192.168.1.106", mac: "AA:BB:CC:DD:EE:06", status: "offline", approved: false },
  { id: "d7", name: "node-eta-07", ip: "192.168.1.107", mac: "AA:BB:CC:DD:EE:07", status: "online", approved: true },
  { id: "d8", name: "node-theta-08", ip: "192.168.1.108", mac: "AA:BB:CC:DD:EE:08", status: "online", approved: false },
];

export const mockWorkerNodes: WorkerNode[] = [
  { id: "wn-001", name: "node-beta-02", ip: "192.168.1.102", status: "healthy", storageTotal: 500, storageUsed: 120, activeShards: 24, lastHeartbeat: "2s ago", replicationStatus: "synced" },
  { id: "wn-002", name: "node-delta-04", ip: "192.168.1.104", status: "healthy", storageTotal: 1000, storageUsed: 780, activeShards: 56, lastHeartbeat: "1s ago", replicationStatus: "synced" },
  { id: "wn-003", name: "node-eta-07", ip: "192.168.1.107", status: "high-load", storageTotal: 500, storageUsed: 470, activeShards: 42, lastHeartbeat: "3s ago", replicationStatus: "syncing" },
  { id: "wn-004", name: "node-kappa-10", ip: "192.168.1.110", status: "offline", storageTotal: 250, storageUsed: 100, activeShards: 0, lastHeartbeat: "5m ago", replicationStatus: "stale" },
];

export function generateConnectionCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const segment = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  return `JOIN-${segment()}-${segment()}-${segment()}`;
}
