// Tracks which notification_outbox ids the current user has already had
// toasted at them and closed. No server-side "seen" column -- this is the
// entire read/unread model, kept client-side on purpose.
const STORAGE_PREFIX = "vbs_acknowledged_notifications_";

function keyFor(userId) {
  return `${STORAGE_PREFIX}${userId}`;
}

export function getAcknowledgedIds(userId) {
  try {
    const raw = localStorage.getItem(keyFor(userId));
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
}

export function acknowledgeNotification(userId, notificationId) {
  const ids = getAcknowledgedIds(userId);
  ids.add(notificationId);
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify([...ids]));
  } catch {
    // localStorage unavailable (private browsing, quota) -- fail silently,
    // worst case the same notification gets toasted again next load.
  }
}

// Same as acknowledgeNotification but for several ids in one localStorage
// write — used by the "close all" action on the notification panel so
// dismissing everything at once doesn't do one read-modify-write per toast.
export function acknowledgeNotifications(userId, notificationIds) {
  const ids = getAcknowledgedIds(userId);
  for (const id of notificationIds) ids.add(id);
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify([...ids]));
  } catch {
    // See acknowledgeNotification above.
  }
}
