'use client';

import {useState, useEffect, useRef} from 'react';
import { ChapterCritique } from '@/components/creative/ChapterCritique';
import { StoryGuide } from '@/components/story/StoryGuide';
import { engineLabel } from '@/lib/storyEngine';
import { Shell } from '@/components/layout/Shell';
import { Skeleton, EmptyState } from '@/components/mobile/primitives';
import { splitParagraphs } from '@/lib/mobileFormat';
import { useR16 } from '@/lib/r16';
import { trpc } from '@/lib/trpc';
import { useUser } from '@/lib/auth';
import { useTrackTab } from './useTrackTab';

/**
 * Story — design_handoff_raivstream_mobile, screen 3 of 8. Canonical:
 * /story-playground/[projectId]/story.
 *
 * Two known, documented deviations from the prototype (real-content reasons,
 * not fidelity shortcuts):
 * 1. The prototype hardcodes exactly two selectable mock paragraphs; here
 *    every real paragraph is selectable (single-select), since a real
 *    chapter's paragraph count is unbounded and the design's own
 *    interaction model generalizes cleanly (`sel` was already a single
 *    value, not per-item).
 * 2. The "Story health" card's four percentages (Premise/Character
 *    clarity/Conflict/Ending) are mock numbers in the prototype with no
 *    backing scoring endpoint in the current API — shipping them as real
 *    percentages would be fabricated data, so this card is omitted rather
 *    than faked. See docs/operations/mobile-ui-handoff-reconciliation.md.
 */

const STORY_ACTIONS = ['Develop this idea', 'Strengthen conflict', 'Explore another ending', 'Make this funnier', 'Increase tension'];

