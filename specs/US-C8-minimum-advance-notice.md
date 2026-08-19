# SPEC: US-C8 — Minimum advance booking notice

> Schema change (one nullable column on `ApprovalChain`) — flag for
> Architect review per README.md "Changing the schema" before merge, same
> as US-C6. Touches `/shared` (jointly governed), `bookingController.js`
> and `venueController.js` (Team 1), and the approval-chain admin editor
> (Team 3).

## Intent
An Admin needs to set, per approval chain, a minimum number of hours
between when a booking is submitted and when the event starts — so there's
realistically enough time for the chain's approver(s) to act before the
event happens. A Booker attempting to book too close to the event should
see a clear warning in the booking modal and be prevented from submitting,
rather than finding out later that nobody had time to approve it.

## Inputs / Outputs
Input: `ApprovalChainConfigRequest.minAdvanceNoticeHours` (chain-level,
sibling of `steps`, not inside it) — number of hours, or `null`/omitted for
no minimum.
Output: `approval_chains.minAdvanceNoticeHours` column; surfaced on
`GET /api/venues` and `GET /api/venues/:id` as `venue.minAdvanceNoticeHours`
(joined from the venue's chain); enforced as a hard `400` in
`POST /api/bookings`.

## Rules
- Chain-level, not per-step — this is about total time available across
  the whole approval process, not any individual tier's escalation window.
- `null`/omitted means no minimum (existing behavior for every chain
  created before this feature, unchanged).
- When set, `POST /api/bookings` computes `(timeslot.startAt - now)` in
  hours and rejects with `400` if it's less than `minAdvanceNoticeHours`.
  This is the actual enforcement — authoritative regardless of what the
  client does.
- ADMIN is exempt from this check (matches the existing pattern of ADMIN
  bypassing other booking-time restrictions elsewhere in
  `bookingController.js`).
- The booking modal shows the same check client-side as a warning and
  disables submission — this is UX, not the guarantee. It reads
  `venue.minAdvanceNoticeHours`, already present on the venue object the
  modal already has (no extra fetch needed).
- Validation at chain save time: must be a non-negative number, or
  null/omitted. No upper bound enforced — an Admin setting an
  unreasonably large number is a config choice, not an error to catch here.

## Edge cases that must be handled
- A booking already `PENDING` when the Admin changes (or newly sets) a
  chain's `minAdvanceNoticeHours` is unaffected — the check only runs at
  `POST /api/bookings` (creation time), never retroactively against
  existing bookings. Same "snapshot, don't retrofit" principle as every
  other approval-chain change in this codebase.
- Booker is exactly at the boundary (e.g. notice is 24h and the event is
  in exactly 24h and 0 minutes) — treated as sufficient (`<` not `<=`
  triggers the rejection).
- Venue has no approval chain at all, or the chain has zero steps
  (auto-approve) — `minAdvanceNoticeHours` can still be set and enforced
  independently of whether there are any approval tiers; "give time to
  approve" and "has approval steps" are orthogonal, someone might still
  want notice for auto-approved bookings (e.g. facilities/setup time).
- Client-side clock skew — the modal's warning uses the browser's clock,
  which could be slightly off from the server's. Never a security issue
  (server is authoritative), only ever a minor UX mismatch at the exact
  boundary; not worth solving for.

## Out of scope
Per-venue overrides independent of the chain (this is chain-level only, and
a venue's minimum notice is whatever its assigned chain says). A maximum
advance-notice window (how far in the future someone can book) — not asked
for, different feature. Retroactively re-validating already-PENDING
bookings against a newly-changed minimum.

## Done when
Chain creation/update rejects a negative `minAdvanceNoticeHours` and
accepts `null`/a non-negative number; `POST /api/bookings` rejects (400) a
booking whose start time is inside the venue's chain's notice window for a
non-ADMIN booker, and allows it for an ADMIN or once outside the window;
the booking modal shows the warning and disables submit under the same
condition the server enforces.
