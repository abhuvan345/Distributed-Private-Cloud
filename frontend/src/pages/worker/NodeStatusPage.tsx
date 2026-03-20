import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Server,
  HardDrive,
  Activity,
  RefreshCw,
  Wifi,
  WifiOff,
  Database,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import GlassCard from "@/components/GlassCard";
import StatusIndicator from "@/components/StatusIndicator";
import StorageRing from "@/components/StorageRing";
import { getLocalNodeStatus } from "@/lib/api";

export default function NodeStatusPage() {
  const [heartbeatCount, setHeartbeatCount] = useState(0);
  const [node, setNode] = useState({
    id: "unjoined",
    storageTotal: 500,
    storageUsed: 0,
    activeShards: 0,
    replicationStatus: "synced" as const,
    connected: false,
  });

  useEffect(() => {
    const load = async () => {
      try {
        const status = await getLocalNodeStatus();
        setNode({
          id: status.nodeId ?? "unjoined",
          storageTotal: Math.max(
            1,
            Math.round(status.capacityBytes / 1024 / 1024 / 1024),
          ),
          storageUsed: Math.round(status.usedBytes / 1024 / 1024 / 1024),
          activeShards: Math.max(0, Math.round(status.usedBytes / 1024 / 1024)),
          replicationStatus: status.joined ? "synced" : "stale",
          connected: status.joined,
        });
      } catch {
        setNode((prev) => ({ ...prev, connected: false }));
      }
    };

    void load();
    const iv = setInterval(() => {
      setHeartbeatCount((c) => c + 1);
      void load();
    }, 3000);
    return () => clearInterval(iv);
  }, []);

  const stats = [
    { label: "Node ID", value: node.id, icon: Server },
    { label: "Active Shards", value: node.activeShards, icon: Database },
    { label: "Replication", value: node.replicationStatus, icon: RefreshCw },
    { label: "Heartbeats", value: heartbeatCount, icon: Activity },
  ];

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold gradient-neon-text">Node Status</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Worker node {node.id} • Real-time monitoring
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="border-destructive/30 text-destructive hover:bg-destructive/10"
          >
            <WifiOff className="w-4 h-4 mr-2" /> Disconnect
          </Button>
        </div>
      </div>

      {/* Connection Status Banner */}
      <GlassCard className="flex items-center justify-between neon-glow-blue">
        <div className="flex items-center gap-4">
          <motion.div
            animate={{ scale: [1, 1.15, 1] }}
            transition={{ duration: 2, repeat: Infinity }}
            className={`w-10 h-10 rounded-lg flex items-center justify-center ${
              node.connected ? "bg-success/20" : "bg-destructive/20"
            }`}
          >
            <Wifi
              className={`w-5 h-5 ${node.connected ? "text-success" : "text-destructive"}`}
            />
          </motion.div>
          <div>
            <p className="text-sm font-semibold">
              {node.connected ? "Connected to Master" : "Not Connected"}
            </p>
            <p className="text-xs text-muted-foreground">Heartbeat: Every 3s</p>
          </div>
        </div>
        <StatusIndicator
          status={node.connected ? "healthy" : "offline"}
          label={node.connected ? "Healthy" : "Offline"}
        />
      </GlassCard>

      {/* Storage + Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <GlassCard
          className="md:col-span-1 flex flex-col items-center justify-center"
          delay={0.1}
        >
          <HardDrive className="w-5 h-5 text-muted-foreground mb-3" />
          <StorageRing
            used={node.storageUsed}
            total={node.storageTotal}
            size={150}
          />
          <p className="text-xs text-muted-foreground mt-3">Storage Capacity</p>
        </GlassCard>

        <div className="md:col-span-2 grid grid-cols-2 gap-4">
          {stats.map((s, i) => (
            <GlassCard
              key={s.label}
              delay={0.15 + i * 0.05}
              className="flex items-center gap-4"
            >
              <div className="w-9 h-9 rounded-lg gradient-neon flex items-center justify-center flex-shrink-0">
                <s.icon className="w-4 h-4 text-primary-foreground" />
              </div>
              <div>
                <p className="text-lg font-bold font-mono capitalize">
                  {s.value}
                </p>
                <p className="text-[10px] text-muted-foreground">{s.label}</p>
              </div>
            </GlassCard>
          ))}
        </div>
      </div>

      {/* Activity Log */}
      <GlassCard delay={0.3}>
        <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
          <Activity className="w-4 h-4" /> Activity Log
        </h3>
        <div className="space-y-2 max-h-48 overflow-auto">
          {[
            {
              time: "00:12:03",
              msg: "Shard #47 replicated successfully",
              type: "success",
            },
            {
              time: "00:11:58",
              msg: "Heartbeat acknowledged by master",
              type: "info",
            },
            {
              time: "00:11:45",
              msg: "Received write request for shard #32",
              type: "info",
            },
            {
              time: "00:11:30",
              msg: "Storage compaction completed",
              type: "success",
            },
            {
              time: "00:11:15",
              msg: "High memory usage detected (87%)",
              type: "warning",
            },
          ].map((log, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.4 + i * 0.05 }}
              className="flex items-center gap-3 text-xs py-1.5 border-b border-border last:border-0"
            >
              <span className="font-mono text-muted-foreground w-16">
                {log.time}
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                  log.type === "success"
                    ? "bg-success"
                    : log.type === "warning"
                      ? "bg-warning"
                      : "bg-neon-blue"
                }`}
              />
              <span className="text-foreground">{log.msg}</span>
            </motion.div>
          ))}
        </div>
      </GlassCard>
    </div>
  );
}
