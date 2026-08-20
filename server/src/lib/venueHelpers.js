import prisma from "./prisma.js";
import { ACTIVE_SLOT_STATUSES, BookingStatus } from "./constants.js";
import { timeslotsOverlap } from "./bookingHelpers.js";
import { assertTransition } from "./stateMachine.js";

/**
 * Same normalization as approvalController.js's stepApproverIds — a step's
 * specific-approver list, across both the current assignedApproverIds array
 * and the legacy singular assignedApproverId. Duplicated locally rather than
 * imported to avoid a cross-controller dependency; keep in sync if that
 * logic changes.
 */
function stepApproverIds(step) {
  if (Array.isArray(step?.assignedApproverIds) && step.assignedApproverIds.length > 0) {
    return step.assignedApproverIds;
  }
  if (step?.assignedApproverId) {
    return [step.assignedApproverId];
  }
  return [];
}

/**
 * Sync core of the last-tier-approver check — takes an already-loaded
 * `steps` array (from approvalChain.steps) so callers that already have the
 * chain in hand (e.g. venueController's venue list) don't pay a query per
 * venue. `isLastTierApproverForVenue` below is the DB-fetching wrapper for
 * callers (e.g. middleware) that only have a venueId.
 */
export function isLastTierApproverForSteps(steps, user) {
  if (!Array.isArray(steps) || steps.length === 0) return false;
  if (user.role === "ADMIN") return true;
  if (user.role !== "APPROVER") return false;

  const lastStep = [...steps].sort((a, b) => a.tier - b.tier).at(-1);
  const ids = stepApproverIds(lastStep);

  return ids.length > 0 ? ids.includes(user.id) : user.approverTier === lastStep.tier;
}

/**
 * True when `user` is authorized to act on the LAST (highest-tier) step of
 * the given venue's current approval chain — i.e. they are that venue's
 * final sign-off (or an ADMIN). Fetches the venue + chain itself; prefer
 * isLastTierApproverForSteps when the chain is already loaded.
 */
export async function isLastTierApproverForVenue(venueId, user) {
  if (!venueId) return false;

  const venue = await prisma.venue.findUnique({
    where: { id: venueId },
    include: { approvalChain: true },
  });
  if (!venue) return false;

  return isLastTierApproverForSteps(venue.approvalChain?.steps, user);
}

/**
 * Returns true when the venue has a blackout block overlapping [start, end).
 */
export async function isVenueBlocked(venueId, start, end, tx = prisma) {
  const blocks = await tx.venueBlock.findMany({
    where: { venueId },
  });

  return blocks.some((block) =>
    timeslotsOverlap(start, end, block.startAt, block.endAt)
  );
}

/**
 * Builds a Prisma where-clause fragment for active bookings overlapping a window.
 */
export function activeBookingOverlapFilter(start, end) {
  return {
    status: { in: [...ACTIVE_SLOT_STATUSES] },
    startAt: { lt: end },
    endAt: { gt: start },
  };
}

/**
 * Count of currently-active (PENDING/APPROVED/MODIFIED) bookings on a venue
 * that overlap ANY of the given windows — used by the Block Venue modal's
 * "this will affect N bookings" warning before the block is actually
 * created. windows is an array of {start, end} Date pairs (one per
 * recurrence occurrence for a recurring block, or a single-element array
 * for a one-off block). Counts each booking once even if it overlaps more
 * than one occurrence.
 */
export async function countAffectedBookings(venueId, windows, tx = prisma) {
  if (!Array.isArray(windows) || windows.length === 0) return 0;

  const bookings = await tx.booking.findMany({
    where: {
      venueId,
      status: { in: [...ACTIVE_SLOT_STATUSES] },
    },
    select: { id: true, startAt: true, endAt: true },
  });

  return bookings.filter((b) =>
    windows.some((w) => timeslotsOverlap(w.start, w.end, b.startAt, b.endAt))
  ).length;
}

/**
 * Cancels every currently-active booking on a venue that overlaps [start,
 * end) — the cascade fired when a NEW venue block is created (US-A4
 * extension: "blocking a venue cancels upcoming meetings in that window").
 * Only applies going forward, to blocks created from now on — deliberately
 * does not sweep pre-existing blocks. Mirrors cancelBooking in
 * bookingController.js exactly (same status transition, notification, audit
 * log shape) but is triggered by the block instead of the booker, so the
 * audit log's actorId is the person who created the block and the trigger
 * reason is recorded distinctly. Must run INSIDE the same transaction as
 * the venue_blocks insert — caller is responsible for calling
 * attemptImmediateDeliveryForBooking() per returned id AFTER that
 * transaction commits (never inline immediate delivery inside a
 * transaction — see outboxWorker.js).
 */
export async function cancelBookingsForNewBlock(tx, venueId, start, end, actorId, blockId) {
  const overlapping = await tx.booking.findMany({
    where: {
      venueId,
      ...activeBookingOverlapFilter(start, end),
    },
  });

  const cancelledIds = [];
  for (const booking of overlapping) {
    assertTransition(booking.status, BookingStatus.CANCELLED);

    await tx.booking.update({
      where: { id: booking.id },
      data: { status: BookingStatus.CANCELLED },
    });

    await tx.notificationOutbox.create({
      data: {
        bookingId: booking.id,
        recipientId: booking.bookerId,
        templateKey: "BOOKING_CANCELLED",
        payload: { bookingId: booking.id, reason: "venue_blocked" },
      },
    });

    await tx.auditLog.create({
      data: {
        entityType: "booking",
        entityId: booking.id,
        action: "CANCEL_BOOKING",
        actorId,
        metadata: {
          previousStatus: booking.status,
          newStatus: BookingStatus.CANCELLED,
          trigger: "venue_block_created",
          venueBlockId: blockId,
        },
      },
    });

    cancelledIds.push(booking.id);
  }

  return cancelledIds;
}