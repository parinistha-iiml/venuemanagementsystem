import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { fetchVenues } from "../lib/apiClient.js";
import Layout from "../components/Layout.jsx";
import BookingModal from "../components/BookingModal.jsx";
import { Button, Card, Spinner } from "../components/ui/index.js";

export default function SearchPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [venues, setVenues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState({ type: "", minCapacity: "", attributes: "" });
  const [showBookingModal, setShowBookingModal] = useState(null);
  // Prefill carried over from AvailabilityPage's double-click-a-slot flow
  // (navigate("/search", { state: { bookVenueId, date, startTime, endTime } })).
  const [prefill, setPrefill] = useState(null);

  const loadVenues = async () => {
    try {
      setLoading(true);
      setError("");
      const data = await fetchVenues(filters);
      // GET /api/venues wraps its payload as { venues: [...] }; guard against
      // any other shape so this never silently ends up as a non-array.
      const venuesList = Array.isArray(data) ? data : data?.venues;
      setVenues(Array.isArray(venuesList) ? venuesList : []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVenues();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once venues have loaded, honor an incoming double-click-to-book handoff
  // from AvailabilityPage: open the matching venue's booking modal
  // pre-filled with the clicked date/time. Consumes location.state via
  // navigate(..., { replace: true }) so it doesn't re-fire on refresh/back.
  useEffect(() => {
    const incoming = location.state?.bookVenueId ? location.state : null;
    if (!incoming || venues.length === 0) return;

    const matchedVenue = venues.find((v) => v.id === incoming.bookVenueId);
    if (matchedVenue) {
      setPrefill({ date: incoming.date, startTime: incoming.startTime, endTime: incoming.endTime });
      setShowBookingModal(matchedVenue);
    }
    navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venues]);

  const handleSearch = (e) => {
    e.preventDefault();
    loadVenues();
  };

  const openBookingModal = (venue) => {
    setPrefill(null);
    setShowBookingModal(venue);
  };

  return (
    <Layout>
      <div className="space-y-6">
        <h1 className="text-2xl font-bold text-neon-ink">Search Venues</h1>

        {/* Filter form */}
        <Card hover={false}>
          <form onSubmit={handleSearch} id="search-form">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label htmlFor="filter-type" className="block text-sm text-neon-muted-foreground mb-1">Type</label>
                <input
                  id="filter-type"
                  type="text"
                  value={filters.type}
                  onChange={(e) => setFilters({ ...filters, type: e.target.value })}
                  placeholder="e.g. Class (matches Classroom)"
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink placeholder-neon-muted-foreground text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div>
                <label htmlFor="filter-capacity" className="block text-sm text-neon-muted-foreground mb-1">Min Capacity</label>
                <input
                  id="filter-capacity"
                  type="number"
                  value={filters.minCapacity}
                  onChange={(e) => setFilters({ ...filters, minCapacity: e.target.value })}
                  placeholder="e.g. 50"
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink placeholder-neon-muted-foreground text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div>
                <label htmlFor="filter-attributes" className="block text-sm text-neon-muted-foreground mb-1">Attributes</label>
                <input
                  id="filter-attributes"
                  type="text"
                  value={filters.attributes}
                  onChange={(e) => setFilters({ ...filters, attributes: e.target.value })}
                  placeholder="projector, audio"
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink placeholder-neon-muted-foreground text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div className="flex items-end">
                <Button type="submit" id="search-btn" className="w-full">
                  Search
                </Button>
              </div>
            </div>
          </form>
        </Card>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">{error}</div>
        )}

        {loading && <Spinner label="Loading venues…" />}

        {!loading && venues.length === 0 && !error && (
          <Card className="text-center py-16">
            <p className="text-neon-muted-foreground text-lg">No venues match your filters</p>
            <p className="text-neon-muted-foreground text-sm mt-2">Try adjusting your search criteria</p>
          </Card>
        )}

        {!loading && venues.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {venues.map((venue) => (
              <Card key={venue.id} className="flex flex-col justify-between">
                <div>
                  <h3 className="text-lg font-semibold text-neon-ink mb-2">{venue.name}</h3>
                  <p className="text-neon-muted-foreground text-sm mb-1">📍 {venue.location}</p>
                  <p className="text-neon-muted-foreground text-sm mb-1">👥 Capacity: {venue.capacity}</p>
                  <p className="text-neon-muted-foreground text-sm mb-3">🏷 {venue.type}</p>
                  {venue.attributes?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mb-4">
                      {venue.attributes.map((attr) => (
                        <span key={attr} className="px-2 py-0.5 text-xs bg-blue-500/20 text-neon-muted-foreground rounded-full border border-blue-500/30">
                          {attr}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <Button
                  onClick={() => openBookingModal(venue)}
                  className="w-full mt-4"
                >
                  Book Now
                </Button>
              </Card>
            ))}
          </div>
        )}

        <BookingModal
          venue={showBookingModal}
          onClose={() => {
            setShowBookingModal(null);
            setPrefill(null);
          }}
          initialDate={prefill?.date}
          initialStartTime={prefill?.startTime}
          initialEndTime={prefill?.endTime}
        />
      </div>
    </Layout>
  );
}