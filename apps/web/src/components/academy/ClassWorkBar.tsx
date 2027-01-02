'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { useR16 } from '@/lib/r16';
import { trpc } from '@/lib/trpc';
import {
  allowOwnCreditsOnce, cancelOwnCredits, clearClassRefusal, stopClassWork, useClassRefusal, useClassWork, useOwnChoice,
} from '@/lib/classWork';

/** On every page while a student does class work: which class is paying, what is left, and what to do when it cannot pay. */
export function ClassWorkBar() {
  const { user, isLoaded } = useAuth();
  const isR16 = useR16();
  const pathname = usePathname();
  const work = useClassWork();
  const refusal = useClassRefusal();
  const ownChoice = useOwnChoice();
  const active = Boolean(work && user && work.userId === user.id && !isR16);
  const mine = trpc.classCredits.mine.useQuery(
    { classId: work?.classId ?? '' },
    { enabled: active, refetchInterval: 30_000, staleTime: 0 },
  );

  // Someone else signed in on this computer, signed out, or is no longer a student there.
  const ended = isLoaded && Boolean(work) && (user ? work!.userId !== user.id : true);
  const notAStudent = active && mine.data === null;
  useEffect(() => {
    if (ended || notAStudent) stopClassWork();
  }, [ended, notAStudent]);

  if (!user || isR16) return null;

  return (
    <>
      {active && pathname !== '/' && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 z-40 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-3 rounded-full border border-[var(--noc-hairline)] bg-[#151a2b] py-2 pl-4 pr-2 text-sm text-[var(--noc-t1)] shadow-lg md:bottom-4"
        >
          <span className="min-w-0 truncate"><strong>Class work:</strong> {work!.title}</span>
          <span className="flex-shrink-0 tabular-nums text-[var(--noc-t3)]">
            {ownChoice ? 'Next: your own credits' : mine.data ? `${mine.data.available.toLocaleString()} credits left` : '…'}
          </span>
          {ownChoice ? (
            <button onClick={cancelOwnCredits} className="flex-shrink-0 rounded-full border border-[var(--noc-hairline)] px-3 py-1 font-bold">Undo</button>
          ) : (
            <button onClick={stopClassWork} className="flex-shrink-0 rounded-full border border-[var(--noc-hairline)] px-3 py-1 font-bold">Stop</button>
          )}
        </div>
      )}

      {refusal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" onKeyDown={(event) => event.key === 'Escape' && clearClassRefusal()}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="class-refusal-title" aria-describedby="class-refusal-text" className="w-full max-w-md rounded-2xl border border-[var(--noc-hairline)] bg-[#151a2b] p-6 text-[var(--noc-t1)]">
            <h2 id="class-refusal-title" className="text-xl font-black">Class credits did not pay for this</h2>
            <p id="class-refusal-text" className="mt-2 text-sm text-[var(--noc-t3)]">{refusal.message}</p>
            {!refusal.kids && (
              <p className="mt-2 text-sm text-[var(--noc-t3)]">
                You can pay for this one with your own credits. Choose it here, then press the button on the page again.
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              {!refusal.kids && (
                <button onClick={() => allowOwnCreditsOnce(refusal.path)} className="rounded-xl border border-[var(--noc-hairline)] px-4 py-2 text-sm font-bold">Use my own credits for this</button>
              )}
              <button autoFocus onClick={clearClassRefusal} className="rounded-xl bg-[var(--noc-blue)] px-4 py-2 text-sm font-bold text-white">Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
