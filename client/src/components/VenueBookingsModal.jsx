import { Modal } from "./ui/Modal.jsx";

// ---- date helpers (no date library in this project — kept dependency-free) ----
function dateOnly(d) {
  const dt = new Date(d);
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}
function isSameDay(a, b) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
function addDays(d, n) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function startOfMonth(d) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function monthsBetween(start, end) {
  const months = [];
  let cursor = startOfMonth(start);
  const last = startOfMonth(end);
  while (cursor <= last) {
    months.push(new Date(cursor));
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return months;
}
function buildMonthGrid(monthDate) {
  const first = startOfMonth(monthDate);
  const gridStart = addDays(first, -first.getDay()); // back up to the preceding Sunday
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

const WEEKDAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"];

const fmtTime = (dt) =>
  new Date(dt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const fmtMonth = (d) => d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

export default function VenueBookingsModal({ venue, startDate, endDate, onClose }) {
  if (!venue) return null;

  const rangeStart = dateOnly(startDate);
  const rangeEnd = dateOnly(endDate);
  const months = monthsBetween(rangeStart, rangeEnd);
  const bookings = venue.bookings || [];

  const bookingsOnDay = (day) => bookings.filter((b) => isSameDay(dateOnly(b.startAt), day));

  return (
    <Modal isOpen={!!venue} onClose={onClose} title={venue.name} maxWidth="max-w-md">
      <div className="space-y-1 -mt-2 mb-3">
        <p className="text-blue-200/60 text-sm">
          {bookings.length} upcoming booking{bookings.length === 1 ? "" : "s"} between{" "}
          {rangeStart.toLocaleDateString("en-IN", { month: "short", day: "numeric" })} –{" "}
          {rangeEnd.toLocaleDateString("en-IN", { month: "short", day: "numeric" })}
        </p>
        <div className="flex items-center gap-3 text-[11px] text-blue-200/50">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-blue-500/20 border border-blue-400/30 inline-block" />
            Selected range
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500 inline-block" />
            Booking (hover for time)
          </span>
        </div>
      </div>

      <div className="max-h-[60vh] overflow-y-auto pr-1 space-y-5">
        {months.map((month) => (
          <div key={month.toISOString()}>
            <p className="text-white text-sm font-medium mb-2">{fmtMonth(month)}</p>
            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEKDAY_LABELS.map((w, i) => (
                <div key={i} className="text-[10px] text-blue-300/40 font-medium pb-1">
                  {w}
                </div>
              ))}
              {buildMonthGrid(month).map((day) => {
                const inMonth = day.getMonth() === month.getMonth();
                const inRange = day >= rangeStart && day <= rangeEnd;
                const dayBookings = inMonth ? bookingsOnDay(day) : [];

                return (
                  <div
                    key={day.toISOString()}
                    className={`relative aspect-square rounded-md border text-[11px] flex flex-col items-center pt-1 gap-0.5 ${
                      inRange
                        ? "bg-blue-500/10 border-blue-400/25"
                        : "bg-transparent border-transparent"
                    } ${inMonth ? "text-blue-100" : "text-blue-300/15"}`}
                  >
                    <span>{day.getDate()}</span>
                    {dayBookings.length > 0 && (
                      <div className="flex flex-wrap gap-0.5 justify-center px-0.5">
                        {dayBookings.slice(0, 4).map((b, i) => (
                          <div key={i} className="group/badge relative">
                            <span className="block w-1.5 h-1.5 rounded-full bg-red-500 shadow-[0_0_0_1px_rgba(0,0,0,0.3)] cursor-default" />
                            <div
                              role="tooltip"
                              className="pointer-events-none absolute z-20 bottom-full left-1/2 -translate-x-1/2 mb-1.5 hidden group-hover/badge:block whitespace-nowrap bg-slate-900 border border-white/20 text-white text-[10px] px-2 py-1 rounded-md shadow-xl"
                            >
                              Booked from {fmtTime(b.startAt)} to {fmtTime(b.endAt)}
                            </div>
                          </div>
                        ))}
                        {dayBookings.length > 4 && (
                          <span className="text-[8px] text-red-300 leading-none">
                            +{dayBookings.length - 4}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
