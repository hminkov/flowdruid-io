import { describe, it, expect } from 'vitest';
import { testPrisma } from '../test/setup';
import { createOrg, createUser } from '../test/fixtures';
import { asUser } from '../test/caller';

describe('org.current', () => {
  it("returns onboardedAt + fullLoadPoints for the caller's org", async () => {
    const org = await createOrg(testPrisma);
    const user = await createUser(testPrisma, { orgId: org.id, role: 'ADMIN' });

    const result = await asUser(user).org.current();
    expect(result.id).toBe(org.id);
    // createOrg leaves onboardedAt at the column default (null) — a
    // freshly-seeded org is "needs onboarding".
    expect(result.onboardedAt).toBeNull();
    expect(result.fullLoadPoints).toBe(15);
  });
});

describe('org.updateFullLoad', () => {
  it('persists the new threshold and admins can read it back', async () => {
    const org = await createOrg(testPrisma);
    const admin = await createUser(testPrisma, { orgId: org.id, role: 'ADMIN' });

    const result = await asUser(admin).org.updateFullLoad({ fullLoadPoints: 30 });
    expect(result.fullLoadPoints).toBe(30);

    const reread = await asUser(admin).org.current();
    expect(reread.fullLoadPoints).toBe(30);
  });

  it('refuses non-admins', async () => {
    const org = await createOrg(testPrisma);
    const dev = await createUser(testPrisma, { orgId: org.id, role: 'DEVELOPER' });

    await expect(
      asUser(dev).org.updateFullLoad({ fullLoadPoints: 30 }),
    ).rejects.toThrow();
  });
});

describe('org.capacities', () => {
  it('sums complexity points per assignee and applies the workspace threshold', async () => {
    const org = await createOrg(testPrisma);
    const team = await testPrisma.team.create({
      data: { name: 'Eng', orgId: org.id },
    });
    const alice = await createUser(testPrisma, {
      orgId: org.id,
      teamId: team.id,
      email: 'alice@acme.com',
    });
    const bob = await createUser(testPrisma, {
      orgId: org.id,
      teamId: team.id,
      email: 'bob@acme.com',
    });

    // Alice solo on a 5-point ticket, Alice + Bob share a 6-point one
    // (3 each), Bob solo on a 1-point ticket.
    await testPrisma.ticket.create({
      data: {
        title: 'A5',
        status: 'IN_PROGRESS',
        priority: 'MEDIUM',
        complexityPoints: 5,
        teamId: team.id,
        assignees: { create: [{ userId: alice.id }] },
      },
    });
    await testPrisma.ticket.create({
      data: {
        title: 'A+B 6',
        status: 'TODO',
        priority: 'MEDIUM',
        complexityPoints: 6,
        teamId: team.id,
        assignees: { create: [{ userId: alice.id }, { userId: bob.id }] },
      },
    });
    await testPrisma.ticket.create({
      data: {
        title: 'B1',
        status: 'IN_REVIEW',
        priority: 'LOW',
        complexityPoints: 1,
        teamId: team.id,
        assignees: { create: [{ userId: bob.id }] },
      },
    });
    // A DONE ticket should not count — verifies that resolving a
    // ticket drops it from the capacity sum.
    await testPrisma.ticket.create({
      data: {
        title: 'B done',
        status: 'DONE',
        priority: 'HIGH',
        complexityPoints: 5,
        teamId: team.id,
        assignees: { create: [{ userId: bob.id }] },
      },
    });

    const result = await asUser(alice).org.capacities();
    expect(result.fullLoadPoints).toBe(15);
    const byId = new Map(result.members.map((m) => [m.userId, m]));

    // Alice = 5 + 3 = 8 points → 8 / 15 = 53%
    expect(byId.get(alice.id)?.openPoints).toBe(8);
    expect(byId.get(alice.id)?.capacityPct).toBe(53);

    // Bob = 3 + 1 = 4 points → 4 / 15 = 27%
    expect(byId.get(bob.id)?.openPoints).toBe(4);
    expect(byId.get(bob.id)?.capacityPct).toBe(27);
  });

  it('falls back to priority weights when complexityPoints is null', async () => {
    const org = await createOrg(testPrisma);
    const team = await testPrisma.team.create({
      data: { name: 'Eng', orgId: org.id },
    });
    const dev = await createUser(testPrisma, { orgId: org.id, teamId: team.id });

    await testPrisma.ticket.create({
      data: {
        title: 'no-points HIGH',
        status: 'IN_PROGRESS',
        priority: 'HIGH', // = 5
        complexityPoints: null,
        teamId: team.id,
        assignees: { create: [{ userId: dev.id }] },
      },
    });

    const result = await asUser(dev).org.capacities();
    expect(result.members.find((m) => m.userId === dev.id)?.openPoints).toBe(5);
  });

  it('caps capacityPct at 100 even when a member is heavily overloaded', async () => {
    const org = await createOrg(testPrisma);
    const team = await testPrisma.team.create({
      data: { name: 'Eng', orgId: org.id },
    });
    const dev = await createUser(testPrisma, { orgId: org.id, teamId: team.id });

    await testPrisma.ticket.create({
      data: {
        title: 'massive',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        complexityPoints: 200,
        teamId: team.id,
        assignees: { create: [{ userId: dev.id }] },
      },
    });

    const result = await asUser(dev).org.capacities();
    expect(result.members.find((m) => m.userId === dev.id)?.capacityPct).toBe(100);
  });

  it('reacts to the workspace threshold — same tickets read differently after raise', async () => {
    const org = await createOrg(testPrisma);
    const team = await testPrisma.team.create({
      data: { name: 'Eng', orgId: org.id },
    });
    const admin = await createUser(testPrisma, {
      orgId: org.id,
      teamId: team.id,
      role: 'ADMIN',
    });
    await testPrisma.ticket.create({
      data: {
        title: 't',
        status: 'IN_PROGRESS',
        priority: 'MEDIUM',
        complexityPoints: 15,
        teamId: team.id,
        assignees: { create: [{ userId: admin.id }] },
      },
    });

    const before = await asUser(admin).org.capacities();
    expect(before.members.find((m) => m.userId === admin.id)?.capacityPct).toBe(100);

    await asUser(admin).org.updateFullLoad({ fullLoadPoints: 30 });

    const after = await asUser(admin).org.capacities();
    expect(after.members.find((m) => m.userId === admin.id)?.capacityPct).toBe(50);
  });
});

