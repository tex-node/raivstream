'use client';

import Link from 'next/link';
import { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { AcademyShell, Card, EmptyState, dateLabel, statusLabel } from './AcademyShell';
import { useUser } from '@/lib/auth';

export default function AcademyHomePage() {
  const { isSignedIn, isLoaded } = useUser();
  const utils = trpc.useUtils();
  const student = trpc.academy.studentDashboard.useQuery(undefined, { enabled: isSignedIn });
  const instructor = trpc.academy.instructorDashboard.useQuery(undefined, { enabled: isSignedIn });
  const createTemplate = trpc.academy.createCourseFromTemplate.useMutation({ onSuccess: () => utils.academy.instructorDashboard.invalidate() });
  const joinClass = trpc.academy.joinClass.useMutation({ onSuccess: () => { setInviteCode(''); utils.academy.studentDashboard.invalidate(); } });
  const [inviteCode, setInviteCode] = useState('');

  if (!isLoaded) return <AcademyShell title="Academy"><EmptyState>Loading Academy...</EmptyState></AcademyShell>;
  if (!isSignedIn) {
    return (
      <AcademyShell title="Academy" subtitle="Sign in to join a class or run a filmmaking course.">
        <Link href="/sign-in" className="inline-block rounded-xl bg-[var(--noc-blue)] px-5 py-3 font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Sign In</Link>
      </AcademyShell>
    );
  }

  const memberships = student.data?.memberships ?? [];
  const instructorClasses = instructor.data?.classes ?? [];
  const awaitingReview = instructor.data?.awaitingReview ?? [];

  return (
    <AcademyShell title="Academy" subtitle="Courses and classes built around Story Workspace projects.">
      <div className="grid gap-5 lg:grid-cols-[1.2fr_.8fr]">
        <div className="space-y-5">
          <Card>
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Continue Learning</p>
                <h2 className="text-2xl font-black">My Classes</h2>
              </div>
              <Link href="/story-playground" className="rounded-xl bg-[#ffcf4a] px-4 py-3 text-sm font-black text-[#172033] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60">Open Story Workspace</Link>
            </div>
            <div className="mt-4 grid gap-3">
              {memberships.map((membership: any) => (
                <Link key={membership.id} href={`/academy/classes/${membership.class.id}`} className="rounded-xl bg-[var(--noc-card)] p-4 hover:ring-2 hover:ring-[var(--noc-blue)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-black">{membership.class.title}</h3>
                      <p className="text-sm font-bold text-[var(--noc-t4)]">{membership.class.course.title}</p>
                    </div>
                    <span className="rounded-full bg-[var(--noc-card)] px-3 py-1 text-xs font-black">{membership.progressPercent}% complete</span>
                  </div>
                </Link>
              ))}
              {memberships.length === 0 && <EmptyState>No active classes yet. Join with an invite code.</EmptyState>}
            </div>
          </Card>

          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-magenta)]">My Assignments</p>
            <h2 className="text-2xl font-black">Due and In Progress</h2>
            <div className="mt-4 grid gap-3">
              {memberships.flatMap((membership: any) => membership.class.assignments.map((assignment: any) => ({ assignment, klass: membership.class }))).slice(0, 8).map(({ assignment, klass }: any) => {
                const submission = assignment.submissions?.[0];
                return (
                  <Link key={assignment.id} href={`/academy/classes/${klass.id}/assignments/${assignment.id}`} className="rounded-xl border border-[var(--noc-hairline)] p-4 hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-black">{assignment.title}</h3>
                      <span className="rounded-full bg-[var(--noc-blue)]/10 px-3 py-1 text-xs font-black text-[var(--noc-blue)]">{submission ? statusLabel(submission.status) : 'Not Submitted'}</span>
                    </div>
                    <p className="mt-1 text-sm font-bold text-[var(--noc-t4)]">{klass.title} · Due {dateLabel(assignment.dueAt)}</p>
                  </Link>
                );
              })}
              {memberships.every((membership: any) => membership.class.assignments.length === 0) && <EmptyState>No assignments yet.</EmptyState>}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Join Class</p>
            <h2 className="text-2xl font-black">Invite Code</h2>
            <form onSubmit={(event) => { event.preventDefault(); if (inviteCode.trim()) joinClass.mutate({ inviteCode }); }} className="mt-4 flex gap-2">
              <input value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase())} placeholder="RAIV-ABC123" className="min-w-0 flex-1 rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-bold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]" />
              <button disabled={joinClass.isPending} className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Join</button>
            </form>
            {joinClass.error && <p className="mt-3 text-sm font-bold text-[var(--noc-magenta)]">{joinClass.error.message}</p>}
          </Card>

          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-purple)]">Instructor</p>
            <h2 className="text-2xl font-black">Run a Course</h2>
            <p className="mt-2 text-sm font-semibold text-[var(--noc-t4)]">Create a course from a template, then open Classes to start a class with it.</p>
            <div className="mt-4 grid gap-2">
              <button onClick={() => createTemplate.mutate({ template: 'creator' })} disabled={createTemplate.isPending} className="w-full rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Create the Creator Course (5 classes)</button>
              <button onClick={() => createTemplate.mutate({ template: 'filmmaking' })} disabled={createTemplate.isPending} className="w-full rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-black text-[var(--noc-t1)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Create the Filmmaking Course (4 weeks)</button>
            </div>
            {createTemplate.data && !createTemplate.isPending && (
              <p role="status" className="mt-3 text-sm font-bold text-[var(--noc-t2)]">
                Course created. <Link href="/academy/classes" className="text-[var(--noc-blue)] underline">Start a class with it</Link>
              </p>
            )}
            {createTemplate.error && <p role="alert" className="mt-3 text-sm font-bold text-[var(--noc-magenta)]">{createTemplate.error.message}</p>}
          </Card>

          <Card>
            <p className="text-sm font-black uppercase text-amber-400">Instructor Dashboard</p>
            <h2 className="text-2xl font-black">Review Queue</h2>
            <p className="mt-2 text-sm font-bold text-[var(--noc-t4)]">{awaitingReview.length} submissions awaiting review.</p>
            <Link href="/academy/review" className="mt-3 inline-block rounded-xl bg-[var(--noc-blue)] px-4 py-2 text-sm font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Open Review Queue</Link>
            <div className="mt-4 grid gap-2">
              {instructorClasses.slice(0, 4).map((klass: any) => (
                <Link key={klass.id} href={`/academy/classes/${klass.id}`} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-black hover:border-[var(--noc-blue)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">{klass.title}</Link>
              ))}
              {instructorClasses.length === 0 && <EmptyState>No instructor classes yet.</EmptyState>}
            </div>
          </Card>
        </div>
      </div>
    </AcademyShell>
  );
}
