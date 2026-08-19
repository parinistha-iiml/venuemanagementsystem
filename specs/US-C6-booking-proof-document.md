# SPEC: US-C6 — Booking proof document upload

> Cross-team: touches `prisma/schema.prisma` (Team 1), `bookingController.js`
> (Team 1), `approvalController.js` + approval-chain admin (Team 3), and
> `/shared` (jointly governed). Needs Architect review before merge per
> README.md "Changing the schema" — flag in the shared channel before
> opening the PR.

## Intent
A Booker needs to attach one supporting document (e.g. an Event Approval
Document) to a booking request, up to 50 MB, so venue types whose approval
depends on paperwork (see `specs/approval-chains.md` — Estate-managed venues
require an EAD) can enforce that at the approval-chain-step level instead of
by convention. An Approver needs to review that document before deciding.

## Architectural constraint that shapes this spec
The app runs as a single Vercel serverless function (`api/index.mjs`,
`vercel.json`). **Vercel Functions cap request bodies at ~4.5 MB** — routing
a 50 MB file through Express (e.g. `multer` + `POST /bookings`) will 413
long before the file is anywhere near the limit we're asked to support.
The file must go **directly from the browser to object storage**; the API
only ever handles small JSON (a signed upload token in, a blob URL/metadata
back). This spec targets **Vercel Blob** (`@vercel/blob`), since the app is
already a Vercel deployment and Blob's client-upload pattern is built for
exactly this — no new infra account beyond connecting a Blob store to the
project and setting `BLOB_READ_WRITE_TOKEN`.

## Inputs / Outputs
Input: `CreateBookingRequest.proofDocument` (optional, at booking creation)
or `POST/PUT .../proof-document` (attach/replace on an existing booking) —
both take the `{ url, pathname, sizeBytes, contentType, fileName }` blob
descriptor returned by a completed client upload, never raw file bytes.
Output: `bookings.proofDocument*` columns populated; `BookingDTO.proofDocument`
returned to the booker, the current approver, and Admin; one `audit_log` row.

## Rules
- Upload is two steps, matching Vercel Blob's client-upload pattern:
  1. `POST /api/bookings/proof-document/upload-token` — booker (or Admin)
     gets a short-lived, scope-limited client token (max 50 MB, allowed
     content types, pathname `booking-proofs/{userId}/{uuid}-{filename}`).
  2. Browser uploads directly to Blob using that token
     (`upload()` from `@vercel/blob/client`) — the Express app never
     receives the file body.
  Then the client sends the resulting blob descriptor to the API, which
  re-verifies it with `head(url)` (real size/content-type/existence, not
  trusted from the client) before writing it to the booking.
- One proof document per booking. Re-attaching replaces the previous one
  (old blob is deleted).
- Only the booking's own booker, or an Admin, may attach/replace/remove a
  document. An Approver may only read it.
- `approval_chains.steps[].requireDocumentProof` — optional boolean,
  default `false`, additive to the contract exactly like the existing
  `assignedApproverId` field (see `adminController.js`'s
  `validateApprovalSteps`). When `true` for the CURRENT step, `APPROVE`
  is refused with `400` until the booking has a proof document attached.
  `REJECT` is never blocked by this — an approver can always reject.
- Max size 50 MB, enforced in three places: client-side (fail fast),
  the Blob client-token (`maximumSizeInBytes`), and server-side re-check
  via `head()` (the real guarantee — the first two are UX only).
- Allowed content types: `application/pdf`, `image/jpeg`, `image/png`.

## Edge cases that must be handled
- Client uploads a file, then abandons the booking form → an orphaned blob
  under `booking-proofs/{userId}/...` with no booking row pointing at it.
  Accepted for this iteration (documents are small relative to the 50 MB
  cap and Blob storage is cheap); a future cleanup job is out of scope.
- Someone tries to attach a blob URL/pathname that doesn't belong to them
  (pathname doesn't start with `booking-proofs/{their own id}/`) →
  `head()` re-check catches the mismatch, `403`.
- A step's `requireDocumentProof` is turned on for a venue type AFTER a
  booking is already `PENDING` under the old chain → the booking's
  `approvalChainSnapshot` (taken at creation, per US-C1/US-C2) governs, so
  it does NOT retroactively require a document. Only bookings created
  after the chain edit are affected.
- Booking is REJECTED/COMPLETED/CANCELLED → attach/replace/remove all
  refused, `400`.
- `head()` call fails (blob deleted out-of-band, network error) →
  `502`, booking is left unchanged rather than written with unverifiable data.

## Out of scope
Multi-document upload (one doc per booking only, this iteration). Virus
scanning / content inspection of the uploaded file. A cleanup job for
orphaned pre-booking uploads. Private/authenticated blob access — this
iteration uses Blob's public-with-unguessable-URL mode, same trust model
the rest of the app already uses for magic-link-style access; a private
store is a follow-up if IIML requires stricter access control.

## Done when
`server/tests/proof-document.test.js` passes, covering: upload-token scoping,
`head()` re-verification rejecting a forged descriptor, `APPROVE` refused
when `requireDocumentProof` is true and no document is attached, `APPROVE`
succeeding once one is, `REJECT` never blocked by this, and non-owner/non-admin
attach attempts refused — plus Architect sign-off on the schema migration
below.

---

## Proposed schema change (for Architect review — not applied ad hoc)

```prisma
model Booking {
  // ...existing fields unchanged...
  proofDocumentUrl        String?
  proofDocumentFileName   String?
  proofDocumentSizeBytes  Int?
  proofDocumentMimeType   String?
  proofDocumentUploadedAt DateTime? @db.Timestamptz
}
```

All five columns are nullable — no backfill needed, no change to any
existing query or the state machine. `approval_chains.steps[].requireDocumentProof`
needs **no migration**: `steps` is already `Json`, and the codebase already
has precedent (`assignedApproverId`) for additive fields inside it that
`shared/entities.js`/`contracts.js` document but Prisma never sees.

Migration + `/shared` update are included in this branch, gated on Architect
approval per README.md's process — see `prisma/migrations/<ts>_add_booking_proof_document/`.