describe('org.completeOnboarding', () => {
  it('renames the workspace, creates the first team, and stamps onboardedAt', async () => {
    const org = await createOrg(testPrisma);
    const admin = await createUser(testPrisma, { orgId: org.id, role: 'ADMIN' });

    const result = await asUser(admin).org.completeOnboarding({
      workspaceName: 'Acme Inc.',
      teamName: 'Engineering',
      inviteEmails: [],
    });

    expect(result.ok).toBe(true);
    expect(result.alreadyOnboarded).toBe(false);
    expect(typeof result.teamId).toBe('string');

    const updated = await testPrisma.organisation.findUnique({ where: { id: org.id } });
    expect(updated?.name).toBe('Acme Inc.');
    expect(updated?.onboardedAt).not.toBeNull();

    const team = await testPrisma.team.findFirst({ where: { orgId: org.id } });
    expect(team?.name).toBe('Engineering');

    // Admin should be on that team afterwards.
    const refreshed = await testPrisma.user.findUnique({ where: { id: admin.id } });
    expect(refreshed?.teamId).toBe(team?.id);
  });

  it('seeds invitee accounts on the same org', async () => {
    const org = await createOrg(testPrisma);
    const admin = await createUser(testPrisma, { orgId: org.id, role: 'ADMIN' });

    const result = await asUser(admin).org.completeOnboarding({
      workspaceName: 'Acme',
      teamName: 'Eng',
      inviteEmails: ['alex@acme.com', 'jordan@acme.com'],
    });

    expect(result.invitesCreated).toBe(2);
    const invitees = await testPrisma.user.findMany({
      where: { orgId: org.id, email: { in: ['alex@acme.com', 'jordan@acme.com'] } },
    });
    expect(invitees).toHaveLength(2);
    // Invitees join the new team alongside the admin.
    invitees.forEach((u) => expect(u.teamId).toBe(result.teamId));
  });

  it('refuses when an invite email is already in use elsewhere', async () => {
    const orgA = await createOrg(testPrisma, 'OrgA');
    const orgB = await createOrg(testPrisma, 'OrgB');
    await createUser(testPrisma, { orgId: orgB.id, email: 'taken@acme.com' });
    const admin = await createUser(testPrisma, { orgId: orgA.id, role: 'ADMIN' });

    await expect(
      asUser(admin).org.completeOnboarding({
        workspaceName: 'OrgA',
        inviteEmails: ['taken@acme.com'],
      }),
    ).rejects.toThrow(/already in use/i);

    // OrgA must remain un-onboarded after the failure — full rollback.
    const a = await testPrisma.organisation.findUnique({ where: { id: orgA.id } });
    expect(a?.onboardedAt).toBeNull();
  });

  it('is a no-op once the org is already onboarded', async () => {
    const org = await createOrg(testPrisma);
    const admin = await createUser(testPrisma, { orgId: org.id, role: 'ADMIN' });
    await testPrisma.organisation.update({
      where: { id: org.id },
      data: { onboardedAt: new Date(), name: 'Original' },
    });

    const result = await asUser(admin).org.completeOnboarding({
      workspaceName: 'Trying-to-rename',
    });
    expect(result.alreadyOnboarded).toBe(true);

    const after = await testPrisma.organisation.findUnique({ where: { id: org.id } });
    expect(after?.name).toBe('Original');
  });

  it('refuses non-admins', async () => {
    const org = await createOrg(testPrisma);
    const dev = await createUser(testPrisma, { orgId: org.id, role: 'DEVELOPER' });

    await expect(
      asUser(dev).org.completeOnboarding({ workspaceName: 'X' }),
    ).rejects.toThrow();
  });
});
