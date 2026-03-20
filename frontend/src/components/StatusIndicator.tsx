import { motion } from "framer-motion";

type Status = "online" | "offline" | "healthy" | "high-load" | "synced" | "syncing" | "stale";

const statusColors: Record<Status, string> = {
  online: "bg-success",
  healthy: "bg-success",
  synced: "bg-success",
  "high-load": "bg-warning",
  syncing: "bg-warning",
  offline: "bg-destructive",
  stale: "bg-destructive",
};

export default function StatusIndicator({ status, label }: { status: Status; label?: string }) {
  const isActive = status !== "offline" && status !== "stale";

  return (
    <div className="flex items-center gap-2">
      <span className="relative flex h-2.5 w-2.5">
        {isActive && (
          <motion.span
            animate={{ scale: [1, 1.8, 1], opacity: [0.6, 0, 0.6] }}
            transition={{ duration: 2, repeat: Infinity }}
            className={`absolute inset-0 rounded-full ${statusColors[status]}`}
          />
        )}
        <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${statusColors[status]}`} />
      </span>
      {label && <span className="text-xs capitalize text-muted-foreground">{label || status}</span>}
    </div>
  );
}
