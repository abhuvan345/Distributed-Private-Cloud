import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  Radar, KeyRound, Network, Server, Activity,
  ChevronLeft, ChevronRight, Zap
} from "lucide-react";

const masterLinks = [
  { to: "/master/scan", label: "Network Scan", icon: Radar },
  { to: "/master/connect-code", label: "Connection Code", icon: KeyRound },
  { to: "/master/topology", label: "Topology Map", icon: Network },
];

const workerLinks = [
  { to: "/worker/join", label: "Join Network", icon: Server },
  { to: "/worker/status", label: "Node Status", icon: Activity },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const location = useLocation();
  const isMaster = location.pathname.startsWith("/master");

  return (
    <div className="flex h-screen overflow-hidden bg-background grid-pattern">
      {/* Sidebar */}
      <motion.aside
        animate={{ width: collapsed ? 72 : 260 }}
        transition={{ duration: 0.3 }}
        className="glass-card relative z-20 flex flex-col border-r border-border rounded-none"
      >
        <div className="flex items-center gap-3 p-4 border-b border-border">
          <div className="w-8 h-8 rounded-lg gradient-neon flex items-center justify-center flex-shrink-0">
            <Zap className="w-4 h-4 text-primary-foreground" />
          </div>
          {!collapsed && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="overflow-hidden">
              <h1 className="text-sm font-bold gradient-neon-text whitespace-nowrap">ShardOrchestrator</h1>
              <p className="text-[10px] text-muted-foreground whitespace-nowrap">Distributed Storage</p>
            </motion.div>
          )}
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {!collapsed && (
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-3 mb-2">
              {isMaster ? "Master Node" : "Worker Node"}
            </p>
          )}
          {(isMaster ? masterLinks : workerLinks).map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all duration-200 group ${
                  isActive
                    ? "glass neon-glow-blue text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`
              }
            >
              <link.icon className="w-4 h-4 flex-shrink-0 group-hover:text-neon-blue transition-colors" />
              {!collapsed && <span className="whitespace-nowrap">{link.label}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-border space-y-1">
          {!collapsed && (
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-3 mb-2">
              Switch Mode
            </p>
          )}
          <NavLink
            to={isMaster ? "/worker/join" : "/master/scan"}
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-all"
          >
            <Server className="w-4 h-4 flex-shrink-0" />
            {!collapsed && <span>{isMaster ? "Worker Mode" : "Master Mode"}</span>}
          </NavLink>
        </div>

        <button
          onClick={() => setCollapsed(!collapsed)}
          className="absolute -right-3 top-1/2 w-6 h-6 rounded-full glass flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors neon-glow-blue"
        >
          {collapsed ? <ChevronRight className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />}
        </button>
      </motion.aside>

      {/* Main */}
      <main className="flex-1 overflow-auto p-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25 }}
            className="h-full"
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}
