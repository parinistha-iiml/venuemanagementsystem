// API request/response shapes — declarative only. These are the DTOs client
// and server both import so their idea of "what a booking looks like over
// the wire" cannot drift. Scoped to what the entities + roles already imply;
// do not add a shape here for a story that doesn't exist yet.

export const contracts = Object.freeze({
  CreateBookingRequest: {
    venueId: "string",
    purpose: "string",
    timeslot: "{ startAt: datetime, endAt: datetime }",
    proofDocument: "ProofDocumentDescriptor | undefined — attach at creation time; from a completed upload-token flow, never raw file bytes",
  },

  ModifyBookingRequest: {
    venueId: "string | undefined — present only if the venue is changing",
    purpose: "string | undefined",
    timeslot: "{ startAt: datetime, endAt: datetime } | undefined",
  },

  // Full booking detail — returned to the booker, the current approver, and
  // Admin. NEVER returned by the anonymous public endpoint.
  BookingDTO: {
    id: "string",
    venue: "{ id: string, name: string, location: string }",
    booker: "{ id: string, name: string }",
    purpose: "string",
    timeslot: "{ startAt: datetime, endAt: datetime }",
    status: "BookingStatus enum",
    currentStepIndex: "number",
    proofDocument: "{ url: string, fileName: string, sizeBytes: number, mimeType: string, uploadedAt: datetime } | null",
  },

  // US-C6 — the client sends this to describe a file it already uploaded
  // directly to Blob storage (never the file bytes themselves). The server
  // re-verifies it with head() before trusting any of it.
  ProofDocumentDescriptor: {
    url: "string",
    pathname: "string",
    sizeBytes: "number — max 50 * 1024 * 1024",
    contentType: "string — one of application/pdf, image/jpeg, image/png",
    fileName: "string — original filename",
  },

  ProofDocumentUploadTokenRequest: {
    fileName: "string",
    contentType: "string — one of application/pdf, image/jpeg, image/png",
    sizeBytes: "number — max 50 * 1024 * 1024",
  },

  ProofDocumentUploadTokenResponse: {
    clientToken: "string — short-lived, pass to @vercel/blob/client's upload()",
    pathname: "string — the exact pathname the token is scoped to",
  },

  // The ONLY shape the anonymous public availability endpoint may return.
  // No booker identity, no purpose, no approval detail — see AGENTS.md /
  // README.md public-board privacy guarantee.
  PublicAvailabilitySlotDTO: {
    venueId: "string",
    timeslot: "{ startAt: datetime, endAt: datetime }",
    busy: "boolean",
    kind: "'booking' | 'block' | undefined — only present when busy is true; distinguishes an active reservation from an admin/approver blackout so the UI can render them differently. Still no booker identity, purpose, or approval detail.",
  },

  ApprovalDecisionRequest: {
    decision: "ApprovalDecision enum ('APPROVE' | 'REJECT')",
    comment: "string | null — required when decision is 'REJECT'",
  },

  ApprovalChainConfigRequest: {
    venueType: "string",
    // requireDocumentProof (US-C6) is optional/additive, same pattern as
    // the pre-existing assignedApproverId — omit it and a step behaves
    // exactly as before.
    steps: "Array<{ tier: number, role: 'APPROVER', escalationWindowHours: number, assignedApproverId?: string | null, requireDocumentProof?: boolean }>",
  },

  // Block-off periods on a venue (class/cleaning/etc). Created by an ADMIN or
  // the last-tier APPROVER for that venue's approval chain (server-enforced
  // in authMiddleware.js's requireVenueBlockAccess — never trust a role claim
  // from the client, per AGENTS.md rule 4).
  VenueBlockRequest: {
    startAt: "datetime",
    endAt: "datetime",
    recurring: "boolean | undefined — defaults to false",
    reason: "string",
  },

  VenueBlockDTO: {
    id: "string",
    venueId: "string",
    startAt: "datetime",
    endAt: "datetime",
    recurring: "boolean",
    reason: "string",
    createdBy: "{ id: string, name: string }",
    createdAt: "datetime",
  },

  // Response of POST /admin/venues/:id/blocks — the created block, plus how
  // many currently-active bookings the block cascade-cancelled (US-A4
  // extension: a new block cancels any PENDING/APPROVED/MODIFIED booking
  // that falls in its window; applies only going forward, never
  // retroactively to pre-existing blocks).
  VenueBlockCreateResponse: {
    block: "VenueBlockDTO",
    cancelledBookingsCount: "number",
  },

  // Response of GET /admin/venues/:id/blocks/affected-count?windows=<JSON
  // array of {startAt, endAt}> — a pre-submit preview of
  // cancelledBookingsCount above, combined across every window (so a
  // recurring block's several occurrences show ONE total, not one count
  // per occurrence).
  AffectedBookingsCountDTO: {
    count: "number",
  },

  // Response of POST /chat/message — the AI booking-assistant prototype
  // (chatController.js). Read-only by design: the model can only search
  // venues (search_venues) or re-validate+propose a specific venue+window
  // (propose_booking) — it never creates a booking itself; see the comment
  // atop chatController.js. `proposal` is set ONLY by a successful
  // propose_booking call, which the model may only make once the booker
  // has explicitly confirmed venue, date, AND time in conversation — this
  // is the sole, structural signal the Home page's chat uses to show a
  // "Book" action (never inferred from search_venues results or reply
  // text). The booking itself still always goes through the normal
  // BookingModal/createBooking flow, never straight from chat.
  ChatMessageResponse: {
    reply: "string",
    venues: "VenueSearchResultDTO[] | null",
    proposal: "{ venue: { id, name, type, location, capacity }, timeslot: { startAt: datetime, endAt: datetime } } | null",
  },

  DelegationRequest: {
    delegateId: "string",
    startAt: "datetime",
    endAt: "datetime",
  },

  RoleElevationRequest: {
    userId: "string",
    role: "Role enum",
    approverTier: "number | null — required when role is 'APPROVER'",
  },

  // POST /bookings/:id/flag-issue — booker reports a venue problem (e.g.
  // "mic not working") for one of their own bookings. Notifies the venue's
  // CURRENT last-tier approver(s) (same rule as Block Venue access) — never
  // the historical approver on the booking's own approvalChainSnapshot,
  // which could be stale. Doesn't change the booking's own status.
  FlagBookingIssueRequest: {
    description: "string",
  },

  FlagBookingIssueResponse: {
    bookingId: "string",
    notifiedCount: "number",
  },
});