export function StoryScreen({ projectId }: { projectId: string }) {
  const { isLoaded, isSignedIn } = useUser();
  const isR16 = useR16();
  const [selected, setSelected] = useState<number | null>(null);
  useTrackTab(projectId, 'story');

  const workspaceQuery = trpc.story.getWorkspace.useQuery(
    { projectId },
    { enabled: Boolean(isLoaded && isSignedIn && projectId), staleTime: 0, refetchOnWindowFocus: true },
  );
  const utils = trpc.useUtils();
  // The read stays pure and says whether anything is missing; the client asks for the write. Bounded
  // to one chapter per open by the mutation itself, so a five-chapter legacy story costs one
  // extraction, not five, and the rest arrive as the creator navigates.
  const ensureContract = trpc.story.ensureStoryContract.useMutation({
    onSuccess: (result) => {
      if (result.extracted > 0) void utils.story.getWorkspace.invalidate({ projectId });
    },
  });
  const contractTriggered = useRef(false);
  const contractEvaluation = (workspaceQuery.data as {
    contractEvaluation?: { needsExtraction?: boolean; verdict?: string; reasons?: string[] };
  } | undefined)?.contractEvaluation;
  useEffect(() => {
    if (contractTriggered.current) return;
    if (!isLoaded || !isSignedIn || !projectId) return;
    if (!contractEvaluation?.needsExtraction) return;
    contractTriggered.current = true;
    ensureContract.mutate({ projectId });
  }, [contractEvaluation?.needsExtraction, isLoaded, isSignedIn, projectId, ensureContract]);

  const updateChapter = trpc.story.updateChapter.useMutation({
    onSuccess: () => {
      utils.story.getWorkspace.invalidate({ projectId });
      setEditingStory(false);
      setSuggestionRequested(false);
    },
    onError: (error) => {
      if (error.message.includes('Flagged')) setSuggestionRequested(true);
    },
  });
  const [editingStory, setEditingStory] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [suggestionRequested, setSuggestionRequested] = useState(false);
  const suggestRewrite = trpc.story.suggestStoryRewrite.useQuery(
    { text: editBody },
    { enabled: suggestionRequested, retry: false },
  );

  const applySuggestion = () => {
    const suggestion = suggestRewrite.data;
    if (!suggestion?.flaggedPhrase || !suggestion.safeRewrite) return;
    setEditBody((body) => body.split(suggestion.flaggedPhrase!).join(suggestion.safeRewrite!));
    setSuggestionRequested(false);
  };
  const rewriteParagraph = trpc.story.rewriteParagraph.useMutation({
    onSuccess: () => {
      utils.story.getWorkspace.invalidate({ projectId });
      setSelected(null);
    },
  });
  const continueStory = trpc.story.continueStory.useMutation({
    onSuccess: () => utils.story.getWorkspace.invalidate({ projectId }),
  });
  const completeStory = trpc.story.completeUnfinishedStory.useMutation({
    onSuccess: () => utils.story.getWorkspace.invalidate({ projectId }),
  });
  const regenerateStoryText = trpc.story.regenerateStoryText.useMutation({
    onSuccess: () => utils.story.getWorkspace.invalidate({ projectId }),
  });

  if (workspaceQuery.isLoading) {
    return (
      <Shell backHref={`/story-playground/${projectId}`} title="Story" activeTab="story" projectId={projectId}>
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton height={14} width="60%" />
          <Skeleton height={80} />
          <Skeleton height={80} />
        </div>
      </Shell>
    );
  }

  const project = (workspaceQuery.data as any)?.project;
  const summary = (workspaceQuery.data as any)?.summary;
  const chapters: any[] = project?.chapters ?? [];
  const latestChapter = chapters[chapters.length - 1] ?? null;
  const paragraphs = splitParagraphs(latestChapter?.body);
  const missingPictures = Math.max(0, (summary?.sceneCount ?? 0) - (summary?.readyImageCount ?? 0));
  const storyTruncated = Boolean(summary?.storyTruncated);

  return (
    <Shell backHref={`/story-playground/${projectId}`} title="Story" activeTab="story" projectId={projectId}>
      {/* Section 7: the app shell/workspace can be wide, but the reading
          column itself stays at an editorial width — a wide unconstrained
          text column is worse to read, not better, on a big screen. */}
      <div className="flex flex-col gap-[18px] px-[18px] pt-[18px] pb-8 lg:px-10 lg:py-10 lg:max-w-[760px] lg:mx-auto">
        {!latestChapter ? (
          <EmptyState title="No chapters yet" hint="Start writing from the project overview." />
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <span className="noc-label">
                  Chapter {latestChapter.chapterNumber} · {latestChapter.title}
                </span>
                {!isR16 && contractEvaluation && (
                  <span style={{ display: 'block', fontSize: 11.5, marginTop: 6, color: 'var(--noc-t6)' }}>
                    {contractEvaluation.verdict === 'unscored'
                      ? 'Completeness not checked yet — the story has not been read.'
                      : contractEvaluation.verdict === 'fail'
                        ? `Completeness: ${contractEvaluation.reasons?.[0] ?? 'failed'}`
                        : null}
                  </span>
                )}
                {!isR16 && engineLabel(latestChapter.providerMetadata) && (
                  <span
                    style={{ display: 'block', fontSize: 11.5, color: 'var(--noc-t6)', marginTop: 6 }}
                  >
                    {engineLabel(latestChapter.providerMetadata)}
                  </span>
                )}
                {!isR16 && (
                  <p style={{ fontSize: 12.5, color: 'var(--noc-t6)', marginTop: 6 }}>Tap any paragraph to direct it.</p>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!isR16 && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditTitle(latestChapter.title);
                      setEditBody(latestChapter.body ?? '');
                      setEditingStory(true);
                    }}
                    className="noc-btn-outline"
                    style={{ fontSize: 12.5, padding: '9px 13px', whiteSpace: 'nowrap' }}
                  >
                    Edit story
                  </button>
                )}
                {storyTruncated && (
                  <button
                    type="button"
                    onClick={() => regenerateStoryText.mutate({ projectId })}
                    disabled={regenerateStoryText.isPending}
                    className="noc-btn-outline"
                    style={{ fontSize: 12.5, padding: '9px 13px', whiteSpace: 'nowrap', color: '#e35d5d', borderColor: 'rgba(227,93,93,0.4)' }}
                  >
                    {regenerateStoryText.isPending ? 'Regenerating…' : 'Regenerate story'}
                  </button>
                )}
                {!isR16 && missingPictures > 0 && (
                  <button
                    type="button"
                    onClick={() => completeStory.mutate({ projectId })}
                    disabled={completeStory.isPending}
                    className="noc-btn-outline"
                    style={{ fontSize: 12.5, padding: '9px 13px', whiteSpace: 'nowrap', color: 'var(--noc-purple)', borderColor: 'rgba(178,90,217,0.4)' }}
                  >
                    {completeStory.isPending
                      ? 'Completing…'
                      : `Complete story (${missingPictures} picture${missingPictures === 1 ? '' : 's'} missing)`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => continueStory.mutate({ projectId })}
                  disabled={continueStory.isPending}
                  className="noc-btn-outline"
                  style={{ fontSize: 12.5, padding: '9px 13px', whiteSpace: 'nowrap' }}
                >
                  {continueStory.isPending ? 'Adding…' : '+ Add Chapter'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  className="noc-btn-outline"
                  style={{ fontSize: 12.5, padding: '9px 13px', whiteSpace: 'nowrap' }}
                >
                  {isR16 ? 'History' : 'Version history'}
                </button>
              </div>
            </div>

            {storyTruncated && !regenerateStoryText.isPending && (
              <div style={{ borderRadius: 12, padding: 11, background: 'rgba(227,93,93,0.1)', border: '1px solid rgba(227,93,93,0.3)' }}>
                <p style={{ fontSize: 13, margin: 0, color: '#e35d5d' }}>
                  This story text was cut off mid-sentence. Tap “Regenerate story” to draft it to completion — your scenes and pictures are kept.
                </p>
              </div>
            )}
            {regenerateStoryText.isPending && (
              <div style={{ borderRadius: 12, padding: 11, background: 'rgba(79,139,214,0.1)', border: '1px solid rgba(79,139,214,0.3)' }}>
                <p style={{ fontSize: 13, margin: 0, color: 'var(--noc-blue)' }}>Rewriting the full story…</p>
              </div>
            )}

            {editingStory && (
              <div style={{ borderRadius: 16, border: '1px solid rgba(178,90,217,0.35)', background: 'rgba(178,90,217,0.07)', padding: 14 }}>
                <span className="noc-label">Edit story</span>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="Story title"
                  style={{ marginTop: 8, width: '100%', borderRadius: 10, border: '1px solid rgba(233,233,237,0.14)', background: 'rgba(233,233,237,0.05)', color: 'var(--noc-t1)', fontSize: 14, padding: '10px 12px', outline: 'none' }}
                />
                <textarea
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  rows={18}
                  placeholder="Write the full story here…"
                  style={{ marginTop: 8, width: '100%', borderRadius: 10, border: '1px solid rgba(233,233,237,0.14)', background: 'rgba(233,233,237,0.05)', color: 'var(--noc-t1)', fontSize: 15, lineHeight: 1.6, padding: '12px', outline: 'none', resize: 'vertical', fontFamily: 'inherit' }}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    disabled={updateChapter.isPending}
                    onClick={() => updateChapter.mutate({ projectId, chapterId: latestChapter.id, title: editTitle, summary: latestChapter.summary ?? '', body: editBody })}
                    style={{ flex: 1, borderRadius: 10, border: 'none', background: 'var(--noc-purple)', padding: '10px 14px', fontSize: 13, fontWeight: 800, color: '#0B0D12', cursor: updateChapter.isPending ? 'default' : 'pointer', opacity: updateChapter.isPending ? 0.6 : 1 }}
                  >
                    {updateChapter.isPending ? 'Saving…' : 'Save story'}
                  </button>
                  <button
                    type="button"
                    disabled={suggestionRequested}
                    onClick={() => setSuggestionRequested(true)}
                    style={{ borderRadius: 10, border: '1px solid rgba(178,90,217,0.4)', background: 'rgba(178,90,217,0.08)', padding: '10px 14px', fontSize: 13, fontWeight: 700, color: 'var(--noc-purple)', cursor: suggestionRequested ? 'default' : 'pointer', opacity: suggestionRequested ? 0.6 : 1 }}
                  >
                    {suggestionRequested ? 'Checking…' : 'Suggest safe rewrite'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingStory(false)}
                    style={{ borderRadius: 10, border: '1px solid rgba(233,233,237,0.14)', background: 'transparent', padding: '10px 14px', fontSize: 13, fontWeight: 700, color: 'var(--noc-t1)', cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                </div>
                {updateChapter.error && (
                  <p style={{ fontSize: 12.5, color: '#e35d5d', margin: '8px 0 0' }}>{updateChapter.error.message}</p>
                )}
                {suggestRewrite.data?.flaggedPhrase && (
                  <div style={{ borderRadius: 10, marginTop: 10, padding: 10, background: 'rgba(227,93,93,0.1)', border: '1px solid rgba(227,93,93,0.3)' }}>
                    <p style={{ fontSize: 12.5, margin: 0, color: '#e35d5d' }}>
                      Flagged: “{suggestRewrite.data.flaggedPhrase}”
                    </p>
                    {suggestRewrite.data.safeRewrite ? (
                      <>
                        <p style={{ fontSize: 12.5, margin: '6px 0 0', color: 'var(--noc-t2)' }}>
                          Suggested fix: “{suggestRewrite.data.safeRewrite}”
                        </p>
                        <button
                          type="button"
                          onClick={applySuggestion}
                          style={{ marginTop: 8, borderRadius: 8, border: 'none', background: 'var(--noc-blue)', padding: '8px 12px', fontSize: 12.5, fontWeight: 800, color: '#0B0D12', cursor: 'pointer' }}
                        >
                          Apply fix
                        </button>
                      </>
                    ) : (
                      <p style={{ fontSize: 12.5, margin: '6px 0 0', color: 'var(--noc-t4)' }}>
                        No automatic replacement found — edit the flagged phrase above, then save.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {completeStory.data && (completeStory.data.generated > 0 || completeStory.data.failed > 0) && (
              <div
                style={{
                  borderRadius: 12,
                  padding: 11,
                  background: completeStory.data.failed > 0 ? 'rgba(227,93,93,0.1)' : 'rgba(79,139,214,0.1)',
                  border: `1px solid ${completeStory.data.failed > 0 ? 'rgba(227,93,93,0.3)' : 'rgba(79,139,214,0.3)'}`,
                }}
              >
                <p style={{ fontSize: 13, margin: 0, color: completeStory.data.failed > 0 ? '#e35d5d' : 'var(--noc-blue)' }}>
                  {completeStory.data.generated > 0
                    ? `Generated ${completeStory.data.generated} missing picture${completeStory.data.generated === 1 ? '' : 's'}.`
                    : ''}
                  {completeStory.data.failed > 0 ? ` ${completeStory.data.failed} could not be generated — open its Scene Director and retry.` : ''}
                  {completeStory.data.scenes
                    ?.filter((s: any) => s.status === 'FAILED')
                    .map((s: any) => s.title)
                    .join(', ')}
                </p>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {paragraphs.map((paragraph, i) => {
                const isSelected = selected === i;
                return (
                  <div key={i}>
                    <button
                      type="button"
                      disabled={isR16}
                      onClick={() => setSelected((s) => (s === i ? null : i))}
                      style={{
                        display: 'block',
                        width: '100%',
                        textAlign: 'left',
                        fontSize: 17,
                        lineHeight: 1.72,
                        color: 'var(--noc-t2)',
                        padding: '11px 12px',
                        borderRadius: 12,
                        border: 'none',
                        background: isSelected ? 'rgba(178,90,217,0.12)' : 'transparent',
                        cursor: isR16 ? 'default' : 'pointer',
                      }}
                    >
                      {paragraph}
                    </button>
                    {isSelected && !isR16 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '4px 12px 0' }}>
                        {!isR16 && <ChapterCritique projectId={projectId} />}
                        {STORY_ACTIONS.map((action) => (
                          <button
                            key={action}
                            type="button"
                            disabled={rewriteParagraph.isPending}
                            onClick={() => rewriteParagraph.mutate({ projectId, chapterId: latestChapter.id, paragraphIndex: i, directive: action })}
                            style={{
                              fontSize: 12.5,
                              padding: '9px 13px',
                              borderRadius: 999,
                              background: 'rgba(178,90,217,0.14)',
                              border: '1px solid rgba(178,90,217,0.32)',
                              color: 'var(--noc-lavender-tint)',
                              cursor: rewriteParagraph.isPending ? 'default' : 'pointer',
                              opacity: rewriteParagraph.isPending ? 0.5 : 1,
                            }}
                          >
                            {action}
                          </button>
                        ))}
                        {rewriteParagraph.isPending && (
                          <span style={{ fontSize: 12.5, color: 'var(--noc-t6)', alignSelf: 'center' }}>Rewriting…</span>
                        )}
                        {rewriteParagraph.error && (
                          <span style={{ fontSize: 12.5, color: '#e35d5d', alignSelf: 'center' }}>{rewriteParagraph.error.message}</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <StoryGuide
              kinds={['FINISH', 'ENDING', 'CLIFFHANGER']}
              projectId={projectId}
              onChanged={() => {
                setSelected(null);
                setEditingStory(false);
                void utils.story.getWorkspace.invalidate({ projectId });
                void utils.story.listChapterVersions.invalidate();
              }}
            />

            {showHistory && (
              <ChapterHistoryPanel projectId={projectId} chapterId={latestChapter.id} isR16={isR16} />
            )}
          </>
        )}
      </div>
    </Shell>
  );
}

/**
 * Phase 2 (R16-05) — chapter history. Shows earlier versions (newest first), lets
 * the writer preview one read-only, then restore it behind a confirm step. R16 copy
 * is deliberately simple; no technical terms.
 */
function ChapterHistoryPanel({ projectId, chapterId, isR16 }: { projectId: string; chapterId: string; isR16: boolean }) {
  const utils = trpc.useUtils();
  const list = trpc.story.listChapterVersions.useQuery({ projectId, chapterId });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const preview = trpc.story.getChapterVersion.useQuery({ versionId: selectedId ?? '' }, { enabled: !!selectedId });
  const restore = trpc.story.restoreChapterVersion.useMutation({
    onSuccess: () => {
      setConfirmingId(null);
      setSelectedId(null);
      utils.story.invalidate();
    },
  });

  const versions = list.data?.versions ?? [];
  const labelFor = (source: string) =>
    source === 'REWRITE_PARAGRAPH' ? 'A part was rewritten'
      : source === 'REGENERATE' ? 'The story was rewritten'
        : source === 'MANUAL' ? 'A version was restored'
          : source === 'HOMER' ? 'A suggestion from Homer was used'
          : 'The story was edited';

  return (
    <div style={{ borderRadius: 16, border: '1px solid rgba(233,233,237,0.14)', background: 'rgba(233,233,237,0.04)', padding: 14 }}>
      <span className="noc-label">{isR16 ? 'Earlier versions' : 'Version history'}</span>
      {versions.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--noc-t6)', marginTop: 8 }}>
          {isR16 ? 'No earlier versions yet.' : 'No versions recorded yet.'}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
          {versions.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => { setSelectedId(v.id); setConfirmingId(null); }}
              style={{
                textAlign: 'left',
                borderRadius: 10,
                border: `1px solid ${selectedId === v.id ? 'rgba(178,90,217,0.5)' : 'rgba(233,233,237,0.12)'}`,
                background: 'transparent',
                padding: '9px 12px',
                cursor: 'pointer',
              }}
            >
              <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--noc-t1)' }}>{labelFor(v.source)}</span>
              <span style={{ display: 'block', fontSize: 11.5, color: 'var(--noc-t6)' }}>{new Date(v.createdAt).toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}

      {selectedId && preview.data && (
        <div style={{ marginTop: 12 }}>
          <div style={{ maxHeight: 260, overflowY: 'auto', borderRadius: 10, border: '1px solid rgba(233,233,237,0.12)', background: 'rgba(0,0,0,0.15)', padding: 12 }}>
            <p style={{ fontSize: 13.5, lineHeight: 1.6, whiteSpace: 'pre-wrap', color: 'var(--noc-t2)', margin: 0 }}>{preview.data.body}</p>
          </div>
          {confirmingId === selectedId ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button
                type="button"
                disabled={restore.isPending}
                onClick={() => restore.mutate({ versionId: selectedId })}
                style={{ flex: 1, borderRadius: 10, border: 'none', background: 'var(--noc-purple)', padding: '10px 14px', fontSize: 13, fontWeight: 800, color: '#0B0D12', cursor: restore.isPending ? 'default' : 'pointer', opacity: restore.isPending ? 0.6 : 1 }}
              >
                {restore.isPending ? 'One moment…' : (isR16 ? 'Yes, use this one' : 'Confirm restore')}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingId(null)}
                style={{ borderRadius: 10, border: '1px solid rgba(233,233,237,0.14)', background: 'transparent', padding: '10px 14px', fontSize: 13, fontWeight: 700, color: 'var(--noc-t1)', cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingId(selectedId)}
              style={{ marginTop: 10, borderRadius: 10, border: '1px solid rgba(178,90,217,0.4)', background: 'rgba(178,90,217,0.08)', padding: '10px 14px', fontSize: 13, fontWeight: 700, color: 'var(--noc-purple)', cursor: 'pointer' }}
            >
              {isR16 ? 'Use this version' : 'Restore this version'}
            </button>
          )}
          {restore.error && <p style={{ fontSize: 12.5, color: '#e35d5d', marginTop: 6 }}>{restore.error.message}</p>}
        </div>
      )}
    </div>
  );
}
