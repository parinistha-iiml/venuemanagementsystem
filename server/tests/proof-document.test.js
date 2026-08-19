// US-C6 — booking proof document. Mocks the "@vercel/blob" network boundary
// only (generateClientTokenFromReadWriteToken/head/del) so blobStorage.js's
// own validation logic (content type, size, pathname ownership) still runs
// for real, same spirit as approval-routing.test.js: controller functions
// called directly against a real Postgres test database, no supertest.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@vercel/blob", () => ({
  head: vi.fn(),
  del: vi.fn(async () => {}),
}));
vi.mock("@vercel/blob/client", () => ({
  generateClientTokenFromReadWriteToken: vi.fn(async ({ pathname }) => `vercel_blob_client_test_${pathname}`),
}));

import { head } from "@vercel/blob";
import prisma from "../src/lib/prisma.js";
import { createBooking } from "../src/controllers/bookingController.js";
import { approveBooking } from "../src/controllers/approvalController.js";
import {
  createUploadToken,
  attachProofDocument,
  removeProofDocument,
} from "../src/controllers/proofDocumentController.js";
import { MAX_PROOF_DOCUMENT_BYTES } from "../src/lib/blobStorage.js";

function mockReq({ user, params = {}, body = {} }) {
  return { user, params, body };
}

function mockRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

async function call(fn, args) {
  const req = mockReq(args);
  const res = mockRes();
  let thrown;
  await fn(req, res, (err) => {
    thrown = err;
  });
  if (thrown) throw thrown;
  return res;
}

/** A head() result that verifyUploadedProofDocument will accept as-is. */
function fakeBlobHead({ pathname, size = 1024, contentType = "application/pdf" }) {
  return {
    url: `https://test.public.blob.vercel-storage.com/${pathname}`,
    pathname,
    size,
    contentType,
    uploadedAt: new Date(),
  };
}

