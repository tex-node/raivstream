'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Card, statusLabel } from '@/app/academy/AcademyShell';
import { useUser } from '@/lib/auth';
import { useR16 } from '@/lib/r16';
import { startClassWork, stopClassWork, useClassWork } from '@/lib/classWork';
import { trpc } from '@/lib/trpc';

const BUTTON = 'rounded-lg px-3 py-2 text-xs font-black disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60';
const PLAIN = `${BUTTON} border border-[var(--noc-hairline)] text-[var(--noc-t1)]`;
const PRIMARY = `${BUTTON} bg-[var(--noc-blue)] text-white`;
const INPUT = 'w-28 rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-3 py-2 text-sm font-bold text-[var(--noc-t1)]';
const number = (value: number) => value.toLocaleString();
/** Whole credits only; anything else is not sent. */
const credits = (value: string) => (/^\d{1,8}$/.test(value.trim()) ? Number(value.trim()) : null);

/** Class credits on the class page: everything for the class's own instructor, one figure for a student, nothing for others. */
export function ClassCreditsCard({ classId, instructorId, viewerRole }: { classId: string; instructorId: string; viewerRole?: string | null }) {
  const { user } = useUser();
  const isR16 = useR16();
  if (!user || isR16) return null;
  if (user.id === instructorId) return <InstructorCredits classId={classId} />;
  if (viewerRole === 'STUDENT') return <StudentCredits classId={classId} userId={user.id} />;
  return null;
}

