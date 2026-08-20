import prisma from "../lib/prisma.js";
import { cancelBookingsForNewBlock, countAffectedBookings } from "../lib/venueHelpers.js";
import { attemptImmediateDeliveryForBooking } from "../lib/outboxWorker.js";
//import { Role } from "../../../shared/index.js";

/**
 * GET /api/admin/venues/:id/blocks — list blackout blocks for a venue.
 * Access gated by requireVenueBlockAccess (Admin, or the venue's last-tier
 * approver) so the Block Venue page can show existing blocks before adding
 * a new one.
 */
export async function listVenueBlocks(req, res, next) {
  try {
    const { id: venueId } = req.params;

    const venue = await prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) {
      return res.status(404).json({ error: "Venue not found." });
    }

    const blocks = await prisma.venueBlock.findMany({
      where: { venueId },
      include: { createdByUser: { select: { id: true, name: true } } },
      orderBy: { startAt: "asc" },
    });

    return res.json({
      blocks: blocks.map((b) => ({
        id: b.id,
        venueId: b.venueId,
        startAt: b.startAt,
        endAt: b.endAt,
        recurring: b.recurring,
        reason: b.reason,
        createdBy: b.createdByUser,
        createdAt: b.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/admin/venues/:id/blocks — create venue blackout (US-A4).
 */
export async function createVenueBlock(req, res, next) {
  try {
    const { id: venueId } = req.params;
    const { startAt, endAt, recurring, reason } = req.body;

    if (!startAt || !endAt) {
      return res
        .status(400)
        .json({ error: "startAt and endAt are required." });
    }

    const start = new Date(startAt);
    const end = new Date(endAt);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ error: "Invalid block timeframe." });
    }

    const venue = await prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) {
      return res.status(404).json({ error: "Venue not found." });
    }

    const block = await prisma.$transaction(async (tx) => {
      const created = await tx.venueBlock.create({
        data: {
          venueId,
          startAt: start,
          endAt: end,
          recurring: Boolean(recurring),
          reason: reason ?? "",
          createdBy: req.user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          entityType: "venue_block",
          entityId: created.id,
          action: "VENUE_BLOCK_CREATED",
          actorId: req.user.id,
          metadata: { venueId, startAt: start, endAt: end, reason },
        },
      });

      // US-A4 extension: blocking a venue cancels any currently-active
      // booking that falls within the block's window — applies only to
      // this new block going forward, not swept retroactively onto
      // pre-existing blocks.
      const cancelledBookingIds = await cancelBookingsForNewBlock(
        tx,
        venueId,
        start,
        end,
        req.user.id,
        created.id
      );

      return { created, cancelledBookingIds };
    });

    // Immediate delivery happens AFTER the transaction commits, same rule
    // as every other cancellation path — see outboxWorker.js.
    for (const bookingId of block.cancelledBookingIds) {
      await attemptImmediateDeliveryForBooking(bookingId);
    }

    return res.status(201).json({
      block: block.created,
      cancelledBookingsCount: block.cancelledBookingIds.length,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/admin/venues/:id/blocks/affected-count — preview, before a block
 * is actually created, how many currently-active bookings would be
 * cancelled by it. Accepts one or more windows (?windows=<JSON array of
 * {startAt, endAt}>) so a recurring block's modal can show ONE combined
 * count across every occurrence in a single request, rather than the
 * client firing one request per occurrence.
 */
export async function getAffectedBookingsCount(req, res, next) {
  try {
    const { id: venueId } = req.params;
    const { windows } = req.query;

    if (!windows) {
      return res.status(400).json({ error: "windows query param is required." });
    }

    let parsed;
    try {
      parsed = JSON.parse(windows);
    } catch {
      return res.status(400).json({ error: "windows must be a JSON array." });
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return res.status(400).json({ error: "windows must be a non-empty array." });
    }

    const venue = await prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) {
      return res.status(404).json({ error: "Venue not found." });
    }

    const parsedWindows = parsed.map((w) => ({
      start: new Date(w.startAt),
      end: new Date(w.endAt),
    }));
    if (parsedWindows.some((w) => Number.isNaN(w.start.getTime()) || Number.isNaN(w.end.getTime()) || w.end <= w.start)) {
      return res.status(400).json({ error: "Each window needs a valid startAt before endAt." });
    }

    const count = await countAffectedBookings(venueId, parsedWindows);
    return res.json({ count });
  } catch (error) {
    next(error);
  }
}

/** DELETE /api/admin/blocks/:blockId */
export async function removeVenueBlock(req, res, next) {
  try {
    const { blockId } = req.params;

    await prisma.$transaction(async (tx) => {
      const block = await tx.venueBlock.delete({ where: { id: blockId } });

      await tx.auditLog.create({
        data: {
          entityType: "venue_block",
          entityId: blockId,
          action: "VENUE_BLOCK_DELETED",
          actorId: req.user.id,
          metadata: { venueId: block.venueId },
        },
      });
    });

    return res.json({ message: "Venue block removed successfully" });
  } catch (error) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Venue block not found." });
    }
    next(error);
  }
}

/** GET /api/admin/metrics/utilization — admin utilization metrics (US-A5). */
export async function getUtilizationMetrics(req, res, next) {
  try {
    const { startDate, endDate } = req.query;

    const start = startDate
      ? new Date(startDate)
      : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const end = endDate ? new Date(endDate) : new Date();

    const totalBookings = await prisma.booking.count({
      where: { createdAt: { gte: start, lte: end } },
    });

    const statusCounts = await prisma.booking.groupBy({
      by: ["status"],
      where: { createdAt: { gte: start, lte: end } },
      _count: { status: true },
    });

    const venueStats = await prisma.booking.groupBy({
      by: ["venueId"],
      where: {
        status: "APPROVED",
        createdAt: { gte: start, lte: end },
      },
      _count: { id: true },
    });

    return res.json({
      timeframe: { start, end },
      totalBookings,
      statusBreakdown: statusCounts.reduce((acc, curr) => {
        acc[curr.status] = curr._count.status;
        return acc;
      }, {}),
      venueUtilization: venueStats,
    });
  } catch (error) {
    next(error);
  }
}

export async function listUsers(req, res, next) {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        approverTier: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return res.json(users);
  } catch (err) {
    next(err);
  }
}

const MAX_APPROVAL_TIERS = 6;

// NOTE: specs/US-C1-configurable-approval-chains.md's original edge case says
// a zero-step chain should be rejected. Product decision overrides that: an
// empty chain now means "no approval required" — see createBooking in
// bookingController.js, which auto-approves bookings against an empty chain.
//
// Each step also accepts an optional `assignedApproverIds` (US-C7; replaces
// the earlier singular `assignedApproverId`). This is an addition beyond
// what shared/contracts.js documents for ApprovalChainConfigRequest
// (tier/role/escalationWindowHours only) — it's additive and
// backward-compatible: a step without it still resolves to "any APPROVER at
// that tier" exactly as before, in bookingController.js and
// approvalController.js. When set, only those specific users (or an ADMIN)
// can see or decide that step, instead of every approver who happens to
// share the tier number.
function validateApprovalSteps(steps) {
  if (!Array.isArray(steps)) {
    return "steps must be an array (use an empty array for 'no approval required').";
  }
  if (steps.length > MAX_APPROVAL_TIERS) {
    return `A chain cannot have more than ${MAX_APPROVAL_TIERS} approval tiers.`;
  }
  for (const step of steps) {
    if (!step || typeof step !== "object") {
      return "Each step must be an object.";
    }
    if (!Number.isInteger(step.tier) || step.tier < 1) {
      return "Each step needs a positive integer tier.";
    }
    if (step.role !== "APPROVER") {
      return "Each step's role must be 'APPROVER'.";
    }
    if (!Number.isFinite(Number(step.escalationWindowHours)) || Number(step.escalationWindowHours) <= 0) {
      return "Each step needs a positive escalationWindowHours.";
    }
    // US-C7 — replaces the old singular assignedApproverId. Optional/
    // additive, same pattern as requireDocumentProof: omitted or empty
    // means "any approver of this tier", exactly the old behavior.
    if (
      step.assignedApproverIds != null &&
      (!Array.isArray(step.assignedApproverIds) ||
        step.assignedApproverIds.some((id) => typeof id !== "string"))
    ) {
      return "assignedApproverIds must be an array of string user ids, or omitted.";
    }
    // US-C6 — optional/additive, same pattern as assignedApproverIds above.
    // Omitted or false means "no document required at this step", exactly
    // as it behaved before this field existed.
    if (step.requireDocumentProof != null && typeof step.requireDocumentProof !== "boolean") {
      return "requireDocumentProof must be a boolean, or omitted.";
    }
  }
  return null;
}

/**
 * Confirms every id in each step's assignedApproverIds (if present) actually
 * refers to an APPROVER whose own approverTier matches that step's tier —
 * otherwise a step could point at someone who can never legitimately act on
 * it.
 */
async function validateStepApprovers(steps) {
  const idsToCheck = [...new Set(steps.flatMap((s) => (Array.isArray(s.assignedApproverIds) ? s.assignedApproverIds : [])))];
  if (idsToCheck.length === 0) return null;

  const users = await prisma.user.findMany({
    where: { id: { in: idsToCheck } },
    select: { id: true, role: true, approverTier: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));

  for (const step of steps) {
    for (const id of step.assignedApproverIds || []) {
      const user = byId.get(id);
      if (!user) {
        return `assignedApproverIds: ${id} does not match any user.`;
      }
      if (user.role !== "APPROVER") {
        return `assignedApproverIds: ${id} is not an APPROVER.`;
      }
      if (user.approverTier !== step.tier) {
        return `assignedApproverIds: ${id} is tier ${user.approverTier}, not tier ${step.tier}.`;
      }
    }
  }
  return null;
}

/**
 * US-C8 — chain-level (not per-step). null/undefined means "no minimum" and
 * is always valid; when set, must be a non-negative finite number.
 */
function validateMinAdvanceNoticeHours(value) {
  if (value == null) return null;
  if (!Number.isFinite(Number(value)) || Number(value) < 0) {
    return "minAdvanceNoticeHours must be a non-negative number of hours, or omitted/null for no minimum.";
  }
  return null;
}

/**
 * GET /api/admin/approval-chains — list chains for the venue add/edit form's
 * approvalChainId picker (Admin only). Bare array, matching listUsers/listAuditLogs.
 */
export async function listApprovalChains(req, res, next) {
  try {
    const chains = await prisma.approvalChain.findMany({
      orderBy: { venueType: "asc" },
    });
    return res.json(chains);
  } catch (err) {
    next(err);
  }
}

/**
 * POST /api/admin/approval-chains — create a new approval chain (US-C1, Admin only).
 * Body matches shared/contracts.js ApprovalChainConfigRequest: { venueType, steps }.
 * Capped at MAX_APPROVAL_TIERS (6) steps.
 */
export async function createApprovalChain(req, res, next) {
  try {
    const { venueType, steps, minAdvanceNoticeHours } = req.body;

    if (!venueType || typeof venueType !== "string") {
      return res.status(400).json({ error: "venueType is required." });
    }
    const stepsError = validateApprovalSteps(steps);
    if (stepsError) {
      return res.status(400).json({ error: stepsError });
    }
    const noticeError = validateMinAdvanceNoticeHours(minAdvanceNoticeHours);
    if (noticeError) {
      return res.status(400).json({ error: noticeError });
    }

    const orderedSteps = [...steps]
      .map((s) => ({
        tier: s.tier,
        role: "APPROVER",
        escalationWindowHours: Number(s.escalationWindowHours),
        assignedApproverIds: Array.isArray(s.assignedApproverIds) ? s.assignedApproverIds.filter(Boolean) : [],
        requireDocumentProof: !!s.requireDocumentProof,
      }))
      .sort((a, b) => a.tier - b.tier);

    const approverError = await validateStepApprovers(orderedSteps);
    if (approverError) {
      return res.status(400).json({ error: approverError });
    }

    const chain = await prisma.$transaction(async (tx) => {
      const created = await tx.approvalChain.create({
        data: {
          venueType,
          steps: orderedSteps,
          version: 1,
          minAdvanceNoticeHours: minAdvanceNoticeHours == null ? null : Number(minAdvanceNoticeHours),
        },
      });

      await tx.auditLog.create({
        data: {
          entityType: "approval_chain",
          entityId: created.id,
          action: "APPROVAL_CHAIN_CREATED",
          actorId: req.user.id,
          metadata: { venueType, tierCount: orderedSteps.length },
        },
      });

      return created;
    });

    return res.status(201).json({ chain });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /api/admin/approval-chains/:id — edit an existing chain's steps (US-C1, Admin only).
 * Increments `version` in place; never touches `bookings` or `approvals` so
 * in-flight bookings keep following their snapshot, per US-C2.
 */
export async function updateApprovalChain(req, res, next) {
  try {
    const { id } = req.params;
    const { steps, minAdvanceNoticeHours } = req.body;

    const stepsError = validateApprovalSteps(steps);
    if (stepsError) {
      return res.status(400).json({ error: stepsError });
    }
    const noticeError = validateMinAdvanceNoticeHours(minAdvanceNoticeHours);
    if (noticeError) {
      return res.status(400).json({ error: noticeError });
    }

    const orderedSteps = [...steps]
      .map((s) => ({
        tier: s.tier,
        role: "APPROVER",
        escalationWindowHours: Number(s.escalationWindowHours),
        assignedApproverIds: Array.isArray(s.assignedApproverIds) ? s.assignedApproverIds.filter(Boolean) : [],
        requireDocumentProof: !!s.requireDocumentProof,
      }))
      .sort((a, b) => a.tier - b.tier);

    const approverError = await validateStepApprovers(orderedSteps);
    if (approverError) {
      return res.status(400).json({ error: approverError });
    }

    const chain = await prisma.$transaction(async (tx) => {
      const existing = await tx.approvalChain.findUnique({ where: { id } });
      if (!existing) {
        const notFound = new Error("Approval chain not found");
        notFound.status = 404;
        throw notFound;
      }

      const updated = await tx.approvalChain.update({
        where: { id },
        data: {
          steps: orderedSteps,
          version: existing.version + 1,
          minAdvanceNoticeHours: minAdvanceNoticeHours == null ? null : Number(minAdvanceNoticeHours),
        },
      });

      await tx.auditLog.create({
        data: {
          entityType: "approval_chain",
          entityId: id,
          action: "APPROVAL_CHAIN_UPDATED",
          actorId: req.user.id,
          metadata: { tierCount: orderedSteps.length, version: updated.version },
        },
      });

      return updated;
    });

    return res.json({ chain });
  } catch (err) {
    if (err.status === 404) {
      return res.status(404).json({ error: err.message });
    }
    if (err.code === "P2025") {
      return res.status(404).json({ error: "Approval chain not found" });
    }
    next(err);
  }
}

export async function listAuditLogs(req, res, next) {
  try {
    const logs = await prisma.auditLog.findMany({
      include: {
        actor: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    return res.json(logs);
  } catch (err) {
    next(err);
  }
}