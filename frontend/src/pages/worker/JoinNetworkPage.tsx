import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Server, ArrowRight, CheckCircle2, XCircle, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import GlassCard from "@/components/GlassCard";
import { joinLocalNode } from "@/lib/api";

type JoinState = "idle" | "validating" | "success" | "error";

export default function JoinNetworkPage() {
  const [code, setCode] = useState("");
  const [state, setState] = useState<JoinState>("idle");
  const [nodeId, setNodeId] = useState("");

  const join = async () => {
    if (!code.trim()) return;
    setState("validating");
    try {
      const result = await joinLocalNode();
      if (code.startsWith("JOIN-") && code.length >= 16 && result.ok) {
        setNodeId(result.nodeId);
        setState("success");
      } else {
        setState("error");
        setTimeout(() => setState("idle"), 3000);
      }
    } catch {
      setState("error");
      setTimeout(() => setState("idle"), 3000);
    }
  };

  return (
    <div className="flex items-center justify-center min-h-[80vh]">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold gradient-neon-text">
            Join Cluster
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Enter your connection code to join the storage network
          </p>
        </div>

        <AnimatePresence mode="wait">
          {state !== "success" ? (
            <motion.div
              key="form"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
            >
              <GlassCard className="space-y-6 py-8">
                <div className="w-16 h-16 mx-auto rounded-2xl gradient-neon flex items-center justify-center">
                  <Server className="w-8 h-8 text-primary-foreground" />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-muted-foreground">
                    Connection Code
                  </label>
                  <Input
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="JOIN-XXXX-XXXX-XXXX"
                    className="text-center font-mono text-lg tracking-widest bg-muted/50 border-border h-14"
                    maxLength={19}
                  />
                </div>

                <AnimatePresence>
                  {state === "error" && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="flex items-center gap-2 text-destructive text-sm justify-center"
                    >
                      <XCircle className="w-4 h-4" />
                      Invalid connection code. Please try again.
                    </motion.div>
                  )}
                </AnimatePresence>

                <Button
                  onClick={() => {
                    void join();
                  }}
                  disabled={state === "validating" || !code.trim()}
                  className="w-full gradient-neon text-primary-foreground h-12"
                >
                  {state === "validating" ? (
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{
                        duration: 1,
                        repeat: Infinity,
                        ease: "linear",
                      }}
                    >
                      <Wifi className="w-5 h-5" />
                    </motion.div>
                  ) : (
                    <>
                      Connect <ArrowRight className="w-4 h-4 ml-2" />
                    </>
                  )}
                </Button>
              </GlassCard>
            </motion.div>
          ) : (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
            >
              <GlassCard className="text-center space-y-6 py-10 neon-glow-blue">
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: "spring", stiffness: 200 }}
                >
                  <CheckCircle2 className="w-16 h-16 mx-auto text-success" />
                </motion.div>
                <div>
                  <h2 className="text-xl font-bold">Connected Successfully!</h2>
                  <p className="text-sm text-muted-foreground mt-1">
                    You have joined the storage cluster
                  </p>
                </div>
                <div className="glass-card p-4 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Node ID</span>
                    <span className="font-mono font-bold neon-text-cyan">
                      {nodeId}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Status</span>
                    <span className="text-success font-medium flex items-center gap-1.5">
                      <motion.span
                        animate={{ scale: [1, 1.3, 1] }}
                        transition={{ duration: 1.5, repeat: Infinity }}
                        className="w-2 h-2 rounded-full bg-success inline-block"
                      />
                      Connected
                    </span>
                  </div>
                </div>
              </GlassCard>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
