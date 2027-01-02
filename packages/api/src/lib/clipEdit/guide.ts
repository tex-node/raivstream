/**
 * A guided UGC video: five short parts about something the person really uses, and an honest label.
 *
 * The page and the server both use these rules, so this file must stay free of server-only imports.
 */

export const GUIDE_PARTS = [
  { id: 'hook', name: 'Hook' },
  { id: 'cutaway', name: 'Extra shot', optional: true },
  { id: 'moment', name: 'Moment' },
  { id: 'proof', name: 'Proof' },
  { id: 'honest', name: 'Honest note' },
  { id: 'next', name: 'Next step' },
] as const;

export type GuidePart = (typeof GUIDE_PARTS)[number]['id'];
export const PAID_ANSWERS = ['UNANSWERED', 'NO', 'GIFT', 'PAID'] as const;
export const GUIDE_MAX_SECONDS = 60;
export const MAX_BRAND_LENGTH = 40;

export interface Guide {
  words: Record<GuidePart, string>;
  clips: Record<GuidePart, { source: string; start: number; end: number } | null>;
  /** Show the words on the video as captions. */
  captions: boolean;
  paid: (typeof PAID_ANSWERS)[number];
  /** Who paid or gave it. */
  brand: string;
  usedIt: boolean;
  /** One of the person's uploads was made with AI somewhere else, which cannot be detected. */
  aiInUploads: boolean;
}

const needsBrand = (guide: Pick<Guide, 'paid'>) => guide.paid === 'GIFT' || guide.paid === 'PAID';

/** Everything still to do before the video can be made, in the order the page asks for it. */
export function guideProblems(guide: Guide, isAi: (source: string) => boolean): string[] {
  const problems: string[] = [];
  let seconds = 0;
  for (const part of GUIDE_PARTS) {
    const clip = guide.clips[part.id];
    if (clip) seconds += clip.end - clip.start;
    if ('optional' in part) continue;
    if (!guide.words[part.id].trim()) problems.push(`${part.name}: write your line.`);
    if (!clip) problems.push(`${part.name}: choose a video.`);
  }
  if (guide.clips.proof && isAi(guide.clips.proof.source)) {
    problems.push('Proof: use a video you filmed. A video made with AI is not proof.');
  }
  if (seconds > GUIDE_MAX_SECONDS + 0.001) problems.push(`Keep the whole video under ${GUIDE_MAX_SECONDS} seconds. Trim one of the parts.`);
  if (guide.paid === 'UNANSWERED') problems.push('Say whether you were paid or given it free.');
  if (needsBrand(guide) && !guide.brand.trim()) problems.push('Say who paid you or gave it to you.');
  if (!guide.usedIt) problems.push('Confirm that you have used it yourself.');
  return problems;
}

/** What the finished video says about itself, on screen from start to end. Null when there is nothing to declare. */
export function guideLabel(guide: Pick<Guide, 'paid' | 'brand'>, madeWithAi: boolean): string | null {
  const brand = guide.brand.trim();
  const paid = guide.paid === 'PAID' ? `Ad for ${brand}` : guide.paid === 'GIFT' ? `Gift from ${brand}` : null;
  return [paid, madeWithAi ? 'Includes clips made with AI' : null].filter(Boolean).join('. ') || null;
}

/** The clips in the order they play, captioned with the person's own words when they want that. */
export const guideClips = (guide: Guide) =>
  GUIDE_PARTS.flatMap(({ id }) => {
    const clip = guide.clips[id];
    return clip ? [{ ...clip, caption: guide.captions ? guide.words[id] : '' }] : [];
  });
