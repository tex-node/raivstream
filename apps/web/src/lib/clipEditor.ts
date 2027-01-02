/** The clip editor's own sums and wording. The server checks everything again. */

export type ClipShape = 'PORTRAIT' | 'SQUARE' | 'LANDSCAPE';

/** Times stay as typed until saving, so "1." is not rewritten while someone is typing. */
export interface DraftClip {
  key: string;
  source: string;
  start: string;
  end: string;
  caption: string;
}

export interface Draft {
  title: string;
  shape: ClipShape;
  clips: DraftClip[];
}

export interface ClipLimits {
  maxClips: number;
  maxTotalSeconds: number;
  minClipSeconds: number;
  maxCaptionLength: number;
  maxTitleLength: number;
}

export const emptyDraft = (): Draft => ({ title: 'My video', shape: 'PORTRAIT', clips: [] });

export const clipSeconds = (clip: Pick<DraftClip, 'start' | 'end'>): number => {
  const length = clip.start.trim() && clip.end.trim() ? Number(clip.end) - Number(clip.start) : 0;
  return Number.isFinite(length) && length > 0 ? length : 0;
};

export const draftSeconds = (clips: DraftClip[]): number => clips.reduce((sum, clip) => sum + clipSeconds(clip), 0);

export const formatSeconds = (seconds: number): string => {
  const tenths = Math.round(seconds * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = ((tenths % 600) / 10).toFixed(1);
  return minutes > 0 ? `${minutes} min ${rest} s` : `${rest} s`;
};

export function moveClip(clips: DraftClip[], from: number, by: -1 | 1): DraftClip[] {
  const to = from + by;
  if (!clips[from] || !clips[to]) return clips;
  const next = [...clips];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

/** What stops this clip being used, or null. `duration` is unknown when the browser cannot read the file. */
export function clipProblem(clip: DraftClip, duration: number | undefined, limits: ClipLimits): string | null {
  if (!clip.start.trim() || !clip.end.trim() || Number(clip.start) < 0) return 'Enter a start and an end.';
  if (clipSeconds(clip) < limits.minClipSeconds - 0.001) return 'The end must be at least half a second after the start.';
  if (duration !== undefined && Number(clip.end) > duration + 0.05) return `This video is only ${formatSeconds(duration)} long.`;
  return null;
}

export function draftProblem(draft: Draft, durations: Record<string, number>, limits: ClipLimits): string | null {
  if (!draft.title.trim()) return 'Give the video a name.';
  if (draft.clips.length === 0) return 'Add at least one clip.';
  const bad = draft.clips.findIndex((clip) => clipProblem(clip, durations[clip.source], limits));
  if (bad >= 0) return `Check the trim on clip ${bad + 1}.`;
  if (draftSeconds(draft.clips) > limits.maxTotalSeconds + 0.001) return `The video can be up to ${limits.maxTotalSeconds / 60} minutes long. Trim or remove a clip.`;
  return null;
}

export const toInput = (draft: Draft) => ({
  title: draft.title,
  shape: draft.shape,
  clips: draft.clips.map(({ source, start, end, caption }) => ({ source, start: Number(start), end: Number(end), caption })),
});

/** The first thing wrong, in words: rule failures arrive as a list beside an unreadable message. */
export function errorText(error: { message: string; data?: unknown }): string {
  const fields = (error.data as { zodError?: { fieldErrors?: Record<string, string[]> } } | null | undefined)?.zodError?.fieldErrors;
  return Object.values(fields ?? {}).flat()[0] ?? error.message;
}

/** Links to private videos last ten minutes, so an open page gets new ones before that. */
export const LINK_REFRESH_MS = 8 * 60_000;

/** Null when this browser cannot open the file, which some phone videos do. The export may still manage it. */
export const readDuration = (url: string) => new Promise<number | null>((resolve) => {
  const video = document.createElement('video');
  const finish = (value: number | null) => { clearTimeout(timer); video.removeAttribute('src'); resolve(value); };
  const timer = setTimeout(() => finish(null), 15_000);
  video.preload = 'metadata';
  video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? video.duration : null);
  video.onerror = () => finish(null);
  video.src = url;
});
