import prisma from "../lib/prisma.js";
import { activeBookingOverlapFilter, isLastTierApproverForSteps } from "../lib/venueHelpers.js";
import { timeslotsOverlap, formatPublicAvailabilitySlot } from "../lib/bookingHelpers.js";

/**
 * GET /api/venues
 * List venues with optional filters and availability (US-A3).
 *
 * Query: type, minCapacity, attribute, startAt, endAt
 */
export async function getAllVenues(req, res, next) {
  try {
    const { type, minCapacity, attributes, startAt, endAt } = req.query;

    const where = {};
    // Case-insensitive, partial-word match ("Class" finds "Classroom") --
    // was an exact match before. Prisma supports contains+mode:'insensitive'
    // natively for a plain string column on Postgres.
    if (type) where.type = { contains: type, mode: "insensitive" };
    if (minCapacity) where.capacity = { gte: Number(minCapacity) };

    // attributes is a String[] column -- Prisma's array filters (has/
    // hasEvery/hasSome) only do exact element equality, no contains/mode
    // support for array elements, so a case-insensitive substring match per
    // requested term has to happen in JS after the fetch rather than in the
    // Prisma `where`. Fine at this dataset size (campus venues, not
    // millions of rows). Still "every requested term must match at least
    // one of the venue's attributes" -- same AND semantics as before,
    // just substring+case-insensitive per term instead of exact.
    const attrTerms = attributes
      ? attributes.split(",").map((a) => a.trim().toLowerCase()).filter(Boolean)
      : [];

    const venues = await prisma.venue.findMany({
      where,
      include: { venueBlocks: true, approvalChain: true },
      orderBy: { name: "asc" },
    });

    const matchesAttributeTerms = (venueAttributes) =>
      attrTerms.every((term) =>
        (venueAttributes || []).some((a) => a.toLowerCase().includes(term))
      );

    const matchingVenues = attrTerms.length > 0 ? venues.filter((v) => matchesAttributeTerms(v.attributes)) : venues;

    let availabilityWindow = null;
    if (startAt && endAt) {
      const windowStart = new Date(startAt);
      const windowEnd = new Date(endAt);
      if (
        !Number.isNaN(windowStart.getTime()) &&
        !Number.isNaN(windowEnd.getTime()) &&
        windowEnd > windowStart
      ) {
        availabilityWindow = { start: windowStart, end: windowEnd };
      }
    }

    let activeBookings = [];
    if (availabilityWindow) {
      activeBookings = await prisma.booking.findMany({
        where: {
          ...activeBookingOverlapFilter(
            availabilityWindow.start,
            availabilityWindow.end
          ),
        },
        select: { venueId: true, startAt: true, endAt: true },
      });
    }

    // Block Venue page (new feature) — lets the client filter to venues the
    // signed-in user may actually block, without re-deriving tier logic
    // client-side. ADMIN can block any venue; an APPROVER only the venue(s)
    // where they're the last-tier approver. Computed here (not trusted from
    // the client) — the real guarantee is still requireVenueBlockAccess on
    // the block-creation route itself.
    const result = matchingVenues.map((venue) => {
      const dto = {
        id: venue.id,
        name: venue.name,
        type: venue.type,
        location: venue.location,
        capacity: venue.capacity,
        attributes: venue.attributes,
        approvalChainId: venue.approvalChainId,
        // US-C8 — joined from the venue's approval chain so the booking
        // modal can warn/block before submitting; the server enforces this
        // independently in bookingController.js regardless of what the
        // client does with it.
        minAdvanceNoticeHours: venue.approvalChain?.minAdvanceNoticeHours ?? null,
        blocks: (venue.venueBlocks || []).map((b) => ({
          id: b.id,
          startAt: b.startAt,
          endAt: b.endAt,
          recurring: b.recurring,
          reason: b.reason,
        })),
        // Block Venue page (new feature) — lets the client filter to venues
        // the signed-in user may actually block, without re-deriving tier
        // logic client-side. Computed here (not trusted from the client) —
        // the real guarantee is still requireVenueBlockAccess on the
        // block-creation route itself.
        canBlock: isLastTierApproverForSteps(venue.approvalChain?.steps, req.user),
      };

      if (availabilityWindow) {
        const blocked = (venue.venueBlocks || []).some((block) =>
          timeslotsOverlap(
            availabilityWindow.start,
            availabilityWindow.end,
            block.startAt,
            block.endAt
          )
        );
        const booked = activeBookings.some(
          (b) =>
            b.venueId === venue.id &&
            timeslotsOverlap(
              availabilityWindow.start,
              availabilityWindow.end,
              b.startAt,
              b.endAt
            )
        );
        dto.available = !blocked && !booked;
      }

      return dto;
    });

    return res.json({ venues: result });
  } catch (error) {
    next(error);
  }
}

