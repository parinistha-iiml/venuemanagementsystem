// Teams-meeting-room-style weekly availability grid. Reusable across two
// contexts:
//   - Public board (unauthenticated): pass fetchSlots=fetchPublicAvailability
//     and no onSlotDoubleClick — ends in a "Sign in to book" prompt instead.
//   - Booker's Availability page (authenticated): pass
//     fetchSlots=fetchVenueAvailability and onSlotDoubleClick to open the
//     real booking modal prefilled with the clicked date/time.
// Each day of the week is split into hourly rows; bookings render as solid
// filled blocks, venue blocks (class/cleaning/etc, US-A4) render hatched —
// distinguished via the slot's `kind` field (see PublicAvailabilitySlotDTO
// in shared/contracts.js).
import { useState, useEffect, useMemo } from "react";
import { Modal } from "./ui/Modal.jsx";
import { Button, Spinner } from "./ui/index.js";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_ROW_PX = 48;

function startOfWeek(d) {
  const dt = new Date(d);
  dt.setHours(0, 0, 0, 0);
  dt.setDate(dt.getDate() - dt.getDay()); // back up to Sunday
  return dt;
}
function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function isSameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
function isToday(d) {
  return isSameDay(d, new Date());
}

const fmtHour = (h) => {
  const period = h < 12 ? "AM" : "PM";
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display} ${period}`;
};
const fmtDayLabel = (d) => d.toLocaleDateString("en-IN", { weekday: "short" });
const fmtDayNum = (d) => d.getDate();
const fmtWeekRange = (start, end) =>
  `${start.toLocaleDateString("en-IN", { month: "short", day: "numeric" })} – ${end.toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })}`;

/**
 * Vertical position + height (in px, against HOUR_ROW_PX-per-hour rows) for
 * a slot within a single day column, clipped to that day's midnight-to-
 * midnight bounds (a slot that spans into the next/prev day just clips at
 * the edge — the overflow still shows on that adjacent day's own column).
 */
function slotStyle(slot, day) {
  const dayStart = new Date(day);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = addDays(dayStart, 1);

  const start = new Date(slot.timeslot.startAt) < dayStart ? dayStart : new Date(slot.timeslot.startAt);
  const end = new Date(slot.timeslot.endAt) > dayEnd ? dayEnd : new Date(slot.timeslot.endAt);

  const startMinutes = (start - dayStart) / 60000;
  const durationMinutes = Math.max((end - start) / 60000, 15); // floor height so short slots stay visible/clickable

  return {
    top: (startMinutes / 60) * HOUR_ROW_PX,
    height: (durationMinutes / 60) * HOUR_ROW_PX,
  };
}

const fmtSlotTime = (d) =>
  new Date(d).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

export default function WeeklyAvailabilityModal({
  venue,
  onClose,
  fetchSlots,
  onSlotDoubleClick, // (Date startAt) => void — booker-side only; omit for public/read-only
  showSignInPrompt = false,
}) {
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );

  useEffect(() => {
    if (!venue) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    const rangeStart = weekStart;
    const rangeEnd = addDays(weekStart, 7);
    fetchSlots(venue.id, rangeStart.toISOString(), rangeEnd.toISOString())
      .then((data) => {
        if (cancelled) return;
        setSlots((Array.isArray(data) ? data : []).filter((s) => s.busy));
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || "Failed to load availability");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [venue, weekStart, fetchSlots]);

  if (!venue) return null;

  const slotsOnDay = (day) =>
    slots.filter((s) => {
      const start = new Date(s.timeslot.startAt);
      const end = new Date(s.timeslot.endAt);
      return isSameDay(start, day) || (start < day && end > day);
    });

  const handleCellDoubleClick = (day, hour) => {
    if (!onSlotDoubleClick) return;
    const clicked = new Date(day);
    clicked.setHours(hour, 0, 0, 0);
    onSlotDoubleClick(clicked);
  };

  return (
    <Modal isOpen={!!venue} onClose={onClose} title={venue.name} maxWidth="max-w-4xl">
      <div className="flex items-center justify-between mb-3 -mt-1">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWeekStart((d) => addDays(d, -7))}
            className="p-1.5 rounded-full text-neon-muted-foreground hover:text-neon-ink hover:bg-neon-muted transition"
            aria-label="Previous week"
          >
            ←
          </button>
          <p className="text-neon-muted-foreground text-sm font-medium w-40 text-center">
            {fmtWeekRange(weekStart, addDays(weekStart, 6))}
          </p>
          <button
            type="button"
            onClick={() => setWeekStart((d) => addDays(d, 7))}
            className="p-1.5 rounded-full text-neon-muted-foreground hover:text-neon-ink hover:bg-neon-muted transition"
            aria-label="Next week"
          >
            →
          </button>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-neon-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-red-500/70 border border-red-400/50 inline-block" />
            Booked
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="w-2.5 h-2.5 rounded-sm border border-amber-400/50 inline-block"
              style={{
                backgroundImage:
                  "repeating-linear-gradient(45deg, rgba(251,191,36,0.35) 0, rgba(251,191,36,0.35) 2px, transparent 2px, transparent 5px)",
              }}
            />
            Blocked
          </span>
        </div>
      </div>

      {error && (
        <div className="mb-3 p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
          {error}
        </div>
      )}

      {onSlotDoubleClick && (
        <p className="text-neon-muted-foreground text-[11px] mb-2">Double-click an open hourly slot to start a booking.</p>
      )}

      {/* Scrolling hourly grid — this is the part that scrolls to the sign-in / proceed button below it. */}
      <div className="max-h-[55vh] overflow-y-auto border border-neon-border rounded-xl">
        <div className="grid grid-cols-[3.5rem_repeat(7,1fr)] sticky top-0 z-10 bg-neon-card/95 backdrop-blur border-b border-neon-border">
          <div />
          {days.map((day) => (
            <div
              key={day.toISOString()}
              className={`text-center py-2 border-l border-neon-border ${isToday(day) ? "text-neon-ink" : "text-neon-muted-foreground"}`}
            >
              <p className="text-[10px] uppercase tracking-wide">{fmtDayLabel(day)}</p>
              <p className={`text-sm font-semibold ${isToday(day) ? "text-neon-muted-foreground" : ""}`}>{fmtDayNum(day)}</p>
            </div>
          ))}
        </div>

        {loading ? (
          <div className="py-16">
            <Spinner label="Loading availability…" />
          </div>
        ) : (
          <div className="grid grid-cols-[3.5rem_repeat(7,1fr)]">
            {/* Hour labels column */}
            <div>
              {HOURS.map((h) => (
                <div
                  key={h}
                  style={{ height: HOUR_ROW_PX }}
                  className="text-[10px] text-neon-muted-foreground text-right pr-2 pt-0.5 border-b border-neon-border"
                >
                  {fmtHour(h)}
                </div>
              ))}
            </div>

            {/* One column per day */}
            {days.map((day) => (
              <div key={day.toISOString()} className="relative border-l border-neon-border">
                {HOURS.map((h) => (
                  <div
                    key={h}
                    style={{ height: HOUR_ROW_PX }}
                    className={`border-b border-neon-border ${onSlotDoubleClick ? "cursor-pointer hover:bg-neon-muted" : ""} transition-colors`}
                    onDoubleClick={() => handleCellDoubleClick(day, h)}
                  />
                ))}

                {slotsOnDay(day).map((slot, i) => {
                  const { top, height } = slotStyle(slot, day);
                  const isBlock = slot.kind === "block";
                  return (
                    <div
                      key={i}
                      title={`${isBlock ? "Blocked" : "Booked"} ${fmtSlotTime(slot.timeslot.startAt)} – ${fmtSlotTime(slot.timeslot.endAt)}`}
                      className={`absolute left-0.5 right-0.5 rounded-md pointer-events-none ${
                        isBlock
                          ? "bg-amber-500/20 border border-amber-400/40"
                          : "bg-red-500/70 border border-red-400/60"
                      }`}
                      style={{
                        top,
                        height,
                        ...(isBlock
                          ? {
                              backgroundImage:
                                "repeating-linear-gradient(45deg, rgba(251,191,36,0.35) 0, rgba(251,191,36,0.35) 3px, transparent 3px, transparent 7px)",
                            }
                          : {}),
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {showSignInPrompt && (
        <div className="mt-4 pt-4 border-t border-neon-border text-center">
          <a
            href="/login"
            className="inline-flex items-center justify-center w-full px-4 py-2.5 rounded-neon bg-neon-primary hover:brightness-110 text-neon-primary-foreground text-sm font-medium shadow-lg shadow-neon-primary/20 transition"
          >
            Sign in to submit a booking request →
          </a>
        </div>
      )}

      {!showSignInPrompt && !onSlotDoubleClick && (
        <div className="mt-4 pt-4 border-t border-neon-border flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </Modal>
  );
}