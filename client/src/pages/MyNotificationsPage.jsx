import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { fetchNotifications } from "../lib/apiClient.js";
import { getAcknowledgedIds } from "../lib/notificationTracking.js";
import Layout from "../components/Layout.jsx";
import { Card } from "../components/ui/index.js";
import { Spinner } from "../components/ui/Spinner.jsx";

export default function MyNotificationsPage() {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await fetchNotifications();
        if (!cancelled) setNotifications(data.notifications || []);
      } catch (err) {
        if (!cancelled) setError(err.message || "Failed to load notifications.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const acknowledged = user ? getAcknowledgedIds(user.id) : new Set();

  return (
    <Layout>
      <div className="max-w-2xl mx-auto">
        <h1 className="text-2xl font-bold text-neon-ink mb-1">My Notifications</h1>
        <p className="text-neon-muted-foreground text-sm mb-6">
          A log of every notification sent to you — same content as the emails.
        </p>

        {loading && <Spinner label="Loading notifications…" />}
        {error && <p className="text-red-300 text-sm">{error}</p>}

        {!loading && !error && notifications.length === 0 && (
          <Card hover={false}>
            <p className="text-neon-muted-foreground text-sm">No notifications yet.</p>
          </Card>
        )}

        <div className="space-y-3">
          {notifications.map((n) => {
            const isUnread = !acknowledged.has(n.id);
            return (
              <Card key={n.id} hover={false} className={isUnread ? "border-blue-500/30" : ""}>
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-neon-ink">{n.subject}</p>
                  {isUnread && (
                    <span className="text-[10px] uppercase tracking-wide text-neon-muted-foreground bg-blue-600/20 px-1.5 py-0.5 rounded shrink-0">
                      New
                    </span>
                  )}
                </div>
                <p className="text-neon-muted-foreground text-sm mt-1 whitespace-pre-line">{n.text}</p>
                <p className="text-neon-muted-foreground text-[10px] mt-2">
                  {new Date(n.createdAt).toLocaleString()}
                </p>
              </Card>
            );
          })}
        </div>
      </div>
    </Layout>
  );
}

