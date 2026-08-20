// Block Venue page (new feature) — lets an ADMIN, or the last-tier approver
// for a venue's approval chain, reserve off-limits periods on that venue
// (class/cleaning/etc). The server is the real gate (requireVenueBlockAccess
// in authMiddleware.js) — the venue picker here just filters to venues the
// `canBlock` flag (from GET /venues) says this user may act on, so people
// aren't shown venues they'd get a 403 trying to block.
import { useState, useEffect } from "react";
import {
  fetchVenues,
  fetchVenueBlocks,
  createVenueBlock,
  removeVenueBlock,
  fetchAffectedBookingsCount,
} from "../lib/apiClient.js";
import { nowDateTimeLocalStr } from "../lib/dateUtils.js";
import { useAuth } from "../context/AuthContext.jsx";
import Layout from "../components/Layout.jsx";
import { Button, Card, Modal, Spinner } from "../components/ui/index.js";

const EMPTY_FORM = {
  startAt: "",
  endAt: "",
  reason: "",
  recurring: false,
  // Teams-style weekly recurrence: which weekdays repeat (0=Sun..6=Sat) and
  // the last date to repeat through (inclusive). The first occurrence's own
  // date/time (startAt/endAt above) anchors the series; every later
  // occurrence reuses that same time-of-day on each checked weekday.
  recurDays: [],
  recurUntil: "",
};

const WEEKDAY_LABELS = [
  { value: 0, short: "S", label: "Sunday" },
  { value: 1, short: "M", label: "Monday" },
  { value: 2, short: "T", label: "Tuesday" },
  { value: 3, short: "W", label: "Wednesday" },
  { value: 4, short: "T", label: "Thursday" },
  { value: 5, short: "F", label: "Friday" },
  { value: 6, short: "S", label: "Saturday" },
];

/**
 * Expands a recurring block into one concrete {startAt, endAt} Date pair per
 * occurrence — every checked weekday, from the first occurrence's own date
 * through recurUntil inclusive. No schema change for recurrence rules: each
 * occurrence becomes its own venue_blocks row (see createVenueBlock loop in
 * handleSubmit), same as a one-off block, just several of them.
 */
