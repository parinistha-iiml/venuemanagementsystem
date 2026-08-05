import { useState, useEffect } from "react";
import { fetchVenues, createVenue, updateVenue, deleteVenue, fetchApprovalChains } from "../lib/apiClient.js";
import Layout from "../components/Layout.jsx";
import AdminVenueTabs from "../components/AdminVenueTabs.jsx";
import { Button, Card, Modal, Spinner } from "../components/ui/index.js";

const EMPTY_FORM = {
  name: "",
  type: "",
  location: "",
  capacity: "",
  attributes: "",
  approvalChainId: "",
};

export default function AdminVenuesPage() {
  const [venues, setVenues] = useState([]);
  const [chains, setChains] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [editing, setEditing] = useState(null); // venue object, or "new"
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const [venuesData, chainsData] = await Promise.all([
        fetchVenues(),
        fetchApprovalChains().catch(() => []),
      ]);
      // GET /api/venues wraps its payload as { venues: [...] }; guard against
      // any other shape (or a partially-failed request) so this never crashes.
      const venuesList = Array.isArray(venuesData) ? venuesData : venuesData?.venues;
      setVenues(Array.isArray(venuesList) ? venuesList : []);
      setChains(Array.isArray(chainsData) ? chainsData : []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setFormError("");
    setForm(EMPTY_FORM);
    setEditing("new");
  };

  const openEdit = (venue) => {
    setFormError("");
    setForm({
      name: venue.name || "",
      type: venue.type || "",
      location: venue.location || "",
      capacity: venue.capacity ?? "",
      attributes: (venue.attributes || []).join(", "),
      approvalChainId: venue.approvalChainId || "",
    });
    setEditing(venue);
  };

  const closeModal = () => {
    setEditing(null);
    setFormError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError("");

    if (!form.name || !form.type || !form.location || form.capacity === "" || !form.approvalChainId) {
      setFormError("Name, type, location, capacity, and approval chain are required.");
      return;
    }

    const payload = {
      name: form.name,
      type: form.type,
      location: form.location,
      capacity: Number(form.capacity),
      attributes: form.attributes
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean),
      approvalChainId: form.approvalChainId,
    };

    setSubmitting(true);
    try {
      if (editing === "new") {
        await createVenue(payload);
      } else {
        await updateVenue(editing.id, payload);
      }
      closeModal();
      load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (venue) => {
    if (!window.confirm(`Delete "${venue.name}"? This cannot be undone.`)) return;
    setError("");
    try {
      await deleteVenue(venue.id);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Layout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Venue Management</h1>
          <p className="text-blue-200/60 mt-1">Add, edit, or remove campus venues.</p>
        </div>

        <AdminVenueTabs />

        <div className="flex items-center justify-end -mt-2">
          <Button onClick={openCreate}>+ Add Venue</Button>
        </div>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">
            {error}
          </div>
        )}

        {loading ? (
          <Spinner label="Loading venues…" />
        ) : (
          <Card hover={false} className="p-0 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 bg-white/5">
                  <th className="text-left p-4 text-blue-200/60 font-medium">Venue Name</th>
                  <th className="text-left p-4 text-blue-200/60 font-medium">Location</th>
                  <th className="text-left p-4 text-blue-200/60 font-medium">Capacity</th>
                  <th className="text-left p-4 text-blue-200/60 font-medium">Type</th>
                  <th className="text-right p-4 text-blue-200/60 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {venues.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-blue-200/50 text-sm italic">
                      No venues registered yet.
                    </td>
                  </tr>
                ) : (
                  venues.map((v) => (
                    <tr key={v.id} className="border-b border-white/5 hover:bg-white/5 transition">
                      <td className="p-4 text-white font-medium">{v.name}</td>
                      <td className="p-4 text-blue-200/60">📍 {v.location}</td>
                      <td className="p-4 text-blue-200/60">👥 {v.capacity} seats</td>
                      <td className="p-4">
                        <span className="px-2.5 py-1 text-xs bg-blue-500/20 text-blue-300 rounded-full border border-blue-500/30">
                          {v.type}
                        </span>
                      </td>
                      <td className="p-4 text-right space-x-2 whitespace-nowrap">
                        <Button variant="outline" size="sm" onClick={() => openEdit(v)}>
                          Edit
                        </Button>
                        <Button variant="danger" size="sm" onClick={() => handleDelete(v)}>
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        )}

        <Modal
          isOpen={!!editing}
          onClose={closeModal}
          title={editing === "new" ? "Add Venue" : `Edit Venue: ${editing?.name}`}
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <div className="p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
                {formError}
              </div>
            )}

            <div>
              <label htmlFor="venue-name" className="block text-sm text-blue-100 mb-1">
                Name <span className="text-red-400">*</span>
              </label>
              <input
                id="venue-name"
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
                className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="venue-type" className="block text-sm text-blue-100 mb-1">
                  Type <span className="text-red-400">*</span>
                </label>
                <input
                  id="venue-type"
                  type="text"
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value })}
                  placeholder="e.g. classroom"
                  required
                  className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
              <div>
                <label htmlFor="venue-capacity" className="block text-sm text-blue-100 mb-1">
                  Capacity <span className="text-red-400">*</span>
                </label>
                <input
                  id="venue-capacity"
                  type="number"
                  min="1"
                  value={form.capacity}
                  onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                  required
                  className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                />
              </div>
            </div>

            <div>
              <label htmlFor="venue-location" className="block text-sm text-blue-100 mb-1">
                Location <span className="text-red-400">*</span>
              </label>
              <input
                id="venue-location"
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                required
                className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
            </div>

            <div>
              <label htmlFor="venue-attributes" className="block text-sm text-blue-100 mb-1">
                Attributes
              </label>
              <input
                id="venue-attributes"
                type="text"
                value={form.attributes}
                onChange={(e) => setForm({ ...form, attributes: e.target.value })}
                placeholder="comma-separated, e.g. projector, whiteboard"
                className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              />
            </div>

            <div>
              <label htmlFor="venue-chain" className="block text-sm text-blue-100 mb-1">
                Approval Chain <span className="text-red-400">*</span>
              </label>
              <select
                id="venue-chain"
                value={form.approvalChainId}
                onChange={(e) => setForm({ ...form, approvalChainId: e.target.value })}
                required
                className="w-full px-3 py-2 bg-slate-800 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
              >
                <option value="" disabled>
                  Select a chain…
                </option>
                {chains.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.venueType} (v{c.version}
                    {c.steps?.length ? `, ${c.steps.length} tier${c.steps.length === 1 ? "" : "s"}` : ", auto-approve"}
                    )
                  </option>
                ))}
              </select>
              {chains.length === 0 && (
                <p className="text-xs text-amber-300/80 mt-1">
                  No approval chains found — create one on the Approval Chains tab before a venue can
                  be created.
                </p>
              )}
            </div>

            <div className="flex gap-3 pt-2">
              <Button variant="secondary" onClick={closeModal} className="flex-1" type="button">
                Cancel
              </Button>
              <Button type="submit" loading={submitting} className="flex-1">
                {editing === "new" ? "Create Venue" : "Save Changes"}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </Layout>
  );
}
