'use client';

import { ClipTrim, FIELD } from '@/components/clips/ClipTrim';
import type { ClipLimits, DraftClip } from '@/lib/clipEditor';
import type { GuidePart } from '@raivstream/api/src/lib/clipEdit/guide';

const HELP: Record<GuidePart, { ask: string; example: string; film: string }> = {
  hook: { ask: 'Make someone stop in the first two seconds. Start in the middle.', example: 'I used to spend more on lunch than on transport.', film: 'Film yourself talking to the camera.' },
  cutaway: { ask: 'A few seconds that set the mood or cover the join. You can leave this out.', example: 'Leave empty if nobody speaks here.', film: 'An AI clip works well here.' },
  moment: { ask: 'Say what really happened to you.', example: 'So on Sunday I cooked once and packed five of these.', film: 'Film yourself doing it.' },
  proof: { ask: 'Show it working.', example: 'It is Wednesday. Look, the stew has not leaked into my bag.', film: 'Film the real thing. AI videos cannot be used as proof.' },
  honest: { ask: 'Say who it is not for, or what you would change.', example: 'They are not small. You need space in the fridge.', film: 'Film what you mean.' },
  next: { ask: 'Tell them what to do if they want it.', example: 'The size I use is in my caption.', film: 'Film yourself, or the product.' },
};

export interface LibraryVideo { source: string; title: string; madeIn: string; url: string; createdAt: string | Date; madeWithAi: boolean }

/** One part of the video: what to say, and the clip that shows it. */
export function UgcPart({
  id, name, number, optional, words, clip, video, videos, adding, duration, limits, onWords, onPick, onChange, onDuration,
}: {
  id: GuidePart;
  name: string;
  number: number;
  optional: boolean;
  words: string;
  clip: DraftClip | null;
  video?: LibraryVideo;
  videos: LibraryVideo[];
  adding: boolean;
  duration?: number;
  limits: ClipLimits;
  onWords: (words: string) => void;
  onPick: (source: string) => void;
  onChange: (change: Partial<DraftClip>) => void;
  onDuration: (seconds: number) => void;
}) {
  const help = HELP[id];
  // The chosen video may be older than the newest ones listed.
  const choices = video && !videos.includes(video) && !videos.some((item) => item.source === video.source) ? [video, ...videos] : videos;
  return (
    <li className="rounded-2xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] p-4">
      <h3 className="text-base font-bold text-[var(--noc-t1)]">{number}. {name}{optional && <span className="ml-2 text-sm font-normal text-[var(--noc-t5)]">Optional</span>}</h3>
      <p className="mt-1 text-sm text-[var(--noc-t4)]">{help.ask}</p>

      <label htmlFor={`${id}-words`} className="mb-1 mt-4 block text-xs text-[var(--noc-t4)]">What you say ({words.length}/{limits.maxCaptionLength})</label>
      <textarea
        id={`${id}-words`}
        rows={2}
        value={words}
        maxLength={limits.maxCaptionLength}
        placeholder={help.example}
        onChange={(event) => onWords(event.target.value)}
        className={`${FIELD} w-full resize-none`}
      />

      <label htmlFor={`${id}-clip`} className="mb-1 mt-3 block text-xs text-[var(--noc-t4)]">Video. {help.film}</label>
      <select
        id={`${id}-clip`}
        value={clip?.source ?? ''}
        disabled={adding}
        onChange={(event) => onPick(event.target.value)}
        className="mb-4 w-full rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-3 py-2.5 text-base text-[var(--noc-t1)]"
      >
        <option value="">{adding ? 'Adding…' : 'Choose a video'}</option>
        {clip && !video && <option value={clip.source}>Video not available</option>}
        {choices.map((item) => (
          <option key={item.source} value={item.source} disabled={id === 'proof' && item.madeWithAi}>
            {item.title}{item.madeWithAi ? ' (AI)' : ''}, {new Date(item.createdAt).toLocaleDateString()}
          </option>
        ))}
      </select>

      {clip && <ClipTrim key={clip.source} clip={clip} name={name} shape="PORTRAIT" video={video} duration={duration} limits={limits} onChange={onChange} onDuration={onDuration} />}
    </li>
  );
}
