// US-C8 — chain-level minimum advance notice, enforced server-side at
// booking creation. Same style as multi-approver.test.js: controllers
// called directly against a real Postgres test database, no supertest.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import prisma from "../src/lib/prisma.js";
import { createApprovalChain } from "../src/controllers/adminController.js";
import { createBooking } from "../src/controllers/bookingController.js";
import { getAllVenues } from "../src/controllers/venueController.js";

function mockReq({ user, params = {}, body = {}, query = {} }) {
  return { user, params, body, query };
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
  await fn(req, res, (err) => {
    if (err) throw err;
  });
  return res;
}

describe("minimum advance booking notice (US-C8)", () => {
  let venueWithNotice, venueWithoutNotice;
  let admin, booker;

  beforeAll(async () => {
    admin = await prisma.user.upsert({
      where: { email: "minnotice-test-admin@iiml.ac.in" },
      update: {},
      create: { email: "minnotice-test-admin@iiml.ac.in", name: "Test Admin", role: "ADMIN" },
    });
    booker = await prisma.user.upsert({
      where: { email: "minnotice-test-booker@iiml.ac.in" },
      update: {},
      create: { email: "minnotice-test-booker@iiml.ac.in", name: "Test Booker", role: "BOOKER" },
    });

    const chainWithNotice = await prisma.approvalChain.create({
      data: { venueType: "TEST_MIN_NOTICE", version: 1, steps: [], minAdvanceNoticeHours: 48 },
    });
    const chainWithoutNotice = await prisma.approvalChain.create({
      data: { venueType: "TEST_NO_MIN_NOTICE", version: 1, steps: [] },
    });

    venueWithNotice = await prisma.venue.create({
      data: {
        name: "Test Min Notice Venue",
        type: "TEST_MIN_NOTICE",
        location: "Test Block",
        capacity: 10,
        attributes: [],
        approvalChainId: chainWithNotice.id,
      },
    });
    venueWithoutNotice = await prisma.venue.create({
      data: {
        name: "Test No Min Notice Venue",
        type: "TEST_NO_MIN_NOTICE",
        location: "Test Block",
        capacity: 10,
        attributes: [],
        approvalChainId: chainWithoutNotice.id,
      },
    });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { entityType: { in: ["booking", "approval_chain"] } } });
    await prisma.booking.deleteMany({ where: { venueId: { in: [venueWithNotice.id, venueWithoutNotice.id] } } });
    await prisma.venue.deleteMany({ where: { id: { in: [venueWithNotice.id, venueWithoutNotice.id] } } });
    await prisma.approvalChain.deleteMany({ where: { venueType: { in: ["TEST_MIN_NOTICE", "TEST_NO_MIN_NOTICE", "TEST_MIN_NOTICE_VALIDATION"] } } });
    await prisma.user.deleteMany({ where: { email: { in: [admin.email, booker.email] } } });
    await prisma.$disconnect();
  });

  describe("chain validation", () => {
    it("rejects a negative minAdvanceNoticeHours", async () => {
      const res = await call(createApprovalChain, {
        user: admin,
        body: { venueType: "TEST_MIN_NOTICE_VALIDATION", steps: [], minAdvanceNoticeHours: -5 },
      });
      expect(res.statusCode).toBe(400);
    });

    it("accepts null (no minimum)", async () => {
      const res = await call(createApprovalChain, {
        user: admin,
        body: { venueType: "TEST_MIN_NOTICE_VALIDATION_NULL", steps: [], minAdvanceNoticeHours: null },
      });
      expect(res.statusCode).toBe(201);
      expect(res.body.chain.minAdvanceNoticeHours).toBeNull();
      await prisma.approvalChain.deleteMany({ where: { venueType: "TEST_MIN_NOTICE_VALIDATION_NULL" } });
    });
  });

  describe("booking creation enforcement", () => {
    it("refuses a booking inside the notice window for a non-ADMIN booker", async () => {
      const soon = new Date(Date.now() + 2 * 60 * 60 * 1000); // 2h from now, chain requires 48h
      const res = await call(createBooking, {
        user: booker,
        body: {
          venueId: venueWithNotice.id,
          purpose: "Too soon",
          timeslot: { startAt: soon.toISOString(), endAt: new Date(soon.getTime() + 60 * 60 * 1000).toISOString() },
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toMatch(/48 hours in advance/);
    });

    it("allows a booking outside the notice window", async () => {
      const farEnough = new Date(Date.now() + 72 * 60 * 60 * 1000); // 72h from now, chain requires 48h
      const res = await call(createBooking, {
        user: booker,
        body: {
          venueId: venueWithNotice.id,
          purpose: "Plenty of notice",
          timeslot: {
            startAt: farEnough.toISOString(),
            endAt: new Date(farEnough.getTime() + 60 * 60 * 1000).toISOString(),
          },
        },
      });
      expect(res.statusCode).toBe(201);
    });

    it("exempts ADMIN from the notice window", async () => {
      const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const res = await call(createBooking, {
        user: admin,
        body: {
          venueId: venueWithNotice.id,
          purpose: "Admin override",
          timeslot: { startAt: soon.toISOString(), endAt: new Date(soon.getTime() + 60 * 60 * 1000).toISOString() },
        },
      });
      expect(res.statusCode).toBe(201);
    });

    it("has no effect on a venue whose chain sets no minimum", async () => {
      const soon = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes from now
      const res = await call(createBooking, {
        user: booker,
        body: {
          venueId: venueWithoutNotice.id,
          purpose: "Last minute, but allowed",
          timeslot: { startAt: soon.toISOString(), endAt: new Date(soon.getTime() + 60 * 60 * 1000).toISOString() },
        },
      });
      expect(res.statusCode).toBe(201);
    });
  });

  describe("venue listing exposes minAdvanceNoticeHours", () => {
    it("surfaces the chain's value on the venue DTO", async () => {
      const res = await call(getAllVenues, { user: booker });
      const found = res.body.venues.find((v) => v.id === venueWithNotice.id);
      expect(found.minAdvanceNoticeHours).toBe(48);

      const foundNoMin = res.body.venues.find((v) => v.id === venueWithoutNotice.id);
      expect(foundNoMin.minAdvanceNoticeHours).toBeNull();
    });
  });
});
