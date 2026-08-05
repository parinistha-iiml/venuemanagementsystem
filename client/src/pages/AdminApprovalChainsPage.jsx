import { useState, useEffect } from "react";
import {
  fetchApprovalChains,
  createApprovalChain,
  updateApprovalChain,
  fetchUsers,
} from "../lib/apiClient.js";
import Layout from "../components/Layout.jsx";
import AdminVenueTabs from "../components/AdminVenueTabs.jsx";
import { Button, Card, Modal, Spinner } from "../components/ui/index.js";

const MAX_APPROVAL_TIERS = 6;

const emptyStep = (tier) => ({ tier, role: "APPROVER", escalationWindowHours: "24", assignedApproverId: "" });
const EMPTY_CHAIN_FORM = { venueType: "", steps: [emptyStep(1)] };

export default function AdminApprovalChainsPage() {
  const [chains, setChains] = useState([]);
  const [approvers, setApprovers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [chainEditing, setChainEditing] = useState(null); // chain object, or "new"
  const [chainForm, setChainForm] = useState(EMPTY_CHAIN_FORM);
  const [chainFormError, setChainFormError] = useState("");
  const [chainSubmitting, setChainSubmitting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError("");
      const [chainsData, usersData] = await Promise.all([
        fetchApprovalChains().catch(() => []),
        fetchUsers().catch(() => []),
      ]);
      setChains(Array.isArray(chainsData) ? chainsData : []);
      const usersList = Array.isArray(usersData) ? usersData : [];
      setApprovers(usersList.filter((u) => u.role === "APPROVER"));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreateChain = () => {
    setChainFormError("");
    setChainForm(EMPTY_CHAIN_FORM);
    setChainEditing("new");
  };

  const openEditChain = (chain) => {
    setChainFormError("");
    setChainForm({
      venueType: chain.venueType || "",
      steps: Array.isArray(chain.steps)
        ? chain.steps.map((s) => ({
            tier: s.tier,
            role: "APPROVER",
            escalationWindowHours: String(s.escalationWindowHours ?? ""),
            assignedApproverId: s.assignedApproverId || "",
          }))
        : [],
    });
    setChainEditing(chain);
  };

  const closeChainModal = () => {
    setChainEditing(null);
    setChainFormError("");
  };

  const addTier = () => {
    setChainForm((prev) => {
      if (prev.steps.length >= MAX_APPROVAL_TIERS) return prev;
      return { ...prev, steps: [...prev.steps, emptyStep(prev.steps.length + 1)] };
    });
  };

  const removeTier = (index) => {
    setChainForm((prev) => {
      const steps = prev.steps
        .filter((_, i) => i !== index)
        .map((s, i) => {
          const newTier = i + 1;
          // Renumbering can shift a step onto a different tier — an
          // approver assigned to the old tier number may no longer be
          // valid, so clear the assignment rather than silently mismatch it.
          return newTier === s.tier ? s : { ...s, tier: newTier, assignedApproverId: "" };
        });
      return { ...prev, steps };
    });
  };

  const updateTierHours = (index, value) => {
    setChainForm((prev) => ({
      ...prev,
      steps: prev.steps.map((s, i) => (i === index ? { ...s, escalationWindowHours: value } : s)),
    }));
  };

  const updateTierApprover = (index, value) => {
    setChainForm((prev) => ({
      ...prev,
      steps: prev.steps.map((s, i) => (i === index ? { ...s, assignedApproverId: value } : s)),
    }));
  };

  const handleChainSubmit = async (e) => {
    e.preventDefault();
    setChainFormError("");

    if (chainEditing === "new" && !chainForm.venueType.trim()) {
      setChainFormError("Venue type is required.");
      return;
    }
    if (chainForm.steps.length > MAX_APPROVAL_TIERS) {
      setChainFormError(`A chain cannot have more than ${MAX_APPROVAL_TIERS} approvers.`);
      return;
    }
    if (chainForm.steps.some((s) => !s.escalationWindowHours || Number(s.escalationWindowHours) <= 0)) {
      setChainFormError("Every tier needs a positive escalation window (hours).");
      return;
    }

    const steps = chainForm.steps.map((s) => ({
      tier: s.tier,
      role: "APPROVER",
      escalationWindowHours: Number(s.escalationWindowHours),
      assignedApproverId: s.assignedApproverId || null,
    }));

    setChainSubmitting(true);
    try {
      if (chainEditing === "new") {
        await createApprovalChain({ venueType: chainForm.venueType.trim(), steps });
      } else {
        await updateApprovalChain(chainEditing.id, { steps });
      }
      closeChainModal();
      load();
    } catch (err) {
      setChainFormError(err.message);
    } finally {
      setChainSubmitting(false);
    }
  };

  return (
    <Layout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-white">Approval Chains</h1>
          <p className="text-blue-200/60 mt-1">
            Configure the ordered approver tiers venues route through.
          </p>
        </div>

        <AdminVenueTabs />

        <div className="flex items-center justify-between -mt-2">
          <p className="text-blue-200/60 text-sm">
            Max {MAX_APPROVAL_TIERS} tiers, or 0 tiers for no approval required.
          </p>
          <Button onClick={openCreateChain}>+ Add Chain</Button>
        </div>

        {error && (
          <div className="p-4 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200">
            {error}
          </div>
        )}

        {loading ? (
          <Spinner label="Loading approval chains…" />
        ) : (
          <Card hover={false} className="p-0 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/10 bg-white/5">
                  <th className="text-left p-4 text-blue-200/60 font-medium">Venue Type</th>
                  <th className="text-left p-4 text-blue-200/60 font-medium">Version</th>
                  <th className="text-left p-4 text-blue-200/60 font-medium">Tiers</th>
                  <th className="text-right p-4 text-blue-200/60 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {chains.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-6 text-center text-blue-200/50 text-sm italic">
                      No approval chains configured yet.
                    </td>
                  </tr>
                ) : (
                  chains.map((c) => (
                    <tr key={c.id} className="border-b border-white/5 hover:bg-white/5 transition">
                      <td className="p-4 text-white font-medium">{c.venueType}</td>
                      <td className="p-4 text-blue-200/60 font-mono">v{c.version}</td>
                      <td className="p-4 text-blue-200/60">
                        {(c.steps || []).length === 0 ? (
                          <span className="text-emerald-300/80 italic">No approval required (auto-approve)</span>
                        ) : (
                          c.steps
                            .slice()
                            .sort((a, b) => a.tier - b.tier)
                            .map((s) => {
                              const assigned = s.assignedApproverId
                                ? approvers.find((a) => a.id === s.assignedApproverId)
                                : null;
                              const who = s.assignedApproverId
                                ? assigned?.name || "unknown user"
                                : "any";
                              return `T${s.tier} (${s.escalationWindowHours}h, ${who})`;
                            })
                            .join(", ")
                        )}
                      </td>
                      <td className="p-4 text-right">
                        <Button variant="outline" size="sm" onClick={() => openEditChain(c)}>
                          Edit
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
          isOpen={!!chainEditing}
          onClose={closeChainModal}
          title={chainEditing === "new" ? "Add Approval Chain" : `Edit Chain: ${chainEditing?.venueType}`}
        >
          <form onSubmit={handleChainSubmit} className="space-y-4">
            {chainFormError && (
              <div className="p-3 bg-red-500/20 border border-red-500/40 rounded-lg text-red-200 text-sm">
                {chainFormError}
              </div>
            )}

            <div>
              <label htmlFor="chain-venue-type" className="block text-sm text-blue-100 mb-1">
                Venue Type <span className="text-red-400">*</span>
              </label>
              <input
                id="chain-venue-type"
                type="text"
                value={chainForm.venueType}
                onChange={(e) => setChainForm({ ...chainForm, venueType: e.target.value })}
                placeholder="e.g. auditorium"
                required
                disabled={chainEditing !== "new"}
                className="w-full px-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50 disabled:opacity-50"
              />
              {chainEditing !== "new" && (
                <p className="text-xs text-blue-300/50 mt-1">Venue type can&apos;t be changed after creation.</p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm text-blue-100">
                  Approval Tiers ({chainForm.steps.length}/{MAX_APPROVAL_TIERS}){" "}
                  <span className="text-red-400">*</span>
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addTier}
                  disabled={chainForm.steps.length >= MAX_APPROVAL_TIERS}
                >
                  + Add Tier
                </Button>
              </div>

              <div className="space-y-2">
                {chainForm.steps.length === 0 ? (
                  <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-200 text-sm">
                    No approval tiers — bookings for this venue type will be{" "}
                    <strong>auto-approved instantly</strong>, no sign-off required.
                  </div>
                ) : (
                  chainForm.steps.map((step, i) => {
                    const tierApprovers = approvers.filter((a) => a.approverTier === step.tier);
                    return (
                      <div
                        key={i}
                        className="flex flex-col gap-2 bg-white/5 border border-white/10 rounded-lg p-2.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono text-blue-300/70 w-16 shrink-0">Tier {step.tier}</span>
                          <span className="text-xs text-blue-200/60 shrink-0">Approver ·</span>
                          <input
                            type="number"
                            min="1"
                            value={step.escalationWindowHours}
                            onChange={(e) => updateTierHours(i, e.target.value)}
                            placeholder="Escalation window (hrs)"
                            required
                            className="flex-1 px-2 py-1.5 bg-white/10 border border-white/20 rounded-lg text-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                          />
                          <span className="text-xs text-blue-200/40 shrink-0">hrs</span>
                          <button
                            type="button"
                            onClick={() => removeTier(i)}
                            className="text-red-300/70 hover:text-red-300 px-1"
                            aria-label={`Remove tier ${step.tier}`}
                          >
                            ✕
                          </button>
                        </div>
                        <div className="flex items-center gap-2 pl-[4.5rem]">
                          <select
                            value={step.assignedApproverId}
                            onChange={(e) => updateTierApprover(i, e.target.value)}
                            className="flex-1 px-2 py-1.5 bg-slate-800 border border-white/20 rounded-lg text-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                          >
                            <option value="">Any approver at Tier {step.tier}</option>
                            {tierApprovers.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name} ({a.email})
                              </option>
                            ))}
                          </select>
                        </div>
                        {tierApprovers.length === 0 && (
                          <p className="text-[11px] text-amber-300/70 pl-[4.5rem]">
                            No users are set as Tier {step.tier} approvers yet — assign one from User
                            Management first, or leave this on &ldquo;Any approver&rdquo;.
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              <p className="text-xs text-blue-300/50 mt-1">
                Every tier is an APPROVER step; set how many hours before it escalates. Optionally pin a
                tier to one specific approver so only they see it — otherwise any approver at that tier
                can act on it. Remove every tier to make this venue type require no approval at all.
              </p>
            </div>

            <div className="flex gap-3 pt-2">
              <Button variant="secondary" onClick={closeChainModal} className="flex-1" type="button">
                Cancel
              </Button>
              <Button type="submit" loading={chainSubmitting} className="flex-1">
                {chainEditing === "new" ? "Create Chain" : "Save Changes"}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </Layout>
  );
}
