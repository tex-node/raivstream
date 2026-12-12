'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { AcademyShell, Card, EmptyState } from '../../../AcademyShell';
import {
  DELIVERABLE_TYPES,
  WORKSPACE_STAGES,
  blankAssignmentDraft,
  blankCriterion,
  rubricTotal,
  toCreateAssignmentInput,
  validateAssignmentDraft,
  type AssignmentDraft,
  type RubricDraft,
} from '@/lib/academyAuthoring';

/**
 * Assignment authoring (2026-12-12).
 *
 * Before this page, `academy.createAssignment` existed and was called from nowhere: a teacher could only press "Add
 * Template Assignments" and accept the filmmaking course's briefs and rubric. This is the form that lets a teacher write
 * their own brief, deadline and rubric — and, because publishing notifies every active student, it offers "save draft"
 * as a first-class action instead of publishing on the first button press.
 */
export default function NewAcademyAssignmentPage() {
  const params = useParams<{ classId: string }>();
  const classId = params.classId;
  const router = useRouter();
  const utils = trpc.useUtils();
  const klass = trpc.academy.getClass.useQuery({ classId }, { enabled: Boolean(classId) });
  const create = trpc.academy.createAssignment.useMutation({
    onSuccess: () => {
      utils.academy.getClass.invalidate({ classId });
      router.push(`/academy/classes/${classId}`);
    },
  });

  const [draft, setDraft] = useState<AssignmentDraft>(blankAssignmentDraft);
  const [criteria, setCriteria] = useState<RubricDraft[]>([blankCriterion()]);
  const [errors, setErrors] = useState<string[]>([]);

  if (klass.isLoading) return <AcademyShell title="New assignment"><EmptyState>Loading class...</EmptyState></AcademyShell>;
  if (klass.error) return <AcademyShell title="Class unavailable"><EmptyState>{klass.error.message}</EmptyState></AcademyShell>;
  if (!klass.data) return null;

  const data: any = klass.data;
  const canAuthor = data.viewerRole === 'INSTRUCTOR' || data.viewerRole === 'TEACHING_ASSISTANT';

  if (!canAuthor) {
    return (
      <AcademyShell title="New assignment" subtitle={data.title}>
        <Card>
          <p className="font-semibold text-[var(--noc-t2)]">Only an instructor or teaching assistant can add assignments to this class.</p>
          <Link href={`/academy/classes/${classId}`} className="mt-4 inline-block rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Back to Class</Link>
        </Card>
      </AcademyShell>
    );
  }

  const total = rubricTotal(criteria);
  const lessons: any[] = (data.course?.modules ?? []).flatMap((module: any) => module.lessons ?? []);

  const setCriterion = (index: number, patch: Partial<RubricDraft>) => {
    setCriteria((current) => current.map((criterion, i) => (i === index ? { ...criterion, ...patch } : criterion)));
  };

  const submit = (status: 'DRAFT' | 'PUBLISHED') => {
    const next = { ...draft, status };
    const found = validateAssignmentDraft(next, criteria);
    setErrors(found);
    if (found.length > 0) return;
    create.mutate(toCreateAssignmentInput(classId, next, criteria) as any);
  };

  const field = 'rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]';

  return (
    <AcademyShell title="New assignment" subtitle={`${data.title} · ${data.course.title}`}>
      <div className="grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
        <div className="space-y-5">
          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-magenta)]">Brief</p>
            <h2 className="text-2xl font-black">What students are asked to make</h2>
            <div className="mt-4 grid gap-3">
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Title</span>
                <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="Hero’s first film" className={field} />
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Brief (shown in the assignment list)</span>
                <textarea value={draft.brief} onChange={(event) => setDraft({ ...draft, brief: event.target.value })} placeholder="One sentence on what to make and why." className={`min-h-24 ${field}`} />
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Instructions (optional)</span>
                <textarea value={draft.instructions} onChange={(event) => setDraft({ ...draft, instructions: event.target.value })} placeholder="Steps, constraints, what to hand in." className={`min-h-32 ${field}`} />
              </label>
            </div>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-black uppercase text-[var(--noc-purple)]">Rubric</p>
                <h2 className="text-2xl font-black">{total} points across {criteria.length} criteria</h2>
              </div>
              <button onClick={() => setCriteria((current) => [...current, blankCriterion()])} className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 text-sm font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Add Criterion</button>
            </div>
            <div className="mt-4 grid gap-3">
              {criteria.map((criterion, index) => (
                <div key={index} className="rounded-xl bg-[var(--noc-card)] p-3">
                  <div className="grid gap-2 md:grid-cols-[1fr_7rem_auto] md:items-end">
                    <label className="grid gap-1">
                      <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Criterion {index + 1}</span>
                      <input value={criterion.title} onChange={(event) => setCriterion(index, { title: event.target.value })} placeholder="Story and structure" className={field} />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Points</span>
                      <input value={criterion.maximumPoints} onChange={(event) => setCriterion(index, { maximumPoints: event.target.value })} inputMode="decimal" className={field} />
                    </label>
                    <button
                      onClick={() => setCriteria((current) => current.filter((_, i) => i !== index))}
                      disabled={criteria.length === 1}
                      className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black text-[var(--noc-t2)] disabled:opacity-40"
                    >
                      Remove
                    </button>
                  </div>
                  <label className="mt-2 grid gap-1">
                    <span className="text-xs font-black uppercase text-[var(--noc-t4)]">What “good” looks like (optional)</span>
                    <input value={criterion.description} onChange={(event) => setCriterion(index, { description: event.target.value })} placeholder="Clear premise, conflict and resolution." className={field} />
                  </label>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Delivery</p>
            <div className="mt-4 grid gap-3">
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Deliverable</span>
                <select value={draft.deliverableType} onChange={(event) => setDraft({ ...draft, deliverableType: event.target.value })} className={field}>
                  {DELIVERABLE_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Workspace tab to work in</span>
                <select value={draft.requiredWorkspaceStage} onChange={(event) => setDraft({ ...draft, requiredWorkspaceStage: event.target.value })} className={field}>
                  {WORKSPACE_STAGES.map((stage) => <option key={stage.value} value={stage.value}>{stage.label}</option>)}
                </select>
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Due date (optional)</span>
                <input type="date" value={draft.dueAt} onChange={(event) => setDraft({ ...draft, dueAt: event.target.value })} className={field} />
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Maximum score (blank = rubric total)</span>
                <input value={draft.maximumScore} onChange={(event) => setDraft({ ...draft, maximumScore: event.target.value })} inputMode="decimal" placeholder={String(total || 100)} className={field} />
              </label>
              <label className="flex items-center gap-3 font-bold text-[var(--noc-t2)]">
                <input type="checkbox" checked={draft.allowResubmission} onChange={(event) => setDraft({ ...draft, allowResubmission: event.target.checked })} className="h-5 w-5" />
                Allow resubmission after a revision request
              </label>
              <label className="grid gap-1">
                <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Maximum attempts (optional)</span>
                <input value={draft.maximumAttempts} onChange={(event) => setDraft({ ...draft, maximumAttempts: event.target.value })} inputMode="numeric" placeholder="Unlimited" className={field} />
              </label>
            </div>
          </Card>

          <Card>
            {lessons.length > 0 && <p className="mb-3 text-xs font-bold text-[var(--noc-t4)]">Attach to a lesson later from the class page if you want it on the roadmap.</p>}
            {errors.length > 0 && (
              <ul role="alert" className="mb-3 grid gap-1 rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">
                {errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            )}
            <div className="grid gap-2">
              <button onClick={() => submit('PUBLISHED')} disabled={create.isPending} className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">
                Publish Assignment
              </button>
              <button onClick={() => submit('DRAFT')} disabled={create.isPending} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-black text-[var(--noc-t1)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">
                Save Draft
              </button>
              <p className="text-xs font-bold text-[var(--noc-t4)]">Publishing notifies every active student in the class. A draft stays visible only to instructors.</p>
            </div>
            {create.error && <p className="mt-3 text-sm font-bold text-red-400">{create.error.message}</p>}
            <Link href={`/academy/classes/${classId}`} className="mt-3 inline-block text-sm font-black text-[var(--noc-blue)] underline">Cancel</Link>
          </Card>
        </div>
      </div>
    </AcademyShell>
  );
}
