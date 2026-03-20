export interface OrchestratorNode {
  id: string;
  name: string;
  baseUrl: string;
  capacityBytes: number;
  freeBytes: number;
  status: "ONLINE" | "OFFLINE" | string;
  lastHeartbeat: number;
  shardCount: number;
}

export interface TopologyNode {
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

export interface ScannedDevice {
  id: string;
  name: string;
  ip: string;
  mac: string;
  status: "online" | "offline";
  approved: boolean;
  hasNodeAgent: boolean;
}

const ORCHESTRATOR_URL = import.meta.env.VITE_ORCHESTRATOR_URL ?? "http://localhost:8080";
const NODE_URL = import.meta.env.VITE_NODE_URL ?? "http://localhost:9001";
const ADMIN_TOKEN = import.meta.env.VITE_ADMIN_TOKEN;

function adminHeaders(base: Record<string, string> = {}): Record<string, string> {
  if (!ADMIN_TOKEN) {
    return base;
  }
  return {
    ...base,
    "x-admin-token": ADMIN_TOKEN,
  };
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || `Request failed with ${response.status}`);
  }
  return (await response.json()) as T;
}

export async function getNodes(): Promise<OrchestratorNode[]> {
  const response = await fetch(`${ORCHESTRATOR_URL}/api/nodes`, {
    headers: adminHeaders(),
  });
  return parseResponse<OrchestratorNode[]>(response);
}

export async function scanNetwork(): Promise<{ subnet: string; devices: ScannedDevice[] }> {
  const response = await fetch(`${ORCHESTRATOR_URL}/api/network/scan`, {
    method: "POST",
    headers: adminHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({}),
  });
  return parseResponse<{ subnet: string; devices: ScannedDevice[] }>(response);
}

export async function approveNode(nodeId: string): Promise<void> {
  const response = await fetch(`${ORCHESTRATOR_URL}/api/nodes/${nodeId}/approve`, {
    method: "POST",
    headers: adminHeaders(),
  });
  await parseResponse<{ ok: boolean }>(response);
}

export async function getTopology(): Promise<TopologyNode[]> {
  const response = await fetch(`${ORCHESTRATOR_URL}/api/topology`);
  const payload = await parseResponse<{ nodes: TopologyNode[] }>(response);
  return payload.nodes;
}

export async function createJoinCode(expiresInSeconds = 300): Promise<{ code: string; expiresAt: number }> {
  const response = await fetch(`${ORCHESTRATOR_URL}/api/join-codes`, {
    method: "POST",
    headers: adminHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ expiresInSeconds }),
  });
  return parseResponse<{ code: string; expiresAt: number }>(response);
}

export async function joinLocalNode(): Promise<{ ok: boolean; nodeId: string }> {
  const response = await fetch(`${NODE_URL}/v1/node/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  return parseResponse<{ ok: boolean; nodeId: string }>(response);
}

export async function getLocalNodeStatus(): Promise<{
  nodeName: string;
  nodeId: string | null;
  joined: boolean;
  capacityBytes: number;
  usedBytes: number;
  freeBytes: number;
}> {
  const response = await fetch(`${NODE_URL}/v1/node/status`);
  return parseResponse(response);
}
