import prisma from "../lib/prisma.js";
import { BookingStatus, Role } from "../../../shared/index.js";
import { formatBookingDTO, isExclusionViolation } from "../lib/bookingHelpers.js";
import { assertTransition } from "../lib/stateMachine.js";
import { isVenueBlocked } from "../lib/venueHelpers.js";
import { verifyUploadedProofDocument } from "../lib/blobStorage.js";
import { attemptImmediateDeliveryForBooking } from "../lib/outboxWorker.js";

const TERMINAL_STATUSES = [
  BookingStatus.REJECTED,
  BookingStatus.COMPLETED,
  BookingStatus.CANCELLED,
];

const bookingInclude = {
  venue: true,
  booker: { select: { id: true, name: true } },
};


/**
 * POST /api/bookings — create booking (submitted as PENDING).
 */
export async function createBooking(req, res, next) {
  try {
    const bookerId = req.user.id;
    const { venueId, purpose, timeslot, proofDocument } = req.body;

    if (!venueId || !purpose) {
      return res
        .status(400)
        .json({ error: "venueId and purpose are required." });
    }

    // US-C6 — optional proof document attached at creation time. Verified
    // against Blob storage OUTSIDE the transaction below (it's a network
    // call; a $transaction should never hold the DB connection open across
    // one). A bad/forged descriptor fails the whole booking creation with
    // the verification error, rather than silently dropping the document.
    let verifiedProofDocument = null;
    if (proofDocument) {
      verifiedProofDocument = await verifyUploadedProofDocument({
        url: proofDocument.url,
        pathname: proofDocument.pathname,
        expectedOwnerId: bookerId,
      });
    }

    if (!timeslot?.startAt || !timeslot?.endAt) {
      return res
        .status(400)
        .json({ error: "Missing timeslot.startAt or timeslot.endAt" });
    }

    const start = new Date(timeslot.startAt);
    const end = new Date(timeslot.endAt);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      return res.status(400).json({ error: "Invalid timeslot timeframe" });
    }

    const venue = await prisma.venue.findUnique({
      where: { id: venueId },
      include: { approvalChain: true },
    });

    if (!venue) {
      return res.status(404).json({ error: "Venue not found" });
    }

    // US-C8 — chain-level minimum notice between submission and event
    // start. This is the actual guarantee; the booking modal's warning is
    // just UX on top of this. ADMIN is exempt (matches the existing pattern
    // of ADMIN bypassing other booking-time restrictions in this file).
    const minAdvanceNoticeHours = venue.approvalChain?.minAdvanceNoticeHours;
    if (minAdvanceNoticeHours != null && req.user.role !== Role.ADMIN) {
      const hoursUntilStart = (start.getTime() - Date.now()) / (60 * 60 * 1000);
      if (hoursUntilStart < minAdvanceNoticeHours) {
        return res.status(400).json({
          error: `This venue requires bookings at least ${minAdvanceNoticeHours} hour${minAdvanceNoticeHours === 1 ? "" : "s"} in advance, so there's time for approval.`,
        });
      }
    }

    const chainSnapshot = (venue.approvalChain?.steps || [])
    // An empty chain (0 approval tiers) means this venue type requires no
    // sign-off — the booking goes straight to APPROVED instead of PENDING.
    const autoApproved = chainSnapshot.length === 0;

    if (await isVenueBlocked(venueId, start, end)) {
      return res
        .status(409)
        .json({ error: "Venue is blocked for the requested timeslot." });
    }

    const result = await prisma.$transaction(async (tx) => {
      const newBooking = await tx.booking.create({
        data: {
          venueId,
          bookerId,
          purpose,
          startAt: start,
          endAt: end,
          status: autoApproved ? BookingStatus.APPROVED : BookingStatus.PENDING,
          approvalChainSnapshot: chainSnapshot,
          currentStepIndex: 0,
          ...(verifiedProofDocument && {
            proofDocumentUrl: verifiedProofDocument.url,
            proofDocumentFileName: proofDocument.fileName || verifiedProofDocument.pathname.split("/").pop(),
            proofDocumentSizeBytes: verifiedProofDocument.size,
            proofDocumentMimeType: verifiedProofDocument.contentType,
            proofDocumentUploadedAt: new Date(),
          }),
        },
        include: bookingInclude,
      });

      await tx.notificationOutbox.create({
        data: {
          bookingId: newBooking.id,
          recipientId: bookerId,
          templateKey: autoApproved ? "BOOKING_APPROVED" : "BOOKING_SUBMITTED",
          payload: { bookingId: newBooking.id, venueName: venue.name },
        },
      });

      // Team 3 addition: nobody was ever notified that a decision was
      // waiting on them. Alert the tier-1 approver(s) in the same
      // transaction as the submission-confirmation notification above
      // (US-C2/US-C4). US-C7: a step's assignedApproverIds can name more
      // than one specific approver — notify all of them, not just one.
      if (chainSnapshot.length > 0) {
        const firstStep = chainSnapshot[0];
        const firstStepApproverIds = Array.isArray(firstStep.assignedApproverIds) ? firstStep.assignedApproverIds : [];
        const firstApprovers = firstStepApproverIds.length > 0
          ? await tx.user.findMany({ where: { id: { in: firstStepApproverIds } } })
          : await tx.user.findFirst({
              where: { role: 'APPROVER', approverTier: firstStep.tier },
            }).then((u) => (u ? [u] : []));
        // No approver seeded for this tier — the booking still gets created;
        // there is simply no one to notify until one is assigned.
        for (const firstApprover of firstApprovers) {
          await tx.notificationOutbox.create({
            data: {
              bookingId: newBooking.id,
              recipientId: firstApprover.id,
              templateKey: 'APPROVAL_REQUESTED',
              payload: {
                bookingId: newBooking.id,
                venueName: venue.name,
                purpose: newBooking.purpose,
                timeslot: { startAt: newBooking.startAt, endAt: newBooking.endAt },
                stepTier: firstStep.tier,
              },
            },
          });
        }
      }

      // Audit Log Entity per entities.js: 'booking'
      await tx.auditLog.create({
        data: {
          entityType: 'booking',
          entityId: newBooking.id,
          action: autoApproved ? 'BOOKING_AUTO_APPROVED' : 'BOOKING_SUBMITTED',
          actorId: bookerId,
          metadata: { initialStatus: autoApproved ? 'APPROVED' : 'PENDING', venueId },
        },
      });

      return newBooking;
    });

    // Best-effort, genuinely awaited (not fire-and-forget -- see
    // mailer.js/outboxWorker.js for why) attempt to deliver the
    // notification(s) just written above right now, instead of waiting
    // for the next cron run. Never throws; a failure here just leaves the
    // row PENDING for the cron to pick up later.
    await attemptImmediateDeliveryForBooking(result.id);

    return res.status(201).json(formatBookingDTO(result));
  } catch (error) {
    if (isExclusionViolation(error)) {
      return res.status(409).json({
        error: "The requested slot is already booked for this venue.",
      });
    }
    if (error.status) {
      return res.status(error.status).json({ error: error.message });
    }
    next(error);
  }
}

