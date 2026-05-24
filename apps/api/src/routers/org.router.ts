import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { TRPCError } from '@trpc/server';
import { completeOnboardingSchema, updateFullLoadSchema } from '@flowdruid/shared';
import { router, protectedProcedure, adminProcedure } from '../trpc';

const OPEN_STATUSES = ['TODO', 'BLOCKED', 'IN_PROGRESS', 'IN_REVIEW'] as const;
const PRIORITY_POINTS: Record<string, number> = { HIGH: 5, MEDIUM: 3, LOW: 1 };

export const orgRouter = router({
  // Lightweight read of "what org am I in, and is it set up yet?"
  // The SPA calls this on every protected page mount so the
  // onboarding redirect can happen without an extra round trip.
  current: protectedProcedure.query(async ({ ctx }) => {
    const org = await ctx.prisma.organisation.findUnique({
      where: { id: ctx.user.orgId },
      select: {
        id: true,
        name: true,
        slug: true,
        onboardedAt: true,
        fullLoadPoints: true,
      },
    });
    if (!org) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Organisation not found' });
    }
    return org;
  }),

  // Workspace-level config setting. Drives the capacity formula —
  // raising the number lowers everyone's apparent load.
  updateFullLoad: adminProcedure
    .input(updateFullLoadSchema)
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.prisma.organisation.update({
        where: { id: ctx.user.orgId },
        data: { fullLoadPoints: input.fullLoadPoints },
        select: { fullLoadPoints: true },
      });
      return updated;
    }),

  // Per-member open-ticket workload, expressed as a capacity %.
  //
  // Score: sum of `complexityPoints` (or priority-based fallback —
  // HIGH=5/MEDIUM=3/LOW=1) across the user's OPEN tickets. A ticket
  // with N assignees contributes its score / N to each assignee so
  // a single big-team ticket doesn't paint everyone red.
  //
  // % = min(100, round(score / fullLoadPoints * 100)).
  //
  // Members who don't appear in the returned list have no open
  // tickets — the UI should treat them as 0%, not "missing".
  capacities: protectedProcedure.query(async ({ ctx }) => {
    const [tickets, org] = await Promise.all([
      ctx.prisma.ticket.findMany({
        where: {
          team: { orgId: ctx.user.orgId },
          status: { in: [...OPEN_STATUSES] },
        },
        select: {
          complexityPoints: true,
          priority: true,
          assignees: { select: { userId: true } },
        },
      }),
      ctx.prisma.organisation.findUnique({
        where: { id: ctx.user.orgId },
        select: { fullLoadPoints: true },
      }),
    ]);
    const fullLoad = org?.fullLoadPoints ?? 15;

    const points = new Map<string, number>();
    for (const t of tickets) {
      if (t.assignees.length === 0) continue;
      const raw =
        typeof t.complexityPoints === 'number'
          ? t.complexityPoints
          : (PRIORITY_POINTS[t.priority] ?? 0);
      const share = raw / t.assignees.length;
      for (const a of t.assignees) {
        points.set(a.userId, (points.get(a.userId) ?? 0) + share);
      }
    }

    return {
      fullLoadPoints: fullLoad,
      members: Array.from(points.entries()).map(([userId, p]) => ({
        userId,
        // Round points to one decimal so the UI can show "7.5 pts"
        // when a ticket is split across two people.
        openPoints: Math.round(p * 10) / 10,
        capacityPct: Math.min(100, Math.round((p / fullLoad) * 100)),
      })),
    };
  }),

  // First-run wizard: rename the auto-generated workspace, optionally
  // spin up an initial team, optionally seed teammate accounts so the
  // admin doesn't land on an empty dashboard. Idempotent only in the
  // sense that callers can re-run it before onboardedAt is stamped;
  // once stamped, the router falls through to a no-op success.
  completeOnboarding: adminProcedure
    .input(completeOnboardingSchema)
    .mutation(async ({ ctx, input }) => {
      const org = await ctx.prisma.organisation.findUnique({
        where: { id: ctx.user.orgId },
        select: { id: true, onboardedAt: true },
      });
      if (!org) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Organisation not found' });
      }
      if (org.onboardedAt) {
        return { ok: true, alreadyOnboarded: true as const };
      }

      // Filter out the admin's own email and any duplicates so we
      // don't try to create a User row that already exists.
      const inviteEmails = Array.from(
        new Set(
          input.inviteEmails
            .map((e) => e.toLowerCase().trim())
            .filter((e) => e && e !== ctx.user.email.toLowerCase()),
        ),
      );

      // Pull existing rows in one shot so we can reject the whole
      // request if any invite collides with another org's user.
      const existing = await ctx.prisma.user.findMany({
        where: { email: { in: inviteEmails } },
        select: { email: true, orgId: true },
      });
      const conflicts = existing.filter((u) => u.orgId !== ctx.user.orgId);
      if (conflicts.length > 0) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `Already in use elsewhere: ${conflicts.map((c) => c.email).join(', ')}`,
        });
      }
      const alreadyInOrg = new Set(existing.map((u) => u.email));
      const toCreate = inviteEmails.filter((e) => !alreadyInOrg.has(e));

      const teamId = await ctx.prisma.$transaction(async (tx) => {
        await tx.organisation.update({
          where: { id: org.id },
          data: { name: input.workspaceName, onboardedAt: new Date() },
        });

        let createdTeamId: string | null = null;
        if (input.teamName) {
          const team = await tx.team.create({
            data: { name: input.teamName, orgId: org.id },
          });
          createdTeamId = team.id;
          // Drop the admin onto the new team so the admin's own
          // dashboard isn't empty after onboarding.
          await tx.user.update({
            where: { id: ctx.user.id },
            data: { teamId: team.id },
          });
        }

        // Each invitee gets a User row with a high-entropy password
        // hash they don't know — they're expected to sign in with
        // Google (match-by-email links them in) or use forgot-password
        // to set a real one.
        for (const email of toCreate) {
          const random = crypto.randomBytes(32).toString('hex');
          const hash = await bcrypt.hash(random, 10);
          const localPart = email.split('@')[0] ?? 'User';
          const initials =
            (localPart.match(/[a-zA-Z]/g) ?? ['U'])
              .slice(0, 2)
              .join('')
              .toUpperCase() || 'U';
          await tx.user.create({
            data: {
              email,
              name: localPart,
              initials,
              passwordHash: hash,
              role: 'DEVELOPER',
              orgId: org.id,
              teamId: createdTeamId,
            },
          });
        }

        return createdTeamId;
      });

      return {
        ok: true,
        alreadyOnboarded: false as const,
        teamId,
        invitesCreated: toCreate.length,
      };
    }),
});
