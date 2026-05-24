-- Per-workspace "full load" threshold used by the capacity formula:
-- a member whose open tickets total this many complexity points is
-- shown as 100% loaded. Default 15 ≈ 3× HIGH-priority tickets.
ALTER TABLE "Organisation" ADD COLUMN "fullLoadPoints" INTEGER NOT NULL DEFAULT 15;
