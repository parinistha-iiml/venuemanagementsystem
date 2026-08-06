// Builds the .ics calendar-invite attachment for BOOKING_APPROVED emails
// (see outboxWorker.js). Hand-rolled RFC 5545 rather than a dependency --
// one VEVENT with fixed fields is small enough that a library adds more
// surface area than it saves.
//
// timeslot fields (startAt/endAt) are UTC ISO strings, same as everywhere
// else in this codebase (see templates/_format.js) -- DTSTART/DTEND are
// emitted as UTC ("...Z") so the invite is unambiguous regardless of the
// recipient's calendar timezone setting.

function toICSDate(isoString) {
  // "2026-08-06T09:17:37.505Z" -> "20260806T091737Z"
  return new Date(isoString).toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
}

// Escapes text-field special characters per RFC 5545 §3.3.11.
function escapeICSText(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/**
 * @param {object} params
 * @param {string} params.bookingId
 * @param {string} params.venueName
 * @param {string} [params.location]
 * @param {string} params.purpose
 * @param {{ startAt: string, endAt: string }} params.timeslot
 * @param {string} params.organizerEmail
 * @returns {string} raw .ics content (CRLF line endings, per spec)
 */
export function buildBookingApprovedInvite({
  bookingId,
  venueName,
  location,
  purpose,
  timeslot,
  organizerEmail,
}) {
  const now = toICSDate(new Date().toISOString());
  const dtStart = toICSDate(timeslot.startAt);
  const dtEnd = toICSDate(timeslot.endAt);
  const summary = escapeICSText(`${purpose} — ${venueName}`);
  const eventLocation = escapeICSText(location || venueName);

  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//IIM Lucknow//Venue Booking System//EN",
    "VERSION:2.0",
    "METHOD:REQUEST",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:booking-${bookingId}@vbs.iiml.ac.in`,
    `DTSTAMP:${now}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    `LOCATION:${eventLocation}`,
    `ORGANIZER:mailto:${organizerEmail}`,
    "STATUS:CONFIRMED",
    "SEQUENCE:0",
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.join("\r\n") + "\r\n";
}
