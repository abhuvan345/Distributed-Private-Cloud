import { motion } from "framer-motion";
import { X, HardDrive, Activity, Layers, Wifi, Clock, Server } from "lucide-react";
import { type WorkerNode } from "@/data/mockData";
import StorageRing from "@/components/StorageRing";
import StatusIndicator from "@/components/StatusIndicator";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

interface NodeDetailPanelProps {
  node: WorkerNode;
  onClose: () => void;
}

const mockShards = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `shard-${String(i + 1).padStart(3, "0")}`,
    size: Math.round(Math.random() * 50 + 5),
    status: Math.random() > 0.15 ? "active" : "migrating" as const,
  }));

const mockMetrics = {
  cpuUsage: Math.round(Math.random() * 60 + 20),
  memoryUsage: Math.round(Math.random() * 40 + 30),
  networkIn: `${(Math.random() * 100 + 10).toFixed(1)} MB/s`,
  networkOut: `${(Math.random() * 80 + 5).toFixed(1)} MB/s`,
  iops: Math.round(Math.random() * 5000 + 1000),
  latency: `${(Math.random() * 5 + 0.5).toFixed(1)} ms`,
};

export default function NodeDetailPanel({ node, onClose }: NodeDetailPanelProps) {
  const shards = mockShards(Math.min(node.activeShards, 12));
  const storagePct = Math.round((node.storageUsed / node.storageTotal) * 100);

  return (
    <motion.div
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      exit={{ x: "100%" }}
      transition={{ type: "spring", damping: 25, stiffness: 200 }}
      className="fixed top-0 right-0 h-full w-[400px] z-50 glass-card border-l border-border/50 overflow-y-auto"
      style={{ background: "hsla(225, 20%, 6%, 0.97)" }}
    >
      {/* Header */}
      <div className="sticky top-0 z-10 p-4 border-b border-border/30 backdrop-blur-xl flex items-center justify-between"
        style={{ background: "hsla(225, 20%, 6%, 0.9)" }}>
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg flex items-center justify-center" style={{ background: "hsla(217, 91%, 60%, 0.15)" }}>
            <Server className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h2 className="font-mono text-sm font-bold text-foreground">{node.name}</h2>
            <p className="text-[10px] text-muted-foreground font-mono">{node.ip}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusIndicator status={node.status} label={node.status} />
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onClose}>
            <X className="w-4 h-4" />
          </Button>
        </div>
      </div>

      <div className="p-4 space-y-5">
        {/* Storage Breakdown */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <HardDrive className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Storage Breakdown</h3>
          </div>
          <div className="flex items-center gap-4">
            <StorageRing used={node.storageUsed} total={node.storageTotal} size={90} />
            <div className="space-y-2 flex-1">
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Used</span>
                <span className="font-mono text-foreground">{node.storageUsed} GB</span>
              </div>
              <Progress value={storagePct} className="h-1.5" />
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Free</span>
                <span className="font-mono text-foreground">{node.storageTotal - node.storageUsed} GB</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">Total</span>
                <span className="font-mono text-foreground">{node.storageTotal} GB</span>
              </div>
            </div>
          </div>
        </section>

        {/* Performance Metrics */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Activity className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Performance Metrics</h3>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: "CPU Usage", value: `${mockMetrics.cpuUsage}%`, pct: mockMetrics.cpuUsage },
              { label: "Memory", value: `${mockMetrics.memoryUsage}%`, pct: mockMetrics.memoryUsage },
              { label: "IOPS", value: mockMetrics.iops.toLocaleString() },
              { label: "Latency", value: mockMetrics.latency },
              { label: "Net In", value: mockMetrics.networkIn },
              { label: "Net Out", value: mockMetrics.networkOut },
            ].map((m) => (
              <div key={m.label} className="glass-card p-2.5 rounded-lg space-y-1">
                <p className="text-[10px] text-muted-foreground">{m.label}</p>
                <p className="text-sm font-mono font-bold text-foreground">{m.value}</p>
                {m.pct !== undefined && <Progress value={m.pct} className="h-1" />}
              </div>
            ))}
          </div>
        </section>

        {/* Connection Info */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Wifi className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Connection</h3>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {[
              { label: "Node ID", value: node.id },
              { label: "Heartbeat", value: node.lastHeartbeat },
              { label: "Replication", value: node.replicationStatus },
              { label: "Uptime", value: "14d 3h 22m" },
            ].map((item) => (
              <div key={item.label} className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">{item.label}</span>
                <span className="font-mono text-foreground capitalize">{item.value}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Active Shards */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-primary" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Active Shards ({node.activeShards})
              </h3>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5 max-h-40 overflow-y-auto">
            {shards.map((shard) => (
              <motion.div
                key={shard.id}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                className="glass-card p-2 rounded text-center"
              >
                <p className="font-mono text-[9px] text-foreground truncate">{shard.id}</p>
                <p className="text-[9px] text-muted-foreground">{shard.size} GB</p>
                <span
                  className={`inline-block mt-0.5 w-1.5 h-1.5 rounded-full ${
                    shard.status === "active" ? "bg-success" : "bg-warning animate-pulse"
                  }`}
                />
              </motion.div>
            ))}
          </div>
        </section>

        {/* Heartbeat Timeline */}
        <section>
          <div className="flex items-center gap-2 mb-3">
            <Clock className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Heartbeat Timeline</h3>
          </div>
          <div className="flex gap-0.5 items-end h-8">
            {Array.from({ length: 30 }, (_, i) => {
              const h = node.status === "offline" ? (i > 24 ? 0 : Math.random() * 100) : Math.random() * 80 + 20;
              return (
                <motion.div
                  key={i}
                  initial={{ height: 0 }}
                  animate={{ height: `${h}%` }}
                  transition={{ delay: i * 0.02 }}
                  className="flex-1 rounded-sm"
                  style={{
                    background:
                      h === 0
                        ? "hsl(var(--destructive))"
                        : h > 80
                        ? "hsl(var(--success))"
                        : "hsl(var(--warning))",
                    opacity: 0.7,
                    minHeight: h > 0 ? 2 : 0,
                  }}
                />
              );
            })}
          </div>
          <div className="flex justify-between text-[9px] text-muted-foreground mt-1">
            <span>30s ago</span>
            <span>now</span>
          </div>
        </section>
      </div>
    </motion.div>
  );
}
