/** What a clip edit may contain. Shared by saving, exporting and the editor page (which gets the limits from the server). */

import { createHash } from 'node:crypto';
import { z } from 'zod';

export const CLIP_LIMITS = {
  maxClips: 20,
  /** Exports share one worker with every other film, so they stay short. */
  maxTotalSeconds: 180,
  minClipSeconds: 0.5,
  maxCaptionLength: 120,
  maxTitleLength: 80,
  maxEdits: 50,
  maxExportsPerDay: 20,
} as const;

export const CLIP_SHAPES = ['PORTRAIT', 'SQUARE', 'LANDSCAPE'] as const;

/** Changing how an edit is drawn must make a new file, so the version is part of the fingerprint. */
const RENDERER_VERSION = 'clip-edit-v1';

// The caption font has no emoji, and would print an empty box. ©, ® and ™ count as pictographs but are in it.
const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

const oneLine = (value: string) => value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const hundredths = (value: number) => Math.round(value * 100) / 100;
const seconds = z.number().finite().min(0).max(4 * 60 * 60).transform(hundredths);

const clipSchema = z
  .object({
    /** "upload:abc": which of the person's own videos. Never an address. */
    source: z.string().min(3).max(100),
    start: seconds,
    end: seconds,
    caption: z
      .string()
      .max(CLIP_LIMITS.maxCaptionLength, `A caption can have up to ${CLIP_LIMITS.maxCaptionLength} characters.`)
      .transform(oneLine)
      .refine((text) => !EMOJI.test(text), 'Captions cannot show emoji. Please use words.'),
  })
  .refine((clip) => hundredths(clip.end - clip.start) >= CLIP_LIMITS.minClipSeconds, 'Each clip must be at least half a second long.');

export type EditClip = z.output<typeof clipSchema>;
export type ClipShape = (typeof CLIP_SHAPES)[number];

export const totalSeconds = (clips: Array<{ start: number; end: number }>): number =>
  hundredths(clips.reduce((sum, clip) => sum + clip.end - clip.start, 0));

export const clipListSchema = z
  .array(clipSchema)
  .min(1, 'Add at least one clip.')
  .max(CLIP_LIMITS.maxClips, `A video can have up to ${CLIP_LIMITS.maxClips} clips.`)
  .refine((clips) => totalSeconds(clips) <= CLIP_LIMITS.maxTotalSeconds, `The finished video can be up to ${CLIP_LIMITS.maxTotalSeconds / 60} minutes long.`);

export const editSchema = z.object({
  title: z.string().max(CLIP_LIMITS.maxTitleLength).transform(oneLine).pipe(z.string().min(1, 'Give the video a name.')),
  shape: z.enum(CLIP_SHAPES),
  clips: clipListSchema,
});

/** Everything a person typed that will be read by others. */
export const textToCheck = (edit: { title: string; clips: EditClip[] }): string =>
  [edit.title, ...edit.clips.map((clip) => clip.caption)].filter(Boolean).join('\n');

/** The same clips, order, trims, captions and shape always give the same value. */
export function editFingerprint(shape: string, clips: EditClip[]): string {
  const parts = clips.map(({ source, start, end, caption }) => [source, start, end, caption]);
  return createHash('sha256').update(JSON.stringify([RENDERER_VERSION, shape, parts])).digest('hex');
}

/** Roughly how wide a letter is, as a share of the font size. Set for a wide font, so real lines come out shorter. */
function letterWidth(letter: string): number {
  if (/\p{M}/u.test(letter)) return 0;
  if (/[iljI.,:;!'|()[\] ]/.test(letter)) return 0.4;
  if (/[MWmw@%]/.test(letter)) return 1;
  if (/\p{Lu}/u.test(letter)) return 0.78;
  return /[\p{Script=Latin}\d\p{P}]/u.test(letter) ? 0.64 : 1;
}
const textWidth = (text: string) => Array.from(text).reduce((sum, letter) => sum + letterWidth(letter), 0);

/** Breaks a caption into lines no wider than `maxWidth` font sizes, splitting a word only when it is wider than a line. */
export function wrapCaption(caption: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of caption.split(' ').filter(Boolean)) {
    if (line && textWidth(`${line} ${word}`) <= maxWidth) {
      line += ` ${word}`;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const letter of Array.from(word)) {
      if (line && textWidth(line + letter) > maxWidth) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  if (line) lines.push(line);
  return lines;
}
