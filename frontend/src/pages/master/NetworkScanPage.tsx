import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Radar,
  CheckCircle2,
  Wifi,
  WifiOff,
  Search,
  RefreshCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import GlassCard from "@/components/GlassCard";
import StatusIndicator from "@/components/StatusIndicator";
import { approveNode, scanNetwork, type ScannedDevice } from "@/lib/api";

interface NetworkDevice {
  id: string;
  name: string;
  ip: string;
  mac: string;
  status: "online" | "offline";
  approved: boolean;
}

function toDevice(device: ScannedDevice): NetworkDevice {
  return {
    id: device.id,
    name: device.name,
    ip: device.ip,
    mac: device.mac,
    status: device.status,
    approved: device.approved,
  };
}

export default function NetworkScanPage() {
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<NetworkDevice[]>([]);
  const [search, setSearch] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subnet, setSubnet] = useState<string>("-");

  const scan = async () => {
    setScanning(true);
    setError(null);
    try {
      const result = await scanNetwork();
      setSubnet(result.subnet);
      setDevices(result.devices.map(toDevice));
    } catch (err) {
      setError((err as Error).message || "Failed to scan network");
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    void scan();
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const iv = setInterval(() => {
      void scan();
    }, 10000);
    return () => clearInterval(iv);
  }, [autoRefresh]);

  const approve = async (id: string) => {
    await approveNode(id);
    setDevices((d) =>
      d.map((dev) => (dev.id === id ? { ...dev, approved: true } : dev)),
    );
  };

  const filtered = devices.filter(
    (d) =>
      d.name.toLowerCase().includes(search.toLowerCase()) ||
      d.ip.includes(search),
  );

  const online = devices.filter((d) => d.status === "online").length;
  const approved = devices.filter((d) => d.approved).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold gradient-neon-text">
            Network Scanner
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Discover and approve storage nodes on your network
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Subnet: {subnet}.0/24
          </p>
        </div>
        <div className="flex gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAutoRefresh(!autoRefresh)}
            className={autoRefresh ? "neon-glow-blue border-neon-blue/50" : ""}
          >
            <RefreshCw
              className={`w-4 h-4 mr-2 ${autoRefresh ? "animate-spin" : ""}`}
            />
            Auto-refresh {autoRefresh ? "ON" : "OFF"}
          </Button>
          <Button
            onClick={scan}
            disabled={scanning}
            className="gradient-neon text-primary-foreground"
          >
            <Radar
              className={`w-4 h-4 mr-2 ${scanning ? "animate-spin" : ""}`}
            />
            {scanning ? "Scanning..." : "Scan Network"}
          </Button>
        </div>
      </div>

      {error && (
        <GlassCard className="border-destructive/40">
          <p className="text-sm text-destructive">{error}</p>
        </GlassCard>
      )}

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: "Devices Found", value: devices.length, icon: Radar },
          { label: "Online", value: online, icon: Wifi },
          { label: "Approved Nodes", value: approved, icon: CheckCircle2 },
        ].map((s, i) => (
          <GlassCard
            key={s.label}
            delay={i * 0.1}
            className="flex items-center gap-4"
          >
            <div className="w-10 h-10 rounded-lg gradient-neon flex items-center justify-center">
              <s.icon className="w-5 h-5 text-primary-foreground" />
            </div>
            <div>
              <p className="text-2xl font-bold font-mono">{s.value}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </div>
          </GlassCard>
        ))}
      </div>

      {/* Search */}
      {devices.length > 0 && (
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name or IP..."
            className="pl-10 bg-muted/50 border-border"
          />
        </div>
      )}

      {/* Scanning animation */}
      {scanning && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0 }}
              animate={{ opacity: [0.3, 0.6, 0.3] }}
              transition={{ duration: 1.5, repeat: Infinity, delay: i * 0.1 }}
              className="glass-card p-5 space-y-3"
            >
              <div className="h-4 w-2/3 rounded bg-muted animate-pulse" />
              <div className="h-3 w-1/2 rounded bg-muted animate-pulse" />
              <div className="h-3 w-3/4 rounded bg-muted animate-pulse" />
            </motion.div>
          ))}
        </div>
      )}

      {/* Device grid */}
      <AnimatePresence>
        {!scanning && filtered.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
          >
            {filtered.map((dev, i) => (
              <motion.div
                key={dev.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className={`glass-card p-5 space-y-3 transition-all hover:neon-glow-blue ${
                  dev.approved ? "border-success/30" : ""
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {dev.status === "online" ? (
                      <Wifi className="w-4 h-4 text-success" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-destructive" />
                    )}
                    <span className="font-mono text-sm font-medium">
                      {dev.name}
                    </span>
                  </div>
                  <StatusIndicator status={dev.status} />
                </div>
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>
                    IP:{" "}
                    <span className="font-mono text-foreground">{dev.ip}</span>
                  </p>
                  <p>
                    MAC:{" "}
                    <span className="font-mono text-foreground">{dev.mac}</span>
                  </p>
                </div>
                <div className="pt-2">
                  {dev.approved ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-success font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approved
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full text-xs border-primary/30 hover:gradient-neon hover:text-primary-foreground"
                      onClick={() => {
                        void approve(dev.id);
                      }}
                      disabled={
                        dev.status === "offline" || dev.id.startsWith("scan-")
                      }
                    >
                      Approve Node
                    </Button>
                  )}
                </div>
              </motion.div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {!scanning && devices.length === 0 && (
        <GlassCard className="text-center py-16">
          <Radar className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
          <p className="text-muted-foreground">
            Click "Scan Network" to discover devices
          </p>
        </GlassCard>
      )}
    </div>
  );
}