function StudentCredits({ classId, userId }: { classId: string; userId: string }) {
  const mine = trpc.classCredits.mine.useQuery({ classId }, { staleTime: 0 });
  const work = useClassWork();
  const on = work?.classId === classId && work.userId === userId;
  if (!mine.data) return null;
  const { open, limit, used, available, title } = mine.data;
  return (
    <Card>
      <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Class credits</p>
      {open && limit > 0 ? (
        <>
          <h2 className="text-2xl font-black tabular-nums">{number(available)} left</h2>
          <p className="mt-1 text-sm font-semibold text-[var(--noc-t4)]">You have used {number(used)} of your {number(limit)} limit.</p>
          {available < limit - used && (
            <p className="mt-1 text-sm font-semibold text-amber-400">The class itself has only {number(available)} left.</p>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm font-semibold text-[var(--noc-t4)]">
          {open ? 'Your instructor has not given you class credits yet.' : 'This class has no shared credits at the moment.'}
        </p>
      )}
      {on ? (
        <>
          <p className="mt-3 text-sm font-semibold text-[var(--noc-t3)]">Class work is on. Everything you make now is paid for by the class. Your own credits are not used unless you choose them.</p>
          <button onClick={stopClassWork} className={`mt-3 ${PLAIN}`}>Stop class work</button>
        </>
      ) : open && limit > 0 && (
        <>
          <p className="mt-3 text-sm font-semibold text-[var(--noc-t3)]">Turn this on before you start work for this class. What you start stays on the class&apos;s credits.</p>
          <button onClick={() => startClassWork({ classId, title, userId })} className={`mt-3 ${PRIMARY}`}>Use class credits for my work</button>
        </>
      )}
    </Card>
  );
}

function InstructorCredits({ classId }: { classId: string }) {
  const utils = trpc.useUtils();
  const overview = trpc.classCredits.overview.useQuery({ classId }, { staleTime: 0, refetchInterval: 60_000 });
  const refresh = () => Promise.all([utils.classCredits.invalidate(), utils.user.creditBalance.invalidate()]);
  const [amount, setAmount] = useState('');
  const [everyone, setEveryone] = useState('');
  // One id per amount typed, kept after a failure: pressing again after a lost connection cannot move the credits twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [ending, setEnding] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const topUp = trpc.classCredits.topUp.useMutation({
    onSuccess: () => { setAmount(''); setRequestId(crypto.randomUUID()); return refresh(); },
  });
  const setLimit = trpc.classCredits.setLimit.useMutation({ onSuccess: () => { setEveryone(''); return refresh(); } });
  const reset = trpc.classCredits.resetUsage.useMutation({ onSuccess: refresh });
  const close = trpc.classCredits.close.useMutation({ onSuccess: () => { setEnding(false); return refresh(); } });

  if (overview.isLoading) return <Card><p className="text-sm font-bold text-[var(--noc-t4)]">Loading class credits...</p></Card>;
  if (!overview.data) return <Card><p role="alert" className="text-sm font-bold text-red-400">{overview.error?.message ?? 'Class credits could not be loaded.'}</p></Card>;
  const data = overview.data;
  const adding = credits(amount);
  const limitForAll = credits(everyone);
  const active = data.students.filter((student) => student.active);
  const canSpend = data.status === 'OPEN' && !data.classOver;
  const error = topUp.error ?? setLimit.error ?? reset.error ?? close.error;

  return (
    <Card>
      <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Class credits</p>
      <h2 className="text-2xl font-black tabular-nums">{number(data.balance)} left</h2>
      {data.status === 'CLOSED' && <p className="text-sm font-bold text-amber-400">Ended. Unused credits went back to you.</p>}
      <p className="mt-1 text-sm font-semibold tabular-nums text-[var(--noc-t4)]">
        Added {number(data.added)} · Spent {number(data.spent)} · Returned to you {number(data.returned)}
      </p>

      {data.classOver ? (
        <p className="mt-3 text-sm font-semibold text-[var(--noc-t4)]">This class is over, so its credits can no longer be spent or added to.</p>
      ) : (
        <form
          className="mt-4"
          onSubmit={(event) => { event.preventDefault(); if (adding) topUp.mutate({ classId, amount: adding, requestId }); }}
        >
          <label htmlFor="class-credits-add" className="text-sm font-black">Add from your own credits</label>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input id="class-credits-add" inputMode="numeric" value={amount} className={INPUT} placeholder="0"
              onChange={(event) => { setAmount(event.target.value); setRequestId(crypto.randomUUID()); }} />
            <button disabled={!adding || adding > data.ownBalance || topUp.isPending} className={PRIMARY}>{topUp.isPending ? 'Adding...' : 'Add to class'}</button>
          </div>
          <p className="mt-2 text-xs font-semibold text-[var(--noc-t4)]">
            You have {number(data.ownBalance)}. {adding !== null && adding > data.ownBalance && <span className="text-amber-400">That is more than you have. </span>}
            <Link href="/credits" className="font-black text-[var(--noc-blue)] hover:underline">Buy a credit pack</Link>
          </p>
        </form>
      )}

      {data.students.length > 0 && data.status !== 'NONE' && (
        <div className="mt-5">
          <h3 className="text-sm font-black">Student limits</h3>
          <p className="text-xs font-semibold text-[var(--noc-t4)]">A limit is the most a student can spend. It does not set credits aside.</p>
          {canSpend && data.stillAllowed > data.balance && (
            <p className="mt-1 text-xs font-bold text-amber-400">Limits still allow {number(data.stillAllowed)}, but the class has {number(data.balance)}.</p>
          )}
          {active.length > 0 && canSpend && (
            <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (limitForAll !== null) setLimit.mutate({ classId, students: 'ALL', limit: limitForAll }); }}>
              <input aria-label="Limit for every student" inputMode="numeric" value={everyone} onChange={(event) => setEveryone(event.target.value)} className={INPUT} placeholder="Limit" />
              <button disabled={limitForAll === null || setLimit.isPending} className={PLAIN}>Set for everyone</button>
            </form>
          )}
          <ul className="mt-3 grid gap-2">
            {data.students.map((student) => (
              <li key={student.studentId} className="rounded-xl border border-[var(--noc-hairline)] p-3">
                <p className="font-black">{student.displayName} {!student.active && <span className="text-xs text-[var(--noc-t4)]">(no longer a student)</span>}</p>
                <p className="text-xs font-bold tabular-nums text-[var(--noc-t4)]">
                  {student.active && <>Used {number(student.used)} of {number(student.limit)} · </>}{number(student.spentInTotal)} spent in total
                </p>
                {student.active && canSpend && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StudentLimit key={student.limit} name={student.displayName} limit={student.limit} busy={setLimit.isPending}
                      save={(limit) => setLimit.mutate({ classId, students: [student.studentId], limit })} />
                    {student.used > 0 && (
                      <button disabled={reset.isPending} onClick={() => reset.mutate({ classId, studentId: student.studentId })} className={PLAIN} title="Starts this student's count again from 0. Credits already spent are not returned.">Start count again</button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm font-bold text-red-400">{error.message}</p>}

      {data.status !== 'NONE' && (
        <div className="mt-5 flex flex-wrap gap-2">
          <button onClick={() => setShowHistory((shown) => !shown)} aria-expanded={showHistory} className={PLAIN}>{showHistory ? 'Hide history' : 'Show history'}</button>
          {data.status === 'OPEN' && !ending && <button onClick={() => setEnding(true)} className={`${BUTTON} border border-red-500/40 text-red-400`}>End class credits</button>}
        </div>
      )}
      {ending && data.status === 'OPEN' && (
        <div className="mt-3 rounded-xl bg-amber-500/10 p-3">
          <p className="text-sm font-bold text-amber-300">Students can no longer spend, and the {number(data.balance)} unused credits come back to you.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button disabled={close.isPending} onClick={() => close.mutate({ classId })} className={`${BUTTON} bg-amber-400 text-[#172033]`}>{close.isPending ? 'Ending...' : 'End and return credits'}</button>
            <button onClick={() => setEnding(false)} className={PLAIN}>Cancel</button>
          </div>
        </div>
      )}
      {showHistory && <History classId={classId} />}
    </Card>
  );
}

function StudentLimit({ name, limit, busy, save }: { name: string; limit: number; busy: boolean; save: (limit: number) => void }) {
  const [value, setValue] = useState(String(limit));
  const next = credits(value);
  return (
    <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (next !== null) save(next); }}>
      <input aria-label={`Limit for ${name}`} inputMode="numeric" value={value} onChange={(event) => setValue(event.target.value)} className={INPUT} />
      <button disabled={busy || next === null || next === limit} className={PLAIN}>Save limit</button>
    </form>
  );
}

const TYPES: Record<string, string> = { TOP_UP: 'Added', SPEND: 'Spent', REFUND: 'Refunded', RETURN: 'Returned to you', LIMIT: 'Limit' };

function History({ classId }: { classId: string }) {
  const history = trpc.classCredits.history.useInfiniteQuery({ classId }, { getNextPageParam: (page) => page.nextCursor ?? undefined, staleTime: 0 });
  const rows = history.data?.pages.flatMap((page) => page.items) ?? [];
  if (history.isLoading) return <p className="mt-3 text-sm font-bold text-[var(--noc-t4)]">Loading history...</p>;
  if (history.error) return <p role="alert" className="mt-3 text-sm font-bold text-red-400">{history.error.message}</p>;
  return (
    <div className="mt-3">
      <ul className="divide-y divide-[var(--noc-hairline)]">
        {rows.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-3 py-2 text-xs font-semibold">
            <div className="min-w-0">
              <p className="font-black">{TYPES[row.type] ?? statusLabel(row.type)}{row.student ? ` · ${row.student}` : ''}</p>
              <p className="break-words text-[var(--noc-t4)]">{row.description}</p>
              <p className="text-[var(--noc-t4)]">{new Date(row.createdAt).toLocaleString()}</p>
            </div>
            <div className="flex-shrink-0 text-right tabular-nums">
              {row.amount !== 0 && <p className="font-black">{row.amount > 0 ? '+' : ''}{number(row.amount)}</p>}
              <p className="text-[var(--noc-t4)]">{number(row.balanceAfter)} left</p>
            </div>
          </li>
        ))}
      </ul>
      {history.hasNextPage && <button disabled={history.isFetchingNextPage} onClick={() => history.fetchNextPage()} className={PLAIN}>Show more</button>}
    </div>
  );
}
