// Booker-side availability board (side nav: "Availability"). Same
// card-grid + Teams-style weekly view as the public board, but
// authenticated — so double-clicking an open hourly slot opens the real
// VenueBookingsModal prefilled with that date/time, instead of ending in a
// sign-in prompt.
import { useState, useEffect, useMemo } from "react";
import { fetchVenues, fetchVenueAvailability } from "../lib/apiClient.js";
import Layout from "../components/Layout.jsx";
import WeeklyAvailabilityModal from "../components/WeeklyAvailabilityModal.jsx";
import VenueBookingsModal from "../components/VenueBookingsModal.jsx";
import { Button, Card, Spinner } from "../components/ui/index.js";

export default function AvailabilityPage() {
  const [venues, setVenues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeVenue, setActiveVenue] = useState(null); // venue shown in the weekly grid, or null
  const [bookingPrefill, setBookingPrefill] = useState(null); // { venue, date, startTime, endTime } | null

  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        setError("");
        const data = await fetchVenues();
        const list = Array.isArray(data) ? data : data?.venues;
        setVenues(Array.isArray(list) ? list : []);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const sortedVenues = useMemo(
    () => [...venues].sort((a, b) => a.name.localeCompare(b.name)),
    [venues]
  );

  // Double-clicking an open cell in the weekly grid should feel like
  // picking a slot in a Teams room-booking calendar: close the availability
  // grid and land straight in the real booking form with date/start/end
  // already filled in (end defaults to +1 hour).
  const handleSlotDoubleClick = (venue, clickedStart) => {
    const date = clickedStart.toISOString().slice(0, 10);
    const pad = (n) => String(n).padStart(2, "0");
    const startTime = `${pad(clickedStart.getHours())}:${pad(clickedStart.getMinutes())}`;
    const endDate = new Date(clickedStart.getTime() + 60 * 60 * 1000);
    const endTime = `${pad(endDate.getHours())}:${pad(endDate.getMinutes())}`;

    setActiveVenue(null);
    setBookingPrefill({ venue, date, startTime, endTime });
  };

  return (
    <Layout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Availability</h1>
          <p className="text-blue-200/60 mt-1">
            See what&rsquo;s free at a glance, then double-click an open hourly slot to start a booking.
          </p>
        </div>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">{error}</div>
        )}

        {loading && <Spinner label="Loading venues…" />}

        {!loading && sortedVenues.length === 0 && !error && (
          <Card className="text-center py-16">
            <p className="text-blue-200/60">No venues found</p>
          </Card>
        )}

        {!loading && sortedVenues.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {sortedVenues.map((venue) => (
              <Card key={venue.id} className="flex flex-col justify-between">
                <div>
                  <h3 className="text-lg font-semibold text-white mb-1">{venue.name}</h3>
                  <p className="text-blue-200/60 text-sm mb-1">📍 {venue.location}</p>
                  <p className="text-blue-200/60 text-sm mb-1">👥 Capacity: {venue.capacity}</p>
                  <p className="text-blue-200/60 text-sm capitalize">🏷 {venue.type}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => setActiveVenue(venue)} className="w-full mt-4">
                  See availability
                </Button>
              </Card>
            ))}
          </div>
        )}

        <WeeklyAvailabilityModal
          venue={activeVenue}
          onClose={() => setActiveVenue(null)}
          fetchSlots={fetchVenueAvailability}
          onSlotDoubleClick={(clickedStart) => handleSlotDoubleClick(activeVenue, clickedStart)}
        />

        <VenueBookingsModal
          venue={bookingPrefill?.venue}
          onClose={() => setBookingPrefill(null)}
          initialDate={bookingPrefill?.date}
          initialStartTime={bookingPrefill?.startTime}
          initialEndTime={bookingPrefill?.endTime}
        />
      </div>
    </Layout>
  );
}