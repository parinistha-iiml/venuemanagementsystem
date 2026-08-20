import { Router } from "express";
import { authenticate, requireAdmin, requireVenueBlockAccess } from "../middleware/authMiddleware.js";
import { requireCronSecret } from "../middleware/cronAuth.js";

import * as bookingController from "../controllers/bookingController.js";
import * as venueController from "../controllers/venueController.js";
import * as adminController from "../controllers/adminController.js";
import * as notificationController from "../controllers/notificationController.js";
import { pendingApprovals, approveBooking } from "../controllers/approvalController.js";
import * as proofDocumentController from "../controllers/proofDocumentController.js";
import { sendChatMessage } from "../controllers/chatController.js";
import { processOutbox } from "../lib/outboxWorker.js";

const router = Router();


// ==========================================
// ADMIN CONSOLE (US-A4 / US-A5)
// ==========================================
router.get(
  "/admin/venues/:id/blocks",
  authenticate,
  requireVenueBlockAccess,
  adminController.listVenueBlocks
);
router.get(
  "/admin/venues/:id/blocks/affected-count",
  authenticate,
  requireVenueBlockAccess,
  adminController.getAffectedBookingsCount
);
router.post(
  "/admin/venues/:id/blocks",
  authenticate,
  requireVenueBlockAccess,
  adminController.createVenueBlock
);
router.delete(
  "/admin/blocks/:blockId",
  authenticate,
  requireVenueBlockAccess,
  adminController.removeVenueBlock
);
router.get(
  "/admin/metrics/utilization",
  authenticate,
  requireAdmin,
  adminController.getUtilizationMetrics
);
router.get(
  "/admin/users",
  authenticate,
  requireAdmin,
  adminController.listUsers
);
router.get(
  "/admin/logs",
  authenticate,
  requireAdmin,
  adminController.listAuditLogs
);
router.get(
  "/admin/approval-chains",
  authenticate,
  requireAdmin,
  adminController.listApprovalChains
);
router.post(
  "/admin/approval-chains",
  authenticate,
  requireAdmin,
  adminController.createApprovalChain
);
router.patch(
  "/admin/approval-chains/:id",
  authenticate,
  requireAdmin,
  adminController.updateApprovalChain
);

// Specific booking routes before parameterized :id route
router.get("/bookings/approvals", authenticate, pendingApprovals);
router.post("/bookings/:bookingId/approve", authenticate, approveBooking);

// ==========================================
// PROOF DOCUMENT (US-C6) — specific routes before the parameterized
// /bookings/:id below, same reason as the approvals routes above.
// upload-token is deliberately NOT booking-scoped: it also covers
// attaching a document to a booking that doesn't exist yet, via
// CreateBookingRequest.proofDocument.
// ==========================================
router.post(
  "/bookings/proof-document/upload-token",
  authenticate,
  proofDocumentController.createUploadToken
);
router.put(
  "/bookings/:id/proof-document",
  authenticate,
  proofDocumentController.attachProofDocument
);
router.delete(
  "/bookings/:id/proof-document",
  authenticate,
  proofDocumentController.removeProofDocument
);
router.get(
  "/bookings/:id/proof-document/download",
  authenticate,
  proofDocumentController.downloadProofDocument
);

// ==========================================
// BOOKING LIFECYCLE (US-A2)
// ==========================================
router.post("/bookings", authenticate, bookingController.createBooking);
router.get("/bookings", authenticate, bookingController.getBookings);
router.get("/bookings/:id", authenticate, bookingController.getBookingById);
router.patch("/bookings/:id", authenticate, bookingController.updateBooking);
router.patch(
  "/bookings/:id/cancel",
  authenticate,
  bookingController.cancelBooking
);

// ==========================================
// VENUE REGISTRY (US-A3 / US-A4)
// ==========================================
router.get("/venues", authenticate, venueController.getAllVenues);
router.get("/venues/:id", authenticate, venueController.getVenueById);
router.post("/venues", authenticate, requireAdmin, venueController.createVenue);
router.patch("/venues/:id", authenticate, requireAdmin, venueController.patchVenue);
router.delete("/venues/:id", authenticate, requireAdmin, venueController.deleteVenue);
router.get("/venues/:id/availability", authenticate, venueController.getVenueAvailability);

// ==========================================
// AI BOOKING ASSISTANT (prototype, Gemini free tier)
// ==========================================
router.post("/chat/message", authenticate, sendChatMessage);

// ==========================================
// NOTIFICATIONS (US-C4 in-app bell)
// ==========================================
router.get("/notifications", authenticate, notificationController.listNotifications);

// ==========================================
// CRON (Vercel Cron -> outbox delivery worker)
// ==========================================
router.get("/cron/process-outbox", requireCronSecret, async (req, res, next) => {
  try {
    const result = await processOutbox();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;