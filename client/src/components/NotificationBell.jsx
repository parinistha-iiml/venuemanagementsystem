import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { fetchNotifications } from "../lib/apiClient.js";
import { acknowledgeNotification, acknowledgeNotifications, getAcknowledgedIds } from "../lib/notificationTracking.js";

const POLL_INTERVAL_MS = 600000;
const MAX_TOASTS_AT_ONCE = 4;

export default function NotificationBell() {
  const { user } = useAuth();
  const [allNotifications, setAllNotifications] = useState([]);
  const [toasts, setToasts] = useState([]);
  const panelRef = useRef(null);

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
    if (toasts.length > 0) {
      // Bell acts as a toggle: click again to close the whole panel,
      // same as clicking outside it or pressing Escape.
      setToasts([]);
      return;
    }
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

  // Close every currently-shown toast in one go — the whole point being
  // that the person doesn't have to click each toast's own × individually.
  function handleCloseAll() {
    if (user) acknowledgeNotifications(user.id, toasts.map((t) => t.id));
    setToasts([]);
    setAllNotifications((prev) => [...prev]);
  }

  // Click-outside and Escape both close the whole panel at once, same as
  // the profile dropdown in Layout.jsx.
  useEffect(() => {
    if (toasts.length === 0) return;
    const handleClickOutside = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) {
        setToasts([]);
      }
    };
    const handleEscape = (e) => {
      if (e.key === "Escape") setToasts([]);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [toasts.length]);

  return (
    <>
      <button
        onClick={handleBellClick}
        aria-label="Notifications"
        className="relative p-2 text-neon-muted-foreground hover:text-neon-ink rounded-lg border border-neon-border"
      >
        🔔
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {toasts.length > 0 && (
        <div ref={panelRef} className="fixed top-4 right-4 z-[100] w-80 max-w-[calc(100vw-2rem)]">
          {toasts.length > 1 && (
            <button
              onClick={handleCloseAll}
              className="mb-2 w-full text-right text-[11px] text-neon-muted-foreground hover:text-neon-ink transition"
            >
              Close all
            </button>
          )}
          <div className="flex flex-col gap-2">
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className="rounded-lg border border-neon-border bg-neon-card backdrop-blur-xl shadow-xl p-3 text-sm animate-in fade-in slide-in-from-top-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-neon-ink">{toast.subject}</p>
                  <button
                    onClick={() => handleCloseToast(toast.id)}
                    aria-label="Dismiss notification"
                    className="text-neon-muted-foreground hover:text-neon-ink shrink-0 leading-none text-lg"
                  >
                    ×
                  </button>
                </div>
                <p className="text-neon-muted-foreground mt-1 whitespace-pre-line">{toast.text}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
