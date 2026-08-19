import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { fetchNotifications } from "../lib/apiClient.js";
import { acknowledgeNotification, getAcknowledgedIds } from "../lib/notificationTracking.js";

const POLL_INTERVAL_MS = 600000;
const MAX_TOASTS_AT_ONCE = 4;

export default function NotificationBell() {
  const { user } = useAuth();
  const [allNotifications, setAllNotifications] = useState([]);
  const [toasts, setToasts] = useState([]);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await fetchNotifications();
      setAllNotifications(data.notifications || []);
    } catch (err) {
      console.error("Failed to load notifications:", err);
    }
  }, []);

  useEffect(() => {
    loadNotifications();
    const interval = setInterval(loadNotifications, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [loadNotifications]);

  const unreadCount = user
    ? allNotifications.filter((n) => !getAcknowledgedIds(user.id).has(n.id)).length
    : 0;

  function handleBellClick() {
    if (!user) return;
    const acknowledged = getAcknowledgedIds(user.id);
    const unread = allNotifications
      .filter((n) => !acknowledged.has(n.id))
      .slice(0, MAX_TOASTS_AT_ONCE);
    setToasts(unread);
  }

  function handleCloseToast(notificationId) {
    if (user) acknowledgeNotification(user.id, notificationId);
    setToasts((prev) => prev.filter((t) => t.id !== notificationId));
    // Force a re-render so the unread badge count updates immediately.
    setAllNotifications((prev) => [...prev]);
  }

  return (
    <>
      <button
        onClick={handleBellClick}
        aria-label="Notifications"
        className="relative p-2 text-blue-200 hover:text-white rounded-lg border border-white/10"
      >
        🔔
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {toasts.length > 0 && (
        <div className="fixed top-4 right-4 z-[100] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="rounded-lg border border-white/10 bg-slate-900/95 backdrop-blur-xl shadow-xl p-3 text-sm animate-in fade-in slide-in-from-top-2"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium text-white">{toast.subject}</p>
                <button
                  onClick={() => handleCloseToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="text-blue-300/60 hover:text-white shrink-0 leading-none text-lg"
                >
                  ×
                </button>
              </div>
              <p className="text-blue-200/60 mt-1 whitespace-pre-line">{toast.text}</p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
