// US-C6 — proof document upload/attach/remove for bookings. Cross-team:
// booking ownership/state rules here mirror bookingController.js (Team 1);
// the requireDocumentProof gate it enables lives in approvalController.js
// (Team 3). See specs/US-C6-booking-proof-document.md.
import prisma from "../lib/prisma.js";
import { Role, BookingStatus } from "../../../shared/index.js";
import { formatBookingDTO } from "../lib/bookingHelpers.js";
import {
  createProofDocumentUploadToken,
  verifyUploadedProofDocument,
  deleteProofDocumentBlob,
  readProofDocumentStream,
} from "../lib/blobStorage.js";

const TERMINAL_STATUSES = [
  BookingStatus.REJECTED,
  BookingStatus.COMPLETED,
  BookingStatus.CANCELLED,
];

/**
 * POST /api/bookings/proof-document/upload-token
 * Body: ProofDocumentUploadTokenRequest { fileName, contentType, sizeBytes }
 * Not booking-scoped on purpose — this also covers attaching a document
 * to a booking that doesn't exist yet (CreateBookingRequest.proofDocument).
 */
export async function createUploadToken(req, res, next) {
  try {
    const { fileName, contentType, sizeBytes } = req.body;

    if (!fileName || !contentType || !Number.isFinite(Number(sizeBytes))) {
      return res
        .status(400)
        .json({ error: "fileName, contentType, and sizeBytes are required." });
    }

    const result = await createProofDocumentUploadToken({
      userId: req.user.id,
      fileName,
      contentType,
      sizeBytes: Number(sizeBytes),
    });

    return res.status(201).json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}

/**
 * PUT /api/bookings/:id/proof-document — attach or replace the proof
 * document on an existing booking. Body: ProofDocumentDescriptor.
 */
export async function attachProofDocument(req, res, next) {
  try {
    const { id } = req.params;
    const { url, pathname, sizeBytes, contentType, fileName } = req.body;
    const actorId = req.user.id;

    const booking = await prisma.booking.findUnique({ where: { id } });
    if (!booking) {
      return res.status(404).json({ error: "Booking not found" });
    }
    if (req.user.role !== Role.ADMIN && booking.bookerId !== actorId) {
      return res.status(403).json({ error: "Forbidden: not this booking's booker" });
    }
    if (TERMINAL_STATUSES.includes(booking.status)) {
      return res
        .status(400)
        .json({ error: `Cannot attach a document to a booking in terminal status: ${booking.status}` });
    }

    const verified = await verifyUploadedProofDocument({
      url,
      pathname,
      expectedOwnerId: booking.bookerId,
    });

    const previousUrl = booking.proofDocumentUrl;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.booking.update({
        where: { id },
        data: {
          proofDocumentUrl: verified.url,
          proofDocumentFileName: fileName || pathname.split("/").pop(),
          proofDocumentSizeBytes: verified.size,
          proofDocumentMimeType: verified.contentType,
          proofDocumentUploadedAt: new Date(),
        },
        include: { venue: true, booker: { select: { id: true, name: true } } },
      });

      await tx.auditLog.create({
        data: {
          entityType: "booking",
          entityId: id,
          action: previousUrl ? "PROOF_DOCUMENT_REPLACED" : "PROOF_DOCUMENT_ATTACHED",
          actorId,
          metadata: { fileName: result.proofDocumentFileName, sizeBytes: verified.size },
        },
      });

      return result;
    });

    // Best-effort cleanup of the old blob, after the DB write succeeds.
    if (previousUrl && previousUrl !== verified.url) {
      await deleteProofDocumentBlob(previousUrl);
    }

    return res.status(200).json(formatBookingDTO(updated));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}

/** DELETE /api/bookings/:id/proof-document — remove the attached document. */
export async function removeProofDocument(req, res, next) {
  try {
    const { id } = req.params;
    const actorId = req.user.id;

    const booking = await prisma.booking.findUnique({ where: { id } });
    if (!booking) {
      return res.status(404).json({ error: "Booking not found" });
    }
    if (req.user.role !== Role.ADMIN && booking.bookerId !== actorId) {
      return res.status(403).json({ error: "Forbidden: not this booking's booker" });
    }
    if (TERMINAL_STATUSES.includes(booking.status)) {
      return res
        .status(400)
        .json({ error: `Cannot modify a document on a booking in terminal status: ${booking.status}` });
    }
    if (!booking.proofDocumentUrl) {
      return res.status(400).json({ error: "This booking has no proof document attached." });
    }

    const previousUrl = booking.proofDocumentUrl;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.booking.update({
        where: { id },
        data: {
          proofDocumentUrl: null,
          proofDocumentFileName: null,
          proofDocumentSizeBytes: null,
          proofDocumentMimeType: null,
          proofDocumentUploadedAt: null,
        },
        include: { venue: true, booker: { select: { id: true, name: true } } },
      });

      await tx.auditLog.create({
        data: {
          entityType: "booking",
          entityId: id,
          action: "PROOF_DOCUMENT_REMOVED",
          actorId,
          metadata: {},
        },
      });

      return result;
    });

    await deleteProofDocumentBlob(previousUrl);

    return res.status(200).json(formatBookingDTO(updated));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}

/**
 * GET /api/bookings/:id/proof-document/download — stream the private blob
 * back to an authorized viewer. The stored proofDocumentUrl is a private
 * Blob URL; browsers cannot fetch it directly (no plain <a href> works),
 * so every view goes through here with the person's own auth token.
 * Booker (owner), any APPROVER, or ADMIN may view — same broad
 * read-visibility as the rest of the approval flow; this isn't scoped
 * tighter to "only the current step's specific approver" for reads.
 */
export async function downloadProofDocument(req, res, next) {
  try {
    const { id } = req.params;
    const actorId = req.user.id;

    const booking = await prisma.booking.findUnique({ where: { id } });
    if (!booking) {
      return res.status(404).json({ error: "Booking not found" });
    }
    const isAuthorized =
      req.user.role === Role.ADMIN || req.user.role === Role.APPROVER || booking.bookerId === actorId;
    if (!isAuthorized) {
      return res.status(403).json({ error: "Forbidden" });
    }
    if (!booking.proofDocumentUrl) {
      return res.status(404).json({ error: "This booking has no proof document attached." });
    }

    const { stream } = await readProofDocumentStream(booking.proofDocumentUrl);

    res.setHeader("Content-Type", booking.proofDocumentMimeType || "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${(booking.proofDocumentFileName || "document").replace(/"/g, "")}"`
    );
    res.setHeader("Cache-Control", "private, no-cache");

    stream.pipe(res);
    stream.on("error", (streamErr) => next(streamErr));
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    next(error);
  }
}