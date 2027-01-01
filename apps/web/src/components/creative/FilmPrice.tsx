'use client';

import { trpc } from '@/lib/trpc';

/** What pressing the button next to it will cost. Scenes that are already made are not charged again. */
export function FilmPrice({ projectId, className = '' }: { projectId: string; className?: string }) {
  const estimate = trpc.creative.production.estimate.useQuery({ projectId }, { retry: false, staleTime: 0, refetchOnMount: 'always' });
  const balance = trpc.user.creditBalance.useQuery();
  if (estimate.isFetching) return <p className={`text-xs text-[var(--noc-t5)] ${className}`}>Working out the price…</p>;
  if (estimate.error) return <p className={`text-xs text-[#e35d5d] ${className}`}>{estimate.error.message}</p>;
  if (!estimate.data) return null;
  const { remainingCredits } = estimate.data;
  const available = (balance.data as { balance?: number } | undefined)?.balance;
  return (
    <p className={`text-sm font-bold text-[var(--noc-t2)] ${className}`}>
      Price: {remainingCredits.toLocaleString()} credits
      {available !== undefined && available < remainingCredits && (
        <span className="block text-xs text-[#e35d5d]">
          You have {available.toLocaleString()}. Add {(remainingCredits - available).toLocaleString()} more, or the film will stop part-way.
        </span>
      )}
    </p>
  );
}
