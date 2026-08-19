// US-C7 — a tier can now name multiple specific approvers
// (assignedApproverIds) instead of at most one (the old assignedApproverId).
// Same style as proof-document.test.js: controllers called directly against
// a real Postgres test database, no supertest.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import prisma from "../src/lib/prisma.js";
import { createApprovalChain, updateApprovalChain } from "../src/controllers/adminController.js";
import { pendingApprovals, approveBooking } from "../src/controllers/approvalController.js";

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
  await fn(req, res, (err) => {
    if (err) throw err;
  });
  return res;
}

describe("multi-approver per tier (US-C7)", () => {
  let venue;
  let admin, approverA, approverB, approverC, booker;

  beforeAll(async () => {
    admin = await prisma.user.upsert({
      where: { email: "multiapprover-test-admin@iiml.ac.in" },
      update: {},
      create: { email: "multiapprover-test-admin@iiml.ac.in", name: "Test Admin", role: "ADMIN" },
    });
    approverA = await prisma.user.upsert({
      where: { email: "multiapprover-test-a@iiml.ac.in" },
      update: {},
      create: { email: "multiapprover-test-a@iiml.ac.in", name: "Approver A", role: "APPROVER", approverTier: 1 },
    });
    approverB = await prisma.user.upsert({
      where: { email: "multiapprover-test-b@iiml.ac.in" },
      update: {},
      create: { email: "multiapprover-test-b@iiml.ac.in", name: "Approver B", role: "APPROVER", approverTier: 1 },
    });
    // Same tier, deliberately NOT assigned to the step -- proves that
    // assignedApproverIds narrows visibility, it isn't just "everyone at
    // this tier still sees it".
    approverC = await prisma.user.upsert({
      where: { email: "multiapprover-test-c@iiml.ac.in" },
      update: {},
      create: { email: "multiapprover-test-c@iiml.ac.in", name: "Approver C", role: "APPROVER", approverTier: 1 },
    });
    booker = await prisma.user.upsert({
      where: { email: "multiapprover-test-booker@iiml.ac.in" },
      update: {},
      create: { email: "multiapprover-test-booker@iiml.ac.in", name: "Test Booker", role: "BOOKER" },
    });

    venue = await prisma.venue.create({
      data: {
        name: "Multi Approver Test Venue",
        type: "TEST_MULTI_APPROVER",
        location: "Test Block",
        capacity: 10,
        attributes: [],
      },
    });
  });

  afterAll(async () => {
    await prisma.notificationOutbox.deleteMany({ where: { booking: { venueId: venue.id } } });
    await prisma.auditLog.deleteMany({ where: { entityType: { in: ["booking", "approval_chain"] } } });
    await prisma.approval.deleteMany({ where: { booking: { venueId: venue.id } } });
    await prisma.booking.deleteMany({ where: { venueId: venue.id } });
    await prisma.venue.deleteMany({ where: { id: venue.id } });
    await prisma.approvalChain.deleteMany({ where: { venueType: "TEST_MULTI_APPROVER" } });
    await prisma.user.deleteMany({
      where: { email: { in: [admin.email, approverA.email, approverB.email, approverC.email, booker.email] } },
    });
    await prisma.$disconnect();
  });

  describe("validation", () => {
    it("rejects an assignedApproverIds entry whose tier doesn't match the step's tier", async () => {
      const wrongTierApprover = await prisma.user.create({
        data: { email: "multiapprover-test-wrongtier@iiml.ac.in", name: "Wrong Tier", role: "APPROVER", approverTier: 2 },
      });
      const res = await call(createApprovalChain, {
        user: admin,
        body: {
          venueType: "TEST_MULTI_APPROVER_INVALID",
          steps: [{ tier: 1, role: "APPROVER", escalationWindowHours: 24, assignedApproverIds: [wrongTierApprover.id] }],
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toMatch(/tier/i);

      await prisma.user.delete({ where: { id: wrongTierApprover.id } });
    });

    it("accepts multiple valid approvers at the same tier", async () => {
      const res = await call(createApprovalChain, {
        user: admin,
        body: {
          venueType: "TEST_MULTI_APPROVER",
          steps: [
            { tier: 1, role: "APPROVER", escalationWindowHours: 24, assignedApproverIds: [approverA.id, approverB.id] },
          ],
        },
      });
      expect(res.statusCode).toBe(201);
      expect(res.body.chain.steps[0].assignedApproverIds.sort()).toEqual([approverA.id, approverB.id].sort());
    });
  });

  describe("authorization with assignedApproverIds", () => {
    async function seedBooking(chainSnapshot) {
      const startAt = new Date(Date.UTC(2027, 2, 1, 8, 0, 0));
      const endAt = new Date(Date.UTC(2027, 2, 1, 9, 0, 0));
      return prisma.booking.create({
        data: {
          venueId: venue.id,
          bookerId: booker.id,
          purpose: "Multi approver test",
          startAt,
          endAt,
          status: "PENDING",
          approvalChainSnapshot: chainSnapshot,
          currentStepIndex: 0,
        },
      });
    }

    const CHAIN_TIER1_TWO_APPROVERS = () => [
      { tier: 1, role: "APPROVER", escalationWindowHours: 24, assignedApproverIds: [approverA.id, approverB.id] },
    ];

    it("both named approvers can see and decide the booking; an unnamed tier-mate cannot", async () => {
      const chain = CHAIN_TIER1_TWO_APPROVERS();
      const booking = await seedBooking(chain);

      const asA = await call(pendingApprovals, { user: approverA });
      expect(asA.body.some((b) => b.id === booking.id)).toBe(true);

      const asB = await call(pendingApprovals, { user: approverB });
      expect(asB.body.some((b) => b.id === booking.id)).toBe(true);

      const asC = await call(pendingApprovals, { user: approverC });
      expect(asC.body.some((b) => b.id === booking.id)).toBe(false);

      // approverB decides it -- proves either named approver, not just the first.
      const res = await call(approveBooking, {
        user: approverB,
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe("APPROVED");
    });

    it("refuses an unnamed tier-mate trying to decide", async () => {
      const chain = CHAIN_TIER1_TWO_APPROVERS();
      const booking = await seedBooking(chain);

      const res = await call(approveBooking, {
        user: approverC,
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(res.statusCode).toBe(403);
    });

    it("backward compat: a pre-US-C7 snapshot with the legacy singular assignedApproverId still authorizes just that one user", async () => {
      const legacyChain = [
        { tier: 1, role: "APPROVER", escalationWindowHours: 24, assignedApproverId: approverA.id },
      ];
      const booking = await seedBooking(legacyChain);

      const refused = await call(approveBooking, {
        user: approverB,
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(refused.statusCode).toBe(403);

      const allowed = await call(approveBooking, {
        user: approverA,
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(allowed.statusCode).toBe(200);
    });

    it("empty assignedApproverIds falls back to any approver of that tier, same as before", async () => {
      const chain = [{ tier: 1, role: "APPROVER", escalationWindowHours: 24, assignedApproverIds: [] }];
      const booking = await seedBooking(chain);

      const res = await call(approveBooking, {
        user: approverC, // not explicitly named anywhere, but IS tier 1
        params: { bookingId: booking.id },
        body: { decision: "APPROVE" },
      });
      expect(res.statusCode).toBe(200);
    });
  });
});
