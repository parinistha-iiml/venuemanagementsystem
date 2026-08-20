// US-C6 — proof document upload widget. Handles the whole client-upload
// flow: get a scoped token from our server, upload the file DIRECTLY to
// Vercel Blob (never through our Express server — see
// specs/US-C6-booking-proof-document.md for why: a 50 MB file blows past
// Vercel's ~4.5 MB serverless request-body cap), then hand the resulting
// blob descriptor back to the caller to attach however it needs to
// (immediately via attachProofDocument, or held for createBooking).
import { useRef, useState } from "react";
import { put } from "@vercel/blob/client";
import { createProofDocumentUploadToken } from "../lib/apiClient.js";
import { Button } from "./ui/index.js";

const MAX_BYTES = 5 * 1024 * 1024; // 50 MB — must match server/src/lib/blobStorage.js
const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png"];
const ALLOWED_EXTENSIONS = ".pdf,.jpg,.jpeg,.png";

function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return "";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

/**
 * Props:
 * - value: { url, fileName, sizeBytes, mimeType, uploadedAt } | null — the
 *   currently-attached document, if any (controlled).
 * - onUploaded(descriptor): called with { url, pathname, sizeBytes,
 *   contentType, fileName } once a file finishes uploading to Blob. The
 *   caller decides what to do with it — attach immediately, or stash it
 *   for a booking that doesn't exist yet.
 * - onRemove(): called when the person clears the current document. Only
 *   shown when `value` is set.
 * - required: shows a small "required" hint, doesn't block anything
 *   client-side (the server is the real gate on this).
 */
export default function ProofDocumentUpload({ value, onUploaded, onRemove, required = false }) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!file) return;

    setError("");

    if (!ALLOWED_TYPES.includes(file.type)) {
      setError("Only PDF, JPEG, or PNG files are accepted.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError(`File is ${formatBytes(file.size)} — the limit is 50 MB.`);
      return;
    }

    setUploading(true);
    setProgress(0);
    try {
      const { clientToken, pathname } = await createProofDocumentUploadToken({
        fileName: file.name,
        contentType: file.type,
        sizeBytes: file.size,
      });

      // put() (not upload()) -- upload() ALWAYS requires handleUploadUrl and
      // fetches its own token internally; it has no path for a pre-minted
      // token. put() is the lower-level function that takes exactly the
      // client token we already minted via createProofDocumentUploadToken
      // above, matching our server design (proofDocumentController.js
      // mints the token directly, no handleUpload/webhook route involved).
      // access: "private" matches this project's actual Blob store
      // (created as private) -- the token itself is also minted with
      // access: "private" server-side; these must agree or the upload is
      // rejected outright.
      const blob = await put(pathname, file, {
        access: "private",
        token: clientToken,
        contentType: file.type,
        onUploadProgress: ({ percentage }) => setProgress(percentage),
      });

      onUploaded({
        url: blob.url,
        pathname: blob.pathname,
        sizeBytes: file.size,
        contentType: file.type,
        fileName: file.name,
      });
    } catch (err) {
      setError(err.message || "Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  };

  if (value) {
    return (
      <div className="flex items-center justify-between gap-3 p-3 bg-neon-muted border border-neon-border rounded-lg">
        <div className="min-w-0">
          {/* No link here on purpose: the store is private, so this URL
              isn't directly fetchable by the browser, and this widget runs
              before a booking exists (no bookingId yet) to route through
              the authenticated download endpoint. Once attached to a real
              booking, it's viewable via ApprovalsPage's download link. */}
          <p className="text-sm text-neon-muted-foreground truncate">📄 {value.fileName}</p>
          <p className="text-xs text-neon-muted-foreground mt-0.5">{formatBytes(value.sizeBytes)}</p>
        </div>
        {onRemove && (
          <Button type="button" variant="secondary" size="sm" onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
    );
  }

  return (
    <div>
      <label htmlFor="proof-document-input" className="block text-sm text-neon-muted-foreground mb-1">
        Proof document {required && <span className="text-red-400">*</span>}
        <span className="text-neon-muted-foreground font-normal"> — PDF, JPEG, or PNG, up to 50 MB</span>
      </label>
      <input
        id="proof-document-input"
        ref={inputRef}
        type="file"
        accept={ALLOWED_EXTENSIONS}
        onChange={handleFileChange}
        disabled={uploading}
        className="w-full text-sm text-neon-muted-foreground file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-neon-muted file:text-neon-ink file:text-sm hover:file:bg-neon-secondary file:cursor-pointer disabled:opacity-50"
      />
      {uploading && (
        <p className="text-xs text-neon-muted-foreground mt-1">Uploading… {progress}%</p>
      )}
      {error && <p className="text-xs text-red-300 mt-1">{error}</p>}
    </div>
  );
}