import prisma from "./prisma.js";
import { ACTIVE_SLOT_STATUSES } from "./constants.js";
import { timeslotsOverlap } from "./bookingHelpers.js";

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