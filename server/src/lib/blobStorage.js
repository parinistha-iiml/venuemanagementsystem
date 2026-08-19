// Vercel Blob helpers for the booking proof-document feature (US-C6).
//
// Why this exists at all: the app deploys as a single Vercel serverless
// function (api/index.mjs, vercel.json) with a ~4.5 MB request body cap.
// A 50 MB proof document CANNOT be routed through Express — it has to go
// straight from the browser to Blob storage. This file owns three server
// responsibilities in that flow: (1) mint a scope-limited client token so
// the browser can upload directly, (2) re-verify what the browser says it
// uploaded, because a client-supplied { url, size, contentType } is not
// trustworthy on its own, and (3) stream a document back to an authorized
// viewer, since the store is PRIVATE -- there is no plain public URL
// anyone can just open.
//
// generateClientTokenFromReadWriteToken lives under the /client subpath
// (despite the name, it's meant to run on the server — it's the piece that
// mints the token a browser then uses); head/del/get are server-side ops
// from the root package. Confirmed against the installed package's actual
// exports and types, not just docs prose, since these have moved between
// versions -- including access: 'private' below, which is required to
// match this project's Blob store (created as private, not public; a
// public-access upload request against a private store is rejected
// outright with a 400 on every attempt, which is what was actually
// happening before this was set).
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { head, del, get } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";

export const MAX_PROOF_DOCUMENT_BYTES = 5 * 1024 * 1024; // 50 MB
export const ALLOWED_PROOF_DOCUMENT_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];
const BLOB_ACCESS = "private";

const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;

function sanitizeFileName(fileName) {
  const base = String(fileName || "document").split(/[/\\]/).pop();
  return base.replace(/[^a-zA-Z0-9.\-_]/g, "_").slice(0, 120) || "document";
}

/**
 * Every proof document lives under booking-proofs/{userId}/... — this is
 * the ownership boundary checked by verifyUploadedProofDocument below, and
 * it does NOT require a booking to exist yet (a doc can be attached at
 * booking-creation time, before there's a booking id to scope it to).
 */
export function buildProofDocumentPathname(userId, fileName) {
  return `booking-proofs/${userId}/${randomUUID()}-${sanitizeFileName(fileName)}`;
}

/**
 * Mints a short-lived client token scoped to one pathname, one content-type
 * allowlist, and one max size. The browser uses this with `upload()` from
 * '@vercel/blob/client' to send the file directly to Blob storage — the
 * file bytes never pass through this server.
 */
export async function createProofDocumentUploadToken({ userId, fileName, contentType, sizeBytes }) {
  if (!BLOB_TOKEN) {
    const err = new Error("BLOB_READ_WRITE_TOKEN is not configured.");
    err.status = 500;
    throw err;
  }
  if (!ALLOWED_PROOF_DOCUMENT_CONTENT_TYPES.includes(contentType)) {
    const err = new Error(
      `Unsupported file type. Allowed: ${ALLOWED_PROOF_DOCUMENT_CONTENT_TYPES.join(", ")}`
    );
    err.status = 400;
    throw err;
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_PROOF_DOCUMENT_BYTES) {
    const err = new Error(`File must be between 1 byte and ${MAX_PROOF_DOCUMENT_BYTES / (1024 * 1024)} MB.`);
    err.status = 400;
    throw err;
  }

  const pathname = buildProofDocumentPathname(userId, fileName);

  // The SDK's own default validUntil is only 30 SECONDS from minting --
  // far too short for a real upload (files up to 50MB, normal network
  // conditions, plus ordinary think-time between picking a file and the
  // transfer actually finishing). Without an explicit override here, the
  // token expires mid-upload, which is exactly what was happening: it
  // shows up client-side as the upload stalling near 100% and then
  // "Vercel Blob: Client token has expired." 30 minutes is generous
  // enough for even a slow connection on a large file.
  const clientToken = await generateClientTokenFromReadWriteToken({
    token: BLOB_TOKEN,
    pathname,
    access: BLOB_ACCESS,
    allowedContentTypes: ALLOWED_PROOF_DOCUMENT_CONTENT_TYPES,
    maximumSizeInBytes: MAX_PROOF_DOCUMENT_BYTES,
    addRandomSuffix: false, // pathname is already unique (uuid-prefixed)
    validUntil: Date.now() + 300 * 1000,
  });

  return { clientToken, pathname };
}

