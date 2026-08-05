// Backs both the toaster (unread popups) and the "My Notifications" log
// page. Reads the same notification_outbox rows the email worker sends
// from, and renders them with the same templates (server/src/lib/templates)
// -- so what's shown in-app always matches what went out in the email,
// with zero duplicated copy.
//
// No "seen" column: which notifications have already been shown as a toast
// is tracked client-side (localStorage), not on the server. This endpoint
// just returns the full recent history every time; the client decides
// what's new.
import prisma from "../lib/prisma.js";
import { renderNotification } from "../lib/templates/index.js";

const LIST_LIMIT = 50;

/** GET /api/notifications — the signed-in user's recent notification log. */
export async function listNotifications(req, res, next) {
  try {
    const rows = await prisma.notificationOutbox.findMany({
      where: { recipientId: req.user.id },
      orderBy: { createdAt: "desc" },
      take: LIST_LIMIT,
    });

    const notifications = rows.map((row) => {
      const { subject, text } = renderNotification(row.templateKey, row.payload);
      return {
        id: row.id,
        bookingId: row.bookingId,
        subject,
        text,
        createdAt: row.createdAt,
      };
    });

    res.json({ notifications });
  } catch (err) {
    next(err);
  }
}
