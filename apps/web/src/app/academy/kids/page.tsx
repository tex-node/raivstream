'use client';

import Link from 'next/link';
import { useState } from 'react';
import { trpc } from '@/lib/trpc';

/**
 * A child's assignments (2026-12-14).
 *
 * The R16 tie-in's student surface: their own work, in words a nine-year-old can act on, with one action — hand in a story.
 * It deliberately shows no roster, no other students, no class settings and no rubric: a child needs to know what is due and
 * whether it is done, not how the sausage is graded. When a teacher has marked the work the score appears, because children
 * ask for it and hiding it would make the app the only place a grade is secret.
 */
export default function KidsAssignmentsPage() {
  const utils = trpc.useUtils();
  const assignments = trpc.academy.myAssignments.useQuery();
  const projects = trpc.story.listMyProjects.useQuery({ limit: 20 });
  const submit = trpc.academy.submitAssignment.useMutation({
    onSuccess: () => utils.academy.myAssignments.invalidate(),
  });
  const [chosen, setChosen] = useState<Record<string, string>>({});

  const kidsProjects = (projects.data ?? []).filter((project: { audienceMode?: string }) => project.audienceMode === 'KIDS');
  const rows = assignments.data?.assignments ?? [];

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 text-[var(--noc-t1)]">
      <p className="text-sm font-black uppercase text-[var(--noc-blue)]">School</p>
      <h1 className="mt-2 text-3xl font-black">My assignments</h1>
      <p className="mt-2 font-semibold text-[var(--noc-t3)]">Pick an assignment, make a story, hand it in. Your teacher will tell you how you did.</p>

      {assignments.isLoading && <p className="mt-6 font-semibold text-[var(--noc-t3)]">Loading your work…</p>}
      {assignments.error && <p className="mt-6 rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{assignments.error.message}</p>}
      {assignments.data && rows.length === 0 && (
        <div className="mt-6 rounded-2xl bg-[var(--noc-card)] p-6">
          <p className="font-black">No assignments yet</p>
          <p className="mt-1 text-sm font-semibold text-[var(--noc-t3)]">When your teacher gives you work, it appears here.</p>
          <Link href="/story-playground" className="mt-4 inline-block rounded-xl bg-[var(--noc-blue)] px-4 py-3 text-sm font-black text-white">Make a story</Link>
        </div>
      )}

      <ol className="mt-6 grid gap-4">
        {rows.map((assignment: any) => {
          const submission = assignment.submission;
          const status: string = submission?.status ?? 'TODO';
          const done = status === 'SUBMITTED' || status === 'RESUBMITTED' || status === 'GRADED' || status === 'APPROVED';
          const graded = status === 'GRADED' || status === 'APPROVED';
          return (
            <li key={assignment.id} className="rounded-2xl bg-[var(--noc-card)] p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-black uppercase text-[var(--noc-t4)]">{assignment.class?.name ?? 'Class'}</p>
                  <p className="text-lg font-black">{assignment.title}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-black ${graded ? 'bg-emerald-500/15 text-emerald-300' : done ? 'bg-blue-500/15 text-blue-300' : assignment.pastDue ? 'bg-red-500/15 text-red-300' : 'bg-amber-500/15 text-amber-300'}`}>
                  {graded ? `Checked · ${Math.round(submission.score ?? 0)}/${assignment.maximumScore}` : done ? 'Handed in' : assignment.pastDue ? 'Overdue' : assignment.dueAt ? `Due ${new Date(assignment.dueAt).toLocaleDateString()}` : 'Open'}
                </span>
              </div>
              <p className="mt-2 text-sm font-semibold text-[var(--noc-t3)]">{assignment.brief}</p>

              {!done && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {kidsProjects.length > 0 ? (
                    <>
                      <select
                        value={chosen[assignment.id] ?? ''}
                        onChange={(event) => setChosen((current) => ({ ...current, [assignment.id]: event.target.value }))}
                        className="min-w-[14rem] flex-1 rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-bg)] px-3 py-2 text-sm font-semibold"
                      >
                        <option value="">Choose one of your stories</option>
                        {kidsProjects.map((project: any) => (
                          <option key={project.id} value={project.id}>{project.title}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => submit.mutate({ assignmentId: assignment.id, projectId: chosen[assignment.id] })}
                        disabled={!chosen[assignment.id] || submit.isPending}
                        className="rounded-xl bg-[var(--noc-blue)] px-4 py-2 text-sm font-black text-white disabled:opacity-40"
                      >
                        {submit.isPending ? 'Handing in…' : 'Hand in'}
                      </button>
                    </>
                  ) : (
                    <Link href="/story-playground" className="rounded-xl bg-[var(--noc-blue)] px-4 py-2 text-sm font-black text-white">Make a story first</Link>
                  )}
                </div>
              )}

              {done && !graded && <p className="mt-3 text-sm font-bold text-[var(--noc-t4)]">Waiting for your teacher to check it.</p>}
            </li>
          );
        })}
      </ol>

      {submit.error && <p className="mt-4 rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{submit.error.message}</p>}

      <Link href="/story-playground" className="mt-8 inline-block rounded-xl border border-[var(--noc-hairline)] px-4 py-3 font-black">Back to my stories</Link>
    </main>
  );
}
