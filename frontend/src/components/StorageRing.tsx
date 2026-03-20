import { motion } from "framer-motion";

interface StorageRingProps {
  used: number;
  total: number;
  size?: number;
}

export default function StorageRing({ used, total, size = 120 }: StorageRingProps) {
  const pct = Math.round((used / total) * 100);
  const r = (size - 12) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (pct / 100) * circumference;
  const color = pct > 90 ? "hsl(var(--destructive))" : pct > 70 ? "hsl(var(--warning))" : "hsl(var(--neon-cyan))";

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth={6} />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={color} strokeWidth={6} strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 1.2, ease: "easeOut" }}
          style={{ filter: `drop-shadow(0 0 6px ${color})` }}
        />
      </svg>
      <div className="absolute text-center">
        <span className="text-lg font-bold font-mono" style={{ color }}>{pct}%</span>
        <p className="text-[9px] text-muted-foreground">{used}/{total} GB</p>
      </div>
    </div>
  );
}