/** GET /api/bookings — list bookings (scoped by role). */
export async function getBookings(req, res, next) {
  try {
    const { venueId, status } = req.query;
    const whereClause = { bookerId: req.user.id };

    if (venueId) whereClause.venueId = venueId;
    if (status) whereClause.status = status;

    const bookings = await prisma.booking.findMany({
      where: whereClause,
      include: bookingInclude,
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json(bookings.map(formatBookingDTO));
  } catch (error) {
    next(error);
  }
}

/** GET /api/bookings/:id — single booking with access control. */
export async function getBookingById(req, res, next) {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const userRole = req.user.role;

    const booking = await prisma.booking.findUnique({
      where: { id },
      include: bookingInclude,
    });

    if (!booking) {
      return res.status(404).json({ error: "Booking not found" });
    }

    const isBooker = booking.bookerId === userId;
    const isAdmin = userRole === Role.ADMIN;

    const snapshot = booking.approvalChainSnapshot;
    const currentStep = Array.isArray(snapshot)
      ? snapshot[booking.currentStepIndex]
      : null;
    const isCurrentApprover =
      userRole === Role.APPROVER &&
      currentStep &&
      req.user.approverTier === currentStep.tier;

    if (!isBooker && !isAdmin && !isCurrentApprover) {
      return res.status(403).json({
        error: "Forbidden: You do not have permission to view this booking",
      });
    }

    return res.status(200).json(formatBookingDTO(booking));
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/bookings/:id — modify booking.
 * Slot/venue changes re-enter approval: → MODIFIED → PENDING with fresh snapshot.
 */
export async function updateBooking(req, res, next) {
  try {
    const { id } = req.params;
    const actorId = req.user.id;
    const { purpose, timeslot, venueId } = req.body;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.booking.findUnique({
        where: { id },
        include: { venue: { include: { approvalChain: true } } },
      });

      if (!existing) {
        throw { status: 404, message: "Booking not found" };
      }

      if (req.user.role !== Role.ADMIN && existing.bookerId !== actorId) {
        throw {
          status: 403,
          message: "Forbidden: Cannot modify another user booking",
        };
      }

      if (TERMINAL_STATUSES.includes(existing.status)) {
        throw {
          status: 400,
          message: `Cannot modify booking in terminal status: ${existing.status}`,
        };
      }

      const updatedStart = timeslot?.startAt
        ? new Date(timeslot.startAt)
        : existing.startAt;
      const updatedEnd = timeslot?.endAt
        ? new Date(timeslot.endAt)
        : existing.endAt;
      const updatedVenueId = venueId ?? existing.venueId;
      const updatedPurpose = purpose ?? existing.purpose;

      if (
        Number.isNaN(updatedStart.getTime()) ||
        Number.isNaN(updatedEnd.getTime()) ||
        updatedEnd <= updatedStart
      ) {
        throw { status: 400, message: "Invalid timeslot timeframe" };
      }

      const targetVenue =
        updatedVenueId !== existing.venueId
          ? await tx.venue.findUnique({
              where: { id: updatedVenueId },
              include: { approvalChain: true },
            })
          : existing.venue;

      if (!targetVenue) {
        throw { status: 404, message: "Venue not found" };
      }

      const isSlotChanged =
        updatedStart.getTime() !== existing.startAt.getTime() ||
        updatedEnd.getTime() !== existing.endAt.getTime() ||
        updatedVenueId !== existing.venueId;

      if (isSlotChanged && (await isVenueBlocked(updatedVenueId, updatedStart, updatedEnd, tx))) {
        throw {
          status: 409,
          message: "Venue is blocked for the requested timeslot.",
        };
      }

      let workingStatus = existing.status;
      let freshSnapshot = existing.approvalChainSnapshot;
      let stepIndex = existing.currentStepIndex;

      const baseData = {
        venueId: updatedVenueId,
        purpose: updatedPurpose,
        startAt: updatedStart,
        endAt: updatedEnd,
      };

      if (isSlotChanged) {
        if (
          existing.status === BookingStatus.PENDING ||
          existing.status === BookingStatus.APPROVED
        ) {
          assertTransition(existing.status, BookingStatus.MODIFIED);
          workingStatus = BookingStatus.MODIFIED;
          freshSnapshot = targetVenue.approvalChain?.steps ?? [];
        } else if (existing.status === BookingStatus.MODIFIED) {
          freshSnapshot = targetVenue.approvalChain?.steps ?? [];
        }

        assertTransition(workingStatus, BookingStatus.PENDING);
        workingStatus = BookingStatus.PENDING;
        stepIndex = 0;

        // A 0-tier chain means "all tiers approve" (the PENDING -> APPROVED
        // trigger in shared/stateMachine.js) is vacuously already true.
        // MODIFIED -> APPROVED isn't itself a valid transition, so this
        // still lands on PENDING first as required, then immediately takes
        // the already-legal PENDING -> APPROVED hop — otherwise the booking
        // would sit at PENDING forever, since approveBooking refuses to act
        // on an empty chain.
        if (freshSnapshot.length === 0) {
          assertTransition(workingStatus, BookingStatus.APPROVED);
          workingStatus = BookingStatus.APPROVED;
        }
      }

      const updatedCount = await tx.booking.updateMany({
        where: { id, status: existing.status },
        data: {
          ...baseData,
          status: workingStatus,
          currentStepIndex: stepIndex,
          approvalChainSnapshot: freshSnapshot,
        },
      });

      if (updatedCount.count === 0) {
        throw {
          status: 409,
          message:
            "Conflict: Booking status was modified concurrently by another request.",
        };
      }

      if (isSlotChanged) {
        await tx.notificationOutbox.create({
          data: {
            bookingId: id,
            recipientId: existing.bookerId,
            templateKey: workingStatus === BookingStatus.APPROVED ? "BOOKING_APPROVED" : "BOOKING_MODIFIED",
            payload: { bookingId: id, venueName: targetVenue.name },
          },
        });
      }

      await tx.auditLog.create({
        data: {
          entityType: 'booking',
          entityId: id,
          action: 'MODIFY_BOOKING',
          actorId,
          metadata: {
            previousStatus: existing.status,
            newStatus: workingStatus,
            slotChanged: isSlotChanged,
          },
        },
      });

      return await tx.booking.findUnique({
        where: { id },
        include: bookingInclude,
      });
    });

    await attemptImmediateDeliveryForBooking(result.id);

    return res.status(200).json(formatBookingDTO(result));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (isExclusionViolation(error)) {
      return res.status(409).json({ error: 'The requested slot is already booked for this venue.' });
    }
    next(error);
  }
};

/**
 * CANCEL a booking
 * PATCH /api/bookings/:id/cancel
 */
export const cancelBooking = async (req, res, next) => {
  try {
    const { id } = req.params;
    const actorId = req.user.id;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.booking.findUnique({ where: { id } });

      if (!existing) {
        throw { status: 404, message: "Booking not found" };
      }

      if (req.user.role !== Role.ADMIN && existing.bookerId !== actorId) {
        throw {
          status: 403,
          message: "Forbidden: Cannot cancel another user booking",
        };
      }

      if (TERMINAL_STATUSES.includes(existing.status)) {
        throw { status: 400, message: "Booking is already closed or terminal" };
      }

      assertTransition(existing.status, BookingStatus.CANCELLED);

      const cancelled = await tx.booking.update({
        where: { id },
        data: { status: BookingStatus.CANCELLED },
        include: bookingInclude,
      });

      await tx.notificationOutbox.create({
        data: {
          bookingId: id,
          recipientId: existing.bookerId,
          templateKey: "BOOKING_CANCELLED",
          payload: { bookingId: id },
        },
      });

      await tx.auditLog.create({
        data: {
          entityType: "booking",
          entityId: id,
          action: "CANCEL_BOOKING",
          actorId,
          metadata: {
            previousStatus: existing.status,
            newStatus: BookingStatus.CANCELLED,
          },
        },
      });

      return cancelled;
    });

    await attemptImmediateDeliveryForBooking(result.id);

    return res.status(200).json(formatBookingDTO(result));
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ error: error.message });
    }
    next(error);
  }
}