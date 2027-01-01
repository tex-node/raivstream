'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { AcademyShell, Card, EmptyState, dateLabel, statusLabel } from '../../../../AcademyShell';

function tabForStage(stage?: string | null) {
  if (!stage) return 'overview';
  if (stage.includes('CHARACTER')) return 'characters';
  if (stage.includes('SCENE')) return 'scenes';
  if (stage.includes('STORYBOOK')) return 'storybook';
  if (stage.includes('IMAGE') || stage.includes('ASSET')) return 'assets';
  return 'story';
}

export default function AcademyAssignmentPage() {
  const params = useParams<{ classId: string; assignmentId: string }>();
  const { classId, assignmentId } = params;
  const utils = trpc.useUtils();
  const assignment = trpc.academy.getAssignment.useQuery({ assignmentId }, { enabled: Boolean(assignmentId) });
  const projects = trpc.academy.listStudentProjects.useQuery();
  const videos = trpc.academy.listStudentVideos.useQuery();
  const submit = trpc.academy.submitAssignment.useMutation({ onSuccess: () => utils.academy.getAssignment.invalidate({ assignmentId }) });
  const updateAssignment = trpc.academy.updateAssignment.useMutation({ onSuccess: () => { setDueInput(''); utils.academy.getAssignment.invalidate({ assignmentId }); } });
  const [projectId, setProjectId] = useState('');
  /** Null until the student chooses, so the video handed in before stays selected. */
  const [videoRef, setVideoRef] = useState<string | null>(null);
  const [submissionText, setSubmissionText] = useState('');
  const [dueInput, setDueInput] = useState('');

  const data: any = assignment.data?.assignment;
  const mySubmission: any = assignment.data?.mySubmission;
  const selectedProjectId = projectId || mySubmission?.projectId || '';
  const selectedVideoRef = videoRef ?? mySubmission?.submittedAssetId ?? '';
  const selectedVideo = videos.data?.find((video) => video.ref === selectedVideoRef);
  const viewerRole: string = assignment.data?.viewerRole ?? 'STUDENT';
  const isStaff = viewerRole === 'INSTRUCTOR' || viewerRole === 'TEACHING_ASSISTANT';
  const dueDate = data?.dueAt ? new Date(data.dueAt) : null;
  const pastDue = Boolean(dueDate && dueDate.getTime() < Date.now());
  // A revision request is the instructor asking for this work, so it reopens the door past the deadline — the same rule
  // `submitAssignment` enforces server-side.
  const revisionOpen = mySubmission?.status === 'REVISION_REQUESTED';
  const closed = Boolean(data && (data.status === 'CLOSED' || (pastDue && !revisionOpen)));
  const workspaceUrl = useMemo(() => {
    if (!selectedProjectId || !data) return '/story-playground';
    const tab = tabForStage(data.requiredWorkspaceStage);
    return `/story-playground/${selectedProjectId}?tab=${tab}&academyAssignment=${assignmentId}`;
  }, [assignmentId, data, selectedProjectId]);

  if (assignment.isLoading) return <AcademyShell title="Assignment"><EmptyState>Loading assignment...</EmptyState></AcademyShell>;
  if (assignment.error) return <AcademyShell title="Assignment unavailable"><EmptyState>{assignment.error.message}</EmptyState></AcademyShell>;
  if (!data) return null;

  // Adverts, phone videos and avatars are not Story Workspace projects, so an assignment with no workspace stage can be
  // handed in as a video, or as a link and notes.
  const needsProject = Boolean(data.requiredWorkspaceStage);
  const canSubmit = needsProject ? Boolean(selectedProjectId) : Boolean(selectedProjectId || selectedVideoRef || submissionText.trim());

  const rubric = Array.isArray(data.rubric) ? data.rubric : [];

  return (
    <AcademyShell title={data.title} subtitle={data.brief}>
      <div className="grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
        <div className="space-y-5">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-black uppercase text-[var(--noc-blue)]">{statusLabel(data.deliverableType)}</p>
                <h2 className="text-2xl font-black">Instructions</h2>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-black ${closed ? 'bg-red-500/10 text-red-400' : pastDue ? 'bg-amber-500/10 text-amber-400' : 'bg-amber-500/10 text-amber-400'}`}>
                {data.status === 'CLOSED' ? 'Closed' : pastDue ? `Closed ${dateLabel(data.dueAt)}` : `Due ${dateLabel(data.dueAt)}`}
              </span>
            </div>
            <p className="mt-4 whitespace-pre-wrap font-semibold leading-7 text-[var(--noc-t2)]">{data.instructions || data.brief}</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href={`/academy/classes/${classId}`} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Back to Class</Link>
              <Link href={workspaceUrl} className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Open Story Workspace</Link>
            </div>
          </Card>

          <Card>
            <p className="text-sm font-black uppercase text-[#2fbf71]">Submit Work</p>
            <h2 className="text-2xl font-black">{needsProject ? 'Attach Story Workspace Project' : 'Add Your Video and Notes'}</h2>
            <div className="mt-4 grid gap-3">
              <select value={selectedProjectId} onChange={(event) => setProjectId(event.target.value)} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-bold text-[var(--noc-t1)] outline-none focus:border-[var(--noc-blue)]">
                <option value="">{needsProject ? 'Choose a project' : 'No Story Workspace project (optional)'}</option>
                {(projects.data ?? []).map((project: any) => <option key={project.id} value={project.id}>{project.title}</option>)}
              </select>
              <label className="grid gap-1 text-sm font-bold text-[var(--noc-t3)]">
                Your video{needsProject ? ' (optional)' : ''}
                <select value={selectedVideoRef} onChange={(event) => setVideoRef(event.target.value)} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-bold text-[var(--noc-t1)] outline-none focus:border-[var(--noc-blue)]">
                  <option value="">No video</option>
                  {selectedVideoRef && !selectedVideo && <option value={selectedVideoRef}>The video you handed in before</option>}
                  {(videos.data ?? []).map((video) => <option key={video.ref} value={video.ref}>{`${video.title} · ${video.madeIn} · ${dateLabel(video.createdAt)}`}</option>)}
                </select>
              </label>
              {selectedVideo && <video key={selectedVideo.url} src={selectedVideo.url} poster={selectedVideo.thumbnailUrl ?? undefined} controls playsInline preload="metadata" className="max-h-96 w-full rounded-xl bg-black" />}
              <p className="text-sm font-semibold text-[var(--noc-t4)]">
                Your class teachers can watch the video you hand in, even if it is not public. To hand in a video from your phone, <Link href="/upload" className="underline">upload it first</Link> and untick Public to keep it out of the feed.
              </p>
              {videos.error && <p className="text-sm font-bold text-[var(--noc-magenta)]">Your videos could not be loaded. Refresh the page, or paste a link in the notes.</p>}
              <textarea value={submissionText} onChange={(event) => setSubmissionText(event.target.value)} placeholder={needsProject ? 'Add a creative statement, reflection, or notes for your instructor.' : 'Add the notes the instructions ask for. If your video is not on Raivstream, paste a link to it here.'} className="min-h-32 rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold text-[var(--noc-t1)] placeholder:text-[var(--noc-t6)] outline-none focus:border-[var(--noc-blue)]" />
              <div className="flex flex-wrap gap-3">
                <button
                  onClick={() => submit.mutate({ assignmentId, projectId: selectedProjectId || undefined, submittedAssetId: selectedVideoRef || null, submissionText: submissionText || undefined })}
                  disabled={submit.isPending || !canSubmit || closed}
                  className="rounded-xl bg-[#2fbf71] px-4 py-3 font-black text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2fbf71]/60"
                >
                  Submit Work
                </button>
                <Link href="/story-playground" className="rounded-xl bg-[#ffcf4a] px-4 py-3 font-black text-[#172033] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60">Create New Story</Link>
              </div>
              {closed && !isStaff && (
                <p className="rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">
                  {data.status === 'CLOSED'
                    ? 'This assignment is closed and is no longer accepting submissions.'
                    : `This assignment closed on ${dateLabel(data.dueAt)}. Ask your instructor for an extension.`}
                </p>
              )}
              {submit.error && <p className="text-sm font-bold text-[var(--noc-magenta)]">{submit.error.message}</p>}
            </div>
          </Card>

          {isStaff && (
            <Card>
              <p className="text-sm font-black uppercase text-[var(--noc-purple)]">Instructor Tools</p>
              <h2 className="text-2xl font-black">Deadline and status</h2>
              <p className="mt-1 text-sm font-semibold text-[var(--noc-t4)]">A closed assignment accepts no submissions; extending the deadline reopens it for everyone who is not mid-revision.</p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="grid gap-1">
                  <span className="text-xs font-black uppercase text-[var(--noc-t4)]">New deadline</span>
                  <input type="date" value={dueInput} onChange={(event) => setDueInput(event.target.value)} className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-3 py-2 font-bold text-[var(--noc-t1)]" />
                </label>
                <button
                  onClick={() => dueInput && updateAssignment.mutate({ assignmentId, dueAt: new Date(`${dueInput}T23:59:59`).toISOString() })}
                  disabled={!dueInput || updateAssignment.isPending}
                  className="rounded-xl bg-[var(--noc-blue)] px-4 py-3 text-sm font-black text-white disabled:opacity-40"
                >
                  Set deadline
                </button>
                <button onClick={() => updateAssignment.mutate({ assignmentId, dueAt: null })} disabled={updateAssignment.isPending} className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black text-[var(--noc-t1)] disabled:opacity-40">Clear deadline</button>
                <button
                  onClick={() => updateAssignment.mutate({ assignmentId, status: data.status === 'CLOSED' ? 'PUBLISHED' : 'CLOSED' })}
                  disabled={updateAssignment.isPending}
                  className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black text-[var(--noc-t1)] disabled:opacity-40"
                >
                  {data.status === 'CLOSED' ? 'Reopen' : 'Close'}
                </button>
              </div>
              {updateAssignment.error && <p className="mt-2 text-sm font-bold text-red-400">{updateAssignment.error.message}</p>}
            </Card>
          )}
        </div>

        <div className="space-y-5">
          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-magenta)]">Submission</p>
            {mySubmission ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-2xl font-black">{statusLabel(mySubmission.status)}</h2>
                  <span className="rounded-full bg-[var(--noc-blue)]/10 px-3 py-1 text-xs font-black text-[var(--noc-blue)]">Attempt {mySubmission.attemptNumber}</span>
                </div>
                <p className="mt-2 text-sm font-bold text-[var(--noc-t4)]">Submitted {dateLabel(mySubmission.submittedAt)}</p>
                {mySubmission.project && <Link href={`/story-playground/${mySubmission.project.id}?academyAssignment=${assignmentId}`} className="mt-4 block rounded-xl bg-[var(--noc-card)] p-4 font-black hover:ring-2 hover:ring-[var(--noc-blue)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">{mySubmission.project.title}</Link>}
                {mySubmission.instructorSummary && <p className="mt-4 rounded-xl bg-amber-500/10 p-4 font-semibold text-[var(--noc-t2)]">{mySubmission.instructorSummary}</p>}
                <Link href={`/academy/submissions/${mySubmission.id}`} className="mt-4 inline-block rounded-xl bg-[var(--noc-blue)] px-4 py-3 font-black text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--noc-blue)]/60">Open Feedback</Link>
              </div>
            ) : <EmptyState>No submission yet.</EmptyState>}
          </Card>

          <Card>
            <p className="text-sm font-black uppercase text-[var(--noc-purple)]">Rubric</p>
            <div className="mt-3 grid gap-2">
              {rubric.map((criterion: any) => (
                <div key={criterion.id} className="rounded-xl bg-[var(--noc-card)] p-3">
                  <div className="flex justify-between gap-2">
                    <p className="font-black">{criterion.title}</p>
                    <span className="text-sm font-black">{criterion.maximumPoints} pts</span>
                  </div>
                  <p className="mt-1 text-sm font-semibold text-[var(--noc-t4)]">{criterion.description}</p>
                </div>
              ))}
              {rubric.length === 0 && <EmptyState>No rubric provided.</EmptyState>}
            </div>
          </Card>
        </div>
      </div>
    </AcademyShell>
  );
}
