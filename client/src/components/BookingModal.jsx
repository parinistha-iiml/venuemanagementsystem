// New-booking form modal. Originally lived inline in SearchPage.jsx; pulled
// out so AvailabilityPage's double-click-a-slot flow can open the exact
// same form (prefilled via initialDate/initialStartTime/initialEndTime)
// instead of duplicating the validation and submit logic.
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { createBooking, fetchVenueAvailability } from "../lib/apiClient.js";
import { todayDateStr } from "../lib/dateUtils.js";
import ProofDocumentUpload from "./ProofDocumentUpload.jsx";
import { Button, Modal } from "./ui/index.js";

export default function BookingModal({
  venue, // venue object, or null/undefined to keep the modal closed
  onClose,
  initialDate = "",
  initialStartTime = "",
  initialEndTime = "",
}) {
  const navigate = useNavigate();
  const todayStr = todayDateStr();
  const [bookingForm, setBookingForm] = useState({
    purpose: "",
    date: initialDate,
    startTime: initialStartTime,
    endTime: initialEndTime,
  });
  const [bookingError, setBookingError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busySlots, setBusySlots] = useState([]); // [{startAt: Date, endAt: Date}] for the selected date
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  // US-C6 — the uploaded-to-Blob descriptor for this request's proof
  // document, if any. Holds only { url, pathname, sizeBytes, contentType,
  // fileName } — never file bytes — until it rides along in createBooking.
  const [proofDocument, setProofDocument] = useState(null);

  // Reset the form fresh whenever a different venue is opened (or the
  // caller hands in a new prefill, e.g. a different slot double-clicked).
  useEffect(() => {
    if (!venue) return;
    setBookingForm({ purpose: "", date: initialDate, startTime: initialStartTime, endTime: initialEndTime });
    setBookingError("");
    setBusySlots([]);
    setProofDocument(null);
  }, [venue, initialDate, initialStartTime, initialEndTime]);

  // Whenever the selected date (or venue) changes, pull that day's busy
  // slots so the modal can warn about — and block — an overlapping pick
  // before the person ever hits submit. This is a UX courtesy only; the
  // database exclusion constraint on (venueId, timeslot) is still the real
  // authority and the 409 handler below stays in place as the backstop.
  useEffect(() => {
    if (!venue || !bookingForm.date) {
      setBusySlots([]);
      return;
    }
    let cancelled = false;
    const dayStart = new Date(`${bookingForm.date}T00:00:00`);
    const dayEnd = new Date(`${bookingForm.date}T23:59:59`);

    setCheckingAvailability(true);
    fetchVenueAvailability(venue.id, dayStart.toISOString(), dayEnd.toISOString())
      .then((slots) => {
        if (cancelled) return;
        const busy = (Array.isArray(slots) ? slots : [])
          .filter((s) => s.busy)
          .map((s) => ({ startAt: new Date(s.timeslot.startAt), endAt: new Date(s.timeslot.endAt) }));
        setBusySlots(busy);
      })
      .catch(() => {
        // Availability check failing shouldn't block the form — the server
        // still enforces the real constraint on submit either way.
        if (!cancelled) setBusySlots([]);
      })
      .finally(() => {
        if (!cancelled) setCheckingAvailability(false);
      });

    return () => {
      cancelled = true;
    };
  }, [venue, bookingForm.date]);

  const rangesOverlap = (aStart, aEnd, bStart, bEnd) => aStart < bEnd && bStart < aEnd;

  // The specific busy slot (if any) the currently-entered start/end would
  // collide with — null while the form is incomplete or clear of conflicts.
  const conflictingSlot = (() => {
    if (!bookingForm.date || !bookingForm.startTime || !bookingForm.endTime) return null;
    const proposedStart = new Date(`${bookingForm.date}T${bookingForm.startTime}`);
    const proposedEnd = new Date(`${bookingForm.date}T${bookingForm.endTime}`);
    if (Number.isNaN(proposedStart.getTime()) || Number.isNaN(proposedEnd.getTime()) || proposedEnd <= proposedStart) {
      return null;
    }
    return (
      busySlots.find((slot) => rangesOverlap(proposedStart, proposedEnd, slot.startAt, slot.endAt)) || null
    );
  })();

  const fmtSlotTime = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  // Baseline guard so a venue with no minAdvanceNoticeHours set still can't
  // be booked for a start time that's already passed today. The date
  // input's min= keeps whole past days out of the picker; this catches the
  // same-day case min= alone can't (a date of today with an earlier time).
  const isPastStart = (() => {
    if (!bookingForm.date || !bookingForm.startTime) return false;
    const proposedStart = new Date(`${bookingForm.date}T${bookingForm.startTime}`);
    if (Number.isNaN(proposedStart.getTime())) return false;
    return proposedStart.getTime() < Date.now();
  })();

  // All fields must be filled before Submit Request is enabled — same
  // pattern as DashboardPage's modify-booking form (isFormIncomplete).
  const isFormIncomplete =
    !bookingForm.purpose.trim() ||
    !bookingForm.date ||
    !bookingForm.startTime ||
    !bookingForm.endTime;

  // US-C8 — the venue's approval chain can require bookings be submitted a
  // minimum number of hours before the event, so there's time to approve
  // them. Same "compute from the form, null when not applicable" pattern
  // as conflictingSlot above; the server enforces this independently in
  // bookingController.js regardless of what this client-side check does.
  const insufficientNotice = (() => {
    const minHours = venue?.minAdvanceNoticeHours;
    if (minHours == null || !bookingForm.date || !bookingForm.startTime) return null;
    const proposedStart = new Date(`${bookingForm.date}T${bookingForm.startTime}`);
    if (Number.isNaN(proposedStart.getTime())) return null;
    const hoursUntilStart = (proposedStart.getTime() - Date.now()) / (60 * 60 * 1000);
    return hoursUntilStart < minHours ? minHours : null;
  })();

  const handleBooking = async (e) => {
    e.preventDefault();
    setBookingError("");

    if (isPastStart) {
      setBookingError("Start time is in the past. Please choose a future date/time.");
      return;
    }
    if (conflictingSlot) {
      setBookingError(
        `This overlaps an existing booking (${fmtSlotTime(conflictingSlot.startAt)}–${fmtSlotTime(conflictingSlot.endAt)}). Please choose a different time.`
      );
      return;
    }
    if (insufficientNotice != null) {
      setBookingError(
        `This venue requires bookings at least ${insufficientNotice} hour${insufficientNotice === 1 ? "" : "s"} in advance, so there's time for approval.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const { purpose, date, startTime, endTime } = bookingForm;
      const startAt = new Date(`${date}T${startTime}`).toISOString();
      const endAt = new Date(`${date}T${endTime}`).toISOString();

      await createBooking({
        venueId: venue.id,
        purpose,
        timeslot: { startAt, endAt },
        ...(proofDocument && { proofDocument }),
      });

      onClose();
      setProofDocument(null);
      navigate("/dashboard");
    } catch (err) {
      if (err.status === 409) {
        setBookingError("This venue is already booked for the requested time slot. Please choose a different time.");
      } else {
        setBookingError(err.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal isOpen={!!venue} onClose={onClose} title={`Book ${venue?.name || ""}`}>
      {venue && (
        <div>
          <p className="text-neon-muted-foreground text-sm mb-6">
            {venue.location} &middot; Capacity: {venue.capacity}
          </p>

          {bookingError && (
            <div className="mb-4 p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
              {bookingError}
            </div>
          )}

          <form onSubmit={handleBooking} id="booking-form" className="space-y-4">
            <div>
              <label htmlFor="booking-purpose" className="block text-sm text-neon-muted-foreground mb-1">Purpose</label>
              <input
                id="booking-purpose"
                type="text"
                value={bookingForm.purpose}
                onChange={(e) => setBookingForm({ ...bookingForm, purpose: e.target.value })}
                placeholder="Event purpose"
                required
                className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink placeholder-neon-muted-foreground text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
            </div>
            <div>
              <label htmlFor="booking-date" className="block text-sm text-neon-muted-foreground mb-1">Date</label>
              <input
                id="booking-date"
                type="date"
                value={bookingForm.date}
                onChange={(e) => setBookingForm({ ...bookingForm, date: e.target.value })}
                min={todayStr}
                required
                className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
              {checkingAvailability && (
                <p className="text-xs text-neon-muted-foreground mt-1">Checking availability…</p>
              )}
              {!checkingAvailability && busySlots.length > 0 && (
                <p className="text-xs text-amber-300/70 mt-1">
                  Already booked on this date: {busySlots.map((s) => `${fmtSlotTime(s.startAt)}–${fmtSlotTime(s.endAt)}`).join(", ")}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="booking-start" className="block text-sm text-neon-muted-foreground mb-1">Start Time</label>
                <input
                  id="booking-start"
                  type="time"
                  value={bookingForm.startTime}
                  onChange={(e) => setBookingForm({ ...bookingForm, startTime: e.target.value })}
                  required
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div>
                <label htmlFor="booking-end" className="block text-sm text-neon-muted-foreground mb-1">End Time</label>
                <input
                  id="booking-end"
                  type="time"
                  value={bookingForm.endTime}
                  onChange={(e) => setBookingForm({ ...bookingForm, endTime: e.target.value })}
                  required
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
            </div>

            {isPastStart && (
              <div className="p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
                Start time is in the past. Please choose a future date/time.
              </div>
            )}

            {conflictingSlot && (
              <div className="p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
                This overlaps an existing booking ({fmtSlotTime(conflictingSlot.startAt)}–{fmtSlotTime(conflictingSlot.endAt)}).
                Please choose a different time.
              </div>
            )}

            {insufficientNotice != null && (
              <div className="p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
                This venue requires bookings at least {insufficientNotice} hour{insufficientNotice === 1 ? "" : "s"} in
                advance, so there&rsquo;s time for approval. Please choose a later date/time.
              </div>
            )}

            <ProofDocumentUpload
              value={proofDocument}
              onUploaded={setProofDocument}
              onRemove={() => setProofDocument(null)}
            />

            <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
              <p className="text-amber-200/80 text-xs">
                ⚠️ Changing date, time, or venue after submission will re-trigger the approval process.
              </p>
            </div>

            <div className="flex gap-3">
              <Button variant="secondary" onClick={onClose} type="button" className="flex-1">
                Cancel
              </Button>
              <Button
                type="submit"
                id="submit-booking-btn"
                loading={submitting}
                disabled={isFormIncomplete || isPastStart || !!conflictingSlot || insufficientNotice != null}
                className="flex-1"
              >
                Submit Request
              </Button>
            </div>
          </form>
        </div>
      )}
    </Modal>
  );
}