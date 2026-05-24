import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { trpc } from '../lib/trpc';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  AlertIcon,
  BriefcaseIcon,
  CalendarIcon,
  CheckIcon,
  PlaneIcon,
  TrendingUpIcon,
  XIcon,
  ZapIcon,
} from './icons';
import {
  Avatar,
  AvailabilityBadge,
  AvailabilityGlyph,
  CapacityBar,
  PriorityDot,
  paletteFor,
} from './ui';
import { capacityFor, toCapacityMap } from '../lib/capacity';
import type { Ticket } from '../features/tasks/types';

const TicketDetailModal = lazy(() =>
  import('../features/tasks/TicketDetailModal').then((m) => ({
    default: m.TicketDetailModal,
  })),
);

const STATUS_ORDER = ['IN_PROGRESS', 'IN_REVIEW', 'TODO', 'DONE'] as const;
const STATUS_LABELS: Record<string, string> = {
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  IN_REVIEW: 'In review',
  DONE: 'Done',
};

// Complexity / difficulty scoring — used to award points per completed ticket.
// HIGH = 5, MEDIUM = 3, LOW = 1.
const PRIORITY_SCORE: Record<string, number> = {
  HIGH: 5,
  MEDIUM: 3,
  LOW: 1,
};

type ActivityWindow = 'week' | 'month' | 'year';
const WINDOW_LABEL: Record<ActivityWindow, string> = {
  week: 'This week',
  month: 'This month',
  year: 'This year',
};
const WINDOW_DAYS: Record<ActivityWindow, number> = {
  week: 7,
  month: 30,
  year: 365,
};

