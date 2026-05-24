import { useEffect, useState, type FormEvent } from 'react';
import { trpc } from '../lib/trpc';
import { useToast } from '../components/ui';
import { AlertIcon, CheckIcon, SpinnerIcon, ZapIcon } from '../components/icons';

export function WorkspaceSettingsPage() {
  const utils = trpc.useUtils();
  const toast = useToast();
  const orgQuery = trpc.org.current.useQuery();
  const [fullLoad, setFullLoad] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // Sync the input with whatever the server says once the query
  // resolves — but don't clobber user edits in-flight.
  useEffect(() => {
    if (orgQuery.data && fullLoad === '') {
      setFullLoad(String(orgQuery.data.fullLoadPoints));
    }
  }, [orgQuery.data, fullLoad]);

  const updateFullLoad = trpc.org.updateFullLoad.useMutation({
    onSuccess: async (data) => {
      setFullLoad(String(data.fullLoadPoints));
      setError(null);
      await utils.org.current.invalidate();
      await utils.org.capacities.invalidate();
      toast.push({ kind: 'success', title: 'Workspace updated' });
    },
    onError: (err) => setError(err.message),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = Number.parseInt(fullLoad, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 200) {
      setError('Enter a whole number between 1 and 200');
      return;
    }
    updateFullLoad.mutate({ fullLoadPoints: parsed });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <h1>Workspace settings</h1>
        <p className="mt-1 text-base text-text-secondary">
          Workspace-wide tuning. Changes apply to every team and member immediately.
        </p>
      </header>

      <section className="rounded-lg border border-border bg-surface-primary p-5">
        <div className="mb-1 flex items-center gap-2">
          <ZapIcon className="h-4 w-4 text-brand-600" />
          <h2>Capacity formula</h2>
        </div>
        <p className="mb-4 text-sm text-text-secondary">
          A member's capacity % is their open tickets' total complexity points divided by
          this threshold, capped at 100%. Set this so a typical "fully loaded" dev lands
          near the cap. Default is 15 — roughly 3 HIGH-priority tickets.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          {error && (
            <div className="flex items-start gap-2 rounded border border-danger-text/20 bg-danger-bg p-2 text-xs text-danger-text">
              <AlertIcon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {error}
            </div>
          )}

          <div className="flex items-center gap-2">
            <label
              htmlFor="full-load-points"
              className="text-sm text-text-secondary"
            >
              Full load (points)
            </label>
            <input
              id="full-load-points"
              type="number"
              min={1}
              max={200}
              value={fullLoad}
              onChange={(e) => setFullLoad(e.target.value)}
              disabled={orgQuery.isLoading}
              className="min-h-input w-24 rounded border border-border bg-surface-primary px-2 text-base text-text-primary"
            />
            <button
              type="submit"
              disabled={
                updateFullLoad.isPending ||
                orgQuery.isLoading ||
                fullLoad === String(orgQuery.data?.fullLoadPoints ?? '')
              }
              className="flex min-h-input items-center gap-1.5 rounded bg-brand-600 px-3 text-sm text-white hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {updateFullLoad.isPending ? (
                <SpinnerIcon className="h-4 w-4" />
              ) : (
                <CheckIcon className="h-4 w-4" />
              )}
              {updateFullLoad.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>

          {orgQuery.data && (
            <p className="text-xs text-text-tertiary">
              Quick reference at the current value:{' '}
              <strong>{orgQuery.data.fullLoadPoints} points</strong> = 100%.
              {' '}3 HIGH = {Math.round((15 / orgQuery.data.fullLoadPoints) * 100)}%,
              {' '}5 MEDIUM = {Math.round((15 / orgQuery.data.fullLoadPoints) * 100)}%.
            </p>
          )}
        </form>
      </section>
    </div>
  );
}
