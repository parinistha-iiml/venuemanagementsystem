// Booker-facing AI chat prototype (Gemini free tier). Deliberately read-only:
// the model can look up venues/availability via the search_venues tool, but
// it never calls createBooking directly -- it can only describe what it
// found. The booker still confirms and submits through the normal booking
// flow (bookingController.createBooking), so a bad or hallucinated tool
// call can surface a wrong search result at worst, never a real booking.
//
// Two-tool design so "the user has now given all 3 requirements (venue,
// date, time)" is a STRUCTURAL signal the client can trust, not something
// guessed from the reply text or from search_venues merely having been
// called with a window (search_venues is also used for open-ended
// browsing, e.g. "what auditoriums do you have", with no date/time at
// all -- that must never look bookable):
//   - search_venues: loose browsing/filtering, callable any time, any
//     subset of filters. Never treated as a confirmed proposal by itself.
//   - propose_booking: the model calls this ONLY once the booker has
//     explicitly stated a specific venue AND a specific date AND a
//     specific time in the conversation -- re-validates that exact venue
//     is still available for that exact window and returns a single
//     structured proposal. The client only ever renders a "Book" action
//     off a proposal in the response, never off raw search_venues results.
import prisma from "../lib/prisma.js";
import { activeBookingOverlapFilter, isVenueBlocked } from "../lib/venueHelpers.js";
import { timeslotsOverlap } from "../lib/bookingHelpers.js";
import { generateContent } from "../lib/gemini.js";

const MAX_TOOL_ROUNDS = 4;
const MAX_RESULTS = 5;

const SYSTEM_INSTRUCTION = `You are the venue-booking assistant for IIM Lucknow's Venue Booking System.

Your job is to help the booker settle on exactly THREE things through conversation: a specific VENUE, a
specific DATE, and a specific TIME (start and end). The booker will only ever tell you their requirements
(capacity, type, attributes, rough timing, etc.) -- they will NOT hand you a ready-made venue+date+time up
front. You must get there together:

- Use the search_venues tool to look up and suggest candidates whenever the booker gives you enough to
  search on (type, capacity, attributes, and/or a date/time if they've given one). You can and should call
  it with a PARTIAL set of filters -- e.g. just capacity and type, with no date/time at all -- to show
  options and help the booker narrow down. Never invent venue names, capacities, or availability; only
  state what the tool returns.
- Keep asking short, specific follow-up questions for whichever of venue / date / time is still missing or
  ambiguous. Make suggestions (e.g. "The Auditorium seats 200 and has AV -- would that work? What date and
  time did you have in mind?") rather than silently guessing a date or time the booker never stated.
- NEVER call search_venues with a startAt/endAt window unless the booker has EXPLICITLY stated a specific
  date and time in the conversation. Do not default to "today", "this week", or any other guessed window.
- Only once the booker has explicitly confirmed all three -- a specific venue (by name, from a search
  result), a specific date, and a specific start/end time -- call propose_booking with that venue's id and
  the exact window. This is the only way to offer something bookable; do it as soon as all three are
  confirmed, not before.
- You cannot create a booking yourself, ever. Once propose_booking succeeds, tell the booker they can
  confirm it below. If propose_booking reports the slot is no longer available, say so and go back to
  helping them pick another time or venue.
Keep replies short (2-4 sentences plus a venue list when relevant).`;

const SEARCH_VENUES_TOOL = {
  name: "search_venues",
  description:
    "Loose browsing/filtering of the venue registry -- optionally filtered by type, minimum capacity, required attributes, and a time window. Callable with any subset of these, including none, to help narrow down options. Only include startAt/endAt if the booker has explicitly stated a specific date and time -- never a guessed or default window. Results from this tool are suggestions only, never a confirmed booking proposal.",
  parameters: {
    type: "object",
    properties: {
      type: {
        type: "string",
        description: "Venue type, e.g. 'Seminar Hall', 'Auditorium', 'Classroom' (omit to search all types)",
      },
      minCapacity: { type: "integer", description: "Minimum seating capacity required" },
      attributes: {
        type: "array",
        items: { type: "string" },
        description: "Required attributes, e.g. ['projector', 'audio']",
      },
      startAt: { type: "string", description: "ISO 8601 datetime for the desired slot start -- ONLY if the booker explicitly stated a specific date and time" },
      endAt: { type: "string", description: "ISO 8601 datetime for the desired slot end -- ONLY if the booker explicitly stated a specific date and time" },
    },
  },
};

const PROPOSE_BOOKING_TOOL = {
  name: "propose_booking",
  description:
    "Call ONLY once the booker has explicitly confirmed all three of: a specific venue (from a search_venues result), a specific date, and a specific start/end time. Re-validates that exact venue is still free for that exact window and returns a single confirmed proposal the booker can act on. Never call this with a guessed venue, date, or time -- all three must have come from the booker's own words.",
  parameters: {
    type: "object",
    properties: {
      venueId: { type: "string", description: "The id of the venue the booker confirmed, from a prior search_venues result" },
      startAt: { type: "string", description: "ISO 8601 datetime for the confirmed slot start" },
      endAt: { type: "string", description: "ISO 8601 datetime for the confirmed slot end" },
    },
    required: ["venueId", "startAt", "endAt"],
  },
};

