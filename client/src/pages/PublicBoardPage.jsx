import { useState, useEffect, useMemo, useCallback } from "react";
import { fetchPublicAvailability } from "../lib/apiClient.js";
import { Button, Card, Spinner } from "../components/ui/index.js";
import { PlasmaBackground } from "../components/ui/PlasmaBackground.jsx";
import WeeklyAvailabilityModal from "../components/WeeklyAvailabilityModal.jsx";

const TYPE_ICONS = {
  classroom: "🏫",
  auditorium: "🎭",
  "seminar-room": "🧑‍🏫",
  "seminar room": "🧑‍🏫",
  lab: "🔬",
  laboratory: "🔬",
  conference: "💼",
  "conference-room": "💼",
  hall: "🏟",
  courtyard: "🌳",
  sports: "🏸",
};
const DEFAULT_ICON = "🏛";

const CARD_GRADIENTS = [
  "from-blue-500/40 to-indigo-600/40",
  "from-purple-500/40 to-pink-600/40",
  "from-emerald-500/40 to-teal-600/40",
  "from-amber-500/40 to-orange-600/40",
  "from-rose-500/40 to-red-600/40",
  "from-cyan-500/40 to-blue-600/40",
];

// Deterministic pick so the same venue always gets the same placeholder look,
// instead of a random one flickering between re-renders.
function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function VenueImagePlaceholder({ type, name }) {
  const key = type || name || "venue";
  const gradient = CARD_GRADIENTS[hashString(key) % CARD_GRADIENTS.length];
  const icon = TYPE_ICONS[(type || "").toLowerCase()] || DEFAULT_ICON;
  return (
    <div
      className={`h-32 w-full bg-gradient-to-br ${gradient} flex items-center justify-center border-y border-neon-border`}
    >
      <span className="text-5xl drop-shadow-lg" aria-hidden="true">
        {icon}
      </span>
    </div>
  );
}

function VenueCard({ venue, onShowAvailability }) {
  const count = venue.bookings.length;
  return (
    <Card hover={false} className="p-0 overflow-hidden flex flex-col">
      <div className="p-4 pb-2">
        <p className="text-neon-ink font-semibold text-base leading-snug truncate">{venue.name}</p>
        <p className="text-neon-muted-foreground text-xs mt-0.5 capitalize truncate">{venue.type || "Venue"}</p>
      </div>

      <VenueImagePlaceholder type={venue.type} name={venue.name} />

      <div className="p-4 pt-3 flex-1 flex flex-col gap-3">
        {count === 0 ? (
          <span className="text-emerald-300/80 text-sm">✓ No bookings in this range</span>
        ) : (
          <span className="text-sm text-neon-muted-foreground inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500 inline-block" />
            {count} booking{count === 1 ? "" : "s"} upcoming
          </span>
        )}
        <Button variant="outline" size="sm" onClick={() => onShowAvailability(venue)} className="w-full">
          See availability
        </Button>
      </div>
    </Card>
  );
}

export default function PublicBoardPage() {
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeVenue, setActiveVenue] = useState(null); // venue object shown in the modal, or null

  const today = new Date().toISOString().slice(0, 10);
  const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(nextWeek);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const startIso = startDate ? new Date(startDate).toISOString() : undefined;
      const endIso = endDate ? new Date(`${endDate}T23:59:59`).toISOString() : undefined;
      const data = await fetchPublicAvailability(startIso, endIso);
      setSlots(data || []);
    } catch (err) {
      setError(err.message || "Failed to load availability data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flat per-slot API response -> one card per venue, with its busy slots
  // collapsed into a bookings list.
  const venues = useMemo(() => {
    const byId = new Map();
    for (const s of slots) {
      if (!byId.has(s.venueId)) {
        byId.set(s.venueId, {
          id: s.venueId,
          name: s.venueName || s.venueId,
          type: s.venueType,
          bookings: [],
        });
      }
      if (s.busy) {
        byId.get(s.venueId).bookings.push(s.timeslot);
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [slots]);

  // Keep the open modal's data in sync if the underlying slots reload.
  const activeVenueData = activeVenue ? venues.find((v) => v.id === activeVenue.id) : null;

  // WeeklyAvailabilityModal expects fetchSlots(venueId, startAt, endAt); the
  // public API's own arg order is (startAt, endAt, venueId) — adapt here
  // rather than changing the public client function's signature everywhere
  // else it's used.
  const fetchWeekSlots = useCallback(
    (venueId, weekStartIso, weekEndIso) => fetchPublicAvailability(weekStartIso, weekEndIso, venueId),
    []
  );

  return (
    <div className="min-h-screen bg-neon-background p-4 md:p-8">
      <div className="fixed inset-0 -z-10">
        <PlasmaBackground />
      </div>
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-gradient-to-br from-blue-500 to-indigo-600 rounded-xl mb-3 shadow-lg">
            <span className="text-neon-ink text-xl">🏛</span>
          </div>
          <h1 className="text-3xl font-bold text-neon-ink mb-2">Venue Availability</h1>
          <p className="text-neon-muted-foreground">IIM Lucknow Campus &middot; Public Board</p>
        </div>

        <Card hover={false} className="flex flex-wrap gap-4 items-end justify-center sm:justify-start">
          <div>
            <label htmlFor="pub-start" className="block text-sm text-neon-muted-foreground mb-1">From Date</label>
            <input
              id="pub-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
            />
          </div>
          <div>
            <label htmlFor="pub-end" className="block text-sm text-neon-muted-foreground mb-1">To Date</label>
            <input
              id="pub-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
            />
          </div>
          <Button onClick={() => load()} id="pub-search-btn" className="px-6">
            Check Availability
          </Button>
        </Card>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-center">{error}</div>
        )}

        {loading && <Spinner label="Checking venue availability…" />}

        {!loading && venues.length === 0 && !error && (
          <Card className="text-center py-16">
            <p className="text-neon-muted-foreground">No availability records found for this date range</p>
          </Card>
        )}

        {!loading && venues.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {venues.map((venue) => (
              <VenueCard key={venue.id} venue={venue} onShowAvailability={setActiveVenue} />
            ))}
          </div>
        )}

        <div className="text-center pt-4">
          <a href="/login" className="text-neon-muted-foreground hover:text-neon-muted-foreground text-sm font-medium transition">
            Sign in to submit a booking request →
          </a>
        </div>
      </div>

      <WeeklyAvailabilityModal
        venue={activeVenueData}
        onClose={() => setActiveVenue(null)}
        fetchSlots={fetchWeekSlots}
        showSignInPrompt
      />
    </div>
  );
}