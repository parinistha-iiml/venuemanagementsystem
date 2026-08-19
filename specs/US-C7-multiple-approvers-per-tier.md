# SPEC: US-C7 — Multiple approvers per tier

> No schema/migration involved — `approval_chains.steps` is already `Json`,
> so this is purely a `shared/contracts.js` + controller + admin-UI change,
> same class as the pre-existing `assignedApproverId` and
> `requireDocumentProof` additions. Doesn't need the Architect-review gate
> that US-C6's schema change did, but still flag it in the shared channel
> since it touches `/shared` (jointly governed) and both Team 1
> (`bookingController.js`) and Team 3 (`approvalController.js`,
> `adminController.js`, the admin chain editor).

## Intent
An Admin configuring a venue's approval chain needs to name more than one
specific person as a tier's approver — e.g. either the Estate Manager or
their deputy can clear Tier 1 — instead of being limited to at most one
named approver (or falling back to "anyone with that tier"). Any one of the
named approvers should be able to act; this is NOT co-approval/consensus —
whoever responds first decides the step.

## Inputs / Outputs
Input: `ApprovalChainConfigRequest.steps[].assignedApproverIds` — an array
of user ids, replacing the old singular `assignedApproverId` going forward.
Output: `approval_chains.steps` JSON stores the array; a booking's
`approvalChainSnapshot` copies whichever shape was live at creation time;
`pendingApprovals` and `approveBooking` authorize against it.

## Rules
- `assignedApproverIds` is optional/additive, default `[]` — a step with an
  empty (or omitted) array behaves exactly as before: any user whose
  `approverTier` matches the step's `tier` may act on it.
- When non-empty, ONLY the listed user ids (or an ADMIN) may see the
  booking in `pendingApprovals` or submit a decision for that step.
- Whichever named approver acts first decides the step — this is
  first-response-wins, not unanimous/quorum approval. The other named
  approvers simply no longer see it once decided (existing duplicate-decision
  check in `approveBooking` already covers this — no new locking needed).
- Every id in `assignedApproverIds` must, at save time, refer to a real user
  with `role: APPROVER` whose own `approverTier` equals that step's `tier`.
  Reject the whole chain edit (400) if any id fails this — same enforcement
  `validateStepApprovers` already did for the singular field, extended to
  check every array member.
- When a step advances (approve at a non-final tier) or a booking is first
  created against a chain whose first step has `assignedApproverIds`,
  **every** named approver gets an `APPROVAL_REQUESTED` notification, not
  just one arbitrary pick.

## Edge cases that must be handled
- **Backward compatibility with already-PENDING bookings.** A booking's
  `approvalChainSnapshot` is copied once at creation and never rewritten.
  A booking created before this change ships may still carry the legacy
  singular `assignedApproverId` string in its snapshot indefinitely — it
  must keep authorizing correctly forever, not just until the admin next
  edits that venue type's chain. Handled via a `stepApproverIds(step)`
  normalizer in `approvalController.js` that accepts either shape.
- Renumbering tiers (removing a tier shifts the ones after it) clears
  `assignedApproverIds` on any step whose tier number changed — an
  approver assigned under the old tier number may not be valid at the new
  one.
- No approvers checked and nobody has that `approverTier` seeded — the
  booking/step still gets created/advanced; there's simply nobody to
  notify until an approver is assigned. Same behavior as the pre-existing
  tier-wide fallback, unchanged by this story.
- An id in `assignedApproverIds` that doesn't exist, isn't an `APPROVER`,
  or is the wrong tier — reject the chain save (400) rather than silently
  dropping it or accepting a step nobody can ever act on.

## Out of scope
Unanimous/quorum approval at a single tier (all named approvers must agree)
— this story is strictly "any one of them." Reassigning or migrating
already-PENDING bookings' snapshots to the new array shape — they keep
their legacy shape for their lifetime, per the backward-compatibility rule
above. Cross-tier approver assignment (a step's approvers are always scoped
to that step's own tier).

## Done when
`server/tests/multi-approver.test.js` passes, covering: chain-save
validation (rejects a wrong-tier id, accepts multiple valid ids), both
named approvers can see and decide a step while an unnamed tier-mate
cannot, the legacy singular-field snapshot shape still authorizes correctly,
and the empty-array tier-wide fallback still works.
