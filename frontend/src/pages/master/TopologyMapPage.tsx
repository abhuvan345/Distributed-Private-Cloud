import { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Monitor, ZoomIn, ZoomOut, RotateCcw, Cpu } from "lucide-react";
import { Button } from "@/components/ui/button";
import GlassCard from "@/components/GlassCard";
import StatusIndicator from "@/components/StatusIndicator";
import StorageRing from "@/components/StorageRing";
import NodeDetailPanel from "@/components/NodeDetailPanel";
import { type WorkerNode } from "@/data/mockData";
import { getTopology } from "@/lib/api";

const statusColor = (s: WorkerNode["status"]) =>
  s === "healthy"
    ? "hsl(var(--success))"
    : s === "high-load"
      ? "hsl(var(--warning))"
      : "hsl(var(--destructive))";

export default function TopologyMapPage() {
  const [zoom, setZoom] = useState(1);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [nodes, setNodes] = useState<WorkerNode[]>([]);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const topology = await getTopology();
        if (!active) return;
        setNodes(
          topology.map((node) => ({
            id: node.id,
            name: node.name,
            ip: node.ip,
            status: node.status,
            storageTotal: node.storageTotal,
            storageUsed: node.storageUsed,
            activeShards: node.activeShards,
            lastHeartbeat: node.lastHeartbeat,
            replicationStatus: node.replicationStatus,
          })),
        );
      } catch {
        if (active) {
          setNodes([]);
        }
      }
    };

    void load();
    const iv = setInterval(() => {
      void load();
    }, 8000);

    return () => {
      active = false;
      clearInterval(iv);
    };
  }, []);

  const totalStorage = nodes.reduce((a, n) => a + n.storageTotal, 0);
  const usedStorage = nodes.reduce((a, n) => a + n.storageUsed, 0);
  const healthyCount = nodes.filter((n) => n.status === "healthy").length;

  const positions = useMemo(() => {
    const cx = 400,
      cy = 300,
      r = 180;
    return nodes.map((_, i) => {
      const angle = (i / nodes.length) * Math.PI * 2 - Math.PI / 2;
      return { x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r };
    });
  }, [nodes.length]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold gradient-neon-text">
            Network Topology
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Live cluster visualization • {nodes.length} nodes
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setZoom((z) => Math.min(z + 0.2, 2))}
          >
            <ZoomIn className="w-4 h-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setZoom((z) => Math.max(z - 0.2, 0.5))}
          >
            <ZoomOut className="w-4 h-4" />
          </Button>
          <Button variant="outline" size="icon" onClick={() => setZoom(1)}>
            <RotateCcw className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-4 gap-4">
        {[
          { label: "Total Nodes", value: nodes.length },
          { label: "Healthy", value: healthyCount },
          {
            label: "Storage Used",
            value: `${Math.round((usedStorage / totalStorage) * 100)}%`,
          },
          {
            label: "Total Shards",
            value: nodes.reduce((a, n) => a + n.activeShards, 0),
          },
        ].map((s, i) => (
          <GlassCard
            key={s.label}
            delay={i * 0.05}
            className="text-center py-3"
          >
            <p className="text-xl font-bold font-mono">{s.value}</p>
            <p className="text-[10px] text-muted-foreground">{s.label}</p>
          </GlassCard>
        ))}
      </div>

      {/* Topology Graph */}
      <GlassCard className="relative overflow-hidden" delay={0.1}>
        <div className="overflow-auto" style={{ maxHeight: "60vh" }}>
          <motion.svg
            width={800}
            height={600}
            viewBox="0 0 800 600"
            style={{ transform: `scale(${zoom})`, transformOrigin: "center" }}
            className="mx-auto"
          >
            {/* Grid + Filters */}
            <defs>
              <pattern
                id="grid"
                width="40"
                height="40"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 40 0 L 0 0 0 40"
                  fill="none"
                  stroke="hsla(217,91%,60%,0.05)"
                  strokeWidth="0.5"
                />
              </pattern>
              <radialGradient id="centerGlow">
                <stop offset="0%" stopColor="hsla(217,91%,60%,0.2)" />
                <stop offset="100%" stopColor="transparent" />
              </radialGradient>
              <filter id="particleGlow">
                <feGaussianBlur stdDeviation="2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            <rect width="800" height="600" fill="url(#grid)" />
            <circle cx="400" cy="300" r="120" fill="url(#centerGlow)" />

            {/* Connection lines */}
            {positions.map((pos, i) => (
              <motion.line
                key={`line-${i}`}
                x1={400}
                y1={300}
                x2={pos.x}
                y2={pos.y}
                stroke={statusColor(nodes[i].status)}
                strokeWidth={hoveredNode === nodes[i].id ? 2.5 : 1.5}
                strokeDasharray={nodes[i].status === "offline" ? "6 4" : "none"}
                opacity={nodes[i].status === "offline" ? 0.3 : 0.6}
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 1, delay: i * 0.15 }}
              />
            ))}

            {/* Traffic particles: Master → Worker (outbound) */}
            {positions.map((pos, i) => {
              if (nodes[i].status === "offline") return null;
              const c = statusColor(nodes[i].status);
              return Array.from({ length: 3 }, (_, p) => (
                <circle
                  key={`tp-out-${i}-${p}`}
                  r={2.5}
                  fill={c}
                  opacity={0.8}
                  filter="url(#particleGlow)"
                >
                  <animateMotion
                    dur={`${1.8 + p * 0.6}s`}
                    repeatCount="indefinite"
                    begin={`${p * 0.6}s`}
                    path={`M400,300 L${pos.x},${pos.y}`}
                  />
                  <animate
                    attributeName="opacity"
                    values="0;0.9;0.9;0"
                    dur={`${1.8 + p * 0.6}s`}
                    repeatCount="indefinite"
                    begin={`${p * 0.6}s`}
                  />
                  <animate
                    attributeName="r"
                    values="1.5;3;1.5"
                    dur={`${1.8 + p * 0.6}s`}
                    repeatCount="indefinite"
                    begin={`${p * 0.6}s`}
                  />
                </circle>
              ));
            })}

            {/* Traffic particles: Worker → Master (inbound) */}
            {positions.map((pos, i) => {
              if (nodes[i].status === "offline") return null;
              const c = statusColor(nodes[i].status);
              return Array.from({ length: 2 }, (_, p) => (
                <circle
                  key={`tp-in-${i}-${p}`}
                  r={2}
                  fill={c}
                  opacity={0.6}
                  filter="url(#particleGlow)"
                >
                  <animateMotion
                    dur={`${2.2 + p * 0.7}s`}
                    repeatCount="indefinite"
                    begin={`${0.3 + p * 0.8}s`}
                    path={`M${pos.x},${pos.y} L400,300`}
                  />
                  <animate
                    attributeName="opacity"
                    values="0;0.7;0.7;0"
                    dur={`${2.2 + p * 0.7}s`}
                    repeatCount="indefinite"
                    begin={`${0.3 + p * 0.8}s`}
                  />
                </circle>
              ));
            })}

            {/* Replication lines between adjacent nodes */}
            {positions.map((pos, i) => {
              const next = positions[(i + 1) % positions.length];
              const nextNode = nodes[(i + 1) % nodes.length];
              if (
                nodes[i].replicationStatus === "synced" &&
                nextNode.replicationStatus !== "stale"
              ) {
                return (
                  <g key={`rep-group-${i}`}>
                    <motion.line
                      key={`rep-${i}`}
                      x1={pos.x}
                      y1={pos.y}
                      x2={next.x}
                      y2={next.y}
                      stroke="hsla(270,70%,60%,0.45)"
                      strokeWidth={1}
                      strokeDasharray="4 6"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: 1 + i * 0.1 }}
                    />
                    {/* Replication traffic particles */}
                    {Array.from({ length: 2 }, (_, p) => (
                      <circle
                        key={`rep-p-${i}-${p}`}
                        r={2}
                        fill="hsla(270,70%,60%,0.8)"
                        filter="url(#particleGlow)"
                      >
                        <animateMotion
                          dur={`${2.5 + p * 0.8}s`}
                          repeatCount="indefinite"
                          begin={`${1.5 + p * 1}s`}
                          path={`M${pos.x},${pos.y} L${next.x},${next.y}`}
                        />
                        <animate
                          attributeName="opacity"
                          values="0;0.8;0.8;0"
                          dur={`${2.5 + p * 0.8}s`}
                          repeatCount="indefinite"
                          begin={`${1.5 + p * 1}s`}
                        />
                      </circle>
                    ))}
                  </g>
                );
              }
              return null;
            })}

            {/* Center Master node */}
            <motion.g
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", stiffness: 200, delay: 0.3 }}
            >
              <motion.circle
                cx={400}
                cy={300}
                r={32}
                fill="hsla(217,91%,60%,0.15)"
                stroke="hsl(var(--neon-blue))"
                strokeWidth={2}
                animate={{ r: [32, 36, 32] }}
                transition={{ duration: 3, repeat: Infinity }}
              />
              <text
                x={400}
                y={296}
                textAnchor="middle"
                fill="hsl(var(--neon-blue))"
                fontSize={11}
                fontWeight="bold"
                fontFamily="Inter"
              >
                MASTER
              </text>
              <text
                x={400}
                y={312}
                textAnchor="middle"
                fill="hsl(var(--muted-foreground))"
                fontSize={9}
                fontFamily="JetBrains Mono"
              >
                Control Plane
              </text>
            </motion.g>

            {/* Worker Nodes */}
            {nodes.map((node, i) => {
              const pos = positions[i];
              const c = statusColor(node.status);
              return (
                <motion.g
                  key={node.id}
                  initial={{ scale: 0, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ delay: 0.5 + i * 0.15, type: "spring" }}
                  onMouseEnter={() => setHoveredNode(node.id)}
                  onMouseLeave={() => setHoveredNode(null)}
                  onClick={() => setSelectedNode(node.id)}
                  style={{ cursor: "pointer" }}
                >
                  {/* Pulse ring */}
                  {node.status !== "offline" && (
                    <motion.circle
                      cx={pos.x}
                      cy={pos.y}
                      r={28}
                      fill="none"
                      stroke={c}
                      strokeWidth={1}
                      animate={{ r: [28, 40], opacity: [0.6, 0] }}
                      transition={{ duration: 2, repeat: Infinity }}
                    />
                  )}
                  {/* Second pulse ring for healthy nodes */}
                  {node.status === "healthy" && (
                    <motion.circle
                      cx={pos.x}
                      cy={pos.y}
                      r={28}
                      fill="none"
                      stroke={c}
                      strokeWidth={0.5}
                      animate={{ r: [28, 46], opacity: [0.3, 0] }}
                      transition={{ duration: 2, repeat: Infinity, delay: 1 }}
                    />
                  )}
                  {/* Computer body */}
                  <motion.rect
                    x={pos.x - 20}
                    y={pos.y - 18}
                    width={40}
                    height={28}
                    rx={3}
                    fill="hsla(225,20%,8%,0.95)"
                    stroke={c}
                    strokeWidth={1.5}
                    animate={
                      node.status !== "offline"
                        ? { strokeOpacity: [0.6, 1, 0.6] }
                        : {}
                    }
                    transition={{ duration: 2, repeat: Infinity }}
                  />
                  {/* Screen glow */}
                  <motion.rect
                    x={pos.x - 16}
                    y={pos.y - 14}
                    width={32}
                    height={20}
                    rx={1}
                    fill={
                      node.status === "offline"
                        ? "hsla(225,10%,15%,0.5)"
                        : `${c}15`
                    }
                    stroke={
                      node.status === "offline"
                        ? "hsla(225,10%,20%,0.3)"
                        : `${c}40`
                    }
                    strokeWidth={0.5}
                    animate={
                      node.status !== "offline"
                        ? { fill: [`${c}10`, `${c}20`, `${c}10`] }
                        : {}
                    }
                    transition={{ duration: 3, repeat: Infinity }}
                  />
                  {/* Icon on screen */}
                  <foreignObject
                    x={pos.x - 8}
                    y={pos.y - 12}
                    width={16}
                    height={16}
                  >
                    <motion.div
                      animate={
                        node.status !== "offline"
                          ? { opacity: [0.7, 1, 0.7] }
                          : {}
                      }
                      transition={{ duration: 2, repeat: Infinity }}
                    >
                      <Monitor style={{ width: 16, height: 16, color: c }} />
                    </motion.div>
                  </foreignObject>
                  {/* Stand */}
                  <line
                    x1={pos.x}
                    y1={pos.y + 10}
                    x2={pos.x}
                    y2={pos.y + 16}
                    stroke={c}
                    strokeWidth={1.5}
                    opacity={0.6}
                  />
                  <line
                    x1={pos.x - 8}
                    y1={pos.y + 16}
                    x2={pos.x + 8}
                    y2={pos.y + 16}
                    stroke={c}
                    strokeWidth={1.5}
                    opacity={0.6}
                    strokeLinecap="round"
                  />
                  {/* Label */}
                  <text
                    x={pos.x}
                    y={pos.y + 30}
                    textAnchor="middle"
                    fill="hsl(var(--foreground))"
                    fontSize={10}
                    fontWeight={600}
                    fontFamily="Inter"
                  >
                    {node.name.split("-").slice(1, 2).join("")}
                  </text>
                  <text
                    x={pos.x}
                    y={pos.y + 42}
                    textAnchor="middle"
                    fill="hsl(var(--muted-foreground))"
                    fontSize={8}
                    fontFamily="JetBrains Mono"
                  >
                    {node.ip.split(".").slice(-1)}
                  </text>
                </motion.g>
              );
            })}
          </motion.svg>
        </div>

        {/* Hover popup */}
        <AnimatePresence>
          {hoveredNode &&
            (() => {
              const node = nodes.find((n) => n.id === hoveredNode)!;
              return (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  className="absolute top-4 right-4 glass-card p-4 space-y-3 w-64 neon-glow-blue"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-bold">
                      {node.name}
                    </span>
                    <StatusIndicator status={node.status} label={node.status} />
                  </div>
                  <div className="flex justify-center">
                    <StorageRing
                      used={node.storageUsed}
                      total={node.storageTotal}
                      size={100}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                    <div>
                      Node ID:{" "}
                      <span className="text-foreground font-mono">
                        {node.id}
                      </span>
                    </div>
                    <div>
                      Shards:{" "}
                      <span className="text-foreground font-mono">
                        {node.activeShards}
                      </span>
                    </div>
                    <div>
                      Heartbeat:{" "}
                      <span className="text-foreground font-mono">
                        {node.lastHeartbeat}
                      </span>
                    </div>
                    <div>
                      Replication:{" "}
                      <span className="text-foreground font-mono capitalize">
                        {node.replicationStatus}
                      </span>
                    </div>
                  </div>
                </motion.div>
              );
            })()}
        </AnimatePresence>
      </GlassCard>

      {/* Legend */}
      <div className="flex items-center gap-6 justify-center text-xs text-muted-foreground">
        {[
          { label: "Healthy", color: "bg-success" },
          { label: "High Load", color: "bg-warning" },
          { label: "Offline", color: "bg-destructive" },
        ].map((l) => (
          <div key={l.label} className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${l.color}`} />
            {l.label}
          </div>
        ))}
      </div>

      {/* Node Detail Panel */}
      <AnimatePresence>
        {selectedNode &&
          (() => {
            const node = nodes.find((n) => n.id === selectedNode);
            if (!node) return null;
            return (
              <NodeDetailPanel
                node={node}
                onClose={() => setSelectedNode(null)}
              />
            );
          })()}
      </AnimatePresence>

      {/* Overlay backdrop */}
      <AnimatePresence>
        {selectedNode && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm"
            onClick={() => setSelectedNode(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
