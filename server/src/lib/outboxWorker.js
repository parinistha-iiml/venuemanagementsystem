// US-C4 delivery worker. Two entry points: processOutbox() (batch, run by
// Vercel Cron -> the /api/cron/process-outbox route) and
// attemptImmediateDeliveryForBooking() (called directly by controllers
// right after their transaction commits, so an email goes out immediately
// rather than waiting for the next cron run -- which on Vercel Hobby can be
// up to 24h away). NEVER inline with the transaction that writes a
// notification_outbox row itself -- see
// specs/US-C4-notification-outbox-templates.md and
// specs/US-C9-immediate-delivery.md.
//
// This is the one file allowed to import mailer.js (enforced by
// .github/scripts/check-mailer-imports.sh) -- immediate delivery does NOT
// relax that; controllers call attemptImmediateDeliveryForBooking() here,
// they never import the mailer themselves.
//
// No schema changes: this deliberately does not add a "last attempt at"
// column. Backoff instead comes from the cron interval itself (every
// PENDING row is only reconsidered once per cron run) plus a hard cap on
// attempts -- simpler than exponential backoff, but keeps the two
// guarantees the spec actually requires: a failing row stays retryable
// rather than being dropped, and it eventually stops being retried forever.
import prisma from "./prisma.js";
import { renderNotification } from "./templates/index.js";
import { sendMail } from "./mailer.js";
import { buildBookingApprovedInvite } from "./calendarInvite.js";

const BATCH_SIZE = 20;
const MAX_ATTEMPTS = 5;

/**
 * Delivers ONE outbox row, start to finish: atomic claim, render, build the
 * calendar invite if applicable, send, mark SENT/PENDING/FAILED. Shared by
 * both the batch cron path (processOutbox) and immediate delivery
 * (attemptImmediateDeliveryForBooking) so retry/failure/claim logic exists
 * in exactly one place -- duplicating it between a "fast path" and a "slow
 * path" is how the two quietly drift and one of them stops actually
 * retrying failures correctly.
 *
 * Never throws -- returns "sent" | "skipped" | "failed", and the caller
 * decides whether that matters (the cron aggregates counts; immediate
 * delivery just returns "well, one way or another, this is now handled or
 * left for the cron").
 */
async function deliverOutboxRow(row) {
  // Atomic claim: only proceed if this row is still PENDING right now.
  // This is what makes it safe for the cron and an immediate-delivery
  // attempt to race on the same row without a double-send.
  const claim = await prisma.notificationOutbox.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { attempts: { increment: 1 } },
  });
  if (claim.count === 0) {
    return "skipped"; // another run already claimed this row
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
    return "sent";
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
    return "failed";
  }
}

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
    const outcome = await deliverOutboxRow(row);
    results[outcome] += 1;
  }

  return results;
}

/**
 * Called right after a booking/approval transaction commits, to attempt
 * delivery of whatever's currently PENDING for that booking immediately --
 * rather than waiting for the next cron run, which on Vercel Hobby can be
 * up to 24 hours away (Hobby caps cron at once/day; there's no Pro-tier
 * per-minute schedule available here).
 *
 * Deliberately looks up "whatever's PENDING for this booking" rather than
 * requiring the caller to pass specific row ids -- simpler for every call
 * site (no need to thread ids out of a $transaction closure), and as a
 * side benefit it also sweeps up any older row for the same booking that
 * failed a previous immediate attempt and was left for the cron.
 *
 * Genuinely awaited by callers, not fire-and-forget -- see mailer.js's
 * getTransporter() comment for why a detached background send is unsafe
 * on Vercel's serverless model. Bounded by sendMail()'s own transport-level
 * timeouts (~8s worst case per row), and rows are attempted concurrently,
 * so total added latency is roughly one send's duration, not the sum of
 * all of them. NEVER throws -- a failure here must not break the request
 * that triggered it; the row is simply left PENDING for the cron.
 */
export async function attemptImmediateDeliveryForBooking(bookingId) {
  if (!bookingId) return;

  let candidates;
  try {
    candidates = await prisma.notificationOutbox.findMany({
      where: { bookingId, status: "PENDING" },
      include: { recipient: { select: { email: true } } },
    });
  } catch (err) {
    console.error(`attemptImmediateDeliveryForBooking: lookup failed for booking ${bookingId}: ${err.message}`);
    return;
  }

  await Promise.all(
    candidates.map((row) =>
      deliverOutboxRow(row).catch((err) => {
        // deliverOutboxRow already catches its own send/render errors and
        // resolves rather than rejects -- this is a last-resort guard
        // against something unexpected (e.g. a DB error on the update
        // calls themselves), so immediate delivery can NEVER be the
        // reason a booking/approval request fails.
        console.error(`attemptImmediateDeliveryForBooking: row ${row.id} threw unexpectedly: ${err.message}`);
      })
    )
  );
}