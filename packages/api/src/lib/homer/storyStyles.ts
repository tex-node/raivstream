/**
 * The five styles Homer can suggest a story in (HOMER-1).
 *
 * People see the label. Each style is described to the model by what it does, never by whose work it resembles: a person's
 * name must not reach a screen, an explanation or a prompt.
 */
export const STORY_STYLES = ['suspense', 'drama', 'comedy', 'heartfelt', 'action'] as const;
export type StoryStyle = (typeof STORY_STYLES)[number];

interface StyleGuide {
  label: string;
  idea: string;
  ending: string;
  cliffhanger: string;
  /** Used instead of the two above for children. */
  kidsEnding: string;
  kidsCliffhanger: string;
}

export const STYLE_GUIDES: Record<StoryStyle, StyleGuide> = {
  suspense: {
    label: 'Suspense',
    idea: 'somebody has a secret, and we can see it is about to come out',
    ending: 'the secret comes out at the worst possible moment; slow reveal, one telling object, tight on faces',
    cliffhanger: 'the audience sees the danger before the character does, and the scene stops there',
    kidsEnding: 'a gentle mystery is solved with a surprising but happy answer',
    kidsCliffhanger: 'we spot a friendly clue that the character has not noticed yet; nobody is in danger',
  },
  drama: {
    label: 'Drama',
    idea: 'a person who seems to have everything wants one thing they cannot ask for',
    ending: 'one last small detail changes how we understand the whole story',
    cliffhanger: 'the hidden motive of a powerful person comes into view',
    kidsEnding: 'one small detail shows how much somebody cared all along',
    kidsCliffhanger: 'somebody turns out to have a kind secret, and we wonder what it is',
  },
  comedy: {
    label: 'Physical comedy',
    idea: 'a calm person meets a day where every object works against them',
    ending: 'the world plays one last joke and the hero does not react; told through action, not talk',
    cliffhanger: 'a disaster is set up in plain sight and the hero walks calmly towards it',
    kidsEnding: 'one last silly, harmless surprise and everyone laughs together',
    kidsCliffhanger: 'a big silly mess is about to happen and nobody has noticed; nobody can be hurt',
  },
  heartfelt: {
    label: 'Heartfelt comedy',
    idea: 'somebody with very little does something funny and generous for a stranger',
    ending: 'a small kindness that brings a laugh and some sadness together',
    cliffhanger: 'the hero gives up what they wanted most to help someone else',
    kidsEnding: 'a small kindness makes everyone smile',
    kidsCliffhanger: 'the hero shares something special, and we wonder what good will come of it',
  },
  action: {
    label: 'Action',
    idea: 'an ordinary person has one hour to do something enormous',
    ending: 'one huge final showdown, then a quiet shot of the hero alone',
    cliffhanger: 'the clock is running out and the way back has just been destroyed',
    kidsEnding: 'an exciting race or rescue ends safely, with no weapons and nothing destroyed',
    kidsCliffhanger: 'the big race is about to start and everyone is safe and ready; no weapons, nothing destroyed',
  },
};

export type StyleChoice = 'homer' | 'none' | StoryStyle[];

/** The most suggestions in one answer. */
export const MAX_SUGGESTIONS = 4;

/**
 * Which style each suggestion is written in. One style gives three takes on it, two give one each and a mix, three give one
 * each and a mix of all. Left to Homer, every suggestion is in a different style, starting with the ones this person favours.
 */
export function styleSlots(choice: StyleChoice, count: number, order: readonly StoryStyle[] = STORY_STYLES): StoryStyle[][] {
  if (choice === 'none') return Array.from({ length: Math.min(3, count) }, () => []);
  if (choice === 'homer' || choice.length === 0) return order.slice(0, count).map((style) => [style]);
  const chosen = [...new Set(choice)];
  if (chosen.length === 1) return Array.from({ length: Math.min(3, count) }, () => chosen);
  const slots = chosen.map((style) => [style]);
  if (slots.length < count) slots.push(chosen);
  return slots.slice(0, count);
}

export interface StyleEvidence {
  styles: string[];
  status: string;
}

export interface StyleLeaning {
  style: StoryStyle;
  label: string;
  accepted: number;
  rejected: number;
}

export interface Leaning {
  /** The style this person chooses most, or null when nothing stands out yet. */
  favourite: StyleLeaning | null;
  because: string;
  /** Every style, most favoured first. */
  order: StoryStyle[];
}

/**
 * Which way this person leans. Only accepted and rejected suggestions count: ignoring one says nothing. Styles with the same
 * score are ordered by how rarely they have been offered, so none of the five is always left out.
 */
export function deriveLeaning(evidence: StyleEvidence[]): Leaning {
  const rows = STORY_STYLES.map((style) => {
    const mine = evidence.filter((row) => row.styles.includes(style));
    const accepted = mine.filter((row) => row.status === 'ACCEPTED').length;
    const rejected = mine.filter((row) => row.status === 'REJECTED').length;
    return { style, label: STYLE_GUIDES[style].label, accepted, rejected, offered: mine.length };
  });
  const sorted = [...rows].sort(
    (a, b) => b.accepted - b.rejected - (a.accepted - a.rejected) || b.accepted - a.accepted || a.offered - b.offered,
  );
  const top = sorted[0]!;
  const score = top.accepted - top.rejected;
  const tied = sorted[1]!.accepted - sorted[1]!.rejected === score;
  const favourite = score > 0 && !tied ? { style: top.style, label: top.label, accepted: top.accepted, rejected: top.rejected } : null;
  return {
    favourite,
    because: favourite
      ? `You used ${favourite.accepted} ${favourite.label} suggestion${favourite.accepted === 1 ? '' : 's'} and turned down ${favourite.rejected || 'none'}.`
      : 'You have not favoured one style so far.',
    order: sorted.map((row) => row.style),
  };
}
