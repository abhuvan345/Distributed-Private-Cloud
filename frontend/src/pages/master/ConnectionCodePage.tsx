import { useState, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Shield, Copy, Check, RefreshCw, Clock, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import GlassCard from "@/components/GlassCard";
import { createJoinCode } from "@/lib/api";
import { toast } from "sonner";

type CodeStatus = "active" | "used" | "expired";

interface CodeEntry {
  code: string;
  status: CodeStatus;
  createdAt: number;
}

export default function ConnectionCodePage() {
  const [currentCode, setCurrentCode] = useState<string>("");
  const [timeLeft, setTimeLeft] = useState(300);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<CodeEntry[]>([]);

  const generate = useCallback(async () => {
    try {
      const payload = await createJoinCode(300);
      setCurrentCode(payload.code);
      setTimeLeft(
        Math.max(0, Math.floor((payload.expiresAt - Date.now()) / 1000)),
      );
      setHistory((h): CodeEntry[] => {
        const updated: CodeEntry[] = h.map(
          (e): CodeEntry =>
            e.status === "active" ? { ...e, status: "expired" } : e,
        );
        return [
          {
            code: payload.code,
            status: "active" as CodeStatus,
            createdAt: Date.now(),
          },
          ...updated,
        ].slice(0, 5);
      });
    } catch {
      toast.error("Failed to generate join code");
    }
  }, []);

  useEffect(() => {
    void generate();
  }, [generate]);

  useEffect(() => {
    if (timeLeft <= 0) {
      setHistory((h) =>
        h.map((e) =>
          e.code === currentCode ? { ...e, status: "expired" } : e,
        ),
      );
      return;
    }
    const t = setInterval(() => setTimeLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [timeLeft, currentCode]);

  const copy = async () => {
    await navigator.clipboard.writeText(currentCode);
    setCopied(true);
    toast.success("Code copied to clipboard!");
    setTimeout(() => setCopied(false), 2000);
  };

  const mins = Math.floor(timeLeft / 60);
  const secs = timeLeft % 60;
  const expired = timeLeft <= 0;

  const statusColors: Record<CodeStatus, string> = {
    active: "text-success",
    used: "neon-text-cyan",
    expired: "text-destructive",
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div className="text-center">
        <h1 className="text-2xl font-bold gradient-neon-text">
          Connection Code
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Generate a secure code for worker nodes to join the cluster
        </p>
      </div>

      {/* Main Code Display */}
      <GlassCard className="relative overflow-hidden text-center py-12">
        {/* Animated background glow */}
        <motion.div
          animate={{ opacity: expired ? 0.05 : [0.08, 0.15, 0.08] }}
          transition={{ duration: 3, repeat: Infinity }}
          className="absolute inset-0 gradient-neon rounded-lg"
        />
        <div className="relative z-10">
          <motion.div
            animate={expired ? {} : { scale: [1, 1.05, 1] }}
            transition={{ duration: 3, repeat: Infinity }}
            className="mb-6"
          >
            <Shield
              className={`w-14 h-14 mx-auto ${expired ? "text-muted-foreground" : "neon-text-blue"}`}
            />
          </motion.div>

          <AnimatePresence mode="wait">
            <motion.div
              key={currentCode}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              className={`text-3xl md:text-4xl font-mono font-bold tracking-[0.2em] mb-6 ${
                expired ? "text-muted-foreground" : "neon-text-cyan"
              }`}
            >
              {currentCode}
            </motion.div>
          </AnimatePresence>

          {/* Timer */}
          <div className="flex items-center justify-center gap-2 mb-6">
            <Clock className="w-4 h-4 text-muted-foreground" />
            <span
              className={`font-mono text-lg ${expired ? "text-destructive" : "text-muted-foreground"}`}
            >
              {expired
                ? "EXPIRED"
                : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`}
            </span>
          </div>

          {/* Progress bar */}
          <div className="max-w-xs mx-auto h-1 rounded-full bg-muted overflow-hidden mb-8">
            <motion.div
              className="h-full gradient-neon rounded-full"
              animate={{ width: `${(timeLeft / 300) * 100}%` }}
              transition={{ duration: 0.5 }}
            />
          </div>

          <div className="flex items-center justify-center gap-3">
            <Button
              onClick={copy}
              disabled={expired}
              variant="outline"
              className="border-primary/30"
            >
              {copied ? (
                <Check className="w-4 h-4 mr-2" />
              ) : (
                <Copy className="w-4 h-4 mr-2" />
              )}
              {copied ? "Copied!" : "Copy Code"}
            </Button>
            <Button
              onClick={() => {
                void generate();
              }}
              className="gradient-neon text-primary-foreground"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Generate New
            </Button>
          </div>
        </div>
      </GlassCard>

      {/* History */}
      {history.length > 0 && (
        <GlassCard delay={0.2}>
          <h3 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
            <Zap className="w-4 h-4" /> Recent Codes
          </h3>
          <div className="space-y-2">
            {history.map((entry) => (
              <div
                key={entry.code + entry.createdAt}
                className="flex items-center justify-between py-2 border-b border-border last:border-0"
              >
                <span className="font-mono text-sm">{entry.code}</span>
                <span
                  className={`text-xs font-medium capitalize ${statusColors[entry.status]}`}
                >
                  {entry.status}
                </span>
              </div>
            ))}
          </div>
        </GlassCard>
      )}
    </div>
  );
}
