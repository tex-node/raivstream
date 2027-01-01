'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { AcademyShell, Card, EmptyState, dateLabel, statusLabel } from '../AcademyShell';
import { daysWaiting, filterQueue, isLate, queueSummary, sortQueue } from '@/lib/academyReviewQueue';

/**
 * The review queue (2026-12-13).
 *
 * `instructorDashboard` already counted what was waiting; this is where it gets answered. Every submission across the
 * classes the viewer reviews, oldest and late first, with two one-click outcomes (approve, request revision) and a link to
 * the full rubric page for the rest.
 *
 * Deliberately not a "grade these ten with one rubric" bulk action: grading is per-film, and batching it would record the
 * same scores for different work — the exact failure the rubric page was fixed for earlier today.
 */
export default function AcademyReviewPage() {
  const utils = trpc.useUtils();
  const queue = trpc.academy.reviewQueue.useQuery({});
  const review = trpc.academy.reviewSubmission.useMutation({ onSuccess: () => utils.academy.reviewQueue.invalidate() });
  const [filter, setFilter] = useState<string>('ALL');
  const [revisionFor, setRevisionFor] = useState<string | null>(null);
  const [note, setNote] = useState('');

  // Stable references: a fresh ?? [] on every render would make the memo dependencies change each time.
  const items = useMemo(() => queue.data?.items ?? [], [queue.data?.items]);
  const classes = useMemo(() => queue.data?.classes ?? [], [queue.data?.classes]);
  const summary = useMemo(() => queueSummary(items), [items]);
  const visible = useMemo(() => sortQueue(filterQueue(items, filter as never)), [items, filter]);

  if (queue.isLoading) return <AcademyShell title="Review Queue"><EmptyState>Loading submissions...</EmptyState></AcademyShell>;
  if (queue.error) return <AcademyShell title="Review Queue unavailable"><EmptyState>{queue.error.message}</EmptyState></AcademyShell>;

  const decide = (submissionId: string, status: 'APPROVED' | 'REVISION_REQUESTED', summaryText?: string) => {
    review.mutate({ submissionId, status, instructorSummary: summaryText || undefined });
    setRevisionFor(null);
    setNote('');
  };

  return (
    <AcademyShell title="Review Queue" subtitle="Submitted and resubmitted work across your classes, oldest first.">
      <div className="space-y-5">
        <Card>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Waiting</p><p className="text-3xl font-black">{summary.total}</p></div>
            <div><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Late</p><p className="text-3xl font-black text-amber-400">{summary.late}</p></div>
            <div><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Oldest wait</p><p className="text-3xl font-black">{summary.oldestDays}d</p></div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {(['ALL', 'LATE'] as const).map((value) => (
              <button
                key={value}
                onClick={() => setFilter(value)}
                className={`rounded-full px-3 py-1 text-xs font-black uppercase ${filter === value ? 'bg-[var(--noc-blue)] text-white' : 'border border-[var(--noc-hairline)] text-[var(--noc-t2)]'}`}
              >
                {value === 'LATE' ? `Late (${summary.late})` : `All (${summary.total})`}
              </button>
            ))}
            {classes.map((klass: any) => (
              <button
                key={klass.id}
                onClick={() => setFilter(klass.id)}
                className={`rounded-full px-3 py-1 text-xs font-black ${filter === klass.id ? 'bg-[var(--noc-blue)] text-white' : 'border border-[var(--noc-hairline)] text-[var(--noc-t2)]'}`}
              >
                {klass.title} ({summary.byClass[klass.id] ?? 0})
              </button>
            ))}
          </div>
        </Card>

        {review.error && <p className="rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{review.error.message}</p>}

        <div className="grid gap-3">
          {visible.map((item: any) => {
            const late = isLate(item);
            return (
              <Card key={item.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-black">{item.student?.displayName ?? 'Student'}</h2>
                      {late && <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-black uppercase text-amber-400">Late</span>}
                      <span className="rounded-full bg-[var(--noc-blue)]/10 px-2 py-0.5 text-[11px] font-black uppercase text-[var(--noc-blue)]">{statusLabel(item.status)}</span>
                      {item.submittedAssetId && <Link href={`/academy/submissions/${item.id}`} className="rounded-full bg-[#2fbf71]/10 px-2 py-0.5 text-[11px] font-black uppercase text-[#2fbf71]">Watch video</Link>}
                    </div>
                    <p className="mt-1 text-sm font-bold text-[var(--noc-t3)]">{item.assignment?.title} · {item.assignment?.class?.title}</p>
                    <p className="mt-1 text-xs font-bold text-[var(--noc-t4)]">
                      Submitted {dateLabel(item.submittedAt)} · waiting {daysWaiting(item)}d · attempt {item.attemptNumber}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => decide(item.id, 'APPROVED')} disabled={review.isPending} className="rounded-xl bg-[var(--noc-blue)] px-4 py-2 text-sm font-black text-white disabled:opacity-50">Approve</button>
                    <button onClick={() => { setRevisionFor(item.id); setNote(''); }} disabled={review.isPending} className="rounded-xl bg-[#ffcf4a] px-4 py-2 text-sm font-black text-[#172033] disabled:opacity-50">Request revision</button>
                    <Link href={`/academy/submissions/${item.id}`} className="rounded-xl border border-[var(--noc-hairline)] px-4 py-2 text-sm font-black text-[var(--noc-t1)]">Grade with rubric</Link>
                  </div>
                </div>
                {revisionFor === item.id && (
                  <div className="mt-3 rounded-xl bg-amber-500/10 p-3">
                    <textarea
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="What needs changing? The student sees this as the revision note."
                      className="min-h-20 w-full rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-3 py-2 text-sm font-semibold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)]"
                    />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button onClick={() => decide(item.id, 'REVISION_REQUESTED', note)} disabled={review.isPending || note.trim() === ''} className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-black text-[#172033] disabled:opacity-40">Send revision request</button>
                      <button onClick={() => setRevisionFor(null)} className="rounded-lg border border-[var(--noc-hairline)] px-3 py-1 text-xs font-black text-[var(--noc-t2)]">Cancel</button>
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
          {visible.length === 0 && <EmptyState>{items.length === 0 ? 'Nothing is waiting on you. New submissions appear here.' : 'No submissions match this filter.'}</EmptyState>}
        </div>
      </div>
    </AcademyShell>
  );
}
