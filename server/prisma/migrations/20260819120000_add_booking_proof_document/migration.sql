-- specs/US-C6-booking-proof-document.md
-- Adds an optional single proof-document pointer to bookings. All columns
-- are nullable so this is backward-compatible with every existing row and
-- every existing query -- no backfill, no default value needed.
-- File bytes themselves live in Vercel Blob; these columns are metadata
-- only, written by the server after re-verifying the blob with head().

-- AlterTable
ALTER TABLE "bookings"
  ADD COLUMN "proofDocumentUrl" TEXT,
  ADD COLUMN "proofDocumentFileName" TEXT,
  ADD COLUMN "proofDocumentSizeBytes" INTEGER,
  ADD COLUMN "proofDocumentMimeType" TEXT,
  ADD COLUMN "proofDocumentUploadedAt" TIMESTAMPTZ;