async function executeSearchVenues(args) {
  const { type, minCapacity, attributes, startAt, endAt } = args || {};

  const where = {};
  if (type) where.type = type;
  if (minCapacity) where.capacity = { gte: Number(minCapacity) };
  if (Array.isArray(attributes) && attributes.length > 0) {
    where.attributes = { hasEvery: attributes };
  }

  const venues = await prisma.venue.findMany({
    where,
    include: { venueBlocks: true },
    orderBy: { capacity: "asc" },
    take: 20,
  });

  let window = null;
  if (startAt && endAt) {
    const start = new Date(startAt);
    const end = new Date(endAt);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start) {
      window = { start, end };
    }
  }

  let activeBookings = [];
  if (window) {
    activeBookings = await prisma.booking.findMany({
      where: activeBookingOverlapFilter(window.start, window.end),
      select: { venueId: true },
    });
  }

  const results = venues.map((v) => {
    const dto = {
      id: v.id,
      name: v.name,
      type: v.type,
      location: v.location,
      capacity: v.capacity,
      attributes: v.attributes,
    };
    if (window) {
      const blocked = (v.venueBlocks || []).some((b) =>
        timeslotsOverlap(window.start, window.end, b.startAt, b.endAt)
      );
      const booked = activeBookings.some((b) => b.venueId === v.id);
      dto.available = !blocked && !booked;
    }
    return dto;
  });

  const filtered = window ? results.filter((r) => r.available) : results;
  return filtered.slice(0, MAX_RESULTS);
}

/**
 * Re-validates a specific venue+window the model claims the booker
 * confirmed, and returns a structured proposal (or an error the model can
 * relay) -- never books anything. This is the ONLY tool result the client
 * is allowed to treat as "all 3 requirements found" / show a Book action
 * for, so it deliberately re-checks availability itself rather than
 * trusting whatever the model last saw from search_venues (which could be
 * stale by the time all three are confirmed).
 */
async function executeProposeBooking(args) {
  const { venueId, startAt, endAt } = args || {};

  if (!venueId || !startAt || !endAt) {
    return { error: "venueId, startAt, and endAt are all required." };
  }

  const start = new Date(startAt);
  const end = new Date(endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return { error: "Invalid time window." };
  }

  const venue = await prisma.venue.findUnique({ where: { id: venueId } });
  if (!venue) {
    return { error: "That venue no longer exists." };
  }

  const blocked = await isVenueBlocked(venueId, start, end);
  if (blocked) {
    return { error: "This venue is blocked off for that time.", available: false };
  }

  const conflicting = await prisma.booking.findFirst({
    where: { venueId, ...activeBookingOverlapFilter(start, end) },
    select: { id: true },
  });
  if (conflicting) {
    return { error: "This venue already has a booking overlapping that time.", available: false };
  }

  return {
    available: true,
    venue: {
      id: venue.id,
      name: venue.name,
      type: venue.type,
      location: venue.location,
      capacity: venue.capacity,
    },
    timeslot: { startAt: start.toISOString(), endAt: end.toISOString() },
  };
}

/**
 * POST /api/chat/message
 * body: { message: string, history?: Array<{ role: 'user'|'model', text: string }> }
 */
export async function sendChatMessage(req, res, next) {
  try {
    const { message, history = [] } = req.body;
    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "message is required" });
    }

    const contents = [
      ...history.map((h) => ({
        role: h.role === "model" ? "model" : "user",
        parts: [{ text: h.text }],
      })),
      { role: "user", parts: [{ text: message }] },
    ];

    let lastVenues = null;
    let proposal = null; // set ONLY by a successful propose_booking call -- the sole signal the client uses to show a "Book" action.

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const content = await generateContent({
        systemInstruction: SYSTEM_INSTRUCTION,
        contents,
        tools: [{ functionDeclarations: [SEARCH_VENUES_TOOL, PROPOSE_BOOKING_TOOL] }],
      });

      const functionCallPart = content.parts?.find((p) => p.functionCall);

      if (!functionCallPart) {
        const text = content.parts?.map((p) => p.text).filter(Boolean).join("\n") || "";
        return res.json({ reply: text, venues: lastVenues, proposal });
      }

      const { name, args } = functionCallPart.functionCall;
      let toolResult;
      if (name === "search_venues") {
        toolResult = await executeSearchVenues(args);
        lastVenues = toolResult;
      } else if (name === "propose_booking") {
        toolResult = await executeProposeBooking(args);
        if (toolResult.available) {
          proposal = { venue: toolResult.venue, timeslot: toolResult.timeslot };
        }
      } else {
        toolResult = { error: `Unknown tool: ${name}` };
      }

      contents.push({ role: "model", parts: [functionCallPart] });
      contents.push({
        role: "function",
        parts: [{ functionResponse: { name, response: { result: toolResult } } }],
      });
    }

    return res.json({
      reply: "I found some options but I'm having trouble summarizing them -- see the list below.",
      venues: lastVenues,
      proposal,
    });
  } catch (err) {
    next(err);
  }
}