export function UserDetailDrawer({
  userId,
  onClose,
}: {
  userId: string | null;
  onClose: () => void;
}) {
  const open = userId !== null;
  const today = new Date().toISOString().slice(0, 10);
  const [activityWindow, setActivityWindow] = useState<ActivityWindow>('month');
  const [openTicket, setOpenTicket] = useState<Ticket | null>(null);
  const trapRef = useFocusTrap<HTMLDivElement>(open);

  const teamsQuery = trpc.teams.list.useQuery(undefined, { enabled: open });
  const ticketsQuery = trpc.tickets.list.useQuery(
    { assigneeId: userId ?? undefined },
    { enabled: open }
  );
  const standupQuery = trpc.standups.list.useQuery(
    { userId: userId ?? undefined, date: today },
    { enabled: open }
  );
  const capacitiesQuery = trpc.org.capacities.useQuery(undefined, { enabled: open });
  const capacityMap = useMemo(
    () => toCapacityMap(capacitiesQuery.data?.members),
    [capacitiesQuery.data?.members],
  );

  const user = useMemo(() => {
    if (!userId || !teamsQuery.data) return null;
    for (const team of teamsQuery.data) {
      const m = team.members.find((x) => x.id === userId);
      if (m) return { ...m, team };
    }
    return null;
  }, [userId, teamsQuery.data]);

  const standup = standupQuery.data?.[0];

  const ticketsByStatus = useMemo(() => {
    const grouped: Record<string, NonNullable<typeof ticketsQuery.data>> = {
      IN_PROGRESS: [],
      IN_REVIEW: [],
      TODO: [],
      DONE: [],
    };
    for (const t of ticketsQuery.data ?? []) grouped[t.status]?.push(t);
    return grouped;
  }, [ticketsQuery.data]);

  // Activity — tickets marked DONE whose updatedAt falls inside the window.
  // Score = sum of complexityPoints where set, otherwise falls back to priority weights.
  const activity = useMemo(() => {
    const doneTickets = ticketsByStatus.DONE ?? [];
    const cutoff = Date.now() - WINDOW_DAYS[activityWindow] * 24 * 60 * 60 * 1000;
    const inWindow = doneTickets.filter(
      (t) => new Date(t.updatedAt).getTime() >= cutoff
    );
    const score = inWindow.reduce((sum, t) => {
      const tx = t as typeof t & { complexityPoints?: number | null };
      if (typeof tx.complexityPoints === 'number') return sum + tx.complexityPoints;
      return sum + (PRIORITY_SCORE[t.priority] ?? 0);
    }, 0);
    return { tickets: inWindow, score };
  }, [ticketsByStatus.DONE, activityWindow]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div ref={trapRef} className="fixed inset-0 z-drawer" role="dialog" aria-modal="true">
      <div
        className="absolute inset-0 animate-fade-in bg-[var(--overlay-backdrop)]"
        onClick={onClose}
      />
      <aside className="animate-drawer-in absolute right-0 top-0 flex h-full w-full max-w-drawer flex-col border-l border-border bg-surface-primary shadow-float">
        <header className="flex items-start justify-between gap-3 border-b border-border p-5">
          <div className="flex min-w-0 items-center gap-3">
            {user ? (
              <span className="relative shrink-0">
                <Avatar userId={user.id} initials={user.initials} name={user.name} size={44} />
                <span
                  title={user.availability.toLowerCase().replace('_', ' ')}
                  aria-label={user.availability.toLowerCase().replace('_', ' ')}
                  className="pointer-events-none absolute -right-0.5 -bottom-0.5 flex items-center justify-center"
                >
                  <AvailabilityGlyph status={user.availability} size="sm" />
                </span>
              </span>
            ) : (
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-secondary text-text-tertiary">
                …
              </span>
            )}
            <div className="min-w-0">
              <div className="truncate text-lg text-text-primary">{user?.name ?? 'Loading…'}</div>
              <div className="mt-1 text-xs text-text-tertiary">{user?.team.name ?? ''}</div>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded text-text-tertiary hover:bg-surface-secondary hover:text-text-primary"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-5">
          {user && (
            <>
              {/* Availability + capacity */}
              <div className="mb-5 rounded-lg border border-border bg-surface-secondary p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs text-text-tertiary">Availability</span>
                  <AvailabilityBadge status={user.availability} />
                </div>

                {(() => {
                  const { capacityPct, openPoints } = capacityFor(capacityMap, user);
                  if (user.availability === 'ON_LEAVE') {
                    return (
                      <p className="flex items-center gap-1.5 text-xs text-text-tertiary">
                        <PlaneIcon className="h-3 w-3" />
                        On leave
                      </p>
                    );
                  }
                  return (
                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-xs text-text-tertiary">
                        <span className="flex items-center gap-1">
                          <ZapIcon className="h-3 w-3" />
                          Capacity
                        </span>
                        <span>{openPoints} open pts</span>
                      </div>
                      <CapacityBar pct={capacityPct} />
                    </div>
                  );
                })()}
              </div>

              {/* Standup text */}
              {standup && (
                <div className="mb-5 space-y-2 rounded-lg border border-border bg-surface-secondary p-3 text-sm">
                  <p>
                    <span className="text-text-tertiary">Today: </span>
                    <span className="text-text-primary">{standup.today}</span>
                  </p>
                  <p>
                    <span className="text-text-tertiary">Yesterday: </span>
                    <span className="text-text-secondary">{standup.yesterday}</span>
                  </p>
                  {standup.blockers && (
                    <div className="flex items-start gap-2 rounded border border-danger-text/20 bg-danger-bg p-2 text-danger-text">
                      <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{standup.blockers}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Activity / score */}
              <div className="mb-5">
                <div className="mb-2 flex items-center justify-between">
                  <h3>Activity</h3>
                  <div className="flex gap-0.5 rounded-pill border border-border bg-surface-primary p-0.5">
                    {(['week', 'month', 'year'] as ActivityWindow[]).map((w) => (
                      <button
                        key={w}
                        onClick={() => setActivityWindow(w)}
                        className={`rounded-pill px-2 py-0.5 text-xs transition-colors duration-fast ${
                          activityWindow === w
                            ? 'bg-brand-600 text-white'
                            : 'text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {w === 'week' ? 'Week' : w === 'month' ? 'Month' : 'Year'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border bg-surface-secondary p-3">
                    <div className="mb-1 flex items-center gap-1.5 text-xs text-text-tertiary">
                      <CheckIcon className="h-3 w-3" />
                      Completed
                    </div>
                    <div className="text-2xl text-text-primary">{activity.tickets.length}</div>
                    <div className="text-xs text-text-tertiary">
                      {WINDOW_LABEL[activityWindow].toLowerCase()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-surface-secondary p-3">
                    <div className="mb-1 flex items-center gap-1.5 text-xs text-text-tertiary">
                      <TrendingUpIcon className="h-3 w-3" />
                      Score
                    </div>
                    <div className="text-2xl text-text-primary">{activity.score}</div>
                    <div className="text-xs text-text-tertiary">
                      Complexity pts, fallback by priority
                    </div>
                  </div>
                </div>

                {activity.tickets.length > 0 && (
                  <div className="mt-3 space-y-1">
                    {activity.tickets.slice(0, 5).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setOpenTicket(t as Ticket)}
                        className="flex w-full items-center gap-2 rounded border border-border bg-surface-primary p-2 text-left transition-colors duration-fast hover:border-border-strong hover:bg-surface-secondary"
                      >
                        <PriorityDot priority={t.priority} />
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            t.source === 'JIRA'
                              ? 'bg-info-bg text-info-text'
                              : 'bg-neutral-bg text-neutral-text'
                          }`}
                        >
                          {t.jiraKey || `INT-${t.id.slice(-4)}`}
                        </span>
                        <span className="truncate text-xs text-text-primary">{t.title}</span>
                        <span className="ml-auto shrink-0 text-xs text-text-tertiary">
                          +{(t as typeof t & { complexityPoints?: number | null }).complexityPoints ?? PRIORITY_SCORE[t.priority]}
                        </span>
                      </button>
                    ))}
                    {activity.tickets.length > 5 && (
                      <p className="text-xs text-text-tertiary">
                        +{activity.tickets.length - 5} more
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Tickets grouped by status */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3>Assigned tickets</h3>
                  <span className="text-xs text-text-tertiary">
                    {ticketsQuery.data?.length ?? 0} total
                  </span>
                </div>

                {ticketsQuery.isLoading && (
                  <div className="space-y-2">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="skeleton h-10 w-full" />
                    ))}
                  </div>
                )}

                {!ticketsQuery.isLoading && ticketsQuery.data?.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border bg-surface-primary p-4 text-center text-sm text-text-tertiary">
                    No tickets assigned.
                  </p>
                )}

                <div className="space-y-4">
                  {STATUS_ORDER.map((status) => {
                    const group = ticketsByStatus[status] ?? [];
                    if (group.length === 0) return null;
                    return (
                      <div key={status}>
                        <div className="mb-1.5 flex items-center justify-between text-xs text-text-tertiary">
                          <span>{STATUS_LABELS[status]}</span>
                          <span>{group.length}</span>
                        </div>
                        <div className="space-y-1.5">
                          {group.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setOpenTicket(t as Ticket)}
                              className="flex w-full items-start gap-2 rounded border border-border bg-surface-primary p-2 text-left transition-colors duration-fast hover:border-border-strong hover:bg-surface-secondary"
                            >
                              <div className="mt-1"><PriorityDot priority={t.priority} /></div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                      t.source === 'JIRA'
                                        ? 'bg-info-bg text-info-text'
                                        : 'bg-neutral-bg text-neutral-text'
                                    }`}
                                  >
                                    {t.jiraKey || `INT-${t.id.slice(-4)}`}
                                  </span>
                                  <span className="truncate text-sm text-text-primary">
                                    {t.title}
                                  </span>
                                </div>
                                {t.description && (
                                  <p className="mt-1 line-clamp-2 text-xs text-text-tertiary">
                                    {t.description}
                                  </p>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </aside>

      {openTicket && (
        <Suspense fallback={null}>
          <TicketDetailModal
            ticket={openTicket}
            onClose={() => setOpenTicket(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
