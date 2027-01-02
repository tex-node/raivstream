'use client';

import { useRef, type ReactNode } from 'react';
import { clipProblem, clipSeconds, formatSeconds, type ClipLimits, type ClipShape, type DraftClip } from '@/lib/clipEditor';

const FRAME: Record<ClipShape, string> = {
  PORTRAIT: 'aspect-[9/16] w-36',
  SQUARE: 'aspect-square w-48',
  LANDSCAPE: 'aspect-video w-64',
};
export const FIELD = 'rounded-lg border border-[var(--noc-hairline)] bg-transparent px-3 py-2 text-base text-[var(--noc-t1)]';
export const BUTTON = 'min-h-[40px] rounded-lg border border-[var(--noc-hairline)] px-3 text-sm font-semibold text-[var(--noc-t2)] disabled:opacity-40';

/** See a clip and choose which part of it to keep. `children` sit under the trim. */
export function ClipTrim({
  clip, name, shape, video, duration, limits, onChange, onDuration, children,
}: {
  clip: DraftClip;
  /** How a screen reader names it, such as "clip 2". */
  name: string;
  shape: ClipShape;
  video?: { url: string };
  duration?: number;
  limits: ClipLimits;
  onChange: (change: Partial<DraftClip>) => void;
  onDuration: (seconds: number) => void;
  children?: ReactNode;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const playing = useRef(false);
  const problem = clipProblem(clip, duration, limits);

  const playPart = () => {
    if (!player.current) return;
    playing.current = true;
    player.current.currentTime = Number(clip.start) || 0;
    void player.current.play().catch(() => undefined);
  };
  /** Rounded down, so "now" at the very end is never past the end. */
  const now = () => (Math.floor((player.current?.currentTime ?? 0) * 100) / 100).toString();

  return (
    <div className="flex flex-col gap-4 sm:flex-row">
      {video ? (
        <div className="shrink-0">
          <div className={`relative overflow-hidden rounded-xl bg-black ${FRAME[shape]}`}>
            <video
              ref={player}
              src={video.url}
              controls
              playsInline
              preload="metadata"
              aria-label={`Preview of ${name}`}
              className="h-full w-full object-cover"
              onLoadedMetadata={(event) => {
                if (Number.isFinite(event.currentTarget.duration)) onDuration(event.currentTarget.duration);
                event.currentTarget.currentTime = Number(clip.start) || 0;
              }}
              onPause={() => { playing.current = false; }}
              onTimeUpdate={(event) => {
                if (playing.current && event.currentTarget.currentTime >= Number(clip.end)) event.currentTarget.pause();
              }}
            />
            {clip.caption.trim() && (
              <p className="pointer-events-none absolute inset-x-2 bottom-16 text-center text-[11px] leading-snug text-white">
                <span className="box-decoration-clone break-words bg-black/60 px-1">{clip.caption}</span>
              </p>
            )}
          </div>
          <button type="button" className={`${BUTTON} mt-2 w-full`} onClick={playPart} aria-label={`Play the part of ${name} you kept`}>
            Play this part
          </button>
        </div>
      ) : (
        <p className="text-sm text-[var(--noc-t4)]">This video was deleted or is no longer allowed. Remove it to carry on.</p>
      )}

      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap gap-4">
          {(['start', 'end'] as const).map((edge) => (
            <div key={edge}>
              <label htmlFor={`${clip.key}-${edge}`} className="mb-1 block text-xs text-[var(--noc-t4)]">
                {edge === 'start' ? 'Start' : 'End'} (seconds)
              </label>
              <div className="flex gap-2">
                <input
                  id={`${clip.key}-${edge}`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={duration}
                  step="any"
                  value={clip[edge]}
                  onChange={(event) => onChange({ [edge]: event.target.value })}
                  className={`${FIELD} w-24`}
                />
                {video && (
                  <button type="button" className={BUTTON} onClick={() => onChange({ [edge]: now() })} aria-label={`Set the ${edge} of ${name} to the moment shown`}>
                    Use this moment
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {problem
          ? <p className="text-sm font-semibold text-[var(--noc-pink-tint)]">{problem}</p>
          : (
            <p className="text-xs text-[var(--noc-t5)]">
              Keeping {formatSeconds(clipSeconds(clip))}{duration !== undefined && ` of ${formatSeconds(duration)}`}. Your original is not changed.
            </p>
          )}
        {children}
      </div>
    </div>
  );
}
