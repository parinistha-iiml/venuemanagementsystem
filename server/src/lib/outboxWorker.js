// US-C4 delivery worker. Triggered on a schedule (Vercel Cron -> the
// /api/cron/process-outbox route), NEVER inline with the transaction that
// writes a notification_outbox row -- see specs/US-C4-notification-outbox-templates.md.
//
// This is the one file allowed to import mailer.js (enforced by
// .github/scripts/check-mailer-imports.sh).
//
// No schema changes: this deliberately does not add a "last attempt at"
// column. Backoff instead comes from the cron interval itself (every
// PENDING row is only reconsidered once per cron run, ~5 min apart) plus a
// hard cap on attempts -- simpler than exponential backoff, but keeps the
// two guarantees the spec actually requires: a failing row stays retryable
// rather than being dropped, and it eventually stops being retried forever.
import prisma from "./prisma.js";
import { renderNotification } from "./templates/index.js";
import { sendMail } from "./mailer.js";
import { buildBookingApprovedInvite } from "./calendarInvite.js";

const BATCH_SIZE = 20;
const MAX_ATTEMPTS = 5;

/**
 * Processes one batch of PENDING notification_outbox rows. Safe to call
 * concurrently or repeatedly -- the atomic claim below (updateMany guarded
 * on status still being PENDING) means two overlapping runs can't both send
 * the same row, which is what makes re-running this idempotent.
 */
export async function processOutbox() {
  const candidates = await prisma.notificationOutbox.findMany({
    where: { status: "PENDING" },
    orderBy: { createdAt: "asc" },
    take: BATCH_SIZE,
    include: { recipient: { select: { email: true } } },
  });

  const results = { sent: 0, failed: 0, skipped: 0 };

  for (const row of candidates) {
    // Atomic claim: only proceed if this row is still PENDING right now.
    const claim = await prisma.notificationOutbox.updateMany({
      where: { id: row.id, status: "PENDING" },
      data: { attempts: { increment: 1 } },
    });
    if (claim.count === 0) {
      results.skipped += 1;
      continue; // another run already claimed this row
    }

    try {
      if (!row.recipient?.email) {
        throw new Error("recipient not found");
      }

      const { subject, text } = renderNotification(row.templateKey, row.payload);

      // BOOKING_APPROVED carries a calendar invite (.ics) so the booker
      // gets it as an actual Google Calendar notification, not just an
      // email -- built here, not in the template, since it's a MIME
      // attachment rather than rendered copy.
      let icalEvent;
      if (row.templateKey === "BOOKING_APPROVED") {
        icalEvent = {
          filename: "invite.ics",
          method: "REQUEST",
          content: buildBookingApprovedInvite({
            bookingId: row.bookingId,
            venueName: row.payload.venueName,
            location: row.payload.location,
            purpose: row.payload.purpose,
            timeslot: row.payload.timeslot,
            organizerEmail: process.env.SMTP_FROM || process.env.SMTP_USER,
          }),
        };
      }

      await sendMail({ to: row.recipient.email, subject, text, icalEvent });

      await prisma.notificationOutbox.update({
        where: { id: row.id },
        data: { status: "SENT", sentAt: new Date() },
      });
      results.sent += 1;
    } catch (err) {
      // Never log recipient email or body content in plaintext (US-C4) --
      // row id and template key only.
      console.error(
        `outbox row ${row.id} (${row.templateKey}) failed: ${err.message}`
      );

      const attemptsSoFar = row.attempts + 1; // matches what the claim above just wrote
      await prisma.notificationOutbox.update({
        where: { id: row.id },
        data: { status: attemptsSoFar >= MAX_ATTEMPTS ? "FAILED" : "PENDING" },
      });
      results.failed += 1;
    }
  }

  return results;
}
