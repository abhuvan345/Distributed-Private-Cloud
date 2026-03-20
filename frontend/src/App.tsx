import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import DashboardLayout from "@/components/DashboardLayout";
import NetworkScanPage from "@/pages/master/NetworkScanPage";
import ConnectionCodePage from "@/pages/master/ConnectionCodePage";
import TopologyMapPage from "@/pages/master/TopologyMapPage";
import JoinNetworkPage from "@/pages/worker/JoinNetworkPage";
import NodeStatusPage from "@/pages/worker/NodeStatusPage";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Navigate to="/master/scan" replace />} />
          <Route
            path="/master/*"
            element={
              <DashboardLayout>
                <Routes>
                  <Route path="scan" element={<NetworkScanPage />} />
                  <Route path="connect-code" element={<ConnectionCodePage />} />
                  <Route path="topology" element={<TopologyMapPage />} />
                </Routes>
              </DashboardLayout>
            }
          />
          <Route
            path="/worker/*"
            element={
              <DashboardLayout>
                <Routes>
                  <Route path="join" element={<JoinNetworkPage />} />
                  <Route path="status" element={<NodeStatusPage />} />
                </Routes>
              </DashboardLayout>
            }
          />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
