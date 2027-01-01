'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { AcademyShell, Card, EmptyState, dateLabel, statusLabel } from '../../AcademyShell';
import { entryFor as entryForCriterion, rubricTotals, toRubricScores } from '@/lib/academyGrading';

/**
 * The submission review surface (2026-12-12).
 *
 * WHAT WAS WRONG. The rubric was rendered read-only and the "Grade" button sent `maximumPoints` as the score for every
 * criterion — a perfect rubric, every time, for every student. The API supported per-criterion scores and notes from the
 * start (`reviewSubmission` upserts `AcademyRubricScore` rows); the UI simply never asked the instructor for them, so
 * "grading" recorded full marks regardless of the work.
 *
 * Now each criterion has a points input (bounded by its own maximum) and a note, the total is computed from what the
 * instructor entered, and grading is refused while any criterion is unscored — an ungraded criterion is a decision not
 * made, and silently scoring it as full marks is the bug this replaced. A teacher can still override the overall score,
 * because some assignments weight work outside the rubric.
 */
export default function AcademySubmissionPage() {
  const params = useParams<{ submissionId: string }>();
  const submissionId = params.submissionId;
  const utils = trpc.useUtils();
  const submission = trpc.academy.getSubmission.useQuery({ submissionId }, { enabled: Boolean(submissionId) });
  const addComment = trpc.academy.addComment.useMutation({ onSuccess: () => { setComment(''); utils.academy.getSubmission.invalidate({ submissionId }); } });
  const review = trpc.academy.reviewSubmission.useMutation({ onSuccess: () => { setGradeError(null); utils.academy.getSubmission.invalidate({ submissionId }); } });
  const [comment, setComment] = useState('');
  const [summary, setSummary] = useState('');
  const [score, setScore] = useState('');
  const [gradeError, setGradeError] = useState<string | null>(null);
  /** criterionId -> the instructor's entry, keyed by id so it survives re-renders and matches the saved rows. */
  const [entries, setEntries] = useState<Record<string, { score: string; notes: string }>>({});

  const data: any = submission.data;
  const rubric: any[] = useMemo(() => (Array.isArray(data?.assignment?.rubric) ? data.assignment.rubric : []), [data]);
  const savedRubricScores: any[] = data?.rubricScores ?? [];

  const entryFor = (criterion: any) => entryForCriterion(criterion, entries, savedRubricScores);
  const totals = rubricTotals(rubric, entries, savedRubricScores);
  const rubricTotal = totals.total;
  const rubricMaximum = totals.maximum;
  const unscored = totals.unscored;

  if (submission.isLoading) return <AcademyShell title="Submission"><EmptyState>Loading submission...</EmptyState></AcademyShell>;
  if (submission.error) return <AcademyShell title="Submission unavailable"><EmptyState>{submission.error.message}</EmptyState></AcademyShell>;
  if (!data) return null;

  const assignment = data.assignment;
  const project = data.project;
  const snapshot = data.snapshot ?? {};
  const reviewer = Boolean(data.reviewer);
  const video = data.video;
  const storyPages: any[] = data.storyPages ?? [];
  const hasStory = Boolean(project || snapshot.projectTitle);

  const setEntry = (criterion: any, patch: Partial<{ score: string; notes: string }>) => {
    setEntries((current) => ({ ...current, [criterion.id]: { ...entryForCriterion(criterion, current, savedRubricScores), ...patch } }));
  };

  const submitReview = (status: 'REVISION_REQUESTED' | 'APPROVED' | 'GRADED') => {
    setGradeError(null);

    if (status !== 'GRADED') {
      review.mutate({ submissionId, status, instructorSummary: summary || undefined, score: score ? Number(score) : undefined });
      return;
    }

    // A rubric with an unscored criterion is not a grade. Say which ones, rather than sending a silent full mark.
    if (rubric.length > 0 && unscored.length > 0) {
      setGradeError(`Score every rubric criterion first — ${unscored.map((criterion) => `“${criterion.title}”`).join(', ')}.`);
      return;
    }

    review.mutate({
      submissionId,
      status,
      instructorSummary: summary || undefined,
      score: score ? Number(score) : rubric.length > 0 ? rubricTotal : undefined,
      rubricScores: toRubricScores(rubric, entries, savedRubricScores),
    });
  };

  return (
    <AcademyShell title={assignment.title} subtitle={`${data.student.displayName} · ${statusLabel(data.status)}`}>
      <div className="grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Submitted Work</p>
                <h2 className="text-2xl font-black">{snapshot.projectTitle ?? project?.title ?? video?.title ?? 'Notes'}</h2>
              </div>
              <span className="rounded-full bg-[var(--noc-blue)]/10 px-3 py-1 text-xs font-black text-[var(--noc-blue)]">Attempt {data.attemptNumber}</span>
              {data.submittedAt && assignment.dueAt && new Date(data.submittedAt) > new Date(assignment.dueAt) && (
                <span className="rounded-full bg-amber-500/10 px-3 py-1 text-xs font-black text-amber-400">Late</span>
              )}
            </div>
            {video && (
              <div className="mt-4">
                <video src={video.url} poster={video.thumbnailUrl ?? undefined} controls playsInline preload="metadata" className="max-h-[70vh] w-full rounded-xl bg-black" />
                <p className="mt-2 text-sm font-bold text-[var(--noc-t4)]">{video.title} · {video.madeIn}</p>
              </div>
            )}
            {data.submittedAssetId && !video && <p className="mt-4 rounded-xl bg-amber-500/10 p-4 font-semibold text-[var(--noc-t2)]">The video handed in is no longer available. The student may have deleted it.</p>}
            {hasStory ? <div className="mt-4 grid gap-3 md:grid-cols-4">
              <div className="rounded-xl bg-[var(--noc-card)] p-3"><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Characters</p><p className="text-2xl font-black">{snapshot.characterCount ?? project?.characterMemory?.length ?? 0}</p></div>
              <div className="rounded-xl bg-[var(--noc-card)] p-3"><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Scenes</p><p className="text-2xl font-black">{snapshot.sceneCount ?? project?.sceneSeeds?.length ?? 0}</p></div>
              <div className="rounded-xl bg-[var(--noc-card)] p-3"><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Storybook</p><p className="text-2xl font-black">{snapshot.storybookReady ? 'Ready' : 'Open'}</p></div>
              <div className="rounded-xl bg-[var(--noc-card)] p-3"><p className="text-xs font-black uppercase text-[var(--noc-t4)]">Submitted</p><p className="text-sm font-black">{dateLabel(data.submittedAt)}</p></div>
            </div> : <p className="mt-3 text-sm font-bold text-[var(--noc-t4)]">Submitted {dateLabel(data.submittedAt)}</p>}
            {project && !reviewer && (
              <div className="mt-5 flex flex-wrap gap-3">
                <Link href={`/story-playground/${project.id}`} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Open Workspace</Link>
                <Link href={`/story-playground/${project.id}/storybook`} className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Open Storybook</Link>
              </div>
            )}
            {data.submissionText && <p className="mt-5 whitespace-pre-wrap rounded-xl bg-amber-500/10 p-4 font-semibold text-[var(--noc-t2)]">{data.submissionText}</p>}
          </Card>

          {reviewer && project && (
            <Card>
              <p className="text-sm font-black uppercase text-[var(--noc-purple)]">The Story</p>
              <div className="mt-4 grid gap-4">
                {storyPages.map((page) => (
                  <div key={page.id} className="overflow-hidden rounded-xl bg-[var(--noc-card)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {page.imageUrl && <img src={page.imageUrl} alt={page.title} loading="lazy" className="max-h-96 w-full object-contain" />}
                    <div className="p-4">
                      <p className="font-black">{page.title}</p>
                      <p className="mt-1 text-sm font-semibold text-[var(--noc-t3)]">{page.description}</p>
                    </div>
                  </div>
                ))}
                {(project.chapters ?? []).map((chapter: any) => (
                  <details key={chapter.id} className="rounded-xl bg-[var(--noc-card)] p-4">
                    <summary className="cursor-pointer font-black">{chapter.title}</summary>
                    <p className="mt-3 whitespace-pre-wrap font-semibold leading-7 text-[var(--noc-t2)]">{chapter.enhancedBody || chapter.body}</p>
                  </details>
                ))}
                {storyPages.length === 0 && (project.chapters ?? []).length === 0 && <EmptyState>This project has no story yet.</EmptyState>}
              </div>
            </Card>
          )}

          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-magenta)]">Contextual Comments</p>
            {reviewer && (
              <form onSubmit={(event) => { event.preventDefault(); if (comment.trim()) addComment.mutate({ submissionId, targetType: 'SUBMISSION', body: comment }); }} className="mt-4 grid gap-3">
                <textarea value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Add feedback for the student." className="min-h-28 rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]" />
                <button disabled={addComment.isPending} className="w-fit rounded-xl bg-[#b13b63] px-4 py-3 font-black text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-magenta)]/60">Add Comment</button>
              </form>
            )}
            <div className="mt-4 grid gap-3">
              {(data.comments ?? []).map((item: any) => (
                <div key={item.id} className="rounded-xl bg-[var(--noc-card)] p-4">
                  <p className="font-semibold text-[var(--noc-t2)]">{item.body}</p>
                  <p className="mt-2 text-xs font-bold text-[var(--noc-t4)]">{statusLabel(item.targetType)} · {item.author.displayName} · {dateLabel(item.createdAt)}</p>
                </div>
              ))}
              {(data.comments ?? []).length === 0 && <EmptyState>No comments yet.</EmptyState>}
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Instructor Review</p>
            {reviewer ? (
              <div className="mt-4 grid gap-3">
                <textarea value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="Overall feedback summary." className="min-h-28 rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]" />
                <input
                  value={score}
                  onChange={(event) => setScore(event.target.value)}
                  inputMode="decimal"
                  placeholder={rubric.length > 0 ? `Score (blank uses the rubric total: ${rubricTotal})` : 'Score, e.g. 88'}
                  className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-bold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]"
                />
                {gradeError && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{gradeError}</p>}
                <div className="grid gap-2">
                  <button onClick={() => submitReview('REVISION_REQUESTED')} className="rounded-xl bg-[#ffcf4a] px-4 py-3 font-black text-[#172033] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60">Request Revision</button>
                  <button onClick={() => submitReview('APPROVED')} className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Approve</button>
                  <button
                    onClick={() => submitReview('GRADED')}
                    disabled={review.isPending || (rubric.length > 0 && unscored.length > 0)}
                    className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60"
                  >
                    {rubric.length > 0 ? `Grade — ${rubricTotal}/${rubricMaximum}` : 'Grade'}
                  </button>
                </div>
                {review.error && <p className="text-sm font-bold text-red-400">{review.error.message}</p>}
              </div>
            ) : (
              <div className="mt-4 rounded-xl bg-amber-500/10 p-4 font-semibold text-[var(--noc-t2)]">{data.instructorSummary || 'Feedback will appear here after review.'}</div>
            )}
          </Card>

          <Card>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-sm font-black uppercase text-[var(--noc-purple)]">Rubric</p>
              {rubric.length > 0 && <p className="text-sm font-black text-[var(--noc-t3)]">{rubricTotal} / {rubricMaximum} pts</p>}
            </div>
            <div className="mt-3 grid gap-2">
              {rubric.map((criterion: any) => {
                const saved = data.rubricScores?.find((item: any) => item.criterionId === criterion.id);
                const value = entryFor(criterion);
                const maximum = Number(criterion.maximumPoints ?? 0);
                const numeric = Number(value.score);
                const overMaximum = value.score !== '' && Number.isFinite(numeric) && numeric > maximum;
                return (
                  <div key={criterion.id} className="rounded-xl bg-[var(--noc-card)] p-3">
                    <div className="flex justify-between gap-2">
                      <p className="font-black">{criterion.title}</p>
                      {!reviewer && <span className="text-sm font-black">{saved ? `${saved.score}/` : ''}{maximum} pts</span>}
                    </div>
                    {criterion.description && <p className="mt-1 text-sm font-semibold text-[var(--noc-t4)]">{criterion.description}</p>}
                    {reviewer ? (
                      <div className="mt-3 grid gap-2">
                        <label className="flex items-center gap-2 text-sm font-bold text-[var(--noc-t3)]">
                          <input
                            value={value.score}
                            onChange={(event) => setEntry(criterion, { score: event.target.value })}
                            inputMode="decimal"
                            aria-label={`${criterion.title} score out of ${maximum}`}
                            className="w-20 rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-2 py-1 font-bold text-[var(--noc-t1)] outline-none focus:border-[var(--noc-blue)]"
                          />
                          / {maximum} pts
                          {overMaximum && <span className="font-black text-amber-400">over maximum</span>}
                        </label>
                        <input
                          value={value.notes}
                          onChange={(event) => setEntry(criterion, { notes: event.target.value })}
                          placeholder="Note for this criterion (optional)"
                          className="rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-2 py-1 text-sm font-semibold text-[var(--noc-t2)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]"
                        />
                      </div>
                    ) : (
                      saved?.notes && <p className="mt-2 text-sm font-semibold text-[var(--noc-t4)]">{saved.notes}</p>
                    )}
                  </div>
                );
              })}
              {rubric.length === 0 && <EmptyState>No rubric attached.</EmptyState>}
            </div>
          </Card>
        </div>
      </div>
    </AcademyShell>
  );
}
