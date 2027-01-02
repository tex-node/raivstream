'use client';

import { BUTTON, ClipTrim, FIELD } from '@/components/clips/ClipTrim';
import type { ClipLimits, ClipShape, DraftClip } from '@/lib/clipEditor';

/** One clip: see it, trim it, caption it and move it. */
export function ClipCard({
  clip, index, count, shape, video, duration, limits, onChange, onMove, onRemove, onDuration,
}: {
  clip: DraftClip;
  index: number;
  count: number;
  shape: ClipShape;
  video?: { title: string; madeIn: string; url: string };
  duration?: number;
  limits: ClipLimits;
  onChange: (change: Partial<DraftClip>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onDuration: (seconds: number) => void;
}) {
  const name = `clip ${index + 1}`;

  return (
    <li className="rounded-2xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="w-full min-w-0 truncate text-sm font-bold sm:w-auto sm:flex-1 text-[var(--noc-t1)]">
          {index + 1}. {video?.title ?? 'Video not available'}
          <span className="ml-2 font-normal text-[var(--noc-t5)]">{video?.madeIn}</span>
        </h3>
        <button type="button" className={BUTTON} disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${name} earlier`}>Earlier</button>
        <button type="button" className={BUTTON} disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${name} later`}>Later</button>
        <button type="button" className={BUTTON} onClick={onRemove} aria-label={`Remove ${name}`}>Remove</button>
      </div>

      <ClipTrim clip={clip} name={name} shape={shape} video={video} duration={duration} limits={limits} onChange={onChange} onDuration={onDuration}>
        <div>
          <label htmlFor={`${clip.key}-caption`} className="mb-1 block text-xs text-[var(--noc-t4)]">
            Caption (optional, {clip.caption.length}/{limits.maxCaptionLength})
          </label>
          <input
            id={`${clip.key}-caption`}
            value={clip.caption}
            maxLength={limits.maxCaptionLength}
            onChange={(event) => onChange({ caption: event.target.value })}
            className={`${FIELD} w-full`}
          />
        </div>
      </ClipTrim>
    </li>
  );
}
