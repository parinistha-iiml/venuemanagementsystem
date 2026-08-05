import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { fetchVenues, fetchUsers, fetchAuditLogs, fetchUtilizationMetrics } from "../lib/apiClient.js";
import Layout from "../components/Layout.jsx";
import { Card, Spinner } from "../components/ui/index.js";
import UtilizationChart from "../components/UtilizationChart.jsx";

export default function AdminOverviewPage() {
  const [venues, setVenues] = useState([]);
  const [users, setUsers] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadData = async () => {
    try {
      setLoading(true);
      const [venuesData, usersData, logsData, metricsData] = await Promise.all([
        fetchVenues(),
        fetchUsers(),
        fetchAuditLogs().catch(() => []),
        fetchUtilizationMetrics().catch(() => null),
      ]);
      // GET /api/venues wraps its payload as { venues: [...] }, unlike
      // /api/users and /api/audit-logs which return bare arrays — unwrap it
      // here. Array.isArray guard keeps this safe even if the response
      // shape ever changes or the request partially fails.
      const venuesList = Array.isArray(venuesData) ? venuesData : venuesData?.venues;
      setVenues(Array.isArray(venuesList) ? venuesList : []);
      setUsers(Array.isArray(usersData) ? usersData : []);
      setAuditLogs(Array.isArray(logsData) ? logsData : []);
      setMetrics(metricsData);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const approverCount = users.filter((u) => u.role === "APPROVER").length;
  const adminCount = users.filter((u) => u.role === "ADMIN").length;
  const bookerCount = users.filter((u) => u.role === "BOOKER").length;

  // Utilization metrics only return venueId, not names -- build the lookup
  // from the venues we already fetched rather than changing the API.
  const venueNameById = venues.reduce((acc, v) => {
    acc[v.id] = v.name;
    return acc;
  }, {});

  const fmtTime = (dt) => new Date(dt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" });

  return (
    <Layout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Admin Hub</h1>
          <p className="text-blue-200/60 mt-1">
            System overview, utilization metrics, audit trail, and user management
          </p>
        </div>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">
            {error}
          </div>
        )}

        {loading ? (
          <Spinner label="Loading administration overview…" />
        ) : (
          <>
            {/* KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card hover={false}>
                <p className="text-blue-200/60 text-xs font-medium uppercase tracking-wider">
                  Total Venues
                </p>
                <h3 className="text-3xl font-bold text-white mt-1">{venues.length}</h3>
                <p className="text-blue-300/40 text-xs mt-2">Active campus spaces</p>
              </Card>

              <Card hover={false}>
                <p className="text-blue-200/60 text-xs font-medium uppercase tracking-wider">
                  Registered Users
                </p>
                <h3 className="text-3xl font-bold text-white mt-1">{users.length}</h3>
                <p className="text-blue-300/40 text-xs mt-2">
                  {bookerCount} Bookers &middot; {approverCount} Approvers
                </p>
              </Card>

              <Card hover={false}>
                <p className="text-blue-200/60 text-xs font-medium uppercase tracking-wider">
                  Approver Tiers
                </p>
                <h3 className="text-3xl font-bold text-amber-400 mt-1">{approverCount}</h3>
                <p className="text-blue-300/40 text-xs mt-2">Tier 1 & Tier 2 active</p>
              </Card>

              <Card hover={false}>
                <p className="text-blue-200/60 text-xs font-medium uppercase tracking-wider">
                  Administrators
                </p>
                <h3 className="text-3xl font-bold text-purple-400 mt-1">{adminCount}</h3>
                <p className="text-blue-300/40 text-xs mt-2">Full elevated control</p>
              </Card>
            </div>

            {/* Quick Nav Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Link to="/admin/users">
                <Card className="hover:border-blue-500/40 group cursor-pointer p-6">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center text-2xl group-hover:scale-110 transition-transform">
                      👥
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white group-hover:text-blue-300 transition">
                        User & Role Management
                      </h3>
                      <p className="text-blue-200/60 text-sm mt-1">
                        Elevate users to Approvers or Admins and configure tiers.
                      </p>
                    </div>
                  </div>
                </Card>
              </Link>

              <Link to="/admin/venues">
                <Card className="hover:border-emerald-500/40 group cursor-pointer p-6">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-2xl group-hover:scale-110 transition-transform">
                      🏢
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white group-hover:text-emerald-300 transition">
                        Venue Management
                      </h3>
                      <p className="text-blue-200/60 text-sm mt-1">
                        Add, edit, or remove campus venues.
                      </p>
                    </div>
                  </div>
                </Card>
              </Link>

              <Link to="/admin/approval-chains">
                <Card className="hover:border-amber-500/40 group cursor-pointer p-6">
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center text-2xl group-hover:scale-110 transition-transform">
                      🔗
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white group-hover:text-amber-300 transition">
                        Approval Chains
                      </h3>
                      <p className="text-blue-200/60 text-sm mt-1">
                        Configure approver tiers and escalation windows.
                      </p>
                    </div>
                  </div>
                </Card>
              </Link>
            </div>

            {/* Utilization Metrics */}
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-white">Utilization Metrics</h2>
              <Card hover={false}>
                {metrics ? (
                  <UtilizationChart metrics={metrics} venueNameById={venueNameById} />
                ) : (
                  <p className="text-blue-200/50 text-sm italic">
                    Utilization metrics are unavailable right now.
                  </p>
                )}
              </Card>
            </div>

            {/* System Audit Log Feed */}
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-white">System Audit Log Feed</h2>
              <Card hover={false}>
                {auditLogs.length === 0 ? (
                  <p className="text-blue-200/50 text-sm italic">No system audit logs recorded yet.</p>
                ) : (
                  <div className="space-y-3">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between p-3 bg-white/5 rounded-lg border border-white/5 text-sm gap-2"
                      >
                        <div>
                          <span className="font-semibold text-blue-300">{log.action}</span>
                          <span className="text-blue-200/60 ml-2">by {log.actor?.name || "System"}</span>
                          {log.metadata && (
                            <p className="text-xs text-blue-300/60 mt-0.5 font-mono">
                              {JSON.stringify(log.metadata)}
                            </p>
                          )}
                        </div>
                        <span className="text-xs text-blue-300/40 whitespace-nowrap">
                          {fmtTime(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}
