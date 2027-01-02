/** The guided UGC page's draft. What makes a video complete is decided by the shared rules in clipEdit/guide. */

import { GUIDE_PARTS, guideProblems, type Guide, type GuidePart } from '@raivstream/api/src/lib/clipEdit/guide';
import { clipProblem, type ClipLimits, type DraftClip } from './clipEditor';

export interface UgcDraft extends Omit<Guide, 'clips'> {
  title: string;
  clips: Record<GuidePart, DraftClip | null>;
}

const each = <T,>(make: (id: GuidePart) => T) => Object.fromEntries(GUIDE_PARTS.map(({ id }) => [id, make(id)])) as Record<GuidePart, T>;

export const emptyUgc = (): UgcDraft => ({
  title: '',
  words: each(() => ''),
  clips: each(() => null),
  captions: true,
  paid: 'UNANSWERED',
  brand: '',
  usedIt: false,
  aiInUploads: false,
});

export const draftClip = (id: GuidePart, source: string, start: number, end: number): DraftClip =>
  ({ key: id, source, start: String(start), end: String(end), caption: '' });

export const fromGuide = (title: string, guide: Guide): UgcDraft => ({
  ...guide,
  title,
  clips: each((id) => { const clip = guide.clips[id]; return clip && draftClip(id, clip.source, clip.start, clip.end); }),
});

export const toGuide = ({ title: _title, ...draft }: UgcDraft): Guide => ({
  ...draft,
  clips: each((id) => { const clip = draft.clips[id]; return clip && { source: clip.source, start: Number(clip.start), end: Number(clip.end) }; }),
});

/** What stops the draft being saved. An unfinished one is fine, a half-typed trim is not. */
export function saveProblem(draft: UgcDraft, durations: Record<string, number>, limits: ClipLimits): string | null {
  if (!draft.title.trim()) return 'Write what the video is about.';
  const bad = GUIDE_PARTS.find(({ id }) => { const clip = draft.clips[id]; return clip && clipProblem(clip, durations[clip.source], limits); });
  return bad ? `Check the trim on ${bad.name}.` : null;
}

export const stillToDo = (draft: UgcDraft, isAi: (source: string) => boolean): string[] => guideProblems(toGuide(draft), isAi);