/** GET /api/venues/:id */
export async function getVenueById(req, res, next) {
  try {
    const { id } = req.params;
    const venue = await prisma.venue.findUnique({
      where: { id },
      include: { venueBlocks: true, approvalChain: true },
    });

    if (!venue) {
      return res.status(404).json({ error: "Venue not found" });
    }

    return res.json({
      venue: {
        id: venue.id,
        name: venue.name,
        type: venue.type,
        location: venue.location,
        capacity: venue.capacity,
        attributes: venue.attributes,
        approvalChainId: venue.approvalChainId,
        minAdvanceNoticeHours: venue.approvalChain?.minAdvanceNoticeHours ?? null,
        blocks: venue.venueBlocks || [],
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getVenueAvailability(req, res, next) {
  try {
    const { id: venueId } = req.params;
    const { startAt, endAt } = req.query;
 
    const venue = await prisma.venue.findUnique({ where: { id: venueId } });
    if (!venue) {
      return res.status(404).json({ error: "Venue not found" });
    }
 
    const start = startAt ? new Date(startAt) : new Date();
    const end = endAt
      ? new Date(endAt)
      : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
 
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end <= start
    ) {
      return res.status(400).json({ error: "Invalid date range." });
    }
 
    const bookings = await prisma.booking.findMany({
      where: { ...activeBookingOverlapFilter(start, end), venueId },
      select: { venueId: true, startAt: true, endAt: true },
    });
 
    const blocks = await prisma.venueBlock.findMany({
      where: { venueId },
      select: { venueId: true, startAt: true, endAt: true },
    });
 
    if (bookings.length === 0 && blocks.length === 0) {
      return res.json([
        { venueId, timeslot: { startAt: start, endAt: end }, busy: false },
      ]);
    }
 
    const slots = bookings.map((b) => ({ ...formatPublicAvailabilitySlot(b), kind: "booking" }));
 
    for (const block of blocks) {
      if (timeslotsOverlap(start, end, block.startAt, block.endAt)) {
        slots.push({
          venueId: block.venueId,
          timeslot: { startAt: block.startAt, endAt: block.endAt },
          busy: true,
          kind: "block",
        });
      }
    }
 
    return res.json(slots);
  } catch (error) {
    next(error);
  }
}

/** POST /api/venues — create venue (Admin only, US-A4). */
export async function createVenue(req, res, next) {
  try {
    const { name, capacity, type, location, attributes, approvalChainId } =
      req.body;

    if (!name || capacity == null || !type || !location || !approvalChainId) {
      return res.status(400).json({
        error:
          "name, capacity, type, location, and approvalChainId are required.",
      });
    }

    const chain = await prisma.approvalChain.findUnique({
      where: { id: approvalChainId },
    });
    if (!chain) {
      return res.status(400).json({ error: "Invalid approvalChainId." });
    }

    const venue = await prisma.$transaction(async (tx) => {
      const created = await tx.venue.create({
        data: {
          name,
          capacity: Number(capacity),
          type,
          location,
          attributes: Array.isArray(attributes) ? attributes : [],
          approvalChainId,
        },
      });

      await tx.auditLog.create({
        data: {
          entityType: "venue",
          entityId: created.id,
          action: "VENUE_CREATED",
          actorId: req.user.id,
          metadata: { name, type, location },
        },
      });

      return created;
    });

    return res.status(201).json({ venue });
  } catch (error) {
    next(error);
  }
}

/** PATCH /api/venues/:id — update venue (Admin only). */
export async function patchVenue(req, res, next) {
  try {
    const { id } = req.params;
    const { name, capacity, type, location, attributes, approvalChainId } =
      req.body;

    const data = {};
    if (name != null) data.name = name;
    if (capacity != null) data.capacity = Number(capacity);
    if (type != null) data.type = type;
    if (location != null) data.location = location;
    if (attributes != null) {
      data.attributes = Array.isArray(attributes) ? attributes : [];
    }
    if (approvalChainId != null) {
      const chain = await prisma.approvalChain.findUnique({
        where: { id: approvalChainId },
      });
      if (!chain) {
        return res.status(400).json({ error: "Invalid approvalChainId." });
      }
      data.approvalChainId = approvalChainId;
    }

    const venue = await prisma.$transaction(async (tx) => {
      const updated = await tx.venue.update({ where: { id }, data });

      await tx.auditLog.create({
        data: {
          entityType: "venue",
          entityId: id,
          action: "VENUE_UPDATED",
          actorId: req.user.id,
          metadata: data,
        },
      });

      return updated;
    });

    return res.json({ venue });
  } catch (error) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Venue not found" });
    }
    next(error);
  }
}

/** DELETE /api/venues/:id — delete venue (Admin only). */
export async function deleteVenue(req, res, next) {
  try {
    const { id } = req.params;

    await prisma.$transaction(async (tx) => {
      await tx.venue.delete({ where: { id } });

      await tx.auditLog.create({
        data: {
          entityType: "venue",
          entityId: id,
          action: "VENUE_DELETED",
          actorId: req.user.id,
          metadata: {},
        },
      });
    });

    return res.json({ message: "Venue deleted successfully" });
  } catch (error) {
    if (error.code === "P2025") {
      return res.status(404).json({ error: "Venue not found" });
    }
    next(error);
  }
}