// Booker-facing AI chat prototype (Gemini free tier). Deliberately read-only:
// the model can look up venues/availability via the search_venues tool, but
// it never calls createBooking directly -- it can only describe what it
// found. The booker still confirms and submits through the normal booking
// flow (bookingController.createBooking), so a bad or hallucinated tool
// call can surface a wrong search result at worst, never a real booking.
import prisma from "../lib/prisma.js";
import { activeBookingOverlapFilter } from "../lib/venueHelpers.js";
import { timeslotsOverlap } from "../lib/bookingHelpers.js";
import { generateContent } from "../lib/gemini.js";

const MAX_TOOL_ROUNDS = 3;
const MAX_RESULTS = 5;

const SYSTEM_INSTRUCTION = `You are the venue-booking assistant for IIM Lucknow's Venue Booking System.
Help the booker find a suitable venue for their event using the search_venues tool -- never invent
venue names, capacities, or availability; only state what the tool returns. If the tool returns no
matches, say so plainly and suggest loosening a constraint (capacity, attributes, or time window).
You cannot create a booking yourself -- once you've found a good match, tell the booker to open it
from the Search page to complete the booking. Keep replies short (2-4 sentences plus a venue list).`;

const SEARCH_VENUES_TOOL = {
  functionDeclarations: [
    {
      name: "search_venues",
      description:
        "Search the venue registry, optionally filtered by type, minimum capacity, required attributes, and a time window. Returns availability for each venue when a time window is given.",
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
          startAt: { type: "string", description: "ISO 8601 datetime for the desired slot start" },
          endAt: { type: "string", description: "ISO 8601 datetime for the desired slot end" },
        },
      },
    },
  ],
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
    let lastSearchWindow = null; // { startAt, endAt } ISO strings from the most recent search_venues call that included a time window — lets the client show a "Book" action with a concrete slot to prefill, without ever letting the model book directly.

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const content = await generateContent({
        systemInstruction: SYSTEM_INSTRUCTION,
        contents,
        tools: [SEARCH_VENUES_TOOL],
      });

      const functionCallPart = content.parts?.find((p) => p.functionCall);

      if (!functionCallPart) {
        const text = content.parts?.map((p) => p.text).filter(Boolean).join("\n") || "";
        return res.json({ reply: text, venues: lastVenues, searchWindow: lastSearchWindow });
      }

      const { name, args } = functionCallPart.functionCall;
      let toolResult;
      if (name === "search_venues") {
        toolResult = await executeSearchVenues(args);
        lastVenues = toolResult;
        lastSearchWindow =
          args?.startAt && args?.endAt ? { startAt: args.startAt, endAt: args.endAt } : null;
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
      searchWindow: lastSearchWindow,
    });
  } catch (err) {
    next(err);
  }
}