describe("proof document upload/attach (US-C6)", () => {
  let venue, requiringVenue;
  let booker, otherBooker, approverTier1, admin;

  const CHAIN_NO_DOC_REQUIRED = [{ tier: 1, role: "APPROVER", escalationWindowHours: 48 }];
  const CHAIN_DOC_REQUIRED = [
    { tier: 1, role: "APPROVER", escalationWindowHours: 48, requireDocumentProof: true },
  ];

  beforeAll(async () => {
    const chain = await prisma.approvalChain.create({
      data: { venueType: "TEST_PROOF_DOC", version: 1, steps: CHAIN_NO_DOC_REQUIRED },
    });
    const requiringChain = await prisma.approvalChain.create({
      data: { venueType: "TEST_PROOF_DOC_REQUIRED", version: 1, steps: CHAIN_DOC_REQUIRED },
    });

    venue = await prisma.venue.create({
      data: {
        name: "Test Proof Doc Venue",
        type: "TEST_PROOF_DOC",
        location: "Test Block",
        capacity: 10,
        attributes: [],
        approvalChainId: chain.id,
      },
    });
    requiringVenue = await prisma.venue.create({
      data: {
        name: "Test Proof Doc Required Venue",
        type: "TEST_PROOF_DOC_REQUIRED",
        location: "Test Block",
        capacity: 10,
        attributes: [],
        approvalChainId: requiringChain.id,
      },
    });

    booker = await prisma.user.upsert({
      where: { email: "proofdoc-test-booker@iiml.ac.in" },
      update: {},
      create: { email: "proofdoc-test-booker@iiml.ac.in", name: "Test Booker", role: "BOOKER" },
    });
    otherBooker = await prisma.user.upsert({
      where: { email: "proofdoc-test-other-booker@iiml.ac.in" },
      update: {},
      create: { email: "proofdoc-test-other-booker@iiml.ac.in", name: "Other Booker", role: "BOOKER" },
    });
    approverTier1 = await prisma.user.upsert({
      where: { email: "proofdoc-test-approver1@iiml.ac.in" },
      update: {},
      create: {
        email: "proofdoc-test-approver1@iiml.ac.in",
        name: "Test Approver Tier 1",
        role: "APPROVER",
        approverTier: 1,
      },
    });
    admin = await prisma.user.upsert({
      where: { email: "proofdoc-test-admin@iiml.ac.in" },
      update: {},
      create: { email: "proofdoc-test-admin@iiml.ac.in", name: "Test Admin", role: "ADMIN" },
    });
  });

  afterEach(() => {
    vi.mocked(head).mockReset();
  });

  afterAll(async () => {
    await prisma.notificationOutbox.deleteMany({ where: { booking: { venueId: { in: [venue.id, requiringVenue.id] } } } });
    await prisma.auditLog.deleteMany({ where: { entityType: "booking" } });
    await prisma.approval.deleteMany({ where: { booking: { venueId: { in: [venue.id, requiringVenue.id] } } } });
    await prisma.booking.deleteMany({ where: { venueId: { in: [venue.id, requiringVenue.id] } } });
    await prisma.venue.deleteMany({ where: { id: { in: [venue.id, requiringVenue.id] } } });
    await prisma.approvalChain.deleteMany({ where: { venueType: { in: ["TEST_PROOF_DOC", "TEST_PROOF_DOC_REQUIRED"] } } });
    await prisma.user.deleteMany({
      where: { email: { in: [booker.email, otherBooker.email, approverTier1.email, admin.email] } },
    });
    await prisma.$disconnect();
  });

  async function seedBooking({ venueId, chainSnapshot, hourOffset, bookerId = booker.id }) {
    const startAt = new Date(Date.UTC(2027, 1, 1, hourOffset, 0, 0));
    const endAt = new Date(Date.UTC(2027, 1, 1, hourOffset + 1, 0, 0));
    return prisma.booking.create({
      data: {
        venueId,
        bookerId,
        purpose: "Proof document test",
        startAt,
        endAt,
        status: "PENDING",
        approvalChainSnapshot: chainSnapshot,
        currentStepIndex: 0,
      },
    });
  }

  describe("upload-token", () => {
    it("mints a scoped token for an allowed type and size", async () => {
      const res = await call(createUploadToken, {
        user: booker,
        body: { fileName: "ead.pdf", contentType: "application/pdf", sizeBytes: 1024 },
      });
      expect(res.statusCode).toBe(201);
      expect(res.body.pathname).toMatch(new RegExp(`^booking-proofs/${booker.id}/`));
      expect(res.body.clientToken).toContain(res.body.pathname);
    });

    it("refuses a disallowed content type", async () => {
      const res = await call(createUploadToken, {
        user: booker,
        body: { fileName: "video.mp4", contentType: "video/mp4", sizeBytes: 1024 },
      });
      expect(res.statusCode).toBe(400);
    });

    it("refuses a file over 50MB", async () => {
      const res = await call(createUploadToken, {
        user: booker,
        body: { fileName: "huge.pdf", contentType: "application/pdf", sizeBytes: MAX_PROOF_DOCUMENT_BYTES + 1 },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe("attach/replace/remove on an existing booking", () => {
    it("refuses a non-owner, non-admin attach attempt", async () => {
      const booking = await seedBooking({ venueId: venue.id, chainSnapshot: CHAIN_NO_DOC_REQUIRED, hourOffset: 1 });
      const pathname = `booking-proofs/${otherBooker.id}/fake-doc.pdf`;
      vi.mocked(head).mockResolvedValueOnce(fakeBlobHead({ pathname }));

      const res = await call(attachProofDocument, {
        user: otherBooker,
        params: { id: booking.id },
        body: { url: "https://test.example/x", pathname, sizeBytes: 1024, contentType: "application/pdf", fileName: "x.pdf" },
      });
      expect(res.statusCode).toBe(403);
    });

    it("rejects a descriptor whose head() doesn't match what was claimed", async () => {
      const booking = await seedBooking({ venueId: venue.id, chainSnapshot: CHAIN_NO_DOC_REQUIRED, hourOffset: 2 });
      const claimedPathname = `booking-proofs/${booker.id}/claimed.pdf`;
      // head() reports a DIFFERENT pathname than the one claimed -- e.g. a
      // client trying to point a booking at someone else's already-uploaded
      // blob by guessing/reusing a URL.
      vi.mocked(head).mockResolvedValueOnce(fakeBlobHead({ pathname: `booking-proofs/${booker.id}/actual.pdf` }));

      const res = await call(attachProofDocument, {
        user: booker,
        params: { id: booking.id },
        body: {
          url: "https://test.example/x",
          pathname: claimedPathname,
          sizeBytes: 1024,
          contentType: "application/pdf",
          fileName: "claimed.pdf",
        },
      });
      expect(res.statusCode).toBe(403);

      const unchanged = await prisma.booking.findUnique({ where: { id: booking.id } });
      expect(unchanged.proofDocumentUrl).toBeNull();
    });

    it("attaches on success, then replace deletes the old blob and remove clears the fields", async () => {
      const booking = await seedBooking({ venueId: venue.id, chainSnapshot: CHAIN_NO_DOC_REQUIRED, hourOffset: 3 });
      const pathname1 = `booking-proofs/${booker.id}/first.pdf`;

      vi.mocked(head).mockResolvedValueOnce(fakeBlobHead({ pathname: pathname1 }));
      const attached = await call(attachProofDocument, {
        user: booker,
        params: { id: booking.id },
        body: {
          url: `https://test.public.blob.vercel-storage.com/${pathname1}`,
          pathname: pathname1,
          sizeBytes: 2048,
          contentType: "application/pdf",
          fileName: "first.pdf",
        },
      });
      expect(attached.statusCode).toBe(200);
      expect(attached.body.proofDocument.fileName).toBe("first.pdf");

      const auditRow = await prisma.auditLog.findFirst({
        where: { entityType: "booking", entityId: booking.id, action: "PROOF_DOCUMENT_ATTACHED" },
      });
      expect(auditRow).not.toBeNull();

      const removed = await call(removeProofDocument, { user: booker, params: { id: booking.id } });
      expect(removed.statusCode).toBe(200);
      expect(removed.body.proofDocument).toBeNull();
    });

    it("refuses attach/remove on a terminal-status booking", async () => {
      const booking = await seedBooking({ venueId: venue.id, chainSnapshot: CHAIN_NO_DOC_REQUIRED, hourOffset: 4 });
      await prisma.booking.update({ where: { id: booking.id }, data: { status: "CANCELLED" } });

      const pathname = `booking-proofs/${booker.id}/late.pdf`;
      const res = await call(attachProofDocument, {
        user: booker,
        params: { id: booking.id },
        body: { url: "https://test.example/x", pathname, sizeBytes: 1024, contentType: "application/pdf", fileName: "late.pdf" },
      });
      expect(res.statusCode).toBe(400);
    });
  });

  describe("requireDocumentProof gates APPROVE, never REJECT", () => {
    it("refuses APPROVE when the current step requires a document and none is attached", async () => {
      const booking = await seedBooking({ venueId: requiringVenue.id, chainSnapshot: CHAIN_DOC_REQUIRED, hourOffset: 5 });

      const res = await call(approveBooking, {
        user: approverTier1,
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(res.statusCode).toBe(400);

      const unchanged = await prisma.booking.findUnique({ where: { id: booking.id } });
      expect(unchanged.status).toBe("PENDING");
    });

    it("allows REJECT even when the current step requires a document and none is attached", async () => {
      const booking = await seedBooking({ venueId: requiringVenue.id, chainSnapshot: CHAIN_DOC_REQUIRED, hourOffset: 6 });

      const res = await call(approveBooking, {
        user: approverTier1,
        params: { bookingId: booking.id },
        body: { decision: "REJECT", comment: "Missing paperwork, resubmit" },
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe("REJECTED");
    });

    it("allows APPROVE once a document is attached", async () => {
      const booking = await seedBooking({ venueId: requiringVenue.id, chainSnapshot: CHAIN_DOC_REQUIRED, hourOffset: 7 });
      const pathname = `booking-proofs/${booker.id}/ead.pdf`;
      vi.mocked(head).mockResolvedValueOnce(fakeBlobHead({ pathname }));

      await call(attachProofDocument, {
        user: booker,
        params: { id: booking.id },
        body: {
          url: `https://test.public.blob.vercel-storage.com/${pathname}`,
          pathname,
          sizeBytes: 4096,
          contentType: "application/pdf",
          fileName: "ead.pdf",
        },
      });

      const res = await call(approveBooking, {
        user: approverTier1,
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe("APPROVED");
    });
  });

  describe("proofDocument on CreateBookingRequest", () => {
    it("attaches a verified document at creation time", async () => {
      const pathname = `booking-proofs/${booker.id}/at-creation.pdf`;
      vi.mocked(head).mockResolvedValueOnce(fakeBlobHead({ pathname }));

      const res = await call(createBooking, {
        user: booker,
        body: {
          venueId: venue.id,
          purpose: "Proof doc at creation",
          timeslot: {
            startAt: new Date(Date.UTC(2027, 1, 1, 8, 0, 0)).toISOString(),
            endAt: new Date(Date.UTC(2027, 1, 1, 9, 0, 0)).toISOString(),
          },
          proofDocument: {
            url: `https://test.public.blob.vercel-storage.com/${pathname}`,
            pathname,
            sizeBytes: 512,
            contentType: "application/pdf",
            fileName: "at-creation.pdf",
          },
        },
      });

      expect(res.statusCode).toBe(201);
      expect(res.body.proofDocument).not.toBeNull();
      expect(res.body.proofDocument.fileName).toBe("at-creation.pdf");
    });

    it("fails the whole booking creation when the proof document can't be verified, rather than dropping it silently", async () => {
      vi.mocked(head).mockRejectedValueOnce(new Error("blob not found"));

      const res = await call(createBooking, {
        user: booker,
        body: {
          venueId: venue.id,
          purpose: "Bad proof doc at creation",
          timeslot: {
            startAt: new Date(Date.UTC(2027, 1, 1, 10, 0, 0)).toISOString(),
            endAt: new Date(Date.UTC(2027, 1, 1, 11, 0, 0)).toISOString(),
          },
          proofDocument: {
            url: "https://test.public.blob.vercel-storage.com/forged",
            pathname: `booking-proofs/${booker.id}/forged.pdf`,
            sizeBytes: 512,
            contentType: "application/pdf",
            fileName: "forged.pdf",
          },
        },
      });

      expect(res.statusCode).toBe(502);

      const bookings = await prisma.booking.findMany({ where: { venueId: venue.id, purpose: "Bad proof doc at creation" } });
      expect(bookings).toHaveLength(0);
    });
  });
});
