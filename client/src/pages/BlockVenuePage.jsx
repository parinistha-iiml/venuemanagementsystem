// Block Venue page (new feature) — lets an ADMIN, or the last-tier approver
// for a venue's approval chain, reserve off-limits periods on that venue
// (class/cleaning/etc). The server is the real gate (requireVenueBlockAccess
// in authMiddleware.js) — the venue picker here just filters to venues the
// `canBlock` flag (from GET /venues) says this user may act on, so people
// aren't shown venues they'd get a 403 trying to block.
import { useState, useEffect } from "react";
import { fetchVenues, fetchVenueBlocks, createVenueBlock, removeVenueBlock } from "../lib/apiClient.js";
import { useAuth } from "../context/AuthContext.jsx";
import Layout from "../components/Layout.jsx";
import { Button, Card, Modal, Spinner } from "../components/ui/index.js";

const EMPTY_FORM = { startAt: "", endAt: "", recurring: false, reason: "" };

export default function BlockVenuePage() {
  const { user } = useAuth();
  const [venues, setVenues] = useState([]);
  const [selectedVenueId, setSelectedVenueId] = useState("");
  const [blocks, setBlocks] = useState([]);
  const [loadingVenues, setLoadingVenues] = useState(true);
  const [loadingBlocks, setLoadingBlocks] = useState(false);
  const [error, setError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState(null);

  const loadVenues = async () => {
    try {
      setLoadingVenues(true);
      setError("");
      const data = await fetchVenues();
      const blockable = (data?.venues || []).filter((v) => v.canBlock);
      setVenues(blockable);
      if (blockable.length > 0) {
        setSelectedVenueId((prev) => prev || blockable[0].id);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingVenues(false);
    }
  };

  const loadBlocks = async (venueId) => {
    if (!venueId) {
      setBlocks([]);
      return;
    }
    try {
      setLoadingBlocks(true);
      setError("");
      const data = await fetchVenueBlocks(venueId);
      setBlocks(data?.blocks || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingBlocks(false);
    }
  };

  useEffect(() => {
    loadVenues();
  }, []);

  useEffect(() => {
    loadBlocks(selectedVenueId);
  }, [selectedVenueId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedVenueId) return;
    setFormError("");

    if (!form.startAt || !form.endAt) {
      setFormError("Start and end time are required.");
      return;
    }
    const start = new Date(form.startAt);
    const end = new Date(form.endAt);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      setFormError("End time must be after start time.");
      return;
    }
    if (!form.reason.trim()) {
      setFormError("A reason is required (e.g. class, cleaning).");
      return;
    }

    setSubmitting(true);
    try {
      await createVenueBlock(selectedVenueId, {
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        recurring: form.recurring,
        reason: form.reason.trim(),
      });
      setShowForm(false);
      setForm(EMPTY_FORM);
      loadBlocks(selectedVenueId);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (blockId) => {
    setRemovingId(blockId);
    setError("");
    try {
      await removeVenueBlock(blockId);
      loadBlocks(selectedVenueId);
    } catch (err) {
      setError(err.message);
    } finally {
      setRemovingId(null);
    }
  };

  const fmt = (dt) =>
    new Date(dt).toLocaleString("en-IN", {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  const selectedVenue = venues.find((v) => v.id === selectedVenueId);

  return (
    <Layout>
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-white">Block Venue</h1>
            <p className="text-blue-200/60 mt-1">
              Reserve off-limits periods — class, cleaning, maintenance — on venues where you&rsquo;re the final approver
              {user?.role === "ADMIN" ? " (as Admin, this applies to any venue)" : ""}.
            </p>
          </div>
          {selectedVenueId && (
            <Button onClick={() => setShowForm(true)}>+ Add Block</Button>
          )}
        </div>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">
            {error}
          </div>
        )}

        {loadingVenues && <Spinner label="Loading venues…" />}

        {!loadingVenues && venues.length === 0 && (
          <Card className="text-center py-16">
            <p className="text-blue-200/60 text-lg">
              You&rsquo;re not the last-tier approver for any venue&rsquo;s chain, so there&rsquo;s nothing here for you to block.
            </p>
          </Card>
        )}

        {!loadingVenues && venues.length > 0 && (
          <>
            <Card>
              <label htmlFor="venue-select" className="block text-sm text-blue-100 mb-1">
                Venue
              </label>
              <select
                id="venue-select"
                value={selectedVenueId}
                onChange={(e) => setSelectedVenueId(e.target.value)}
                className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              >
                {venues.map((v) => (
                  <option key={v.id} value={v.id} className="bg-slate-800">
                    {v.name} — {v.location}
                  </option>
                ))}
              </select>
            </Card>

            {loadingBlocks && <Spinner label="Loading blocks…" />}

            {!loadingBlocks && blocks.length === 0 && (
              <Card className="text-center py-12">
                <p className="text-blue-200/60">No blocks on {selectedVenue?.name} yet.</p>
              </Card>
            )}

            {!loadingBlocks && blocks.length > 0 && (
              <div className="grid gap-4">
                {blocks.map((b) => (
                  <Card key={b.id}>
                    <div className="flex flex-col sm:flex-row items-start justify-between gap-4">
                      <div className="flex-1">
                        <p className="text-white font-medium">{b.reason}</p>
                        <p className="text-blue-200/60 text-sm mt-1">
                          📅 {fmt(b.startAt)} – {fmt(b.endAt)}
                          {b.recurring && (
                            <span className="ml-2 text-blue-300/50 text-xs">(recurring)</span>
                          )}
                        </p>
                        {b.createdBy?.name && (
                          <p className="text-blue-300/40 text-xs mt-1">Blocked by {b.createdBy.name}</p>
                        )}
                      </div>
                      <Button
                        variant="danger"
                        size="sm"
                        loading={removingId === b.id}
                        onClick={() => handleRemove(b.id)}
                      >
                        Remove
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </>
        )}

        <Modal
          isOpen={showForm}
          onClose={() => {
            setShowForm(false);
            setForm(EMPTY_FORM);
            setFormError("");
          }}
          title={`Block ${selectedVenue?.name || "Venue"}`}
        >
          <form onSubmit={handleSubmit} id="block-venue-form" className="space-y-4">
            {formError && (
              <div className="p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
                {formError}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="block-start" className="block text-sm text-blue-100 mb-1">
                  Start
                </label>
                <input
                  id="block-start"
                  type="datetime-local"
                  value={form.startAt}
                  onChange={(e) => setForm({ ...form, startAt: e.target.value })}
                  className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  required
                />
              </div>
              <div>
                <label htmlFor="block-end" className="block text-sm text-blue-100 mb-1">
                  End
                </label>
                <input
                  id="block-end"
                  type="datetime-local"
                  value={form.endAt}
                  onChange={(e) => setForm({ ...form, endAt: e.target.value })}
                  className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  required
                />
              </div>
            </div>
            <div>
              <label htmlFor="block-reason" className="block text-sm text-blue-100 mb-1">
                Reason
              </label>
              <input
                id="block-reason"
                type="text"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="e.g. Weekly class, Deep cleaning"
                className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white placeholder-blue-300/40 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-blue-100">
              <input
                type="checkbox"
                checked={form.recurring}
                onChange={(e) => setForm({ ...form, recurring: e.target.checked })}
                className="rounded border-white/20 bg-white/10"
              />
              Recurring block
            </label>
            <div className="flex gap-3 pt-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setShowForm(false);
                  setForm(EMPTY_FORM);
                  setFormError("");
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={submitting} className="flex-1">
                Add Block
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </Layout>
  );
}