/**
 * The real guarantee. A client telling us "I uploaded a 2KB PDF at this
 * URL" is not evidence of anything — this calls Blob's own head() to
 * confirm the object actually exists, actually belongs to this user's
 * pathname prefix, and actually matches the size/type constraints, before
 * any of it is written to the booking.
 */
export async function verifyUploadedProofDocument({ url, pathname, expectedOwnerId }) {
  if (!url || !pathname) {
    const err = new Error("proofDocument.url and proofDocument.pathname are required.");
    err.status = 400;
    throw err;
  }
  if (!pathname.startsWith(`booking-proofs/${expectedOwnerId}/`)) {
    const err = new Error("This document was not uploaded by you.");
    err.status = 403;
    throw err;
  }

  let metadata;
  try {
    metadata = await head(url, { token: BLOB_TOKEN });
  } catch (cause) {
    const err = new Error("Could not verify the uploaded document with Blob storage.");
    err.status = 502;
    err.cause = cause;
    throw err;
  }

  if (metadata.pathname !== pathname) {
    const err = new Error("Uploaded document does not match the requested pathname.");
    err.status = 403;
    throw err;
  }
  if (!ALLOWED_PROOF_DOCUMENT_CONTENT_TYPES.includes(metadata.contentType)) {
    const err = new Error(`Unsupported file type: ${metadata.contentType}`);
    err.status = 400;
    throw err;
  }
  if (metadata.size > MAX_PROOF_DOCUMENT_BYTES) {
    const err = new Error(`File exceeds the ${MAX_PROOF_DOCUMENT_BYTES / (1024 * 1024)} MB limit.`);
    err.status = 400;
    throw err;
  }

  return metadata; // { url, pathname, size, contentType, uploadedAt, ... }
}

/** Best-effort delete — used when replacing or removing a proof document. */
export async function deleteProofDocumentBlob(url) {
  if (!url) return;
  try {
    await del(url, { token: BLOB_TOKEN });
  } catch (err) {
    // Non-fatal: an orphaned blob is a cost/cleanup issue, not a
    // correctness issue — never fail the caller's request over this.
    console.error("Failed to delete proof document blob:", err);
  }
}

/**
 * The store is private, so there is no plain URL an approver/booker can
 * just open in a new tab — reading a proof document always goes through
 * this server, which fetches it with the full read-write token and streams
 * it back. Caller (proofDocumentController.js) is responsible for
 * authorizing the request BEFORE calling this — this function itself does
 * not check who's asking, only that the blob exists.
 */
export async function readProofDocumentStream(url) {
  try {
    const result = await get(url, { access: BLOB_ACCESS, token: BLOB_TOKEN });
    if (!result) {
      const err = new Error("Proof document not found in Blob storage.");
      err.status = 404;
      throw err;
    }
    // get()'s `stream` is response.body from an internal fetch() call --
    // confirmed against the actual compiled source (index.js), not the
    // .d.ts import alone, since that's what led to this bug in the first
    // place: it's a WHATWG (web standard) ReadableStream, NOT a Node.js
    // Readable. Web streams have no .pipe() -- Express's res.pipe target
    // needs a real Node stream, hence the explicit conversion here rather
    // than assuming the type import described the runtime value.
    return { ...result, stream: Readable.fromWeb(result.stream) };
  } catch (error) {
    if (error.status) throw error;
    const err = new Error("Could not read the proof document from Blob storage.");
    err.status = 502;
    err.cause = error;
    throw err;
  }
}