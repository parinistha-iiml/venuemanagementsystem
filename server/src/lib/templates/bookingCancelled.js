// Sent to the booker when their booking is cancelled
// (bookingController.js/cancelBooking, or the venue_block cascade in
// venueHelpers.js/cancelBookingsForNewBlock).
// payload shape: { bookingId, reason? } — reason is "venue_blocked" when
// triggered by a new venue block; absent/undefined for an ordinary
// booker/admin-initiated cancel, which keeps the original generic wording.
//
// NOTE: the producing payload has neither venueName nor timeslot — the
// thinnest of any producer in this codebase. This template can't name the
// venue at all, unlike every other template here. Flagging for whoever
// owns that payload to enrich it — not fabricated here.
export function render(payload) {
  const { bookingId, reason } = payload;

  if (reason === "venue_blocked") {
    return {
      subject: `Cancelled: your booking was cancelled — venue blocked`,
      text:
        `Your booking (reference ${bookingId}) has been cancelled because the venue was blocked off ` +
        `for that time (e.g. maintenance, cleaning, or a class).\n\n` +
        `Please submit a new request for a different time if you still need the venue.`,
    };
  }

  return {
    subject: `Cancelled: your booking has been cancelled`,
    text:
      `Your booking (reference ${bookingId}) has been cancelled.\n\n` +
      `No action is needed from you. If this was unexpected, please contact the venue office.`,
  };
}