function expandOccurrences(firstStart, firstEnd, recurDays, recurUntil) {
  const durationMs = firstEnd.getTime() - firstStart.getTime();
  const untilDayEnd = new Date(recurUntil);
  untilDayEnd.setHours(23, 59, 59, 999);

  const occurrences = [];
  const cursor = new Date(firstStart);
  cursor.setHours(0, 0, 0, 0);

  while (cursor.getTime() <= untilDayEnd.getTime()) {
    if (recurDays.includes(cursor.getDay())) {
      const occStart = new Date(cursor);
      occStart.setHours(firstStart.getHours(), firstStart.getMinutes(), 0, 0);
      // Never generate an occurrence before the series' own first start —
      // e.g. if the first checked weekday this week falls before the
      // chosen start date.
      if (occStart.getTime() >= firstStart.getTime()) {
        occurrences.push({ startAt: occStart, endAt: new Date(occStart.getTime() + durationMs) });
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return occurrences;
}

/**
 * Best-effort window list for the CURRENT form state, used only for the
 * live "this will affect N bookings" preview — returns null when the form
 * isn't complete/valid enough yet to compute anything (the preview simply
 * doesn't show in that case; handleSubmit does the real, error-surfacing
 * validation on actual submit).
 */
function computeFormWindows(form) {
  if (!form.startAt || !form.endAt) return null;
  const start = new Date(form.startAt);
  const end = new Date(form.endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;

  if (!form.recurring) return [{ startAt: start, endAt: end }];

  if (form.recurDays.length === 0 || !form.recurUntil) return null;
  const until = new Date(form.recurUntil);
  if (Number.isNaN(until.getTime()) || until < start) return null;

  const occurrences = expandOccurrences(start, end, form.recurDays, form.recurUntil);
  return occurrences.length > 0
    ? occurrences.map((o) => ({ startAt: o.startAt, endAt: o.endAt }))
    : null;
}

export default function BlockVenuePage() {
  const { user } = useAuth();
  const [venues, setVenues] = useState([]);
  const [selectedVenueId, setSelectedVenueId] = useState("");
  const [blocks, setBlocks] = useState([]);
  const [loadingVenues, setLoadingVenues] = useState(true);
  const [loadingBlocks, setLoadingBlocks] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState(null);
  // Live preview of how many active bookings the current form's window(s)
  // would cancel — null while not yet computed/loading, a number once
  // known. Debounced so it doesn't fire a request on every keystroke.
  const [affectedCount, setAffectedCount] = useState(null);
  const [loadingAffectedCount, setLoadingAffectedCount] = useState(false);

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

  // Debounced "this will affect N bookings" preview — recomputed whenever
  // the relevant form fields change, while the modal is open. 400ms so it
  // doesn't fire a request on every keystroke while typing times/dates.
  useEffect(() => {
    if (!showForm || !selectedVenueId) {
      setAffectedCount(null);
      return;
    }
    const windows = computeFormWindows(form);
    if (!windows) {
      setAffectedCount(null);
      return;
    }

    let cancelled = false;
    setLoadingAffectedCount(true);
    const timer = setTimeout(() => {
      fetchAffectedBookingsCount(
        selectedVenueId,
        windows.map((w) => ({ startAt: w.startAt.toISOString(), endAt: w.endAt.toISOString() }))
      )
        .then((data) => {
          if (!cancelled) setAffectedCount(data?.count ?? 0);
        })
        .catch(() => {
          // Preview failing shouldn't block the form — handleSubmit's own
          // create calls are still the real source of truth either way.
          if (!cancelled) setAffectedCount(null);
        })
        .finally(() => {
          if (!cancelled) setLoadingAffectedCount(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showForm, selectedVenueId, form.startAt, form.endAt, form.recurring, form.recurDays, form.recurUntil]);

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

    let occurrences = [{ startAt: start, endAt: end }];
    if (form.recurring) {
      if (form.recurDays.length === 0) {
        setFormError("Pick at least one day of the week to repeat on.");
        return;
      }
      if (!form.recurUntil) {
        setFormError("Pick an end date for the recurrence.");
        return;
      }
      const until = new Date(form.recurUntil);
      if (Number.isNaN(until.getTime()) || until < start) {
        setFormError("Recurrence end date must be on or after the start date.");
        return;
      }
      occurrences = expandOccurrences(start, end, form.recurDays, form.recurUntil);
      if (occurrences.length === 0) {
        setFormError("No occurrences fall between the start date and the recurrence end date for the days picked.");
        return;
      }
    }

    setSubmitting(true);
    let created = 0;
    let totalCancelledBookings = 0;
    try {
      // Sequential, not Promise.all — so if one occurrence fails partway
      // through (e.g. a conflict on just one date), the error message can
      // say exactly how many succeeded rather than an all-or-nothing result.
      for (const occ of occurrences) {
        const result = await createVenueBlock(selectedVenueId, {
          startAt: occ.startAt.toISOString(),
          endAt: occ.endAt.toISOString(),
          recurring: form.recurring,
          reason: form.reason.trim(),
        });
        created += 1;
        totalCancelledBookings += result?.cancelledBookingsCount ?? 0;
      }
      setShowForm(false);
      setForm(EMPTY_FORM);
      setSuccessMessage(
        `${created} block${created === 1 ? "" : "s"} created.` +
          (totalCancelledBookings > 0
            ? ` ${totalCancelledBookings} upcoming booking${totalCancelledBookings === 1 ? "" : "s"} ${totalCancelledBookings === 1 ? "was" : "were"} cancelled as a result.`
            : "")
      );
      loadBlocks(selectedVenueId);
    } catch (err) {
      setFormError(
        occurrences.length > 1
          ? `Created ${created} of ${occurrences.length} occurrences before hitting an error: ${err.message}`
          : err.message
      );
      if (created > 0) loadBlocks(selectedVenueId);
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
            <h1 className="text-2xl font-bold text-neon-ink">Block Venue</h1>
            <p className="text-neon-muted-foreground mt-1">
              Reserve off-limits periods — class, cleaning, maintenance — on venues where you&rsquo;re the final approver
              {user?.role === "ADMIN" ? " (as Admin, this applies to any venue)" : ""}.
            </p>
          </div>
          {selectedVenueId && (
            <Button onClick={() => { setShowForm(true); setSuccessMessage(""); }}>+ Add Block</Button>
          )}
        </div>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">
            {error}
          </div>
        )}

        {successMessage && (
          <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-200 flex items-start justify-between gap-3">
            <p>{successMessage}</p>
            <button
              onClick={() => setSuccessMessage("")}
              aria-label="Dismiss"
              className="text-emerald-300/60 hover:text-neon-ink shrink-0 leading-none text-lg"
            >
              ×
            </button>
          </div>
        )}

        {loadingVenues && <Spinner label="Loading venues…" />}

        {!loadingVenues && venues.length === 0 && (
          <Card className="text-center py-16">
            <p className="text-neon-muted-foreground text-lg">
              You&rsquo;re not the last-tier approver for any venue&rsquo;s chain, so there&rsquo;s nothing here for you to block.
            </p>
          </Card>
        )}

        {!loadingVenues && venues.length > 0 && (
          <>
            <Card>
              <label htmlFor="venue-select" className="block text-sm text-neon-muted-foreground mb-1">
                Venue
              </label>
              <select
                id="venue-select"
                value={selectedVenueId}
                onChange={(e) => setSelectedVenueId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              >
                {venues.map((v) => (
                  <option key={v.id} value={v.id} className="bg-white">
                    {v.name} — {v.location}
                  </option>
                ))}
              </select>
            </Card>

            {loadingBlocks && <Spinner label="Loading blocks…" />}

            {!loadingBlocks && blocks.length === 0 && (
              <Card className="text-center py-12">
                <p className="text-neon-muted-foreground">No blocks on {selectedVenue?.name} yet.</p>
              </Card>
            )}

            {!loadingBlocks && blocks.length > 0 && (
              <div className="grid gap-4">
                {blocks.map((b) => (
                  <Card key={b.id}>
                    <div className="flex flex-col sm:flex-row items-start justify-between gap-4">
                      <div className="flex-1">
                        <p className="text-neon-ink font-medium">{b.reason}</p>
                        <p className="text-neon-muted-foreground text-sm mt-1">
                          📅 {fmt(b.startAt)} – {fmt(b.endAt)}
                          {b.recurring && (
                            <span className="ml-2 text-neon-muted-foreground text-xs">(recurring)</span>
                          )}
                        </p>
                        {b.createdBy?.name && (
                          <p className="text-neon-muted-foreground text-xs mt-1">Blocked by {b.createdBy.name}</p>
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
                <label htmlFor="block-start" className="block text-sm text-neon-muted-foreground mb-1">
                  Start
                </label>
                <input
                  id="block-start"
                  type="datetime-local"
                  value={form.startAt}
                  onChange={(e) => setForm({ ...form, startAt: e.target.value })}
                  min={nowDateTimeLocalStr()}
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  required
                />
              </div>
              <div>
                <label htmlFor="block-end" className="block text-sm text-neon-muted-foreground mb-1">
                  End
                </label>
                <input
                  id="block-end"
                  type="datetime-local"
                  value={form.endAt}
                  onChange={(e) => setForm({ ...form, endAt: e.target.value })}
                  min={form.startAt || nowDateTimeLocalStr()}
                  className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  required
                />
              </div>
            </div>
            <div>
              <label htmlFor="block-reason" className="block text-sm text-neon-muted-foreground mb-1">
                Reason
              </label>
              <input
                id="block-reason"
                type="text"
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="e.g. Weekly class, Deep cleaning"
                className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink placeholder-neon-muted-foreground text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-neon-muted-foreground">
              <input
                type="checkbox"
                checked={form.recurring}
                onChange={(e) =>
                  setForm({
                    ...form,
                    recurring: e.target.checked,
                    // Reset the sub-fields on toggle-off so a leftover
                    // selection doesn't silently carry into a later
                    // one-off block if the person re-checks it.
                    recurDays: e.target.checked ? form.recurDays : [],
                    recurUntil: e.target.checked ? form.recurUntil : "",
                  })
                }
                className="rounded border-neon-border bg-neon-muted"
              />
              Recurring block
            </label>

            {form.recurring && (
              <div className="pl-1 space-y-3 border-l-2 border-neon-border ml-1">
                <div>
                  <p className="text-sm text-neon-muted-foreground mb-2">Repeat on</p>
                  <div className="flex gap-1.5">
                    {WEEKDAY_LABELS.map((wd) => {
                      const checked = form.recurDays.includes(wd.value);
                      return (
                        <button
                          key={wd.value}
                          type="button"
                          aria-pressed={checked}
                          aria-label={wd.label}
                          title={wd.label}
                          onClick={() =>
                            setForm({
                              ...form,
                              recurDays: checked
                                ? form.recurDays.filter((d) => d !== wd.value)
                                : [...form.recurDays, wd.value].sort(),
                            })
                          }
                          className={`w-8 h-8 rounded-full text-xs font-medium transition ${
                            checked
                              ? "bg-neon-primary text-neon-primary-foreground"
                              : "bg-neon-muted text-neon-muted-foreground hover:bg-neon-secondary"
                          }`}
                        >
                          {wd.short}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label htmlFor="block-recur-until" className="block text-sm text-neon-muted-foreground mb-1">
                    Repeat until
                  </label>
                  <input
                    id="block-recur-until"
                    type="date"
                    value={form.recurUntil}
                    onChange={(e) => setForm({ ...form, recurUntil: e.target.value })}
                    min={form.startAt ? form.startAt.slice(0, 10) : nowDateTimeLocalStr().slice(0, 10)}
                    className="w-full px-3 py-2 bg-white border border-neon-border rounded-lg text-neon-ink text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    required={form.recurring}
                  />
                </div>
                <p className="text-neon-muted-foreground text-xs">
                  Each occurrence uses the same {form.startAt && form.endAt
                    ? `${new Date(form.startAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}–${new Date(form.endAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`
                    : "start/end"} time as above and creates one block per matching day.
                </p>
              </div>
            )}
            {form.recurring && form.recurDays.length > 0 && form.recurUntil && form.startAt && form.endAt && (() => {
              const previewStart = new Date(form.startAt);
              const previewEnd = new Date(form.endAt);
              if (Number.isNaN(previewStart.getTime()) || Number.isNaN(previewEnd.getTime()) || previewEnd <= previewStart) {
                return null;
              }
              const count = expandOccurrences(previewStart, previewEnd, form.recurDays, form.recurUntil).length;
              return (
                <p className="text-neon-muted-foreground text-xs">
                  This will create {count} block{count === 1 ? "" : "s"}.
                </p>
              );
            })()}

            {loadingAffectedCount && (
              <p className="text-neon-muted-foreground text-xs">Checking for affected bookings…</p>
            )}

            {!loadingAffectedCount && affectedCount != null && affectedCount > 0 && (
              <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                <p className="text-amber-200/80 text-xs">
                  ⚠️ This will cancel {affectedCount} upcoming booking{affectedCount === 1 ? "" : "s"} that {affectedCount === 1 ? "falls" : "fall"}{" "}
                  within the blocked time{form.recurring ? "(s)" : ""}. Affected bookers will be notified automatically.
                </p>
              </div>
            )}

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
                Add Block{form.recurring ? "s" : ""}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </Layout>
  );
}