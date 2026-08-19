-- specs/US-C8-minimum-advance-notice.md
-- Chain-level (not per-step) minimum notice, in hours, required between
-- booking submission and event start. Nullable -- null means "no minimum
-- enforced", matching every existing chain's current behavior exactly.
-- No backfill needed.

-- AlterTable
ALTER TABLE "approval_chains"
  ADD COLUMN "minAdvanceNoticeHours" INTEGER;
